import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');

const LEAKED_EN_PF_RE = new RegExp(
  [
    'SSH Port Forwarding & Tunnels',
    'New Tunnel',
    'Forwarding Mode',
    'Local Forward \\(-L\\)',
    'Remote Forward \\(-R\\)',
    'Dynamic SOCKS5 \\(-D\\)',
    'Bind Address',
    'Save Tunnel',
    'Jump Host Chain \\(ProxyJump\\)',
    'Enable SSH Agent Forwarding',
    'Security warning:',
  ].join('|'),
  'i'
);

test.describe('Termi v0.4.0 Session 2 — Port Forwarding & Jump Host Wizard E2E', () => {
  let electronApp: ElectronApplication;
  let page: Page;
  let userDataDir: string;
  let busyServer: net.Server;
  let busyPort = 0;

  test.beforeAll(async () => {
    // Occupy a loopback port so we can prove real EADDRINUSE detection in UI
    busyServer = net.createServer();
    await new Promise<void>((resolve) => busyServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = busyServer.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind busy port');
    busyPort = addr.port;

    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-pf-e2e-'));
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
    if (busyServer) {
      await new Promise<void>((resolve) => busyServer.close(() => resolve()));
    }
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  });

  test('builds 2-hop Jump Host chain, shows ForwardAgent/LAN warnings, catches EADDRINUSE, and verifies vi locale', async () => {
    await page.click('[data-testid="nav-connections"]');
    await page.waitForSelector('[data-testid="connections-view"]');

    // Create bastion-1 & bastion-2
    for (const [alias, ip] of [
      ['bastion-1', '198.51.100.10'],
      ['bastion-2', '10.0.0.20'],
    ]) {
      await page.click('[data-testid="conn-add-host-btn"]');
      await page.fill('[data-testid="conn-host-alias-input"]', alias);
      await page.fill('[data-testid="conn-host-hostname-input"]', ip);
      await page.click('[data-testid="conn-host-save-btn"]');
      await page.waitForSelector(`[data-testid="conn-host-row-${alias}"]`);
    }

    // Create target-app with 2-hop Jump Host Wizard + verify ForwardAgent default OFF & warning
    await page.click('[data-testid="conn-add-host-btn"]');
    await page.fill('[data-testid="conn-host-alias-input"]', 'target-app');
    await page.fill('[data-testid="conn-host-hostname-input"]', '10.0.1.30');

    const b1Val = await page
      .locator('[data-testid="conn-jump-add-select"] option', { hasText: 'bastion-1' })
      .getAttribute('value');
    await page.selectOption('[data-testid="conn-jump-add-select"]', b1Val!);
    await page.click('[data-testid="conn-jump-add-btn"]');

    const b2Val = await page
      .locator('[data-testid="conn-jump-add-select"] option', { hasText: 'bastion-2' })
      .getAttribute('value');
    await page.selectOption('[data-testid="conn-jump-add-select"]', b2Val!);
    await page.click('[data-testid="conn-jump-add-btn"]');

    const chainText = await page.textContent('[data-testid="conn-jump-chain"]');
    expect(chainText).toContain('bastion-1');
    expect(chainText).toContain('bastion-2');

    // ForwardAgent must default to OFF
    expect(await page.isChecked('[data-testid="conn-forward-agent-checkbox"]')).toBe(false);
    await expect(page.locator('[data-testid="conn-forward-agent-warning"]')).toHaveCount(0);

    // Turning ForwardAgent ON shows explicit security warning
    await page.click('[data-testid="conn-forward-agent-checkbox"]');
    await expect(page.locator('[data-testid="conn-forward-agent-warning"]')).toBeVisible();

    await page.click('[data-testid="conn-host-save-btn"]');
    await page.waitForSelector('[data-testid="conn-host-row-target-app"]');

    // Switch to Port Forwarding tab
    await page.click('[data-testid="connections-tab-tunnels"]');
    await page.waitForSelector('[data-testid="conn-tunnels-panel"]');

    const targetHostVal = await page
      .locator('[data-testid="pf-host-select"] option', { hasText: 'target-app' })
      .getAttribute('value');

    // Verify 0.0.0.0 LAN exposure warning
    await page.fill('[data-testid="pf-bind-input"]', '0.0.0.0');
    await expect(page.locator('[data-testid="pf-bind-warning"]')).toBeVisible();
    await page.fill('[data-testid="pf-bind-input"]', '127.0.0.1');
    await expect(page.locator('[data-testid="pf-bind-warning"]')).toHaveCount(0);

    // Create Local (-L) bound to the occupied busyPort
    await page.fill('[data-testid="pf-name-input"]', 'busy-local');
    await page.selectOption('[data-testid="pf-host-select"]', targetHostVal!);
    await page.selectOption('[data-testid="pf-mode-select"]', 'local');
    await page.fill('[data-testid="pf-local-port-input"]', String(busyPort));
    await page.click('[data-testid="pf-save-btn"]');
    await page.waitForSelector('[data-testid="pf-rule-row-busy-local"]');

    // Create Remote (-R) and Dynamic SOCKS5 (-D) rules
    await page.fill('[data-testid="pf-name-input"]', 'rev-svc');
    await page.selectOption('[data-testid="pf-host-select"]', targetHostVal!);
    await page.selectOption('[data-testid="pf-mode-select"]', 'remote');
    await page.fill('[data-testid="pf-local-port-input"]', '3000');
    await page.fill('[data-testid="pf-remote-port-input"]', '9000');
    await page.click('[data-testid="pf-save-btn"]');
    await page.waitForSelector('[data-testid="pf-rule-row-rev-svc"]');

    await page.fill('[data-testid="pf-name-input"]', 'socks-lan');
    await page.selectOption('[data-testid="pf-host-select"]', targetHostVal!);
    await page.selectOption('[data-testid="pf-mode-select"]', 'dynamic');
    await page.fill('[data-testid="pf-local-port-input"]', '1088');
    await page.click('[data-testid="pf-save-btn"]');
    await page.waitForSelector('[data-testid="pf-rule-row-socks-lan"]');

    // Start busy-local -> must immediately show EADDRINUSE error (no infinite retry)
    await page.click('[data-testid="pf-toggle-busy-local"]');
    await expect(page.locator('[data-testid="pf-status-busy-local"]')).toHaveText('Error');
    await expect(page.locator('[data-testid="pf-error-busy-local"]')).toContainText('EADDRINUSE');

    // Switch locale to Vietnamese via real Settings UI and assert 0 leaked EN strings
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    await page.selectOption('[data-testid="select-locale"]', 'vi');
    await page.waitForTimeout(250);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);

    const tunnelsTextVi = await page.locator('[data-testid="conn-tunnels-panel"]').innerText();
    expect(tunnelsTextVi).not.toMatch(LEAKED_EN_PF_RE);
  });
});
