import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');
const outDir = path.resolve(process.cwd(), 'reports', 'screenshots');

function readPngSize(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 24 || buf[0] !== 0x89 || buf[1] !== 0x50) {
    return { width: 0, height: 0, bytes: buf.length };
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bytes: buf.length,
  };
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-store-shots-'));
  let app;
  const pageErrors = [];
  const saved = [];

  try {
    app = await electron.launch({
      args: [appRoot],
      env: {
        ...process.env,
        TERMI_USER_DATA_DIR: userDataDir,
      },
    });
    const page = await app.firstWindow();
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForSelector('[data-testid="termi-app"][data-initialized="true"]', {
      timeout: 25_000,
    });
    await page.waitForTimeout(1200);

    const shot = async (name) => {
      const target = path.join(outDir, name);
      await page.screenshot({ path: target });
      const info = readPngSize(target);
      saved.push({ name, ...info });
      console.log(`[Shot] ${name} — ${info.width}×${info.height} (${info.bytes} bytes)`);
    };

    // 1. v021-01-graphite-command-blocks.png
    await page.click('[data-testid="btn-toggle-block-mode"]');
    await page.waitForSelector('[data-testid="command-blocks-panel"]');
    await page.locator('.xterm-screen').first().click();
    await page.keyboard.type('echo "Termi v0.2.1 - Intelligent Command-Line IDE"', { delay: 8 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(800);
    await page.keyboard.type('git --version', { delay: 8 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(900);
    await page.keyboard.type('git st', { delay: 25 });
    await page.waitForTimeout(600);
    await shot('v021-01-graphite-command-blocks.png');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+u');
    await page.click('[data-testid="btn-toggle-block-mode"]');

    // 2. v021-02-appearance-ambient-apca-cvd.png (NO scrolling — proves WCAG/APCA/CVD is above the fold!)
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    await page.selectOption('[data-testid="select-cvd-sim"]', 'deuteranopia');
    await page.waitForTimeout(250);
    const panelScrollTop = await page.evaluate(
      () => document.querySelector('.termi-settings-panel')?.scrollTop ?? -1
    );
    if (panelScrollTop !== 0) {
      throw new Error(`Expected settings panel scrollTop === 0 for above-the-fold WCAG card, got ${panelScrollTop}`);
    }
    await shot('v021-02-appearance-ambient-apca-cvd.png');

    // Switch to Vertical Tabs for screenshot 3
    await page.selectOption('[data-testid="select-tab-layout"]', 'vertical');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);

    // 3. v021-03-ai-cockpit-vertical-tabs.png
    await page.click('[data-testid="nav-ai-hub"]');
    await page.waitForSelector('[data-testid="view-ai-hub"]');
    await page.waitForTimeout(400);
    await page.click('[data-testid="btn-toggle-ai-git-diff"]');
    await page.waitForTimeout(500);
    await shot('v021-03-ai-cockpit-vertical-tabs.png');

    // 4. v021-04-plugins-packs-devtools.png (in Vietnamese locale to showcase full localization)
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    await page.selectOption('[data-testid="select-locale"]', 'vi');
    await page.waitForTimeout(200);
    await page.click('[data-testid="settings-nav-extensions"]');
    await page.waitForSelector('[data-testid="settings-extensions-panel"]');
    await page.click('[data-testid="btn-preview-community-pack"]');
    await page.waitForSelector('[data-testid="community-pack-preview"]');
    await page.click('[data-testid="btn-approve-wasm-termi.wasm.status-telemetry"]');
    await page.click('[data-testid="btn-run-wasm-termi.wasm.status-telemetry"]');
    await page.waitForSelector('[data-testid="wasm-sandbox-result"]');
    await page.waitForTimeout(300);
    await shot('v021-04-plugins-packs-devtools.png');

    // 5. v021-05-vietnamese-ui.png (Terminal & Startup tab showing Vietnamese Scrollback Buffer & Right-Click Behavior)
    const navButtons = page.locator('[data-testid="settings-modal"] nav button');
    await navButtons.nth(1).click();
    await page.waitForTimeout(300);
    await shot('v021-05-vietnamese-ui.png');

    if (pageErrors.length > 0) {
      throw new Error(`Renderer page errors during screenshot capture: ${pageErrors.join(' | ')}`);
    }
    console.log(JSON.stringify({ ok: true, count: saved.length, screenshots: saved }, null, 2));
  } finally {
    if (app) await app.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
