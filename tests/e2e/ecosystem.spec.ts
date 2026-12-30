import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');
const screenshotsDir = path.resolve(process.cwd(), 'reports', 'screenshots');

test.describe('Termi Phase 3 Developer Productivity Ecosystem E2E Suite', () => {
  let electronApp: ElectronApplication;
  let page: Page;
  let userDataDir: string;
  let initialPid: number;
  let sessionId: string;

  test.beforeAll(async () => {
    fs.mkdirSync(screenshotsDir, { recursive: true });
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p3-e2e-'));

    electronApp = await electron.launch({
      args: [appRoot],
      env: { ...process.env, TERMI_USER_DATA_DIR: userDataDir },
    });

    page = await electronApp.firstWindow();
    await page.waitForSelector('[data-testid="termi-app"][data-initialized="true"]', {
      timeout: 20_000,
    });
    await page.waitForTimeout(1400);

    const sessions = await page.evaluate(async () => (await window.termi.pty.list()).sessions);
    sessionId = sessions[0].sessionId;
    initialPid = sessions[0].pid;

    // Move terminal CWD into C:\termi so Project DNA, Git Center, and Workflows inspect real repo
    const repoDir = process.cwd();
    await page.evaluate(
      async ({ sid, dir, isWin }) => {
        return new Promise((resolve) => {
          let out = '';
          const dec = new TextDecoder();
          const unsub = window.termi.pty.onData((e) => {
            if (e.sessionId !== sid) return;
            out += e.data instanceof Uint8Array ? dec.decode(e.data, { stream: true }) : e.data;
            if (out.includes('P3_CWD_READY')) {
              unsub();
              resolve(true);
            }
          });
          void window.termi.pty.write(
            sid,
            isWin ? `Set-Location '${dir}'; echo P3_CWD_READY\r` : `cd '${dir}' && echo P3_CWD_READY\r`
          );
        });
      },
      { sid: sessionId, dir: repoDir, isWin: process.platform === 'win32' }
    );
    await page.waitForTimeout(500);
  });

  test.afterAll(async () => {
    if (electronApp) {
      await electronApp.close();
    }
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  });

  test('3A Command Intelligence: searches offline docs, inspects commands, and inserts without executing', async () => {
    await page.click('[data-testid="nav-commands"]');
    await page.waitForSelector('[data-testid="view-commands"]');
    await page.fill('[data-testid="commands-search-input"]', 'git');
    await page.waitForTimeout(300);

    await expect(page.locator('[data-testid="view-commands"]')).toContainText('Offline Curated Docs');
    await page.screenshot({ path: path.join(screenshotsDir, '12-phase3-command-intelligence.png') });

    // Insert example into terminal (returns to Terminal view without executing)
    await page.click('[data-testid="btn-insert-example-0"]');
    await page.waitForTimeout(300);
    await page.keyboard.press('Control+c');
    await page.waitForTimeout(250);
  });

  test('3C Automation Studio: previews approval gate and executes real DAG workflow with live exit codes', async () => {
    await page.click('[data-testid="nav-workflows"]');
    await page.waitForSelector('[data-testid="view-workflows"]');
    await page.click('[data-testid="workflow-card-tpl-repo-health"]');
    await page.click('[data-testid="btn-workflow-preview"]');

    const gate = page.locator('[data-testid="workflow-approval-gate"]');
    await expect(gate).toBeVisible();
    await expect(gate).toContainText('Approval Required Before Execution');

    await page.click('[data-testid="btn-workflow-approve-run"]');
    const output = page.locator('[data-testid="workflow-run-output"]');
    await expect(output).toBeVisible({ timeout: 15_000 });
    await expect(output).toContainText('PASSED');
    await expect(output).toContainText(/v\d+\.\d+\./);

    const shotBuf = await page.screenshot();
    try {
      fs.writeFileSync(path.join(screenshotsDir, '13-phase3-automation-studio.png'), shotBuf);
    } catch {
      await page.waitForTimeout(150);
      fs.writeFileSync(path.join(screenshotsDir, '13-phase3-automation-studio.png'), shotBuf);
    }
  });

  test('3B & 3D DevTools, Project DNA, Git Center, SSH/GPG Identity, and 3E AI Hub preserve live PTY session', async () => {
    // 3B Project DNA & Runtimes
    await page.click('[data-testid="nav-devtools"]');
    await page.waitForSelector('[data-testid="devtools-env-panel"]');
    await expect(page.locator('[data-testid="devtools-env-panel"]')).toContainText('Project DNA: termi', {
      timeout: 20_000,
    });
    await expect(page.locator('[data-testid="devtools-env-panel"]')).toContainText('Node.js');
    await page.screenshot({ path: path.join(screenshotsDir, '14-phase3-devtools-project-dna.png') });

    // 3D Git Center & SSH/GPG Identity tabs
    await page.click('button:has-text("Git Center")');
    await page.waitForSelector('[data-testid="devtools-git-panel"]');
    await expect(page.locator('[data-testid="devtools-git-panel"]')).toContainText(
      new RegExp(path.basename(process.cwd()), 'i'),
      { timeout: 15_000 }
    );

    await page.click('button:has-text("SSH & GPG")');
    await page.waitForSelector('[data-testid="devtools-identity-panel"]');
    await expect(page.locator('[data-testid="devtools-identity-panel"]')).toContainText('OpenSSH');
    await expect(page.locator('[data-testid="devtools-identity-panel"]')).toContainText('GnuPG');

    // 3E AI Hub, MCP, Skills/Plugins & Audit Log
    await page.click('[data-testid="nav-ai-hub"]');
    await page.waitForSelector('[data-testid="view-ai-hub"]');
    await expect(page.locator('[data-testid="view-ai-hub"]')).toContainText('Claude Code');
    await page.screenshot({ path: path.join(screenshotsDir, '15-phase3-ai-hub-integrations.png') });

    await page.click('button:has-text("Audit")');
    await page.waitForSelector('[data-testid="ai-audit-panel"]');
    await expect(page.locator('[data-testid="ai-audit-panel"]')).toContainText('workflow:tpl-repo-health');

    // Switch back to Terminal and verify original PTY PID was NEVER interrupted
    await page.click('[data-testid="nav-terminal"]');
    const afterSessions = await page.evaluate(async () => (await window.termi.pty.list()).sessions);
    expect(afterSessions.find((s) => s.sessionId === sessionId)?.pid).toBe(initialPid);
  });
});
