import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');

const LEAKED_EN_SFTP_RE = new RegExp(
  [
    'Dual-Pane SFTP & Remote Editor',
    'Local ↔ Remote',
    'Remote ↔ Remote',
    'Remote Editor',
    'System Default App',
    'Local Files',
    'Remote Host',
    'Create Folder',
    'Transfer Queue',
    'Clear Finished',
    'No active or queued transfers',
  ].join('|'),
  'i'
);

test.describe('Termi v0.4.0 Session 3 — Dual-Pane SFTP UI & Bilingual Audit E2E', () => {
  let electronApp: ElectronApplication;
  let page: Page;
  let userDataDir: string;
  let localWorkDir: string;

  test.beforeAll(async () => {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-sftp-e2e-'));
    localWorkDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-sftp-work-'));
    fs.writeFileSync(path.join(localWorkDir, 'báo cáo tiếng việt.txt'), 'Xin chào', 'utf8');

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
    await page.waitForTimeout(1200);
  });

  test.afterAll(async () => {
    if (electronApp) await electronApp.close();
    for (const d of [userDataDir, localWorkDir]) {
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {}
    }
  });

  test('switches Local↔Remote & Remote↔Remote modes, selects editor, manages local Unicode files, and passes vi locale', async () => {
    await page.click('[data-testid="nav-connections"]');
    await page.waitForSelector('[data-testid="connections-view"]');

    // Create 2 vault hosts for Remote↔Remote selector verification
    for (const [alias, ip] of [
      ['sftp-alpha', '198.51.100.11'],
      ['sftp-beta', '198.51.100.12'],
    ]) {
      await page.click('[data-testid="conn-add-host-btn"]');
      await page.fill('[data-testid="conn-host-alias-input"]', alias);
      await page.fill('[data-testid="conn-host-hostname-input"]', ip);
      await page.click('[data-testid="conn-host-save-btn"]');
      await page.waitForSelector(`[data-testid="conn-host-row-${alias}"]`);
    }

    await page.click('[data-testid="connections-tab-sftp"]');
    await page.waitForSelector('[data-testid="dual-sftp-panel"]');

    // Browse real local folder containing Unicode Vietnamese filename
    await page.fill('[data-testid="sftp-left-path-input"]', localWorkDir);
    await page.press('[data-testid="sftp-left-path-input"]', 'Enter');
    await expect(page.locator('[data-testid="sftp-left-list"]')).toContainText('báo cáo tiếng việt.txt');

    // Create, rename, and delete folder in local pane
    await page.fill('[data-testid="sftp-left-mkdir-input"]', 'demo-dir');
    await page.click('[data-testid="sftp-left-mkdir-btn"]');
    await expect(page.locator('[data-testid="sftp-left-list"]')).toContainText('demo-dir');

    await page.click('[data-testid="sftp-left-rename-btn-demo-dir"]');
    await page.fill('[data-testid="sftp-left-rename-input"]', 'renamed-dir');
    await page.click('[data-testid="sftp-left-rename-save-btn"]');
    await expect(page.locator('[data-testid="sftp-left-list"]')).toContainText('renamed-dir');

    await page.click('[data-testid="sftp-left-delete-btn-renamed-dir"]');
    await page.click('[data-testid="sftp-left-confirm-delete-btn"]');
    await expect(page.locator('[data-testid="sftp-left-list"]')).not.toContainText('renamed-dir');

    // Switch editor preset
    await page.selectOption('[data-testid="sftp-editor-select"]', 'vscode');
    expect(await page.inputValue('[data-testid="sftp-editor-select"]')).toBe('vscode');
    await page.selectOption('[data-testid="sftp-editor-select"]', 'notepadpp');
    expect(await page.inputValue('[data-testid="sftp-editor-select"]')).toBe('notepadpp');

    // Switch to Remote ↔ Remote mode and verify both host selectors show Vault hosts
    await page.click('[data-testid="sftp-mode-remote-remote"]');
    await expect(page.locator('[data-testid="sftp-left-host-select"]')).toContainText('sftp-alpha');
    await expect(page.locator('[data-testid="sftp-right-host-select"]')).toContainText('sftp-beta');

    // Verify Vietnamese locale has 0 leaked English UI strings
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    await page.selectOption('[data-testid="select-locale"]', 'vi');
    await page.waitForTimeout(250);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);

    const sftpTextVi = await page.locator('[data-testid="dual-sftp-panel"]').innerText();
    expect(sftpTextVi).not.toMatch(LEAKED_EN_SFTP_RE);
  });
});
