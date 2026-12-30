import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');
const cliPath = path.resolve(process.cwd(), 'scripts', 'termi-pack-cli.mjs');
const helloWasmExample = path.resolve(process.cwd(), 'examples', 'termi-packs', 'hello-wasm-pack');

test.describe('Prompt 20 — Signed Plugin SDK (.termi-pack.json), Permission Modal & WASM Sandbox E2E', () => {
  let electronApp: ElectronApplication;
  let page: Page;
  let userDataDir: string;
  let packWorkDir: string;
  let publicKeyPem: string;
  let fingerprint: string;
  let signedPackJson: string;
  let unsignedPackJson: string;
  let tamperedPackJson: string;
  const pageErrors: string[] = [];

  test.beforeAll(async () => {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p20-e2e-'));
    packWorkDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p20-packs-'));

    const keygen = JSON.parse(
      execFileSync(process.execPath, [cliPath, 'keygen', '--out', packWorkDir, '--name', 'e2e'], {
        encoding: 'utf8',
      })
    );
    publicKeyPem = fs.readFileSync(keygen.publicKeyPath, 'utf8');
    fingerprint = keygen.fingerprint;

    const unsignedFile = path.join(packWorkDir, 'hello.unsigned.termi-pack.json');
    const signedFile = path.join(packWorkDir, 'hello.signed.termi-pack.json');
    execFileSync(process.execPath, [cliPath, 'bundle', helloWasmExample, '--out', unsignedFile]);
    unsignedPackJson = fs.readFileSync(unsignedFile, 'utf8');

    execFileSync(
      process.execPath,
      [cliPath, 'sign', unsignedFile, '--key', keygen.privateKeyPath, '--out', signedFile]
    );
    signedPackJson = fs.readFileSync(signedFile, 'utf8');

    const tamperedObj = JSON.parse(signedPackJson);
    tamperedObj.description = `${tamperedObj.description} [tampered]`;
    tamperedPackJson = JSON.stringify(tamperedObj, null, 2);

    electronApp = await electron.launch({
      args: [appRoot],
      env: { ...process.env, TERMI_USER_DATA_DIR: userDataDir },
    });
    page = await electronApp.firstWindow();
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.setViewportSize({ width: 1360, height: 860 });
    await page.waitForSelector('[data-testid="termi-app"][data-initialized="true"]', {
      timeout: 25_000,
    });
    await page.waitForSelector('[data-testid="nav-ai-hub"]', { timeout: 15_000 });
    await page.waitForTimeout(800);
  });

  test.afterAll(async () => {
    if (electronApp) await electronApp.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(packWorkDir, { recursive: true, force: true });
    } catch {}
  });

  test('adds trusted Ed25519 key, rejects unsigned/tampered packs, approves permissions, and runs signed WASM plugin', async () => {
    // Open AI Hub -> Local Skills (lazy-loads ExtensionsManagerPanel)
    const aiHubBtn = page.locator('[data-testid="nav-ai-hub"]');
    await aiHubBtn.waitFor({ state: 'visible' });
    await expect(async () => {
      await aiHubBtn.click();
      await expect(page.locator('[data-testid="view-ai-hub"]')).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 15_000 });
    await page.click('button:has-text("Local Skills")');
    await page.waitForSelector('[data-testid="signed-packs-section"]', { timeout: 15_000 });

    // 1. Add local trusted Ed25519 public key
    await page.fill('[data-testid="input-trusted-publisher-label"]', 'E2E Local Lab');
    await page.fill('[data-testid="input-trusted-publisher-pem"]', publicKeyPem);
    await page.click('[data-testid="btn-add-trusted-publisher"]');
    await expect(page.locator('[data-testid="trusted-publishers-list"]')).toContainText(fingerprint);

    // 2. Reject unsigned pack (UNSIGNED_PACK)
    await page.fill('[data-testid="input-signed-pack-json"]', unsignedPackJson);
    await page.click('[data-testid="btn-verify-signed-pack"]');
    await expect(page.locator('[data-testid="signed-pack-feedback"]')).toContainText('UNSIGNED_PACK');
    await expect(page.locator('[data-testid="signed-pack-permission-modal"]')).toBeHidden();

    // 3. Reject tampered pack (INVALID_SIGNATURE)
    await page.fill('[data-testid="input-signed-pack-json"]', tamperedPackJson);
    await page.click('[data-testid="btn-verify-signed-pack"]');
    await expect(page.locator('[data-testid="signed-pack-feedback"]')).toContainText('INVALID_SIGNATURE');
    await expect(page.locator('[data-testid="signed-pack-permission-modal"]')).toBeHidden();

    // 4. Valid signed pack -> opens Permission Approval Modal with fingerprint & permissions
    await page.fill('[data-testid="input-signed-pack-json"]', signedPackJson);
    await page.click('[data-testid="btn-verify-signed-pack"]');
    const modal = page.locator('[data-testid="signed-pack-permission-modal"]');
    await expect(modal).toBeVisible();
    await expect(modal).toContainText(fingerprint);
    await expect(modal).toContainText('wasm.execute');
    await expect(modal).toContainText('terminal.read_output');

    // Approve & install
    await page.click('[data-testid="btn-approve-signed-pack-install"]');
    await expect(modal).toBeHidden();
    await expect(page.locator('[data-testid="installed-signed-packs"]')).toContainText('Hello WASM Word Counter');

    // Run signed WASM module in isolated Worker sandbox ("hello termi signed wasm plugin" = 5 words)
    await page.click('[data-testid="btn-run-signed-wasm-example.hello-wasm-pack-word-counter"]');
    await expect(page.locator('[data-testid="signed-wasm-result"]')).toContainText('result=5');

    // Verify Vietnamese locale rendering inside signed-packs-section (0 leaked EN labels)
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    await page.selectOption('[data-testid="select-locale"]', 'vi');
    await page.click('[data-testid="settings-nav-extensions"]');
    const viSection = page.locator('[data-testid="settings-modal"] [data-testid="signed-packs-section"]');
    await expect(viSection).toBeVisible();
    await expect(viSection).toContainText('Nhà phát hành tin cậy cục bộ');
    await expect(viSection).toContainText('Xác minh chữ ký & Xem quyền');
    await expect(viSection).not.toContainText('Local Trusted Publishers');
    await expect(viSection).not.toContainText('Verify Signature & Review Permissions');

    expect(pageErrors).toEqual([]);
  });
});
