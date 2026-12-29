import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, _electron as electron, type ElectronApplication } from '@playwright/test';

const appRoot = fs.realpathSync.native(path.resolve(process.cwd(), 'apps', 'desktop'));
const canonicalTmpRoot = fs.realpathSync.native(os.tmpdir());

function makeTempDir(prefix: string): string {
  return fs.realpathSync.native(fs.mkdtempSync(path.join(canonicalTmpRoot, prefix)));
}

function copyDirRecursive(src: string, dst: string): void {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

test.describe('Termi P8 — Corrupted settings.json & Quarantined ghostty-vt.wasm Resilience E2E', () => {
  test('recovers cleanly from broken JSON settings.json with backup and toast banner', async () => {
    const userDataDir = makeTempDir('termi-p8-corrupt-json-');
    const settingsPath = path.join(userDataDir, 'settings.json');
    const brokenRaw = '{ "locale": "vi", BROKEN_SYNTAX';
    fs.writeFileSync(settingsPath, brokenRaw, 'utf8');

    let electronApp: ElectronApplication | undefined;
    const pageErrors: string[] = [];
    try {
      electronApp = await electron.launch({
        args: [appRoot],
        env: { ...process.env, TERMI_USER_DATA_DIR: userDataDir },
      });
      const page = await electronApp.firstWindow();
      page.on('pageerror', (err) => pageErrors.push(err.message));
      await page.waitForSelector('[data-testid="termi-app"][data-initialized="true"]', {
        timeout: 40_000,
      });

      const toast = page.locator('[data-testid="status-toast"]');
      await expect(toast).toBeVisible({ timeout: 15_000 });
      await expect(toast).toContainText(/settings\.json/i);

      const backups = fs.readdirSync(userDataDir).filter((f) => f.startsWith('settings.json.corrupt-'));
      expect(backups.length).toBeGreaterThanOrEqual(1);
      expect(fs.readFileSync(path.join(userDataDir, backups[0]), 'utf8')).toBe(brokenRaw);

      const repaired = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      expect(repaired.schemaVersion).toBe(2);
      expect(pageErrors).toEqual([]);
    } finally {
      if (electronApp) await electronApp.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });

  test('recovers cleanly from invalid schema settings.json in Vietnamese locale', async () => {
    const userDataDir = makeTempDir('termi-p8-corrupt-schema-');
    const settingsPath = path.join(userDataDir, 'settings.json');
    const invalidRaw = JSON.stringify({
      schemaVersion: 2,
      locale: 'vi',
      terminal: 'not-an-object',
    });
    fs.writeFileSync(settingsPath, invalidRaw, 'utf8');

    let electronApp: ElectronApplication | undefined;
    const pageErrors: string[] = [];
    try {
      electronApp = await electron.launch({
        args: [appRoot],
        env: { ...process.env, TERMI_USER_DATA_DIR: userDataDir },
      });
      const page = await electronApp.firstWindow();
      page.on('pageerror', (err) => pageErrors.push(err.message));
      await page.waitForSelector('[data-testid="termi-app"][data-initialized="true"]', {
        timeout: 40_000,
      });

      const toast = page.locator('[data-testid="status-toast"]');
      await expect(toast).toBeVisible({ timeout: 15_000 });
      await expect(toast).toContainText('Cấu trúc settings.json không hợp lệ');

      const backups = fs.readdirSync(userDataDir).filter((f) => f.startsWith('settings.json.corrupt-'));
      expect(backups.length).toBeGreaterThanOrEqual(1);
      expect(fs.readFileSync(path.join(userDataDir, backups[0]), 'utf8')).toBe(invalidRaw);
      expect(pageErrors).toEqual([]);
    } finally {
      if (electronApp) await electronApp.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });

  test('falls back safely to WebGL2 with banner when ghostty-vt.wasm is quarantined on a temp app copy', async () => {
    const tempAppDir = makeTempDir('termi-p8-wasm-quarantine-');
    const userDataDir = makeTempDir('termi-p8-wasm-ud-');
    const junctionPath = path.join(tempAppDir, 'node_modules');
    let electronApp: ElectronApplication | undefined;
    const pageErrors: string[] = [];

    try {
      fs.copyFileSync(path.join(appRoot, 'package.json'), path.join(tempAppDir, 'package.json'));
      copyDirRecursive(path.join(appRoot, 'dist'), path.join(tempAppDir, 'dist'));
      fs.symlinkSync(path.join(appRoot, 'node_modules'), junctionPath, 'junction');

      // Quarantine ghostty-vt.wasm and its JS chunk strictly inside the temp copy
      const tempWasm = path.join(tempAppDir, 'dist', 'renderer', 'ghostty-vt.wasm');
      if (fs.existsSync(tempWasm)) fs.rmSync(tempWasm, { force: true });
      const assetsDir = path.join(tempAppDir, 'dist', 'renderer', 'assets');
      let deletedChunks = 0;
      if (fs.existsSync(assetsDir)) {
        for (const f of fs.readdirSync(assetsDir)) {
          if (f.startsWith('vendor-ghostty-wasm-')) {
            fs.rmSync(path.join(assetsDir, f), { force: true });
            deletedChunks += 1;
          }
        }
      }
      expect(deletedChunks).toBeGreaterThanOrEqual(1);

      electronApp = await electron.launch({
        args: [tempAppDir],
        env: { ...process.env, TERMI_USER_DATA_DIR: userDataDir },
      });
      const page = await electronApp.firstWindow();
      page.on('pageerror', (err) => pageErrors.push(err.message));
      await page.waitForSelector('[data-testid="termi-app"][data-initialized="true"]', {
        timeout: 40_000,
      });

      await page.click('[data-testid="btn-settings"]');
      await page.waitForSelector('[data-testid="settings-modal"]', { timeout: 15_000 });
      await page.click('text=Terminal & Profiles');
      await page.selectOption('[data-testid="select-renderer"]', 'wasm');
      await page.waitForTimeout(900);
      await page.keyboard.press('Escape');

      const toast = page.locator('[data-testid="status-toast"]');
      await expect(toast).toBeVisible({ timeout: 15_000 });
      await expect(toast).toContainText(/ghostty-vt\.wasm/i);

      const rendererText = await page.locator('[data-testid="status-renderer"]').textContent();
      expect(rendererText ?? '').not.toContain('WASM');
      expect(rendererText ?? '').toMatch(/WebGL2|DOM/i);
      expect(pageErrors).toEqual([]);
    } finally {
      if (electronApp) await electronApp.close();
      // Remove directory junction FIRST so apps/desktop/node_modules is NEVER traversed
      if (fs.existsSync(junctionPath)) {
        try {
          fs.rmdirSync(junctionPath);
        } catch {
          try {
            fs.unlinkSync(junctionPath);
          } catch {}
        }
      }
      fs.rmSync(tempAppDir, { recursive: true, force: true });
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});
