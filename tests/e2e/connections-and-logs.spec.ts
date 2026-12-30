import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');

const LEAKED_ENGLISH_CONNECTIONS_RE = new RegExp(
  [
    'Connections Vault & Modern SSH',
    'Hosts & Groups',
    'Keychain & Auth',
    'Session Logs',
    'Group Tree',
    'All Hosts',
    'Bulk Select',
    'Import Hosts',
    'Add Host',
    'Multi-Format Host Importer',
    'Preview Import',
    'Apply Import',
    'SSH Certificate Inspector',
    'Windows OpenSSH & FIDO2 Capability',
    'Local Session Logs',
    'Record Active Session',
    'Purge All Logs',
    'Search Logs',
  ].join('|'),
  'i'
);

test.describe('Termi v0.4.0 — Connections Vault, Importers, Keychain & Redacted Session Logs E2E', () => {
  let electronApp: ElectronApplication;
  let page: Page;
  let userDataDir: string;
  let sessionId: string;

  test.beforeAll(async () => {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-conn-e2e-'));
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
    await page.waitForTimeout(1400);

    const sessions = await page.evaluate(async () => (await window.termi.pty.list()).sessions);
    sessionId = sessions[0].sessionId;
  });

  test.afterAll(async () => {
    if (electronApp) {
      await electronApp.close();
    }
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  });

  test('manages nested groups, keychain identity, SSH/CSV import, bulk ops, redacted session logs & vi locale', async () => {
    // 1. Navigate to Connections view
    await page.click('[data-testid="nav-connections"]');
    await page.waitForSelector('[data-testid="connections-view"]');

    // Create Keychain Identity (metadata only, no secret required for this step)
    await page.click('[data-testid="connections-tab-identities"]');
    await page.waitForSelector('[data-testid="conn-identities-panel"]');
    await page.click('[data-testid="conn-new-identity-btn"]');
    await page.fill('[data-testid="conn-id-name-input"]', 'ops-key');
    await page.fill('[data-testid="conn-id-user-input"]', 'deploy');
    await page.click('[data-testid="conn-id-save-btn"]');
    await page.waitForSelector('[data-testid="conn-id-row-ops-key"]');

    // Verify FIDO2 capability card is rendered honestly
    await expect(page.locator('[data-testid="conn-fido2-card"]')).toContainText('UNVERIFIED', {
      timeout: 10_000,
    });

    // 2. Back to Hosts & Groups: create nested Cloud -> Prod groups
    await page.click('[data-testid="connections-tab-hosts"]');
    await page.click('[data-testid="conn-new-group-btn"]');
    await page.fill('[data-testid="conn-group-name-input"]', 'Cloud');
    await page.click('[data-testid="conn-group-save-btn"]');

    await page.click('[data-testid="conn-new-group-btn"]');
    await page.fill('[data-testid="conn-group-name-input"]', 'Prod');
    const cloudOption = page.locator('[data-testid="conn-group-parent-select"] option', {
      hasText: 'Cloud',
    });
    await expect(cloudOption).toHaveCount(1, { timeout: 10_000 });
    const cloudVal = await cloudOption.getAttribute('value');
    await page.selectOption('[data-testid="conn-group-parent-select"]', cloudVal!);
    const opsIdVal = await page
      .locator('[data-testid="conn-group-identity-select"] option', { hasText: 'ops-key' })
      .getAttribute('value');
    await page.selectOption('[data-testid="conn-group-identity-select"]', opsIdVal!);
    await page.selectOption('[data-testid="conn-group-tag-select"]', 'prod');
    await page.click('[data-testid="conn-group-save-btn"]');

    // Create Host in Prod (inherits ops-key + prod tag!)
    await page.click('[data-testid="conn-add-host-btn"]');
    await page.fill('[data-testid="conn-host-alias-input"]', 'api-prod');
    await page.fill('[data-testid="conn-host-hostname-input"]', '10.0.1.50');
    const prodGroupOption = page.locator('[data-testid="conn-host-group-select"] option', {
      hasText: 'Prod',
    });
    await expect(prodGroupOption).toHaveCount(1, { timeout: 10_000 });
    const prodGroupVal = await prodGroupOption.getAttribute('value');
    await page.selectOption('[data-testid="conn-host-group-select"]', prodGroupVal!);
    await page.click('[data-testid="conn-host-save-btn"]');
    const apiRow = page.locator('[data-testid="conn-host-row-api-prod"]');
    await expect(apiRow).toContainText('Inherited', { timeout: 10_000 });
    await expect(apiRow).toContainText('ops-key');
    await expect(apiRow).toContainText('deploy@10.0.1.50:22');

    // 3. Import sample ~/.ssh/config (with wildcard skip)
    await page.click('[data-testid="conn-import-btn"]');
    await page.selectOption('[data-testid="conn-import-format-select"]', 'ssh-config');
    await page.fill(
      '[data-testid="conn-import-textarea"]',
      'Host *\n  ServerAliveInterval 30\nHost ssh-imported\n  HostName ssh-imp.internal\n  User alice\n  Port 2222\n'
    );
    await page.click('[data-testid="conn-import-preview-btn"]');
    const sshPreview = page.locator('[data-testid="conn-import-preview-result"]');
    await expect(sshPreview).toContainText('Valid entries: 1', { timeout: 10_000 });
    await expect(sshPreview).toContainText('wildcard_host_skipped');
    await page.click('[data-testid="conn-import-apply-btn"]');
    await page.waitForSelector('[data-testid="conn-host-row-ssh-imported"]');

    // 4. Import sample CSV (with formula injection skip)
    await page.click('[data-testid="conn-import-btn"]');
    await page.selectOption('[data-testid="conn-import-format-select"]', 'csv');
    await page.fill(
      '[data-testid="conn-import-textarea"]',
      'name,hostname,port,user,tag\r\ncsv-box,10.0.2.8,22,bob,staging\r\nevil,=CMD|calc,22,bob,dev\r\n'
    );
    await page.click('[data-testid="conn-import-preview-btn"]');
    const csvPreview = page.locator('[data-testid="conn-import-preview-result"]');
    await expect(csvPreview).toContainText('Valid entries: 1', { timeout: 10_000 });
    await expect(csvPreview).toContainText('formula_injection_blocked');
    await page.click('[data-testid="conn-import-apply-btn"]');
    await page.waitForSelector('[data-testid="conn-host-row-csv-box"]');

    // 5. Test search & bulk select delete with confirm
    await page.fill('[data-testid="conn-search-input"]', 'csv-box');
    await expect(page.locator('[data-testid="conn-host-row-csv-box"]')).toBeVisible();
    await expect(page.locator('[data-testid="conn-host-row-api-prod"]')).toHaveCount(0);
    await page.fill('[data-testid="conn-search-input"]', '');

    await page.click('[data-testid="conn-bulk-toggle"]');
    await page.click('[data-testid="conn-bulk-check-csv-box"]');
    await page.waitForSelector('[data-testid="conn-bulk-bar"]');
    await page.click('[data-testid="conn-bulk-delete-btn"]');
    await page.click('[data-testid="conn-bulk-confirm-delete-btn"]');
    await expect(page.locator('[data-testid="conn-host-row-csv-box"]')).toHaveCount(0);

    // 6. Start Session Logging on active local session, emit fake secrets, search & bookmark
    await page.click('[data-testid="connections-tab-logs"]');
    await page.waitForSelector('[data-testid="conn-logs-panel"]');
    await page.click('[data-testid="log-toggle-active-session"]');
    await page.waitForTimeout(300);

    const fakeToken = 'ghp_TestSecretToken1234567890abcdef';
    const fakeSudo = 'FakeSudoPass999';
    const fakePemBody = 'FAKE_KEY_BODY_XYZ';
    const marker = 'TERMI_LOG_MARKER_ALPHA_2026';

    await page.evaluate(
      async ({ sid, cmd }) => {
        await window.termi.pty.write(sid, cmd + '\r');
      },
      {
        sid: sessionId,
        cmd:
          process.platform === 'win32'
            ? `Write-Output "tok=${fakeToken}"; Write-Output "[sudo] password for alice: ${fakeSudo}"; Write-Output "-----BEGIN PRIVATE KEY-----"; Write-Output "${fakePemBody}"; Write-Output "-----END PRIVATE KEY-----"; Write-Output "${marker}"`
            : `printf '%s\\n' "tok=${fakeToken}" "[sudo] password for alice: ${fakeSudo}" "-----BEGIN PRIVATE KEY-----" "${fakePemBody}" "-----END PRIVATE KEY-----" "${marker}"`,
      }
    );
    await page.waitForTimeout(2200);

    // Stop recording to flush trailing chunk cleanly
    await page.click('[data-testid="log-toggle-active-session"]');
    await page.waitForTimeout(400);

    await page.fill('[data-testid="log-search-input"]', marker);
    await page.click('[data-testid="log-search-btn"]');
    await expect(page.locator('[data-testid="log-search-results"]')).toContainText(marker, {
      timeout: 10_000,
    });

    // Bookmark the matching line
    await page.fill('[data-testid="log-bookmark-label-input"]', 'marker-hit');
    await page.click('[data-testid="log-bookmark-line-btn"]');
    await expect(page.locator('[data-testid="log-bookmarks-list"]')).toContainText('marker-hit', {
      timeout: 10_000,
    });

    // Scan real disk log files for 0 leaked secrets!
    const logsDir = path.join(userDataDir, 'session-logs');
    const files = fs.readdirSync(logsDir).filter((f) => f.endsWith('.log'));
    expect(files.length).toBeGreaterThanOrEqual(1);
    const combinedDisk = files.map((f) => fs.readFileSync(path.join(logsDir, f), 'utf8')).join('\n');
    expect(combinedDisk).toContain(marker);
    expect(combinedDisk).not.toContain(fakeToken);
    expect(combinedDisk).not.toContain(fakeSudo);
    expect(combinedDisk).not.toContain(fakePemBody);

    // 7. Verify Vietnamese locale has 0 leaked English UI strings across all 3 sub-tabs
    // Switch locale through the real Settings UI (triggers Zustand store + React re-render)
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    await page.selectOption('[data-testid="select-locale"]', 'vi');
    await page.waitForTimeout(250);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);

    for (const tabSel of [
      '[data-testid="connections-tab-hosts"]',
      '[data-testid="connections-tab-identities"]',
      '[data-testid="connections-tab-logs"]',
    ]) {
      await page.click(tabSel);
      await page.waitForTimeout(200);
      const visibleText = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="connections-view"]');
        return el ? (el as HTMLElement).innerText : '';
      });
      expect(visibleText).not.toMatch(LEAKED_ENGLISH_CONNECTIONS_RE);
    }
  });
});
