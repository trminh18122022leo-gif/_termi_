import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');

const LEAKED_ENGLISH_COCKPIT_RE = new RegExp(
  [
    'Multi-Agent Cockpit',
    'Group by project',
    'Desktop alerts \\(opt-in\\)',
    'Notification privacy mode',
    'Notify on errors',
    'OSC 7501 trust policy',
    'Local sessions only \\(default\\)',
    'Review Git Diff',
    '\\bHeuristic\\b',
    '\\bWaiting\\b',
    '\\bRunning\\b',
  ].join('|'),
  'i'
);

test.describe('Termi Prompt 10 — OSC 7501 Program Status & Multi-Agent Cockpit E2E', () => {
  let electronApp: ElectronApplication;
  let page: Page;
  let userDataDir: string;
  let projAlpha: string;
  let projBeta: string;

  test.beforeAll(async () => {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-osc7501-e2e-'));
    projAlpha = path.join(userDataDir, 'proj-alpha');
    projBeta = path.join(userDataDir, 'proj-beta');
    fs.mkdirSync(projAlpha, { recursive: true });
    fs.mkdirSync(projBeta, { recursive: true });

    fs.writeFileSync(
      path.join(userDataDir, 'settings.json'),
      JSON.stringify({
        schemaVersion: 2,
        locale: 'en',
        terminal: {
          keepSessionsPrompted: true,
          keepSessionsAliveOnQuit: false,
          aiAgentNotifications: true,
          aiAgentNotificationPrivacy: true,
          osc7501TrustMode: 'local-only',
        },
      }),
      'utf8'
    );

    electronApp = await electron.launch({
      args: [appRoot],
      env: { ...process.env, TERMI_USER_DATA_DIR: userDataDir },
    });

    page = await electronApp.firstWindow();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForSelector('[data-testid="termi-app"][data-initialized="true"]', {
      timeout: 20_000,
    });
    await page.waitForTimeout(1400);
  });

  test.afterAll(async () => {
    if (electronApp) await electronApp.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  });

  test('tracks real OSC 7501 states, heuristic fallback, project grouping, privacy notifications, and vi locale', async () => {
    // 1. Grab session 1 and cd into proj-alpha
    const s1 = (await page.evaluate(async () => (await window.termi.pty.list()).sessions))[0].sessionId;
    await page.evaluate(
      async ({ sid, dir, isWin }) => {
        await window.termi.pty.write(sid, isWin ? `Set-Location '${dir}'\r` : `cd '${dir}'\r`);
      },
      { sid: s1, dir: projAlpha, isWin: process.platform === 'win32' }
    );
    await page.waitForTimeout(400);

    // 2. Open tab 2 and cd into proj-beta
    await page.click('[data-testid="btn-new-tab"]');
    await page.waitForTimeout(900);
    const sessions2 = await page.evaluate(async () => (await window.termi.pty.list()).sessions);
    const s2 = sessions2.find((s) => s.sessionId !== s1)!.sessionId;
    await page.evaluate(
      async ({ sid, dir, isWin }) => {
        await window.termi.pty.write(sid, isWin ? `Set-Location '${dir}'\r` : `cd '${dir}'\r`);
      },
      { sid: s2, dir: projBeta, isWin: process.platform === 'win32' }
    );
    await page.waitForTimeout(400);

    // 3. Emit real OSC 7501 `blocked` (waiting_input) with secret canary msg from shell in tab 1
    const canary = 'SECRET_TERMINAL_CANARY_999';
    const msgB64 = Buffer.from(`Allow command containing ${canary}`, 'utf8').toString('base64');
    await page.evaluate(
      async ({ sid, b64, isWin }) => {
        const cmd = isWin
          ? `Write-Host -NoNewline "$([char]27)]7501;state=blocked:kind=permission:app=claude:msg=${b64}$([char]7)"\r`
          : `printf '\\033]7501;state=blocked:kind=permission:app=claude:msg=${b64}\\007'; read -r _termi_unblock\r`;
        await window.termi.pty.write(sid, cmd);
      },
      { sid: s1, b64: msgB64, isWin: process.platform === 'win32' }
    );

    // Tab bar & Sidebar show live OSC 7501 badge
    await expect(
      page.locator(`[data-testid="sidebar-agent-status-${s1}"]`)
    ).toHaveAttribute('data-source', 'osc7501', { timeout: 10_000 });
    await expect(
      page.locator(`[data-testid="sidebar-agent-status-${s1}"]`)
    ).toHaveAttribute('data-status', 'waiting_input');

    // 4. Emit non-OSC interactive confirmation prompt in tab 2 -> explicitly labeled `heuristic`
    await page.evaluate(
      async ({ sid }) => {
        await window.termi.pty.write(sid, `echo "Do you want to proceed? [y/N]"\r`);
      },
      { sid: s2 }
    );
    await expect(
      page.locator(`[data-testid="sidebar-agent-status-${s2}"]`)
    ).toHaveAttribute('data-source', 'heuristic', { timeout: 10_000 });
    await expect(
      page.locator(`[data-testid="sidebar-agent-status-${s2}"]`)
    ).toHaveAttribute('data-status', 'waiting_input');

    // 5. Verify AI Hub Multi-Agent Cockpit groups by project & distinguishes OSC 7501 vs Heuristic
    await page.click('[data-testid="nav-ai-hub"]');
    await page.waitForSelector('[data-testid="ai-cockpit-strip"]');
    const groups = page.locator('[data-testid="cockpit-project-group"]');
    await expect(groups).toHaveCount(2, { timeout: 10_000 });
    await expect(page.locator(`[data-testid="cockpit-source-badge-${s1}"]`)).toContainText('OSC 7501');
    await expect(page.locator(`[data-testid="cockpit-source-badge-${s2}"]`)).toContainText('Heuristic');

    // 6. Verify OS Notification Privacy Mode strips secret canary server-side in APP_NOTIFY
    const notifRes = await page.evaluate(
      async ({ sid, secret }) =>
        window.termi.app.notify({
          title: 'Termi · claude',
          body: `Leaked ${secret}`,
          sessionId: sid,
          sessionLabel: 'claude',
          status: 'waiting_input',
          source: 'osc7501',
          detailMessage: `Leaked ${secret}`,
        }),
      { sid: s1, secret: canary }
    );
    expect(notifRes.payload).toBeDefined();
    expect(notifRes.payload!.title).not.toContain(canary);
    expect(notifRes.payload!.body).not.toContain(canary);
    expect(notifRes.payload!.body).toBe('Waiting for input');

    // 7. Release blocked read on POSIX, then transition tab 1 OSC 7501 to `done` then `error`
    if (process.platform !== 'win32') {
      await page.evaluate(async (sid) => {
        await window.termi.pty.write(sid, '\r');
      }, s1);
      await page.waitForTimeout(250);
    }
    await page.evaluate(async ({ sid, isWin }) => {
      const cmd = isWin
        ? `Write-Host -NoNewline "$([char]27)]7501;state=done:app=claude$([char]7)"\r`
        : `printf '\\033]7501;state=done:app=claude\\007'\r`;
      await window.termi.pty.write(sid, cmd);
    }, { sid: s1, isWin: process.platform === 'win32' });
    await expect(
      page.locator(`[data-testid="cockpit-status-badge-${s1}"]`)
    ).toHaveAttribute('data-status', 'done', { timeout: 10_000 });

    await page.evaluate(async ({ sid, isWin }) => {
      const cmd = isWin
        ? `Write-Host -NoNewline "$([char]27)]7501;state=error:app=claude$([char]7)"\r`
        : `printf '\\033]7501;state=error:app=claude\\007'\r`;
      await window.termi.pty.write(sid, cmd);
    }, { sid: s1, isWin: process.platform === 'win32' });
    await expect(
      page.locator(`[data-testid="cockpit-status-badge-${s1}"]`)
    ).toHaveAttribute('data-status', 'error', { timeout: 10_000 });

    // 8. Switch locale to vi via Settings UI and verify 0 leaked EN strings on Cockpit + Settings Security OSC 7501 card
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    await page.selectOption('[data-testid="select-locale"]', 'vi');
    await page.click('[data-testid="settings-nav-security"]');
    await expect(page.locator('[data-testid="settings-osc7501-card"]')).toBeVisible();
    const settingsCardVi = await page.locator('[data-testid="settings-osc7501-card"]').innerText();
    expect(settingsCardVi).not.toMatch(LEAKED_ENGLISH_COCKPIT_RE);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    const cockpitVi = await page.locator('[data-testid="ai-cockpit-strip"]').innerText();
    expect(cockpitVi).not.toMatch(LEAKED_ENGLISH_COCKPIT_RE);
    expect(cockpitVi).toContain('Tín hiệu OSC 7501');
    expect(cockpitVi).toContain('Suy đoán');
  });
});
