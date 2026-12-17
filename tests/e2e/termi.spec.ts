import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');
const screenshotsDir = path.resolve(process.cwd(), 'reports', 'screenshots');

function createIsolatedUserDataDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-e2e-'));
  return dir;
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForPtyOutput(
  page: Page,
  sessionId: string,
  command: string,
  expectedSubstring: string,
  timeoutMs = 15_000
): Promise<string> {
  return page.evaluate(
    async ({ sid, cmd, expected, timeout }) => {
      return new Promise<string>((resolve, reject) => {
        let collected = '';
        const dec = new TextDecoder();
        const timer = setTimeout(() => {
          unsub();
          reject(new Error(`Timed out waiting for "${expected}". Collected tail: ${collected.slice(-300)}`));
        }, timeout);

        const unsub = window.termi.pty.onData((evt) => {
          if (evt.sessionId !== sid) return;
          collected += evt.data instanceof Uint8Array ? dec.decode(evt.data, { stream: true }) : evt.data;
          if (collected.includes(expected)) {
            clearTimeout(timer);
            unsub();
            resolve(collected);
          }
        });

        void window.termi.pty.write(sid, cmd);
      });
    },
    { sid: sessionId, cmd: command, expected: expectedSubstring, timeout: timeoutMs }
  );
}

test.describe('Termi Phase 1 End-to-End Acceptance Suite', () => {
  let electronApp: ElectronApplication;
  let page: Page;
  let userDataDir: string;
  let spawnedPids: number[] = [];

  test.beforeAll(async () => {
    fs.mkdirSync(screenshotsDir, { recursive: true });
    userDataDir = createIsolatedUserDataDir();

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
    // Allow shell prompt & xterm canvas to initialize cleanly
    await page.waitForTimeout(1400);
  });

  test.afterAll(async () => {
    if (electronApp) {
      await electronApp.close();
    }
    // Verify Termi-owned PTY processes are cleaned up after exit
    await new Promise((r) => setTimeout(r, 900));
    const stillAlive = spawnedPids.filter((pid) => pid > 0 && isPidAlive(pid));
    expect(stillAlive, `Leaked Termi-owned PTY PIDs: ${stillAlive.join(', ')}`).toEqual([]);

    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // Ignore temp cleanup contention on Windows
    }
  });

  test('verifies Electron security hardening and default-terminal policy', async () => {
    const security = await page.evaluate(async () => {
      const hasTermi = typeof window.termi === 'object' && window.termi !== null;
      const hasRequire = typeof (window as unknown as Record<string, unknown>).require !== 'undefined';
      const hasProcess = typeof (window as unknown as Record<string, unknown>).process !== 'undefined';
      const status = await window.termi.security.getStatus();
      const blockedUrl = await window.termi.app.openExternal('javascript:alert(1)');
      const blockedFile = await window.termi.app.openExternal('file:///C:/Windows/win.ini');
      return { hasTermi, hasRequire, hasProcess, status, blockedUrl, blockedFile };
    });

    expect(security.hasTermi).toBe(true);
    expect(security.hasRequire).toBe(false);
    expect(security.hasProcess).toBe(false);
    expect(security.status.contextIsolationEnabled).toBe(true);
    expect(security.status.sandboxEnabled).toBe(true);
    expect(security.status.nodeIntegrationDisabled).toBe(true);
    expect(security.status.telemetryEnabled).toBe(false);
    expect(security.status.defaultTerminalPolicy.autoRegistrationEnabled).toBe(false);
    expect(security.status.defaultTerminalPolicy.phase1RegistrationImplemented).toBe(false);
    expect(security.blockedUrl.ok).toBe(false);
    expect(security.blockedFile.ok).toBe(false);
  });

  test('executes real shell I/O, Unicode & Vietnamese text, and interactive CLI commands', async () => {
    const sessions = await page.evaluate(async () => (await window.termi.pty.list()).sessions);
    expect(sessions.length).toBeGreaterThanOrEqual(1);
    const primary = sessions[0];
    spawnedPids.push(primary.pid);

    // 1. Standard command execution
    const out1 = await waitForPtyOutput(
      page,
      primary.sessionId,
      'echo "TERMI_PHASE1_VERIFIED"\r',
      'TERMI_PHASE1_VERIFIED'
    );
    expect(out1).toContain('TERMI_PHASE1_VERIFIED');

    // 2. Unicode + Vietnamese UTF-8 round-trip
    const viPhrase = 'Xin chào Termi — Tiếng Việt UTF-8 ✓';
    const outVi = await waitForPtyOutput(
      page,
      primary.sessionId,
      `echo "${viPhrase}"\r`,
      'Tiếng Việt UTF-8'
    );
    expect(outVi).toContain('Xin chào Termi');

    // 3. Interactive CLI & alternate-screen compatibility probe (git + ANSI alt-screen enter/exit)
    const outGit = await waitForPtyOutput(page, primary.sessionId, 'git --version\r', 'git version');
    expect(outGit).toContain('git version');

    const altProbeCmd =
      'node -e "process.stdout.write(\'\\x1b[?1049hTERMI_ALT_SCREEN\\x1b[?1049lTERMI_ALT_DONE\\n\')"\r';
    const outAlt = await waitForPtyOutput(page, primary.sessionId, altProbeCmd, 'TERMI_ALT_DONE');
    expect(outAlt).toContain('TERMI_ALT_DONE');

    await page.waitForTimeout(450);
    await page.screenshot({
      path: path.join(screenshotsDir, '01-graphite-glass-workspace.png'),
    });
  });

  test('supports multiple independent PTY sessions, tabs, vertical & horizontal split panes, and resize', async () => {
    // Capture initial session PID
    const initialSessions = await page.evaluate(async () => (await window.termi.pty.list()).sessions);
    const initialSessionId = initialSessions[0].sessionId;
    const initialPid = initialSessions[0].pid;

    // Split vertical
    await page.click('[data-testid="btn-split-vertical"]');
    await page.waitForSelector('[data-testid="split-vertical"]', { timeout: 10_000 });
    await page.waitForTimeout(900);

    // Split horizontal on the newly focused pane
    await page.click('[data-testid="btn-split-horizontal"]');
    await page.waitForSelector('[data-testid="split-horizontal"]', { timeout: 10_000 });
    await page.waitForTimeout(900);

    const afterSplitSessions = await page.evaluate(async () => (await window.termi.pty.list()).sessions);
    expect(afterSplitSessions.length).toBeGreaterThanOrEqual(3);
    const uniquePids = new Set(afterSplitSessions.map((s) => s.pid));
    expect(uniquePids.size).toBe(afterSplitSessions.length);
    for (const s of afterSplitSessions) spawnedPids.push(s.pid);

    // Verify original session is untouched with identical PID
    expect(afterSplitSessions.find((s) => s.sessionId === initialSessionId)?.pid).toBe(initialPid);

    // Run a command in the second split pane to show live multi-session output
    const secondSess = afterSplitSessions.find((s) => s.sessionId !== initialSessionId)!;
    await waitForPtyOutput(
      page,
      secondSess.sessionId,
      'echo "Split Pane 2 — Independent PTY PID $PID"\r',
      'Split Pane 2'
    );

    // Resize window via real Electron BrowserWindow API (preserves native OS HiDPI scale)
    await electronApp.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win) win.setContentSize(1360, 840);
    });
    await page.waitForTimeout(450);

    await page.screenshot({
      path: path.join(screenshotsDir, '02-split-panes.png'),
    });

    // Open a new tab and verify tab count increases
    await page.click('[data-testid="btn-new-tab"]');
    await page.waitForTimeout(700);
    const tabCount = await page.locator('[role="tab"]').count();
    expect(tabCount).toBeGreaterThanOrEqual(2);

    const afterTabSessions = await page.evaluate(async () => (await window.termi.pty.list()).sessions);
    for (const s of afterTabSessions) spawnedPids.push(s.pid);
    expect(afterTabSessions.length).toBeGreaterThanOrEqual(4);

    // Switch back to Tab 1
    await page.locator('[role="tab"]').first().click();
    await page.waitForTimeout(350);
  });

  test('switches themes, renderer fallback, command palette, settings, Focus Mode, and Reduced Motion without interrupting PTYs', async () => {
    const beforeSessions = await page.evaluate(async () => (await window.termi.pty.list()).sessions);
    const beforePidMap = new Map(beforeSessions.map((s) => [s.sessionId, s.pid]));

    // 1. Open Command Palette & capture screenshot
    await page.click('[data-testid="btn-command-palette"]');
    await page.waitForSelector('[data-testid="command-palette"]');
    await page.waitForTimeout(200);
    await page.screenshot({
      path: path.join(screenshotsDir, '03-command-palette.png'),
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);

    // 2. Open Settings Modal & switch to Porcelain Light theme
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    await page.waitForTimeout(250);
    await page.screenshot({
      path: path.join(screenshotsDir, '04-settings-themes.png'),
    });

    await page.click('[data-testid="theme-card-porcelain-light"]');
    await page.waitForTimeout(300);
    const appearance = await page.evaluate(() => document.documentElement.dataset.appearance);
    expect(appearance).toBe('light');

    // Toggle Reduced Motion on
    await page.click('[data-testid="switch-reduced-motion"]');
    await page.waitForTimeout(150);
    const reduced = await page.evaluate(() => document.documentElement.dataset.reducedMotion);
    expect(reduced).toBe('true');

    // Test DOM renderer fallback explicitly
    await page.click('text=Terminal & Profiles');
    await page.selectOption('[data-testid="select-renderer"]', 'dom');
    await page.waitForTimeout(350);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);

    const rendererText = await page.locator('[data-testid="status-renderer"]').textContent();
    expect(rendererText).toContain('DOM');

    // Capture Porcelain Light screenshot
    await page.screenshot({
      path: path.join(screenshotsDir, '05-porcelain-light.png'),
    });

    // Verify ZERO PTYs were recreated during theme + reduced-motion + renderer fallback switches
    const afterSessions = await page.evaluate(async () => (await window.termi.pty.list()).sessions);
    expect(afterSessions.length).toBe(beforeSessions.length);
    for (const s of afterSessions) {
      expect(beforePidMap.get(s.sessionId)).toBe(s.pid);
    }

    // Switch back to Auto WebGL2 & Graphite Glass, then test Focus Mode
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    await page.click('text=Terminal & Profiles');
    await page.selectOption('[data-testid="select-renderer"]', 'auto');
    await page.click('text=Appearance & Themes');
    await page.click('[data-testid="theme-card-graphite-glass"]');
    await page.click('[data-testid="switch-reduced-motion"]');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);

    await page.click('[data-testid="btn-focus-mode"]');
    await page.waitForSelector('[data-testid="btn-exit-focus-mode"]');
    await page.waitForTimeout(250);
    await page.screenshot({
      path: path.join(screenshotsDir, '06-focus-mode.png'),
    });

    await page.click('[data-testid="btn-exit-focus-mode"]');
    await page.waitForSelector('[data-testid="titlebar"]');
  });

  test('verifies Windows default terminal registry & Windows Terminal remain untouched', async () => {
    if (process.platform !== 'win32') return;
    const regOut = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        "$p = Get-ItemProperty 'HKCU:\\Console\\%%Startup' -ErrorAction SilentlyContinue; if ($p) { Write-Output ($p.DelegationConsole + '|' + $p.DelegationTerminal) } else { Write-Output 'UNSET' }",
      ],
      { encoding: 'utf8' }
    ).trim();
    // Must match pre-existing system state ({0000...}|{0000...} or UNSET), never Termi
    expect(regOut).not.toMatch(/termi/i);
  });
});
