import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');
const screenshotsDir = path.resolve(process.cwd(), 'reports', 'screenshots');

test.describe('Termi Wave 3 (v0.2.0) — Command Blocks, SSH/SFTP & Multi-Agent AI Cockpit E2E', () => {
  let electronApp: ElectronApplication;
  let page: Page;
  let userDataDir: string;
  const pageErrors: string[] = [];

  test.beforeAll(async () => {
    fs.mkdirSync(screenshotsDir, { recursive: true });
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-wave3-e2e-'));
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

  test('verifies 3A Command Blocks, Smart History, Parameterized Snippets, 3B SSH Host Manager & 3C AI Cockpit', async () => {
    // 1. Toggle Command Blocks Mode on the active terminal pane
    await page.click('[data-testid="btn-toggle-block-mode"]');
    await expect(page.locator('[data-testid="command-blocks-panel"]')).toBeVisible();

    // Run a real command so OSC 133/633 captures a structured Command Block
    await page.locator('.xterm-screen').first().click();
    await page.keyboard.type('echo "TERMI_WAVE3_BLOCK_OK"', { delay: 12 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1000);

    await page.screenshot({
      path: path.join(screenshotsDir, '16-wave3-command-blocks.png'),
    });

    // 2. Commands View: Smart History + Parameterized Snippets + Docs Update card
    await page.click('[data-testid="nav-commands"]');
    await expect(page.locator('[data-testid="view-commands"]')).toBeVisible();
    await page.click('[data-testid="commands-tab-history"]');
    await expect(page.locator('[data-testid="commands-history-panel"]')).toBeVisible();

    await page.locator('button', { hasText: /Favorites/ }).click();
    await expect(page.locator('[data-testid="docs-update-card"]')).toBeVisible();
    await expect(page.locator('[data-testid="parameterized-snippets-panel"]')).toBeVisible();
    await page.fill('[data-testid="snippet-param-snip-git-branch-branch"]', 'feat/wave3');
    await page.fill('[data-testid="snippet-param-snip-git-branch-base"]', 'main');
    await expect(page.locator('[data-testid="btn-insert-snippet-snip-git-branch"]')).toBeEnabled();

    // 3. DevTools View: Workspace Presets & SSH Host Manager
    await page.click('[data-testid="nav-devtools"]');
    await expect(page.locator('[data-testid="view-devtools"]')).toBeVisible();
    await page.locator('button', { hasText: /Workspace/ }).click();
    await expect(page.locator('[data-testid="workspace-presets-panel"]')).toBeVisible();

    await page.locator('button', { hasText: /SSH & GPG/ }).click();
    await expect(page.locator('[data-testid="ssh-host-manager"]')).toBeVisible();
    await page.click('[data-testid="btn-ssh-add-host"]');
    await expect(page.locator('[data-testid="ssh-host-form"]')).toBeVisible();

    // 4. AI Hub View: Multi-Agent Cockpit + Git Diff Drawer + Curated MCP Templates
    await page.click('[data-testid="nav-ai-hub"]');
    await expect(page.locator('[data-testid="view-ai-hub"]')).toBeVisible();
    await expect(page.locator('[data-testid="ai-cockpit-strip"]')).toBeVisible();
    await page.click('[data-testid="btn-toggle-ai-git-diff"]');
    await expect(page.locator('[data-testid="ai-git-diff-drawer"]')).toBeVisible();

    await page.screenshot({
      path: path.join(screenshotsDir, '17-wave3-ai-cockpit-diff.png'),
    });

    await page.locator('button', { hasText: /MCP/ }).click();
    await expect(page.locator('[data-testid="mcp-curated-templates"]')).toBeVisible();
    await page.click('[data-testid="btn-mcp-template-filesystem"]');
    await expect(page.locator('[data-testid="mcp-register-approval"]')).toBeVisible();

    // 5. Wave 4.1 Resource & Leak Check across Command Blocks, AI Cockpit & engine switches
    await page.click('[data-testid="nav-terminal"]');
    await page.waitForTimeout(200);
    const initialMetrics = await page.evaluate(() => window.termi.diagnostics.getMetrics());
    const basePtyCount = initialMetrics.pty.activeSessionCount;

    await page.click('[data-testid="btn-new-tab"]');
    await page.waitForTimeout(600);
    const withExtra = await page.evaluate(() => window.termi.diagnostics.getMetrics());
    expect(withExtra.pty.activeSessionCount).toBe(basePtyCount + 1);

    // Cycle renderer engines on live tab (WebGL2 -> WASM -> DOM -> WebGL2)
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    await page.click('text=Terminal & Profiles');
    await page.selectOption('[data-testid="select-renderer"]', 'wasm');
    await page.waitForTimeout(450);
    await expect(page.locator('[data-testid="status-renderer"]')).toContainText('WASM');
    await page.selectOption('[data-testid="select-renderer"]', 'dom');
    await page.waitForTimeout(250);
    await expect(page.locator('[data-testid="status-renderer"]')).toContainText('DOM');
    await page.selectOption('[data-testid="select-renderer"]', 'webgl');
    await page.waitForTimeout(250);
    await expect(page.locator('[data-testid="status-renderer"]')).toContainText('WebGL2');
    await page.keyboard.press('Escape');

    // Close the extra tab and verify 0 leaked PTYs
    const closeBtns = page.locator('.termi-tab-close');
    await closeBtns.nth((await closeBtns.count()) - 1).click();
    await page.waitForTimeout(700);
    const finalMetrics = await page.evaluate(() => window.termi.diagnostics.getMetrics());
    expect(finalMetrics.pty.activeSessionCount).toBe(basePtyCount);

    expect(pageErrors).toEqual([]);
  });
});
