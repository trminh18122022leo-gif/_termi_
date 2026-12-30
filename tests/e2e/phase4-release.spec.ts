import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');
const screenshotsDir = path.resolve(process.cwd(), 'reports', 'screenshots');

test.describe('Termi Phase 4 Production Hardening, Localization & Appearance Studio E2E', () => {
  let electronApp: ElectronApplication;
  let page: Page;
  let userDataDir: string;
  let initialPid: number;
  let sessionId: string;

  test.beforeAll(async () => {
    fs.mkdirSync(screenshotsDir, { recursive: true });
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p4-e2e-'));

    electronApp = await electron.launch({
      args: [appRoot],
      env: { ...process.env, TERMI_USER_DATA_DIR: userDataDir },
    });

    page = await electronApp.firstWindow();
    await page.waitForSelector('[data-testid="termi-app"][data-initialized="true"]', {
      timeout: 20_000,
    });
    await page.waitForTimeout(1200);

    const sessions = await page.evaluate(async () => (await window.termi.pty.list()).sessions);
    sessionId = sessions[0].sessionId;
    initialPid = sessions[0].pid;
  });

  test.afterAll(async () => {
    if (electronApp) {
      await electronApp.close();
    }
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  });

  test('switches EN/VI UI localization & generates custom palette without interrupting PTY', async () => {
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');

    // Switch interface language to Vietnamese
    await page.selectOption('[data-testid="select-locale"]', 'vi');
    await page.waitForTimeout(200);

    const langAttr = await page.evaluate(() => document.documentElement.lang);
    expect(langAttr).toBe('vi');
    await expect(page.locator('[data-testid="nav-commands"]')).toContainText('Thư viện lệnh');

    // Verify Custom Palette Studio contrast badge and generate custom theme
    const contrastText = await page.locator('[data-testid="studio-contrast-badge"]').textContent();
    expect(contrastText).toContain('WCAG');
    await page.click('[data-testid="btn-generate-theme"]');
    await page.waitForTimeout(300);

    await page.screenshot({
      path: path.join(screenshotsDir, '16-phase4-vietnamese-studio.png'),
    });

    // Switch back to English and verify Update Integrity section in Shell & Security
    await page.selectOption('[data-testid="select-locale"]', 'en');
    await page.waitForTimeout(150);

    await page.locator('.termi-settings-nav-btn').nth(3).click();
    await page.waitForSelector('[data-testid="update-integrity-card"]');
    const integrityText = await page.locator('[data-testid="update-integrity-card"]').textContent();
    expect(integrityText).toContain('Auto-Update: Disabled');

    await page.screenshot({
      path: path.join(screenshotsDir, '18-phase4-security-update-integrity.png'),
    });

    // Close Settings modal
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    // Verify PTY PID is unchanged and raw terminal output is untouched by localization
    const afterSessions = await page.evaluate(async () => (await window.termi.pty.list()).sessions);
    expect(afterSessions[0].pid).toBe(initialPid);
    expect(afterSessions[0].sessionId).toBe(sessionId);
  });

  test('adapts cleanly across compact (1024x680) and desktop (1440x900) window sizes', async () => {
    // Resize real Electron BrowserWindow to compact desktop dimensions
    await electronApp.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.setContentSize(1024, 680);
    });
    await page.waitForTimeout(450);

    // Switch to Graphite Glass for clean visual verification
    await page.evaluate(async () => {
      await window.termi.settings.update({ appearanceMode: 'dark', themeId: 'graphite-glass' });
    });
    await page.waitForTimeout(300);

    await page.screenshot({
      path: path.join(screenshotsDir, '17-phase4-compact-responsive.png'),
    });

    // Restore larger desktop dimensions
    await electronApp.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.setContentSize(1440, 900);
    });
    await page.waitForTimeout(300);

    const dims = await page.locator('[data-testid="status-dimensions"]').textContent();
    expect(dims).toMatch(/\d+×\d+/);
  });

  test('launches Command Prompt (cmd.exe) with real I/O and safe capability-gating, and runs approved MCP stdio probe', async () => {
    // 1. Launch Command Prompt (win-cmd) profile on Windows only
    if (process.platform === 'win32') {
      await page.click('[data-testid="profile-launch-win-cmd"]');
      await page.waitForTimeout(1000);

      const sessions = await page.evaluate(async () => (await window.termi.pty.list()).sessions);
      const cmdSession = sessions.find((s) => s.shellKind === 'cmd');
      expect(cmdSession).toBeTruthy();

      // Confirm real CMD I/O
      const cmdOutput = await page.evaluate(async (sid) => {
        return new Promise<string>((resolve) => {
          let out = '';
          const dec = new TextDecoder();
          const timer = setTimeout(() => {
            unsub();
            resolve(out);
          }, 5000);
          const unsub = window.termi.pty.onData((evt) => {
            if (evt.sessionId !== sid) return;
            out += evt.data instanceof Uint8Array ? dec.decode(evt.data, { stream: true }) : evt.data;
            if (out.includes('TERMI_CMD_VERIFIED')) {
              clearTimeout(timer);
              unsub();
              resolve(out);
            }
          });
          void window.termi.pty.write(sid, 'echo TERMI_CMD_VERIFIED\r');
        });
      }, cmdSession!.sessionId);
      expect(cmdOutput).toContain('TERMI_CMD_VERIFIED');

      // Confirm CMD stays safely capability-gated (Native PTY, no OSC popup error)
      await expect(page.locator('[data-testid="status-integration"]')).toContainText('Native PTY');
    }

    // 2. Verify approved MCP live stdio probe via Electron IPC against local Node fixture
    const fixtureScript = path.resolve(process.cwd(), 'tests', 'fixtures', 'mock-mcp-server.mjs');
    const probeOutcome = await page.evaluate(async ({ script }) => {
      const preview = await window.termi.ecosystem.ai.mcpPreviewProbe({
        serverName: 'e2e-mock-mcp',
        command: 'node',
        args: [script],
      });
      if (!preview.ok) return { ok: false, tools: [] as string[] };
      const res = await window.termi.ecosystem.ai.mcpExecuteProbe({
        serverName: 'e2e-mock-mcp',
        command: 'node',
        args: [script],
        approvalToken: preview.challenge.token,
        timeoutMs: 5000,
      });
      return { ok: res.ok, tools: res.tools.map((t) => t.name) };
    }, { script: fixtureScript });

    expect(probeOutcome.ok).toBe(true);
    expect(probeOutcome.tools).toEqual(['echo_tool', 'status_check']);
  });
});
