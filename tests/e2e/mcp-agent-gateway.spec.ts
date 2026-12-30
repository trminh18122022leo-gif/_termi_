import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');

const LEAKED_ENGLISH_MCP_RE = new RegExp(
  [
    'Enable Local MCP Server',
    'Registered Local Agents & Permissions',
    'Add Agent',
    'Copy Token',
    'Pending Command Approvals',
    'Approve Agent Command',
    'Approve & Execute',
    'MCP Gateway Audit Log \\(Redacted\\)',
    'Clear Log',
    'Stopped \\(Default Off\\)',
    'Listening \\(127\\.0\\.0\\.1\\)',
    'Read-only \\(default\\)',
    'Write with approval',
  ].join('|'),
  'i'
);

async function postMcp(
  endpointUrl: string,
  token: string,
  method: string,
  params?: Record<string, unknown>,
  id = 1
) {
  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  return { status: res.status, json: await res.json() };
}

test.describe('Termi Prompt 9 — Local RBAC MCP Agent Gateway E2E', () => {
  let electronApp: ElectronApplication;
  let page: Page;
  let userDataDir: string;
  let sessionId: string;

  test.beforeAll(async () => {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-mcp-e2e-'));
    // Pre-seed keepSessionsPrompted so clean quit exits deterministically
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

  test('enables MCP gateway, enforces RBAC, approves/rejects live commands in UI, audits, and verifies vi locale', async () => {
    // 1. Navigate to AI Hub -> MCP sub-tab
    await page.click('[data-testid="nav-ai-hub"]');
    await page.waitForSelector('[data-testid="view-ai-hub"]');
    await page.click('[data-testid="ai-subtab-mcp"]');
    await page.waitForSelector('[data-testid="mcp-gateway-panel"]');

    // OFF by default
    await expect(page.locator('[data-testid="mcp-gateway-status-badge"]')).toContainText('Stopped');

    // 2. Enable MCP Gateway via UI toggle
    await page.click('[data-testid="toggle-mcp-gateway"]');
    await expect(page.locator('[data-testid="mcp-gateway-endpoint"]')).toBeVisible({
      timeout: 10_000,
    });
    const endpointUrl = (await page.locator('[data-testid="mcp-gateway-endpoint"]').textContent())!.trim();
    expect(endpointUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);

    // 3. Verify default read-only agent cannot call send_command
    const initialState = await page.evaluate(() => window.termi.mcpGateway.getState());
    const defaultAgent = initialState.agents.find((a) => a.id === initialState.defaultAgentId)!;
    expect(defaultAgent.role).toBe('read-only');

    const denyRes = await postMcp(endpointUrl, defaultAgent.token, 'tools/call', {
      name: 'send_command',
      arguments: { sessionId, command: 'echo SHOULD_BE_DENIED' },
    });
    expect(denyRes.status).toBe(200);
    expect(denyRes.json.result.isError).toBe(true);

    // 4. Add a new agent with write-with-approval role in UI
    await page.fill('[data-testid="input-new-agent-name"]', 'Codex Local');
    await page.selectOption('[data-testid="select-new-agent-role"]', 'write-with-approval');
    await page.click('[data-testid="btn-add-mcp-agent"]');

    await expect(page.locator('[data-testid="mcp-agents-list"]')).toContainText('Codex Local');
    const afterAdd = await page.evaluate(() => window.termi.mcpGateway.getState());
    const codexAgent = afterAdd.agents.find((a) => a.name === 'Codex Local')!;
    expect(codexAgent).toBeDefined();

    // 5. Reject a pending command in real UI modal
    const rejectReq = postMcp(endpointUrl, codexAgent.token, 'tools/call', {
      name: 'send_command',
      arguments: { sessionId, command: 'echo MCP_E2E_REJECTED' },
    });
    await page.waitForSelector('[data-testid="mcp-approval-modal"]', { timeout: 10_000 });
    await expect(page.locator('[data-testid="mcp-approval-command"]')).toContainText('echo MCP_E2E_REJECTED');
    await expect(page.locator('[data-testid="mcp-approval-hash"]')).toContainText(/^[a-f0-9]{64}$/);
    await page.click('[data-testid="btn-mcp-reject-cmd"]');
    const rejectRes = await rejectReq;
    expect(rejectRes.json.result.isError).toBe(true);

    // 6. Approve a real command in UI modal and verify shell output via read_session_output
    const approveReq = postMcp(endpointUrl, codexAgent.token, 'tools/call', {
      name: 'send_command',
      arguments: { sessionId, command: 'echo MCP_E2E_APPROVED_OK' },
    });
    await page.waitForSelector('[data-testid="mcp-approval-modal"]', { timeout: 10_000 });
    await expect(page.locator('[data-testid="mcp-approval-command"]')).toContainText('echo MCP_E2E_APPROVED_OK');
    await page.click('[data-testid="btn-mcp-approve-cmd"]');
    const approveRes = await approveReq;
    expect(approveRes.json.result.isError).toBe(false);
    expect(approveRes.json.result.structuredContent.approvedBy).toBe('user-ui');

    // Give shell time to execute & flush into PTY Host ring buffer
    await page.waitForTimeout(900);
    const readRes = await postMcp(endpointUrl, codexAgent.token, 'tools/call', {
      name: 'read_session_output',
      arguments: { sessionId, maxLines: 60 },
    });
    expect(readRes.json.result.structuredContent.untrustedOutput).toBe(true);
    expect(readRes.json.result.structuredContent.content).toContain('MCP_E2E_APPROVED_OK');

    // 7. Verify audit log shows denied, rejected, approved, allowed
    const auditPanel = page.locator('[data-testid="mcp-gateway-audit-list"]');
    await expect(auditPanel).toContainText('Denied');
    await expect(auditPanel).toContainText('Rejected');
    await expect(auditPanel).toContainText('Approved');
    await expect(auditPanel).toContainText('Allowed');

    // Layout sanity at 1440x900: no horizontal overflow
    const overflow = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="mcp-gateway-panel"]');
      return el ? el.scrollWidth - el.clientWidth : 0;
    });
    expect(overflow).toBeLessThanOrEqual(2);

    // 8. Switch locale to vi via Settings UI and assert 0 leaked EN strings in MCP Gateway panel + approval modal
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    await page.selectOption('[data-testid="select-locale"]', 'vi');
    await page.waitForTimeout(250);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);

    const panelTextVi = await page.locator('[data-testid="mcp-gateway-panel"]').innerText();
    expect(panelTextVi).not.toMatch(LEAKED_ENGLISH_MCP_RE);

    // Trigger pending approval in vi locale and check modal text
    const viPendingReq = postMcp(endpointUrl, codexAgent.token, 'tools/call', {
      name: 'send_command',
      arguments: { sessionId, command: 'echo VI_MODAL_CHECK' },
    });
    await page.waitForSelector('[data-testid="mcp-approval-modal"]', { timeout: 10_000 });
    const modalTextVi = await page.locator('[data-testid="mcp-approval-modal"]').innerText();
    expect(modalTextVi).not.toMatch(LEAKED_ENGLISH_MCP_RE);
    await page.click('[data-testid="btn-mcp-reject-cmd"]');
    await viPendingReq;
  });
});
