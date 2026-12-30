import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');
const screenshotsDir = path.resolve(process.cwd(), 'reports', 'screenshots');

async function waitForPtySubstring(
  page: Page,
  sessionId: string,
  command: string,
  expected: string,
  timeoutMs = 15_000
): Promise<string> {
  return page.evaluate(
    async ({ sid, cmd, exp, timeout }) => {
      return new Promise<string>((resolve, reject) => {
        let out = '';
        const dec = new TextDecoder();
        const timer = setTimeout(() => {
          unsub();
          reject(new Error(`Timeout waiting for "${exp}". Output: ${out.slice(-300)}`));
        }, timeout);
        const unsub = window.termi.pty.onData((e) => {
          if (e.sessionId !== sid) return;
          out += e.data instanceof Uint8Array ? dec.decode(e.data, { stream: true }) : e.data;
          if (out.includes(exp)) {
            clearTimeout(timer);
            unsub();
            resolve(out);
          }
        });
        void window.termi.pty.write(sid, cmd);
      });
    },
    { sid: sessionId, cmd: command, exp: expected, timeout: timeoutMs }
  );
}

test.describe('Termi Phase 2 IntelliSense Live Electron Acceptance Suite', () => {
  let electronApp: ElectronApplication;
  let page: Page;
  let userDataDir: string;
  let projectDir: string;
  let sessionId: string;

  test.beforeAll(async () => {
    fs.mkdirSync(screenshotsDir, { recursive: true });
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p2-userdata-'));
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p2-project-'));

    // Build realistic local project fixture (Git refs + package.json scripts + Vietnamese & spaced dirs)
    fs.mkdirSync(path.join(projectDir, 'tài liệu dự án'), { recursive: true });
    fs.mkdirSync(path.join(projectDir, 'src components'), { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, 'package.json'),
      JSON.stringify({
        name: 'termi-demo-workspace',
        scripts: {
          'dev:app': 'vite --port 5173',
          'build:prod': 'tsc && vite build',
          'test:unit': 'vitest run',
        },
      })
    );
    const gitDir = path.join(projectDir, '.git');
    fs.mkdirSync(path.join(gitDir, 'refs', 'heads', 'feature'), { recursive: true });
    fs.mkdirSync(path.join(gitDir, 'refs', 'tags'), { recursive: true });
    fs.writeFileSync(path.join(gitDir, 'HEAD'), 'ref: refs/heads/main\n');
    fs.writeFileSync(path.join(gitDir, 'refs', 'heads', 'main'), '1111111111111111111111111111111111111111\n');
    fs.writeFileSync(
      path.join(gitDir, 'refs', 'heads', 'feature', 'intellisense-demo'),
      '2222222222222222222222222222222222222222\n'
    );
    fs.writeFileSync(path.join(gitDir, 'refs', 'tags', 'v0.2.0'), '3333333333333333333333333333333333333333\n');
    fs.writeFileSync(path.join(gitDir, 'config'), '[remote "origin"]\n\turl = https://example.com/demo.git\n');

    electronApp = await electron.launch({
      args: [appRoot],
      env: {
        ...process.env,
        TERMI_USER_DATA_DIR: userDataDir,
      },
    });

    page = await electronApp.firstWindow();
    await page.waitForSelector('[data-testid="termi-app"][data-initialized="true"]', {
      timeout: 20_000,
    });
    await page.waitForTimeout(1500);

    const sessions = await page.evaluate(async () => (await window.termi.pty.list()).sessions);
    sessionId = sessions[0].sessionId;

    // Navigate shell into the temporary fixture repo so OSC 633;P;Cwd tracks it
    await waitForPtySubstring(
      page,
      sessionId,
      process.platform === 'win32'
        ? `Set-Location '${projectDir}'; echo READY_P2\r`
        : `cd '${projectDir}' && echo READY_P2\r`,
      'READY_P2'
    );
    await page.waitForTimeout(600);
  });

  test.afterAll(async () => {
    if (electronApp) {
      await electronApp.close();
    }
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(projectDir, { recursive: true, force: true });
    } catch {}
  });

  test('shows cursor-anchored IntelliSense popup, ghost text, documentation, and inserts via Tab without executing', async () => {
    // Focus terminal pane
    await page.click(`[data-testid="terminal-pane-${sessionId}"]`);
    await page.waitForTimeout(200);

    // Type "git ch" via real keyboard input
    await page.keyboard.type('git ch', { delay: 35 });

    const popup = page.locator('[data-testid="intellisense-popup"]');
    await expect(popup).toBeVisible({ timeout: 5000 });
    await expect(popup).toContainText('checkout');

    // Verify ghost text & documentation flyout are visible
    const ghost = page.locator('[data-testid="intellisense-ghost-text"]');
    await expect(ghost).toBeVisible();
    await expect(ghost).toContainText('eckout');
    await expect(page.locator('[data-testid="intellisense-doc"]')).toBeVisible();

    await page.screenshot({
      path: path.join(screenshotsDir, '07-intellisense-git-subcommand.png'),
    });

    // Press Tab -> inserts "checkout " WITHOUT executing
    await page.keyboard.press('Tab');
    await page.waitForTimeout(300);

    // Type "feat" -> Git branch completion from local .git fixture appears!
    await page.keyboard.type('feat', { delay: 35 });
    await expect(popup).toBeVisible({ timeout: 5000 });
    await expect(popup).toContainText('feature/intellisense-demo');

    await page.screenshot({
      path: path.join(screenshotsDir, '08-intellisense-git-branch.png'),
    });

    // Escape dismisses popup cleanly, Ctrl+C clears line without running git checkout
    await page.keyboard.press('Escape');
    await expect(popup).toBeHidden();
    await page.keyboard.press('Control+c');
    await page.waitForTimeout(450);
  });

  test('suggests package.json project scripts and Vietnamese/spaced local paths', async () => {
    await page.keyboard.type('pnpm run ', { delay: 30 });
    const popup = page.locator('[data-testid="intellisense-popup"]');
    await expect(popup).toBeVisible({ timeout: 5000 });
    await expect(popup).toContainText('build:prod');
    await expect(popup).toContainText('dev:app');

    await page.screenshot({
      path: path.join(screenshotsDir, '09-intellisense-project-scripts.png'),
    });

    // Navigate with ArrowDown and insert with Tab
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Tab');
    await page.waitForTimeout(200);
    await page.keyboard.press('Control+c');
    await page.waitForTimeout(450);

    // Test Vietnamese path completion
    await page.keyboard.type('cd tài', { delay: 35 });
    await expect(popup).toBeVisible({ timeout: 5000 });
    await expect(popup).toContainText('tài liệu dự án');

    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+c');
    await page.waitForTimeout(450);
  });

  test('suppresses IntelliSense inside interactive REPL/CLI apps, on secret inputs, and in OFF mode', async () => {
    const popup = page.locator('[data-testid="intellisense-popup"]');

    // 1. Secret input suppression
    await page.keyboard.type('curl --token=sk-secret123456789012345', { delay: 15 });
    await page.waitForTimeout(250);
    await expect(popup).toBeHidden();
    await page.keyboard.press('Control+c');
    await page.waitForTimeout(450);

    // 2. Interactive REPL compatibility (node REPL — does NOT use alternate screen, relies on OSC 133;C!)
    await waitForPtySubstring(page, sessionId, 'node -i\r', 'Welcome to Node.js');
    await page.waitForTimeout(300);

    await page.keyboard.type('git ch', { delay: 30 });
    await page.waitForTimeout(300);
    // IntelliSense MUST stay completely suppressed inside node REPL
    await expect(popup).toBeHidden();

    // Exit node REPL cleanly back to shell prompt
    await page.keyboard.press('Control+c');
    await page.waitForTimeout(150);
    if (process.platform === 'win32') {
      await waitForPtySubstring(page, sessionId, '.exit\r', path.basename(projectDir));
    } else {
      await page.evaluate(async (sid) => {
        await window.termi.pty.write(sid, '.exit\r');
      }, sessionId);
      await page.waitForTimeout(400);
    }
    await expect
      .poll(
        async () => {
          const { sessions } = await page.evaluate(() => window.termi.pty.list());
          return sessions.find((s) => s.sessionId === sessionId)?.promptState;
        },
        { timeout: 5000 }
      )
      .toBe('command');
    await page.waitForTimeout(250);

    // 3. Verify Settings -> IntelliSense tab UI & capture screenshot
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    await page.locator('[data-testid="settings-modal"] button:has-text("IntelliSense")').click();
    await page.waitForTimeout(250);

    await page.screenshot({
      path: path.join(screenshotsDir, '10-settings-intellisense.png'),
    });

    // Switch to OFF mode -> native terminal behavior only
    await page.selectOption('[data-testid="select-intellisense-mode"]', 'off');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    const statusBadge = await page.locator('[data-testid="status-integration"]').textContent();
    expect(statusBadge).toContain('IntelliSense Off');

    await page.click(`[data-testid="terminal-pane-${sessionId}"]`);
    await page.keyboard.type('git ch', { delay: 25 });
    await page.waitForTimeout(250);
    await expect(popup).toBeHidden();
    await page.keyboard.press('Control+c');
    await page.waitForTimeout(350);

    // Restore Smart mode and verify Light theme styling adapts seamlessly
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    await page.locator('[data-testid="settings-modal"] button:has-text("IntelliSense")').click();
    await page.selectOption('[data-testid="select-intellisense-mode"]', 'smart');
    await page.locator('[data-testid="settings-modal"] button:has-text("Appearance & Themes")').click();
    await page.click('[data-testid="theme-card-porcelain-light"]');
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-testid="settings-modal"]')).toBeHidden({ timeout: 5000 });
    await expect(page.locator('[data-testid="status-integration"]')).toContainText('IntelliSense · Smart', {
      timeout: 5000,
    });

    await page.locator(`[data-testid="terminal-pane-${sessionId}"] .xterm-screen`).click();
    await page.waitForTimeout(150);
    await page.keyboard.type('docker co', { delay: 30 });
    await expect(popup).toBeVisible({ timeout: 5000 });
    await expect(popup).toContainText('compose');

    await page.screenshot({
      path: path.join(screenshotsDir, '11-intellisense-light-theme.png'),
    });

    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+c');
  });
});
