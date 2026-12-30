import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return fs.realpathSync.native(dir);
  } catch {
    return path.resolve(dir);
  }
}

function writeSettings(
  userDataDir: string,
  terminalOverrides: Record<string, unknown>,
  topOverrides: Record<string, unknown> = {}
): void {
  fs.mkdirSync(userDataDir, { recursive: true });
  const base = {
    schemaVersion: 2,
    locale: 'en',
    ...topOverrides,
    terminal: {
      durableSessions: true,
      keepSessionsAliveOnQuit: false,
      keepSessionsPrompted: true,
      ...terminalOverrides,
    },
  };
  fs.writeFileSync(path.join(userDataDir, 'settings.json'), JSON.stringify(base, null, 2), 'utf8');
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (process.platform === 'win32') {
    try {
      const out = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p) { 'ALIVE' }`,
        ],
        { encoding: 'utf8', windowsHide: true, timeout: 6000 }
      ).trim();
      return out === 'ALIVE';
    } catch {
      return false;
    }
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function getAlivePids(pids: number[]): number[] {
  const unique = [...new Set(pids.filter((p) => Number.isInteger(p) && p > 0))];
  if (unique.length === 0) return [];
  if (process.platform === 'win32') {
    try {
      const raw = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `$ids = @(${unique.join(',')}); $alive = Get-Process -Id $ids -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id; if ($alive) { $alive -join ',' }`,
        ],
        { encoding: 'utf8', windowsHide: true, timeout: 6000 }
      ).trim();
      if (!raw) return [];
      return raw
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
    } catch {
      return [];
    }
  }
  return unique.filter(isPidAlive);
}

async function waitForPidsExit(pids: number[], timeoutMs = 8000): Promise<number[]> {
  const deadline = Date.now() + timeoutMs;
  let alive = getAlivePids(pids);
  while (alive.length > 0 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 300));
    alive = getAlivePids(alive);
  }
  return alive;
}

function forceKillPid(pid: number, tree = true): void {
  if (!Number.isInteger(pid) || pid <= 0) return;
  try {
    if (process.platform === 'win32') {
      execFileSync(
        'taskkill.exe',
        tree ? ['/PID', String(pid), '/T', '/F'] : ['/PID', String(pid), '/F'],
        { windowsHide: true, stdio: 'ignore', timeout: 6000 }
      );
    } else {
      process.kill(pid, 'SIGKILL');
    }
  } catch {}
}

function safeRmDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  } catch {
    // Non-fatal Windows temp lock
  }
}

async function closeAppSafely(app: ElectronApplication | undefined): Promise<void> {
  if (!app) return;
  const pid = app.process()?.pid ?? 0;
  try {
    await Promise.race([
      app.close(),
      new Promise<void>((_resolve, reject) =>
        setTimeout(() => reject(new Error('app.close timeout')), 8000)
      ),
    ]);
  } catch {
    if (pid > 0) forceKillPid(pid, true);
  }
}

function decodeReplay(replayBase64?: string): string {
  if (!replayBase64) return '';
  return Buffer.from(replayBase64, 'base64').toString('utf8');
}

function readHostMetaPid(userDataDir: string): number | null {
  const dir = path.join(userDataDir, 'pty-host');
  if (!fs.existsSync(dir)) return null;
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.meta.json')) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as { hostPid?: number };
      if (meta.hostPid && meta.hostPid > 0) return meta.hostPid;
    } catch {}
  }
  return null;
}

async function launchTermi(userDataDir: string): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: [appRoot],
    env: { ...process.env, TERMI_USER_DATA_DIR: userDataDir },
  });
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid="termi-app"][data-initialized="true"]', {
    timeout: 40_000,
  });
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          const res = await window.termi.pty.list();
          return res.sessions.some((s) => s.status === 'running');
        }),
      { timeout: 20_000 }
    )
    .toBe(true);
  await page.waitForTimeout(800);
  return { app, page };
}

async function runAndWaitMarker(page: Page, sessionId: string, cmd: string, marker: string): Promise<string> {
  return page.evaluate(
    async ({ sid, command, token }) => {
      return new Promise<string>((resolve, reject) => {
        let buf = '';
        const dec = new TextDecoder('utf-8', { fatal: false });
        const timer = setTimeout(() => {
          unsub();
          reject(new Error(`Timed out waiting for marker "${token}". Tail: ${buf.slice(-240)}`));
        }, 15_000);
        const unsub = window.termi.pty.onData((evt) => {
          if (evt.sessionId !== sid) return;
          buf += evt.data instanceof Uint8Array ? dec.decode(evt.data, { stream: true }) : String(evt.data);
          if (buf.includes(token)) {
            clearTimeout(timer);
            unsub();
            resolve(buf);
          }
        });
        void window.termi.pty.write(sid, `${command}\r`);
      });
    },
    { sid: sessionId, command: cmd, token: marker }
  );
}

test.describe('Prompt 8 — Out-of-process Windows PTY Host persistence & lifecycle E2E', () => {
  test.skip(process.platform !== 'win32', 'Windows ConPTY out-of-process PTY Host test suite');

  test('survives renderer crash and reattaches same shell PID, env var & replay', async () => {
    const userDataDir = makeTempDir('termi-pty-crash-rend-');
    writeSettings(userDataDir, { keepSessionsAliveOnQuit: false, keepSessionsPrompted: true });

    let app: ElectronApplication | undefined;
    let hostPid = 0;
    try {
      const launched = await launchTermi(userDataDir);
      app = launched.app;
      const page = launched.page;

      const hostStatus = await page.evaluate(() => window.termi.pty.getHostStatus());
      expect(hostStatus.mode).toBe('external-host');
      expect(hostStatus.hostPid).toBeGreaterThan(0);
      hostPid = hostStatus.hostPid!;

      const initSessions = (await page.evaluate(() => window.termi.pty.list())).sessions;
      const orig = initSessions[0];
      expect(orig.pid).toBeGreaterThan(0);

      // Set env marker inside shell
      await runAndWaitMarker(
        page,
        orig.sessionId,
        `$env:TERMI_REND_TEST='ALIVE_REND_42'; Write-Output ('SET_' + $env:TERMI_REND_TEST)`,
        'SET_ALIVE_REND_42'
      );

      // Forcefully crash renderer process and wait for fresh reloaded renderer in Main process
      await app.evaluate(async ({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        if (!win) throw new Error('Main BrowserWindow missing');
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Reload after crash timed out')), 25_000);
          win.webContents.once('render-process-gone', () => {
            win.webContents.once('did-finish-load', () => {
              clearTimeout(timer);
              resolve();
            });
            setTimeout(() => {
              if (!win.isDestroyed()) win.webContents.reload();
            }, 200);
          });
          win.webContents.forcefullyCrashRenderer();
        });
      });

      // Wait for reloaded renderer to finish initializing & reattaching via Main webContents
      const recoveredResult = await app.evaluate(async ({ BrowserWindow }, origInfo) => {
        const win = BrowserWindow.getAllWindows()[0];
        if (!win) throw new Error('Main BrowserWindow missing after reload');
        const deadline = Date.now() + 25_000;
        let ready = false;
        while (Date.now() < deadline) {
          ready = Boolean(
            await win.webContents.executeJavaScript(
              `Boolean(document.querySelector('[data-testid="termi-app"][data-initialized="true"]'))`
            )
          );
          if (ready) break;
          await new Promise((r) => setTimeout(r, 200));
        }
        if (!ready) throw new Error('Reloaded Termi UI did not initialize');
        await new Promise((r) => setTimeout(r, 800));

        const listRes = (await win.webContents.executeJavaScript(
          `window.termi.pty.list()`
        )) as { sessions: Array<{ sessionId: string; pid: number }> };
        const reattachRes = (await win.webContents.executeJavaScript(
          `window.termi.pty.reattach(${JSON.stringify(origInfo.sessionId)}, { fromSeq: 0 })`
        )) as { ok: boolean; replayBase64?: string };
        const liveCheck = (await win.webContents.executeJavaScript(
          `(async () => new Promise((resolve, reject) => {
            let buf = '';
            const dec = new TextDecoder('utf-8', { fatal: false });
            const timer = setTimeout(() => { unsub(); reject(new Error('Live check timeout: ' + buf.slice(-200))); }, 15000);
            const unsub = window.termi.pty.onData((evt) => {
              if (evt.sessionId !== ${JSON.stringify(origInfo.sessionId)}) return;
              buf += evt.data instanceof Uint8Array ? dec.decode(evt.data, { stream: true }) : String(evt.data);
              if (buf.includes('CHECK_ALIVE_REND_42')) { clearTimeout(timer); unsub(); resolve(true); }
            });
            void window.termi.pty.write(${JSON.stringify(origInfo.sessionId)}, "Write-Output ('CHECK_' + $env:TERMI_REND_TEST)\\r");
          }))()`
        )) as boolean;
        return { listRes, reattachRes, liveCheck };
      }, { sessionId: orig.sessionId, pid: orig.pid });

      expect(
        recoveredResult.listRes.sessions.some(
          (s) => s.sessionId === orig.sessionId && s.pid === orig.pid
        )
      ).toBe(true);
      expect(recoveredResult.reattachRes.ok).toBe(true);
      expect(decodeReplay(recoveredResult.reattachRes.replayBase64)).toContain('SET_ALIVE_REND_42');
      expect(recoveredResult.liveCheck).toBe(true);
    } finally {
      await closeAppSafely(app);
      if (hostPid > 0 && isPidAlive(hostPid)) forceKillPid(hostPid, true);
      safeRmDir(userDataDir);
    }
  });

  test('survives kill Electron Main, relaunches, reattaches exact shell PID, preserves Vietnamese UTF-8/ANSI & blocks OSC 52 replay overwrite', async () => {
    const userDataDir = makeTempDir('termi-pty-kill-main-');
    writeSettings(userDataDir, { keepSessionsAliveOnQuit: false, keepSessionsPrompted: true });

    let app1: ElectronApplication | undefined;
    let app2: ElectronApplication | undefined;
    let hostPid = 0;
    let shellPid = 0;
    try {
      // Pre-initialize profile once so Chromium flushes Local State (DPAPI-wrapped OSCrypt key),
      // matching every real user profile after first launch.
      const warmup = await launchTermi(userDataDir);
      await closeAppSafely(warmup.app);
      await new Promise((r) => setTimeout(r, 400));

      const l1 = await launchTermi(userDataDir);
      app1 = l1.app;
      const p1 = l1.page;

      const mainPid1 = app1.process()?.pid ?? 0;
      expect(mainPid1).toBeGreaterThan(0);

      const hostStatus1 = await p1.evaluate(() => window.termi.pty.getHostStatus());
      expect(hostStatus1.mode).toBe('external-host');
      expect(hostStatus1.hostPid).toBeGreaterThan(0);
      expect(hostStatus1.persistentRestartEnabled).toBe(true);
      hostPid = hostStatus1.hostPid!;

      const sess1 = (await p1.evaluate(() => window.termi.pty.list())).sessions[0];
      shellPid = sess1.pid;
      expect(shellPid).toBeGreaterThan(0);

      // Set env marker, emit Vietnamese UTF-8 + ANSI color, AND emit a dynamically encoded OSC 52 write
      // (dynamic base64 ensures the literal `UE9JU09OX09TQzUy` never appears in the echoed command line!)
      await runAndWaitMarker(
        p1,
        sess1.sessionId,
        `$env:TERMI_MAIN_TEST='SURVIVED_MAIN_99'; $b64=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes('POISON_OSC52')); [Console]::OutputEncoding=[Text.Encoding]::UTF8; Write-Output ("$([char]27)[32mXin chào Tiếng Việt$([char]27)[0m $([char]27)]52;c;$b64$([char]7) " + $env:TERMI_MAIN_TEST)`,
        'SURVIVED_MAIN_99'
      );

      // Wait for any async live OSC 52 IPC from app1 to settle, THEN write sentinel & verify before kill
      await p1.waitForTimeout(350);
      const sentinelClip = 'TERMI_CLIP_SENTINEL_SAFE';
      await app1.evaluate(({ clipboard }, txt) => clipboard.writeText(txt), sentinelClip);
      expect(await app1.evaluate(({ clipboard }) => clipboard.readText())).toBe(sentinelClip);

      // Force-kill Electron Main process tree (/T /F, simulating Task Manager "End Task").
      // Because termi-pty-host.exe uses --daemonize + CREATE_BREAKAWAY_FROM_JOB,
      // neither the host nor its ConPTY/shell children are in Electron's process tree!
      forceKillPid(mainPid1, true);
      app1 = undefined;
      await new Promise((r) => setTimeout(r, 1200));

      // Verify PTY Host AND shell PID survived Main crash
      expect(isPidAlive(hostPid), 'termi-pty-host.exe must survive Electron Main kill').toBe(true);
      expect(isPidAlive(shellPid), 'Shell PID must survive Electron Main kill').toBe(true);

      // Relaunch Termi on same userDataDir
      const l2 = await launchTermi(userDataDir);
      app2 = l2.app;
      const p2 = l2.page;

      const hostStatus2 = await p2.evaluate(() => window.termi.pty.getHostStatus());
      expect(hostStatus2.mode).toBe('external-host');
      expect(hostStatus2.hostPid).toBe(hostPid);
      expect(hostStatus2.recoveredSessionCount).toBeGreaterThanOrEqual(1);

      const sessions2 = (await p2.evaluate(() => window.termi.pty.list())).sessions;
      const recovered = sessions2.find((s) => s.pid === shellPid);
      expect(recovered, `Expected shell PID ${shellPid} to be reattached`).toBeTruthy();

      const reattach = await p2.evaluate(
        (sid) => window.termi.pty.reattach(sid, { fromSeq: 0 }),
        recovered!.sessionId
      );
      expect(reattach.ok).toBe(true);
      const replayText = decodeReplay(reattach.replayBase64);
      expect(replayText).toContain('Xin chào Tiếng Việt');
      expect(replayText).toContain('SURVIVED_MAIN_99');
      // OSC 52 payload MUST have been stripped on replay!
      expect(replayText).not.toContain('UE9JU09OX09TQzUy');
      expect(replayText).not.toMatch(/\x1b\]52;/);

      // Clipboard sentinel MUST remain untouched after reattach replay
      const clipAfter = await app2.evaluate(({ clipboard }) => clipboard.readText());
      expect(clipAfter).toBe(sentinelClip);

      // Verify the recovered shell is actually live and keeps its environment variable
      await runAndWaitMarker(
        p2,
        recovered!.sessionId,
        `Write-Output ('RECHK_' + $env:TERMI_MAIN_TEST)`,
        'RECHK_SURVIVED_MAIN_99'
      );

      // Clean quit MUST tear down host + shell cleanly
      await closeAppSafely(app2);
      app2 = undefined;
      const leaked = await waitForPidsExit([hostPid, shellPid], 6000);
      expect(leaked).toEqual([]);
    } finally {
      await closeAppSafely(app2);
      await closeAppSafely(app1);
      if (hostPid > 0 && isPidAlive(hostPid)) forceKillPid(hostPid, true);
      if (shellPid > 0 && isPidAlive(shellPid)) forceKillPid(shellPid, true);
      safeRmDir(userDataDir);
    }
  });

  test('recovers cleanly when termi-pty-host.exe is killed externally (stays responsive, shows banner, new tab spawns fresh host)', async () => {
    const userDataDir = makeTempDir('termi-pty-kill-host-');
    writeSettings(userDataDir, { keepSessionsAliveOnQuit: false, keepSessionsPrompted: true });

    let app: ElectronApplication | undefined;
    let hostPid1 = 0;
    let hostPid2 = 0;
    try {
      const launched = await launchTermi(userDataDir);
      app = launched.app;
      const page = launched.page;

      const s1 = await page.evaluate(() => window.termi.pty.getHostStatus());
      expect(s1.mode).toBe('external-host');
      hostPid1 = s1.hostPid!;

      const initSess = (await page.evaluate(() => window.termi.pty.list())).sessions[0];
      await runAndWaitMarker(page, initSess.sessionId, `Write-Output 'BEFORE_HOST_KILL'`, 'BEFORE_HOST_KILL');

      // Kill the PTY Host abruptly
      forceKillPid(hostPid1, true);
      await expect
        .poll(
          async () =>
            page.evaluate(async () => {
              const st = await window.termi.pty.getHostStatus();
              return (
                st.state === 'crashed' ||
                st.state === 'reconnecting' ||
                !st.pipeConnected
              );
            }),
          { timeout: 8000 }
        )
        .toBe(true);

      // App UI must remain responsive and display disconnected banner
      const toast = page.locator('[data-testid="status-toast"]');
      await expect(toast).toBeVisible({ timeout: 8000 });
      await expect(toast).toContainText(/PTY Host|ngắt kết nối/i);

      // Old terminal text stays readable inside xterm DOM
      const termText = await page.locator('.xterm').first().textContent();
      expect(termText ?? '').toBeTruthy();

      // Creating a new tab spawns a fresh PTY Host cleanly
      await page.click('[data-testid="btn-new-tab"]');
      await expect
        .poll(
          async () =>
            page.evaluate(async (oldPid) => {
              const st = await window.termi.pty.getHostStatus();
              const list = await window.termi.pty.list();
              return Boolean(
                st.pipeConnected &&
                  st.hostPid !== null &&
                  st.hostPid !== oldPid &&
                  list.sessions.some((s) => s.status === 'running')
              );
            }, hostPid1),
          { timeout: 15_000 }
        )
        .toBe(true);

      const s2 = await page.evaluate(() => window.termi.pty.getHostStatus());
      hostPid2 = s2.hostPid!;
      expect(hostPid2).toBeGreaterThan(0);
      expect(hostPid2).not.toBe(hostPid1);
    } finally {
      await closeAppSafely(app);
      for (const pid of [hostPid1, hostPid2]) {
        if (pid > 0 && isPidAlive(pid)) forceKillPid(pid, true);
      }
      safeRmDir(userDataDir);
    }
  });

  test('clean quit with keepSessionsAliveOnQuit=false leaves 0 orphaned PIDs and deletes meta/tok files', async () => {
    const userDataDir = makeTempDir('termi-pty-clean-quit-');
    writeSettings(userDataDir, { keepSessionsAliveOnQuit: false, keepSessionsPrompted: true });

    let app: ElectronApplication | undefined;
    let trackedPids: number[] = [];
    try {
      const launched = await launchTermi(userDataDir);
      app = launched.app;
      const page = launched.page;

      const diag = await page.evaluate(() => window.termi.diagnostics.getMetrics());
      const hostStatus = await page.evaluate(() => window.termi.pty.getHostStatus());
      expect(hostStatus.mode).toBe('external-host');
      trackedPids = [hostStatus.hostPid!, ...diag.pty.ownedPids].filter((p) => p > 0);
      expect(trackedPids.length).toBeGreaterThanOrEqual(2);

      await closeAppSafely(app);
      app = undefined;

      const leaked = await waitForPidsExit(trackedPids, 6000);
      expect(leaked).toEqual([]);

      const hostDir = path.join(userDataDir, 'pty-host');
      if (fs.existsSync(hostDir)) {
        const leftover = fs
          .readdirSync(hostDir)
          .filter((f) => f.endsWith('.meta.json') || f.endsWith('.tok'));
        expect(leftover).toEqual([]);
      }
    } finally {
      await closeAppSafely(app);
      for (const pid of trackedPids) {
        if (isPidAlive(pid)) forceKillPid(pid, true);
      }
      safeRmDir(userDataDir);
    }
  });

  test('background mode honors backgroundHostIdleTtlMs from settings.json and self-exits cleanly', async () => {
    const userDataDir = makeTempDir('termi-pty-bg-ttl-');
    writeSettings(userDataDir, {
      keepSessionsAliveOnQuit: true,
      keepSessionsPrompted: true,
      backgroundHostIdleTtlMs: 3000,
    });

    let app: ElectronApplication | undefined;
    let hostPid = 0;
    let shellPid = 0;
    try {
      const launched = await launchTermi(userDataDir);
      app = launched.app;
      const page = launched.page;

      const hostStatus = await page.evaluate(() => window.termi.pty.getHostStatus());
      expect(hostStatus.mode).toBe('external-host');
      hostPid = hostStatus.hostPid!;
      shellPid = (await page.evaluate(() => window.termi.pty.list())).sessions[0].pid;

      await closeAppSafely(app);
      app = undefined;

      // Immediately after close, detached host should stay alive briefly
      await new Promise((r) => setTimeout(r, 700));
      expect(isPidAlive(hostPid), 'Host should initially remain alive in background mode').toBe(true);

      // After idle TTL (3000ms + margin), host and shell must auto-exit with 0 orphans
      const leaked = await waitForPidsExit([hostPid, shellPid], 8000);
      expect(leaked).toEqual([]);
    } finally {
      await closeAppSafely(app);
      for (const pid of [hostPid, shellPid]) {
        if (pid > 0 && isPidAlive(pid)) forceKillPid(pid, true);
      }
      safeRmDir(userDataDir);
    }
  });

  test('displays bilingual first-time quit confirmation dialog (en & vi) and persists choice', async () => {
    const userDataDir = makeTempDir('termi-pty-quit-dialog-');
    writeSettings(
      userDataDir,
      { keepSessionsAliveOnQuit: false, keepSessionsPrompted: false },
      { locale: 'vi' }
    );

    let app: ElectronApplication | undefined;
    let hostPid = 0;
    try {
      const launched = await launchTermi(userDataDir);
      app = launched.app;
      const page = launched.page;
      hostPid = readHostMetaPid(userDataDir) ?? 0;

      // Trigger window close while keepSessionsPrompted=false -> QuitConfirmModal opens
      await page.evaluate(() => window.termi.window.close());
      const modal = page.locator('[data-testid="quit-confirm-modal"]');
      await expect(modal).toBeVisible({ timeout: 5000 });

      const viText = (await modal.textContent()) ?? '';
      expect(viText).toContain('Giữ phiên chạy nền');
      expect(viText).toContain('Thoát & đóng toàn bộ phiên');
      expect(viText).not.toMatch(/Keep sessions running|Quit & close all sessions|Remember my choice/i);

      // Cancel keeps app alive
      await page.click('[data-testid="btn-quit-cancel"]');
      await expect(modal).toBeHidden();

      // Switch to EN and re-verify dialog text
      await page.click('[data-testid="btn-settings"]');
      await page.waitForSelector('[data-testid="settings-modal"]');
      await page.selectOption('[data-testid="select-locale"]', 'en');
      await page.waitForTimeout(200);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);

      await page.evaluate(() => window.termi.window.close());
      await expect(modal).toBeVisible({ timeout: 5000 });
      const enText = (await modal.textContent()) ?? '';
      expect(enText).toContain('Keep sessions running');
      expect(enText).toContain('Quit & close all sessions');

      // Check Remember & click Close all -> persists terminal.keepSessionsPrompted=true and quits cleanly
      await page.check('[data-testid="checkbox-quit-remember"]');
      await page.click('[data-testid="btn-quit-close-all"]');
      await new Promise((r) => setTimeout(r, 1500));

      const saved = JSON.parse(fs.readFileSync(path.join(userDataDir, 'settings.json'), 'utf8')) as {
        terminal?: {
          keepSessionsPrompted?: boolean;
          keepSessionsAliveOnQuit?: boolean;
        };
      };
      expect(saved.terminal?.keepSessionsPrompted).toBe(true);
      expect(saved.terminal?.keepSessionsAliveOnQuit).toBe(false);

      if (hostPid > 0) {
        expect(await waitForPidsExit([hostPid], 5000)).toEqual([]);
      }
      app = undefined;
    } finally {
      await closeAppSafely(app);
      if (hostPid > 0 && isPidAlive(hostPid)) forceKillPid(hostPid, true);
      safeRmDir(userDataDir);
    }
  });
});
