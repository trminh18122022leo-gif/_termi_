import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');

test.describe('Termi Wave 1 (v0.2.0) — VT/Graphics, CWE-150 Shield & Global Settings Search E2E', () => {
  let electronApp: ElectronApplication;
  let page: Page;
  let userDataDir: string;
  let sessionId: string;
  const pageErrors: string[] = [];

  test.beforeAll(async () => {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-wave1-e2e-'));
    electronApp = await electron.launch({
      args: [appRoot],
      env: {
        ...process.env,
        TERMI_USER_DATA_DIR: userDataDir,
      },
    });
    page = await electronApp.firstWindow();
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.waitForSelector('[data-testid="termi-app"][data-initialized="true"]', {
      timeout: 20_000,
    });
    await page.waitForTimeout(900);
    const sessions = await page.evaluate(async () => (await window.termi.pty.list()).sessions);
    sessionId = sessions[0].sessionId;
  });

  test.afterAll(async () => {
    if (electronApp) await electronApp.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  });

  test('verifies xterm 6.0.0 prod bundle handles DECRQM/DECSET 2026/alt-screen without ReferenceError', async () => {
    const out = await page.evaluate(async (sid) => {
      return new Promise<string>((resolve) => {
        let buf = '';
        const dec = new TextDecoder();
        const timer = setTimeout(() => {
          unsub();
          resolve(buf);
        }, 4000);
        const unsub = window.termi.pty.onData((e) => {
          if (e.sessionId !== sid) return;
          buf += e.data instanceof Uint8Array ? dec.decode(e.data, { stream: true }) : e.data;
          if (buf.includes('WAVE1_VT_OK')) {
            clearTimeout(timer);
            unsub();
            resolve(buf);
          }
        });
        // Exercise DECSET 2026 sync output, DECRQM ?2026$p, alt-screen 1049, CSI 21 t (blocked), and DECRQSS (blocked)
        const cmd =
          `node -e "process.stdout.write('\\x1b[?2026h\\x1b[?2026$p\\x1b[?1049hWAVE1_TUI\\x1b[?1049l\\x1b[21t\\x1bP$qm\\x1b\\\\\\x1b[?2026lWAVE1_VT_OK\\n')"\r`;
        void window.termi.pty.write(sid, cmd);
      });
    }, sessionId);

    expect(out).toContain('WAVE1_VT_OK');
    expect(pageErrors).toEqual([]);

    const metrics = await page.evaluate(() => window.termi.diagnostics.getMetrics());
    expect(['bundled-conpty-dll', 'system-conpty', 'unix-pty']).toContain(metrics.pty.conptyRuntime);
  });

  test('verifies CWE-150 Security Shield controls, Global Settings Search, and Palette fuzzy theme preview', async () => {
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');

    // Instant fuzzy Global Settings Search jumps directly to Security tab
    await page.fill('[data-testid="settings-global-search"]', 'osc52');
    await expect(page.locator('[data-testid="settings-search-hit-osc52"]')).toBeVisible();
    await page.click('[data-testid="settings-search-hit-osc52"]');

    await expect(page.locator('[data-testid="select-osc52-read"]')).toHaveValue('deny');
    await expect(page.locator('[data-testid="select-osc52-write"]')).toHaveValue('focused-only');
    await expect(page.locator('[data-testid="switch-block-vt-queries"]')).toHaveAttribute(
      'aria-checked',
      'true'
    );
    await expect(page.locator('[data-testid="switch-kitty-keyboard"]')).toHaveAttribute(
      'aria-checked',
      'true'
    );

    // Toggle OSC 52 read policy to ask & verify persistence
    await page.selectOption('[data-testid="select-osc52-read"]', 'ask');
    await page.waitForTimeout(150);
    const updated = await page.evaluate(() => window.termi.settings.get());
    expect(updated.settings.terminal.osc52ReadPolicy).toBe('ask');
    await page.selectOption('[data-testid="select-osc52-read"]', 'deny');
    await page.keyboard.press('Escape');

    // Live Electron 45.8.2 IPC checks: required source (default deny), OSC 52 deny, user round-trip
    const ipcCheck = await page.evaluate(async () => {
      const api = window.termi.app as unknown as {
        readClipboard: (opts?: unknown) => Promise<{ text: string; ok?: boolean; reason?: string }>;
        writeClipboard: (text: string, opts?: unknown) => Promise<{ ok: boolean; reason?: string }>;
      };
      const missingRead = await api.readClipboard();
      const missingWrite = await api.writeClipboard('should-block');
      const osc52ReadDenied = await api.readClipboard({ source: 'osc52' });
      const token = `TERMI_IPC_CLIP_${Date.now()}`;
      const userWrite = await api.writeClipboard(token, { source: 'user' });
      const userRead = await api.readClipboard({ source: 'user' });
      return { missingRead, missingWrite, osc52ReadDenied, userWrite, userRead, token };
    });
    expect(ipcCheck.missingRead).toEqual({
      text: '',
      ok: false,
      reason: 'clipboard-source-required',
    });
    expect(ipcCheck.missingWrite).toEqual({
      ok: false,
      reason: 'clipboard-source-required',
    });
    expect(ipcCheck.osc52ReadDenied).toEqual({
      text: '',
      ok: false,
      reason: 'osc52-read-denied',
    });
    expect(ipcCheck.userWrite).toEqual({ ok: true });
    expect(ipcCheck.userRead).toEqual({ text: ipcCheck.token, ok: true });

    // Command Palette fuzzy search + live theme preview restored on Esc
    const initialAppearance = await page.evaluate(() => document.documentElement.dataset.appearance);
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
    await page.waitForSelector('[data-testid="command-palette"]');
    await page.fill('[data-testid="command-palette"] input', 'prcln');
    const lightItem = page.locator('[data-testid="command-palette"] [role="option"]').first();
    await expect(lightItem).toContainText('Porcelain Light');
    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset.appearance), { timeout: 3000 })
      .toBe('light');
    await page.keyboard.press('Escape');
    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset.appearance), { timeout: 3000 })
      .toBe(initialAppearance);

    expect(pageErrors).toEqual([]);
  });
});
