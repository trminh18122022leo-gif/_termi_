import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');

const LEAKED_ENGLISH_INFRA_RE = new RegExp(
  [
    'Infrastructure Connection Hub',
    'All Sources',
    'Running only',
    'Bulk Select',
    'Unavailable sources',
    'Ephemeral Session PATH Scripts',
    'Prepend to PATH',
    'Append to PATH',
    'Add Script',
    'Open Shell',
  ].join('|'),
  'i'
);

test.describe('Termi v0.5.0 Session 2 — Infrastructure Connection Hub E2E', () => {
  let electronApp: ElectronApplication;
  let page: Page;
  let userDataDir: string;

  test.beforeAll(async () => {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p17-e2e-'));
    fs.writeFileSync(
      path.join(userDataDir, 'settings.json'),
      JSON.stringify({
        schemaVersion: 2,
        locale: 'en',
        terminal: {
          keepSessionsPrompted: true,
          keepSessionsAliveOnQuit: false,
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
    await page.waitForTimeout(900);
  });

  test.afterAll(async () => {
    if (electronApp) await electronApp.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  });

  test('discovers infra tree, hides unavailable CLIs cleanly, manages ephemeral PATH scripts & vi locale', async () => {
    await page.click('[data-testid="nav-connections"]');
    await page.waitForSelector('[data-testid="connections-view"]');
    await page.click('[data-testid="connections-tab-infra"]');
    await page.waitForSelector('[data-testid="infra-hub-panel"]');

    // Wait for initial discovery scan to settle (no red error feedback banner!)
    await expect(page.locator('[data-testid="infra-refresh-btn"]')).toBeEnabled({ timeout: 15_000 });
    await expect(page.locator('[data-testid="infra-feedback"]')).toHaveCount(0);

    // Unavailable providers pill is collapsed by default and toggles cleanly
    const unavailBtn = page.locator('[data-testid="infra-unavailable-toggle"]');
    if ((await unavailBtn.count()) > 0) {
      await expect(page.locator('[data-testid="infra-unavailable-list"]')).toHaveCount(0);
      await unavailBtn.click();
      await expect(page.locator('[data-testid="infra-unavailable-list"]')).toBeVisible({ timeout: 5_000 });
    }

    // Exercise search filter, running-only checkbox & bulk-select toggle
    await page.fill('[data-testid="infra-search-input"]', 'nonexistent-xyz-infra');
    await expect(page.locator('[data-testid="infra-tree"]')).toContainText(/No matching infrastructure/i, {
      timeout: 5_000,
    });
    await page.fill('[data-testid="infra-search-input"]', '');
    await page.check('[data-testid="infra-running-only-checkbox"]');
    await page.click('[data-testid="infra-bulk-toggle"]');
    await page.click('[data-testid="infra-bulk-toggle"]');

    // Exercise Ephemeral Session PATH Scripts card (default OFF)
    await expect(page.locator('[data-testid="infra-path-scripts-toggle"]')).not.toBeChecked();
    await page.check('[data-testid="infra-path-scripts-toggle"]');
    await page.fill('[data-testid="infra-path-script-name-input"]', 'my-e2e-helper.cmd');
    await page.fill('[data-testid="infra-path-script-content-input"]', '@echo off\r\necho TERMI_OK');
    await page.click('[data-testid="infra-path-script-add-btn"]');
    await expect(page.locator('[data-testid="infra-path-script-row-my-e2e-helper.cmd"]')).toBeVisible({
      timeout: 10_000,
    });
    await page.click('[data-testid="infra-path-script-del-my-e2e-helper.cmd"]');
    await expect(page.locator('[data-testid="infra-path-script-row-my-e2e-helper.cmd"]')).toHaveCount(0);

    // Switch locale to `vi` and verify 0 leaked English UI strings on Infrastructure Hub
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    await page.selectOption('[data-testid="select-locale"]', 'vi');
    await page.waitForTimeout(200);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    await page.click('[data-testid="connections-tab-infra"]');
    await page.waitForTimeout(200);
    const infraText = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="infra-hub-panel"]');
      return el ? el.textContent ?? '' : '';
    });
    const leak = LEAKED_ENGLISH_INFRA_RE.exec(infraText);
    expect(leak, `Leaked EN string in vi locale on InfraHubPanel: ${leak?.[0]}`).toBeNull();
  });
});
