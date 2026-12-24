import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');
const screenshotsDir = path.resolve(process.cwd(), 'reports', 'screenshots');

test.describe('Termi Wave 2 (v0.2.0) — 3-Tier Adaptive UI/UX & Screenshots E2E', () => {
  let electronApp: ElectronApplication;
  let page: Page;
  let userDataDir: string;
  const pageErrors: string[] = [];

  test.beforeAll(async () => {
    fs.mkdirSync(screenshotsDir, { recursive: true });
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-wave2-e2e-'));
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

  test('captures evolved Graphite Glass, OKLCH/APCA/CVD studio, Vertical Tabs + dimming, and Vietnamese UI', async () => {
    // 1. Evolved Graphite Glass default workspace
    const metricsIdle = await page.evaluate(() => window.termi.diagnostics.getMetrics());
    console.log(`[Wave2 Metrics] Tier3 OFF WorkingSet: ${metricsIdle.totalWorkingSetMb} MB, CPU: ${metricsIdle.totalCpuPercent}%`);

    await page.screenshot({
      path: path.join(screenshotsDir, '12-wave2-graphite-evolved.png'),
    });

    // 2. Appearance & Ambient Studio (19 curated themes + APCA Lc + CVD simulator)
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    await expect(page.locator('[data-testid="theme-filter-all"]')).toContainText('All (19)');
    await expect(page.locator('[data-testid="studio-contrast-badge"]')).toContainText('WCAG');
    await expect(page.locator('[data-testid="studio-apca-badge"]')).toContainText('APCA Lc');

    await page.selectOption('[data-testid="select-cvd-sim"]', 'deuteranopia');
    await expect(page.locator('[data-testid="cvd-preview-strip"]')).toBeVisible();

    await page.click('[data-testid="theme-card-catppuccin-mocha"]');
    await page.waitForTimeout(180);
    await expect(page.locator('[data-testid="alt-compare-pill"]')).toBeVisible();

    await page.screenshot({
      path: path.join(screenshotsDir, '13-wave2-ambient-studio-apca-cvd.png'),
    });

    // Enable Vertical Tabs + Tier 3 Cursor Trail (Sweep) and switch back to Graphite Glass
    await page.click('[data-testid="theme-card-graphite-glass"]');
    await page.selectOption('[data-testid="select-tab-layout"]', 'vertical');
    await page.selectOption('[data-testid="select-cursor-trail"]', 'sweep');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);

    await expect(page.locator('[data-testid="vertical-tab-list"]')).toBeVisible();

    // Split pane -> verify unfocused pane dimming class exists
    await page.click('[data-testid="btn-split-vertical"]');
    await page.waitForTimeout(600);
    const dimmedCount = await page.locator('.termi-pane.is-unfocused-dim').count();
    expect(dimmedCount).toBeGreaterThanOrEqual(1);

    const metricsActive = await page.evaluate(() => window.termi.diagnostics.getMetrics());
    console.log(`[Wave2 Metrics] Tier3 Sweep + Split WorkingSet: ${metricsActive.totalWorkingSetMb} MB, CPU: ${metricsActive.totalCpuPercent}%`);

    await page.screenshot({
      path: path.join(screenshotsDir, '14-wave2-vertical-tabs-context.png'),
    });

    // Verify smooth resize with vertical tabs + split panes
    await page.setViewportSize({ width: 1120, height: 700 });
    await page.waitForTimeout(200);
    await page.setViewportSize({ width: 1360, height: 840 });
    await page.waitForTimeout(200);

    // 4. Switch to Vietnamese UI & capture studio
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    await page.selectOption('[data-testid="select-locale"]', 'vi');
    await page.waitForTimeout(200);
    await expect(page.locator('[data-testid="settings-modal"]')).toContainText('Studio Bảng màu OKLCH');

    await page.screenshot({
      path: path.join(screenshotsDir, '15-wave2-vietnamese-studio.png'),
    });

    // 5. Wave 4.1: Subtle Retro CRT + Eco · Paused hibernation proof (real Electron powerMonitor event)
    await page.selectOption('[data-testid="select-locale"]', 'en');
    // Disable unfocused pause temporarily so Retro CRT renders deterministically even if headless window lacks OS focus
    await page.evaluate(() =>
      window.termi.settings.update({ ambient: { pauseWhenUnfocused: false, pauseOnBattery: true } })
    );
    await page.click('[data-testid="switch-retro-effect"]');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    await expect(page.locator('.termi-retro-crt-overlay').first()).toBeVisible();

    await electronApp.evaluate(({ powerMonitor }) => {
      powerMonitor.emit('on-battery');
    });
    await page.waitForTimeout(250);
    const hibState = await page.evaluate(() => ({
      datasetHib: document.documentElement.dataset.effectsHibernated,
      datasetRetro: document.documentElement.dataset.retroEffect,
      statusText: document.querySelector('[data-testid="status-bar"]')?.textContent ?? '',
    }));
    expect(hibState.datasetHib).toBe('true');
    expect(hibState.datasetRetro).toBe('false');
    await expect(page.locator('.termi-retro-crt-overlay')).toHaveCount(0);
    await expect(page.getByText('Eco · Paused')).toBeVisible();

    await page.waitForTimeout(1500);
    const metricsEco = await page.evaluate(() => window.termi.diagnostics.getMetrics());
    console.log(`[Wave2 Metrics] Eco · Paused WorkingSet: ${metricsEco.totalWorkingSetMb} MB, CPU: ${metricsEco.totalCpuPercent}%`);

    await electronApp.evaluate(({ powerMonitor }) => {
      powerMonitor.emit('on-ac');
    });
    await page.waitForTimeout(250);
    const resumedHib = await page.evaluate(() => document.documentElement.dataset.effectsHibernated);
    expect(resumedHib).toBe('false');
    await page.evaluate(() =>
      window.termi.settings.update({ ambient: { pauseWhenUnfocused: true, pauseOnBattery: true } })
    );

    // 6. Wave 4.1: Windows 11 Mica material smooth resize safety check
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    if (process.platform === 'win32') {
      await page.selectOption('[data-testid="select-backdrop-material"]', 'mica');
      await page.waitForTimeout(180);
      await page.setViewportSize({ width: 1120, height: 700 });
      await page.waitForTimeout(180);
      await page.setViewportSize({ width: 1360, height: 840 });
      await page.waitForTimeout(180);
      await page.selectOption('[data-testid="select-backdrop-material"]', 'none');
    }

    // Restore clean defaults (en, horizontal tabs, trail off, retro off)
    await page.click('[data-testid="switch-retro-effect"]');
    await page.selectOption('[data-testid="select-tab-layout"]', 'horizontal');
    await page.selectOption('[data-testid="select-cursor-trail"]', 'off');
    await page.keyboard.press('Escape');

    expect(pageErrors).toEqual([]);
  });
});
