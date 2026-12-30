import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const MAIN_ENTRY = path.join(REPO_ROOT, 'apps', 'desktop', 'dist', 'main', 'index.cjs');

let userDataDir: string;
let electronApp: ElectronApplication;
let page: Page;

async function launchApp(dataDir: string): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await electron.launch({
    args: [MAIN_ENTRY],
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      TERMI_USER_DATA_DIR: dataDir,
      NODE_ENV: 'production',
    },
  });
  const win = await app.firstWindow();
  await win.waitForSelector('[data-testid="termi-app"][data-initialized="true"]', { timeout: 25_000 });
  await win.waitForSelector('.xterm-screen', { timeout: 20_000 });
  return { app, win };
}

test.describe('Termi Windows Terminal Parity (M1–M6) Live Electron E2E', () => {
  test.beforeAll(async () => {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-wt-parity-e2e-'));
    const launched = await launchApp(userDataDir);
    electronApp = launched.app;
    page = launched.win;
  });

  test.afterAll(async () => {
    if (electronApp) {
      await electronApp.close();
    }
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // Ignore Windows temp handle lag
    }
  });

  test('M2: Tab rename, per-tab color, Pane Zoom, Read-Only lock, and Broadcast Input banner', async () => {
    // 1. Right-click first tab -> set color + rename
    const firstTab = page.locator('[role="tab"]').first();
    await firstTab.click({ button: 'right' });
    await page.waitForSelector('[data-testid="tab-context-menu"]');
    await page.click('[data-testid="tab-color-92D5AC"]');
    await expect(firstTab).toHaveAttribute('data-tab-color', '#92D5AC');

    // Double-click to inline rename
    await firstTab.dblclick();
    const renameInput = page.locator('[data-testid="tab-rename-input"]');
    await expect(renameInput).toBeVisible();
    await renameInput.fill('Parity Work');
    await renameInput.press('Enter');
    await expect(firstTab).toContainText('Parity Work');

    // 2. Split pane vertically -> test Pane Zoom (Ctrl+Shift+Enter)
    await page.click('[data-testid="btn-split-vertical"]');
    await page.waitForTimeout(700);
    await expect(page.locator('[data-testid^="terminal-pane-"]')).toHaveCount(2);

    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

    await page.keyboard.press(`${mod}+Shift+Enter`);
    await page.waitForSelector('[data-testid="badge-zoomed-pane"]');
    await expect(page.locator('[data-testid^="terminal-pane-"]')).toHaveCount(1);

    // Unzoom -> both live panes still intact
    await page.keyboard.press(`${mod}+Shift+Enter`);
    await expect(page.locator('[data-testid^="terminal-pane-"]')).toHaveCount(2);

    // 3. Toggle Read-Only mode & Broadcast Input banner
    await page.keyboard.press(`${mod}+Shift+R`);
    await expect(page.locator('[data-testid="badge-readonly-pane"]')).toBeVisible();
    await page.keyboard.press(`${mod}+Shift+R`);
    await expect(page.locator('[data-testid="badge-readonly-pane"]')).toHaveCount(0);

    await page.keyboard.press(`${mod}+Shift+B`);
    await expect(page.locator('[data-testid="broadcast-warning-banner"]')).toBeVisible();
    await page.keyboard.press(`${mod}+Shift+B`);
    await expect(page.locator('[data-testid="broadcast-warning-banner"]')).toHaveCount(0);
  });

  test('M4: Mark Mode keyboard selection, Multi-Line Paste warning dialog, and Scrollbar Marks', async () => {
    // Run a command so OSC 133 marks and buffer content exist
    const activePane = page.locator('[data-testid^="terminal-pane-"][data-active="true"]').first();
    await activePane.click();
    await page.keyboard.type('echo "TERMI_MARK_MODE_LINE"', { delay: 12 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(900);

    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

    // Toggle Mark Mode via Ctrl+Shift+M / Cmd+Shift+M, move cursor, extend selection, exit cleanly via Esc
    await page.keyboard.press(`${mod}+Shift+M`);
    await expect(page.locator('[data-testid="mark-mode-indicator"]')).toBeVisible();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-testid="mark-mode-indicator"]')).toHaveCount(0);

    // Multi-Line Paste Warning Dialog triggered when pasting multi-line text
    await activePane.locator('.xterm-screen').click();
    await page.evaluate(async () => {
      await window.termi.app.writeClipboard('echo line1\necho line2', { source: 'user' });
    });
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+v' : 'Control+Shift+V');
    await expect(page.locator('[data-testid="multiline-paste-modal"]')).toBeVisible();
    await page.click('[data-testid="btn-multiline-paste-cancel"]');
    await expect(page.locator('[data-testid="multiline-paste-modal"]')).toHaveCount(0);
  });

  test('M5: Per-Profile overrides, Keyboard Shortcuts editor, Settings JSON editor, and Backdrop toggle', async () => {
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');

    // Backdrop material toggle (Mica -> back to None)
    const backdropSel = page.locator('[data-testid="select-backdrop-material"]');
    if ((await backdropSel.count()) > 0) {
      await backdropSel.selectOption('mica');
      await expect(page.locator('html')).toHaveAttribute('data-backdrop-material', 'mica');
      await backdropSel.selectOption('none');
      await expect(page.locator('html')).toHaveAttribute('data-backdrop-material', 'none');
    }

    // Profiles tab
    await page.click('[data-testid="settings-nav-profiles"]');
    await expect(page.locator('[data-testid="settings-profiles-panel"]')).toBeVisible();

    // Keybindings tab
    await page.click('[data-testid="settings-nav-keybindings"]');
    await expect(page.locator('[data-testid="settings-keybindings-panel"]')).toBeVisible();

    // Open Settings JSON Editor & validate save
    await page.click('[data-testid="btn-open-settings-json"]');
    await expect(page.locator('[data-testid="settings-json-modal"]')).toBeVisible();
    await page.click('[data-testid="btn-save-settings-json"]');
    await expect(page.locator('[data-testid="settings-json-saved"]')).toBeVisible();
    await page.keyboard.press('Escape');
    // Close modal cleanly via Cancel button
    await page.locator('[data-testid="settings-json-modal"] button', { hasText: /Cancel|Hủy/ }).click();
    await expect(page.locator('[data-testid="settings-json-modal"]')).toHaveCount(0);
  });

  test('M2: Tab Tear-Out to New Window preserves live PTY PID without restarting shell', async () => {
    // Create a second tab so current window stays open after tearing it out
    await page.click('[data-testid="btn-new-tab"]');
    await expect
      .poll(async () => page.locator('[role="tab"]').count(), { timeout: 10_000 })
      .toBeGreaterThanOrEqual(2);
    await expect
      .poll(async () => (await page.evaluate(() => window.termi.pty.list())).sessions.length, {
        timeout: 10_000,
      })
      .toBeGreaterThanOrEqual(2);
    const tabsBefore = await page.locator('[role="tab"]').count();
    expect(tabsBefore).toBeGreaterThanOrEqual(2);

    const sessionsBefore = await page.evaluate(() => window.termi.pty.list());
    const newestSession = sessionsBefore.sessions[sessionsBefore.sessions.length - 1];
    expect(newestSession).toBeDefined();

    // Tear out the newest tab to a brand-new Termi window
    const newWindowPromise = electronApp.waitForEvent('window', { timeout: 15_000 });
    const lastTab = page.locator('[role="tab"]').last();
    await lastTab.click({ button: 'right' });
    await page.waitForSelector('[data-testid="tab-context-menu"]');
    await page.click('[data-testid="tab-ctx-tear-out"]');

    const tornOutWin = await newWindowPromise;
    await tornOutWin.waitForSelector('[data-testid="termi-app"][data-initialized="true"]', {
      timeout: 20_000,
    });
    await tornOutWin.waitForSelector(`[data-testid="terminal-pane-${newestSession.sessionId}"]`, {
      timeout: 15_000,
    });

    // Verify exact same live PTY PID is still running (zero restart!)
    const sessionsAfter = await tornOutWin.evaluate(() => window.termi.pty.list());
    const transferred = sessionsAfter.sessions.find((s) => s.sessionId === newestSession.sessionId);
    expect(transferred?.pid).toBe(newestSession.pid);
    expect(transferred?.status).toBe('running');

    // Close secondary window and verify primary window's sessions are untouched
    await tornOutWin.close();
    await page.waitForTimeout(600);
    const primarySessions = await page.evaluate(() => window.termi.pty.list());
    expect(primarySessions.sessions.some((s) => s.sessionId === newestSession.sessionId)).toBe(false);
    expect(primarySessions.sessions.length).toBeGreaterThanOrEqual(1);
  });

  test('M4.3: Restores saved workspace layout & tab title cleanly across application restart', async () => {
    // Wait for debounced workspace-layout.json save
    await page.waitForTimeout(900);
    await electronApp.close();

    const relaunched = await launchApp(userDataDir);
    electronApp = relaunched.app;
    page = relaunched.win;

    await expect(page.locator('[role="tab"]').first()).toContainText('Parity Work');
  });

  test('M7: Binary Uint8Array PTY stream, Dynamic Local Spec Indexing, Sixel & Pre-Warm controls', async () => {
    const sixelB64 = Buffer.from('\x1bPq"1;1;2;2#0;2;0;0;100#0~~\x1b\\M7_SIXEL_OK\n', 'utf8').toString('base64');
    // 1. Verify PTY IPC delivers native binary Uint8Array frames AND handles Sixel cleanly
    const binaryCheck = await page.evaluate(async (payloadB64) => {
      const sessions = (await window.termi.pty.list()).sessions;
      const sid = sessions[0].sessionId;
      return new Promise<{ sawUint8Array: boolean; sawMarker: boolean }>((resolve) => {
        let sawUint8Array = false;
        let out = '';
        const dec = new TextDecoder();
        const timer = setTimeout(() => {
          unsub();
          resolve({ sawUint8Array, sawMarker: out.includes('M7_SIXEL_OK') });
        }, 5000);
        const unsub = window.termi.pty.onData((evt) => {
          if (evt.sessionId !== sid) return;
          if (evt.data instanceof Uint8Array) sawUint8Array = true;
          out += evt.data instanceof Uint8Array ? dec.decode(evt.data, { stream: true }) : evt.data;
          if (out.includes('M7_SIXEL_OK')) {
            clearTimeout(timer);
            unsub();
            resolve({ sawUint8Array, sawMarker: true });
          }
        });
        void window.termi.pty.write(
          sid,
          `node -e "process.stdout.write(Buffer.from('${payloadB64}','base64'))"\r`
        );
      });
    }, sixelB64);
    expect(binaryCheck.sawUint8Array).toBe(true);
    expect(binaryCheck.sawMarker).toBe(true);

    // 1b. Verify live Download/Execution Progress Overlay (OSC 9;4 beam + floating frosted pill)
    const progStartB64 = Buffer.from('\x1b]9;4;1;65\x07', 'utf8').toString('base64');
    const progEndB64 = Buffer.from('\x1b]9;4;0;0\x07', 'utf8').toString('base64');
    await page.evaluate(
      async ({ startB64, endB64 }) => {
        const sessions = (await window.termi.pty.list()).sessions;
        const sid = sessions[0].sessionId;
        void window.termi.pty.write(
          sid,
          `node -e "process.stdout.write(Buffer.from('${startB64}','base64')); setTimeout(() => { process.stdout.write(Buffer.from('${endB64}','base64')); }, 1500)"\r`
        );
      },
      { startB64: progStartB64, endB64: progEndB64 }
    );
    await expect(page.locator('[data-testid="pane-execution-beam"]')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('[data-testid="pane-execution-pct"]')).toContainText('65%', {
      timeout: 5000,
    });
    await page.waitForTimeout(1700);

    // 2. Verify M7 Settings controls (Dynamic CLI indexing, Deep PSReadLine, Sixel, Pre-Warm Tray)
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    await page.click('text=Terminal & Profiles');
    await expect(page.locator('[data-testid="switch-prewarm-tray"]')).toBeVisible();
    await expect(page.locator('[data-testid="switch-sixel-images"]')).toBeVisible();

    await page.locator('[role="dialog"] button', { hasText: 'IntelliSense' }).click();
    await expect(page.locator('[data-testid="switch-deep-psreadline"]')).toBeVisible();
    await page.click('[data-testid="btn-index-local-specs"]');
    await expect(page.locator('[data-testid="dynamic-spec-feedback"]')).toContainText('Indexed', {
      timeout: 15_000,
    });
    await page.keyboard.press('Escape');
  });
});
