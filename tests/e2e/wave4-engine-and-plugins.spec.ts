import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');
const screenshotsDir = path.resolve(process.cwd(), 'reports', 'screenshots');

test.describe('Termi Wave 4 (v0.2.0) — WASM VT Engine, Declarative Packs & WASM Sandbox E2E', () => {
  let electronApp: ElectronApplication;
  let page: Page;
  let userDataDir: string;
  const pageErrors: string[] = [];

  test.beforeAll(async () => {
    fs.mkdirSync(screenshotsDir, { recursive: true });
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-wave4-e2e-'));
    electronApp = await electron.launch({
      args: [appRoot],
      env: {
        ...process.env,
        TERMI_USER_DATA_DIR: userDataDir,
      },
    });
    page = await electronApp.firstWindow();
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.setViewportSize({ width: 1360, height: 840 });
    await page.waitForSelector('[data-testid="termi-app"][data-initialized="true"]', {
      timeout: 25_000,
    });
    await page.waitForTimeout(900);
  });

  test.afterAll(async () => {
    if (electronApp) await electronApp.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  });

  test('switches Terminal Engine cleanly to WASM (libghostty-vt) & back, validates Packs & executes WASM Sandbox plugin', async () => {
    // 1. Verify Settings -> Terminal Engine selector includes WASM Ghostty & switches cleanly
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    await page.click('text=Terminal & Profiles');
    const selectRenderer = page.locator('[data-testid="select-renderer"]');
    await expect(selectRenderer).toContainText('WASM High-Throughput');
    await selectRenderer.selectOption('wasm');
    await page.waitForTimeout(1000);
    await expect(page.locator('[data-testid="status-renderer"]')).toContainText('WASM');
    await selectRenderer.selectOption('webgl');
    await page.waitForTimeout(300);
    await expect(page.locator('[data-testid="status-renderer"]')).toContainText('WebGL2');

    // 2. Verify Extensions & Packs Manager (Tier 1 .termi-pack.json + Tier 2 WASM Plugins)
    await page.click('[data-testid="settings-nav-extensions"]');
    await expect(page.locator('[data-testid="settings-extensions-panel"]')).toBeVisible();

    await page.click('[data-testid="btn-preview-community-pack"]');
    await expect(page.locator('[data-testid="community-pack-preview"]')).toContainText('SHA-256');
    await page.click('[data-testid="btn-install-community-pack"]');
    await expect(page.locator('[data-testid="community-pack-msg"]')).toContainText('Installed');

    // Approve & execute built-in WASM plugin inside isolated Worker sandbox
    await page.click('[data-testid="btn-approve-wasm-termi.wasm.status-telemetry"]');
    await page.click('[data-testid="btn-run-wasm-termi.wasm.status-telemetry"]');
    await expect(page.locator('[data-testid="wasm-sandbox-result"]')).toContainText('Health Score');

    await page.screenshot({
      path: path.join(screenshotsDir, '18-v020-extensions-wasm-sandbox.png'),
    });

    await page.keyboard.press('Escape');
    expect(pageErrors).toEqual([]);
  });
});
