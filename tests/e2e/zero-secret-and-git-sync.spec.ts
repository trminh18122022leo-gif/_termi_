import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');

const LEAKED_ENGLISH_V050_RE = new RegExp(
  [
    'Zero-Secret Mode \\(External Password Managers\\)',
    'Enforce global Zero-Secret mode',
    'External CLI Providers',
    'Refresh Providers',
    'Test Secret Reference',
    'Test Reference',
    'Encrypted Private Git Sync',
    'Check Visibility',
    'Encrypt & Sync',
    'Sync Commit History',
    'Save Config',
    'Confirm Restore',
  ].join('|'),
  'i'
);

test.describe('Termi v0.5.0 Session 1 — Zero-Secret & Encrypted Private Git Sync E2E', () => {
  let electronApp: ElectronApplication;
  let page: Page;
  let userDataDir: string;
  let bareRepoDir: string;

  test.beforeAll(async () => {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-v050-e2e-'));
    bareRepoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-v050-bare-'));
    execFileSync('git', ['init', '--bare', '-b', 'main', bareRepoDir], { stdio: 'ignore' });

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
    await page.waitForTimeout(1000);
  });

  test.afterAll(async () => {
    if (electronApp) {
      await electronApp.close();
    }
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(bareRepoDir, { recursive: true, force: true });
    } catch {}
  });

  test('manages Zero-Secret identity refs, encrypted bare Git sync, commit restore, and vi locale audit', async () => {
    await page.click('[data-testid="nav-connections"]');
    await page.waitForSelector('[data-testid="connections-view"]');

    // 1. Zero-Secret Mode inside Keychain & Auth tab
    await page.click('[data-testid="connections-tab-identities"]');
    await page.waitForSelector('[data-testid="zero-secret-card"]');
    await page.check('[data-testid="zero-secret-global-toggle"]');
    await expect(page.locator('[data-testid="zero-secret-active-badge"]')).toBeVisible({ timeout: 10_000 });

    // Create Identity using Zero-Secret reference
    await page.click('[data-testid="conn-new-identity-btn"]');
    await page.fill('[data-testid="conn-id-name-input"]', 'op-ops');
    await page.fill('[data-testid="conn-id-user-input"]', 'deploy');
    await page.selectOption('[data-testid="conn-id-storage-mode-select"]', 'zero-secret');
    await page.fill('[data-testid="conn-id-secret-ref-input"]', 'op://Ops/prod-ssh/password');
    await page.click('[data-testid="conn-id-save-btn"]');
    await expect(page.locator('[data-testid="conn-id-zs-badge-op-ops"]')).toBeVisible({ timeout: 10_000 });

    // Test reference when `op` CLI is absent -> honest fail-closed error, no hang
    await page.fill('[data-testid="zero-secret-test-ref-input"]', 'op://Ops/prod-ssh/password');
    await page.click('[data-testid="zero-secret-test-ref-btn"]');
    await expect(page.locator('[data-testid="zero-secret-test-result"]')).toContainText(
      /PROVIDER_NOT_INSTALLED|not installed/i,
      { timeout: 10_000 }
    );

    // 2. Create initial Host A for encrypted Git Sync
    await page.click('[data-testid="connections-tab-hosts"]');
    await page.click('[data-testid="conn-add-host-btn"]');
    await page.fill('[data-testid="conn-host-alias-input"]', 'sync-host-v1');
    await page.fill('[data-testid="conn-host-hostname-input"]', 'secret-v1.internal.test');
    await page.click('[data-testid="conn-host-save-btn"]');
    await expect(page.locator('[data-testid="conn-host-row-sync-host-v1"]')).toBeVisible({ timeout: 10_000 });

    // 3. Configure Encrypted Git Sync to local bare repo, check visibility, push #1
    await page.click('[data-testid="connections-tab-sync"]');
    await page.waitForSelector('[data-testid="git-sync-panel"]');
    await page.fill('[data-testid="git-sync-remote-input"]', bareRepoDir);
    await page.click('[data-testid="git-sync-save-btn"]');
    await expect(page.locator('[data-testid="git-sync-feedback"]')).toContainText(/saved/i, {
      timeout: 10_000,
    });

    await page.click('[data-testid="git-sync-check-remote-btn"]');
    await expect(page.locator('[data-testid="git-sync-remote-status"]')).toContainText(/Local Bare/i, {
      timeout: 10_000,
    });

    await page.check('[data-testid="git-sync-confirm-push"]');
    await page.fill('[data-testid="git-sync-passphrase-input"]', 'E2E-Sync-Passphrase-2026!');
    await page.click('[data-testid="git-sync-sync-btn"]');
    await expect(page.locator('[data-testid="git-sync-feedback"]')).toContainText(/Synced successfully/i, {
      timeout: 25_000,
    });

    // Verify bare repo contains NO plaintext hostname or secret reference!
    const gitLog = execFileSync('git', ['--git-dir', bareRepoDir, 'log', '-p', '--all'], { encoding: 'utf8' });
    expect(gitLog).not.toContain('secret-v1.internal.test');
    expect(gitLog).not.toContain('op://Ops/prod-ssh/password');
    expect(gitLog).not.toContain('E2E-Sync-Passphrase-2026!');

    // Capture first commit short hash
    const firstCommitEl = page.locator('[data-testid^="git-sync-commit-"]').first();
    await expect(firstCommitEl).toBeVisible({ timeout: 10_000 });
    const firstTestId = await firstCommitEl.getAttribute('data-testid');
    const firstShortHash = firstTestId!.replace('git-sync-commit-', '');

    // 4. Add second host & push #2, then restore back to commit #1 via UI
    await page.click('[data-testid="connections-tab-hosts"]');
    await page.click('[data-testid="conn-add-host-btn"]');
    await page.fill('[data-testid="conn-host-alias-input"]', 'sync-host-v2');
    await page.fill('[data-testid="conn-host-hostname-input"]', 'v2.internal.test');
    await page.click('[data-testid="conn-host-save-btn"]');
    await expect(page.locator('[data-testid="conn-host-row-sync-host-v2"]')).toBeVisible({ timeout: 10_000 });

    await page.click('[data-testid="connections-tab-sync"]');
    await page.fill('[data-testid="git-sync-passphrase-input"]', 'E2E-Sync-Passphrase-2026!');
    await page.click('[data-testid="git-sync-sync-btn"]');
    await expect(page.locator('[data-testid="git-sync-feedback"]')).toContainText(/Synced successfully/i, {
      timeout: 25_000,
    });

    await page.click(`[data-testid="git-sync-restore-${firstShortHash}"]`);
    await page.click(`[data-testid="git-sync-confirm-restore-${firstShortHash}"]`);
    await expect(page.locator('[data-testid="git-sync-feedback"]')).toContainText(/Restored configuration/i, {
      timeout: 25_000,
    });

    await page.click('[data-testid="connections-tab-hosts"]');
    await expect(page.locator('[data-testid="conn-host-row-sync-host-v1"]')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('[data-testid="conn-host-row-sync-host-v2"]')).toHaveCount(0);

    // 5. Switch locale to `vi` and verify 0 leaked English UI strings on Identities & Git Sync panels
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    await page.selectOption('[data-testid="select-locale"]', 'vi');
    await page.waitForTimeout(200);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    for (const tabSel of ['[data-testid="connections-tab-identities"]', '[data-testid="connections-tab-sync"]']) {
      await page.click(tabSel);
      await page.waitForTimeout(200);
      const text = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="connections-view"]');
        return el ? el.textContent ?? '' : '';
      });
      const leak = LEAKED_ENGLISH_V050_RE.exec(text);
      expect(leak, `Leaked EN string in vi locale on ${tabSel}: ${leak?.[0]}`).toBeNull();
    }
  });
});
