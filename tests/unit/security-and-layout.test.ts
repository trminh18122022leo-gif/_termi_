import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AUTHORIZATION_POLICIES,
  redactSensitiveText,
  validateSafeExternalUrl,
} from '../../packages/shared/src/index.js';
import {
  createPlatformAdapter,
  LinuxPlatformAdapter,
  MacOsPlatformAdapter,
  WindowsPlatformAdapter,
} from '../../packages/platform/src/index.js';
import {
  collectLeafPanes,
  createLeafPane,
  getAdjacentLeafId,
  removePaneNode,
  splitPaneNode,
  updateSplitRatio,
} from '../../apps/desktop/src/renderer/terminal/paneTree.js';
import type { PaneNode } from '../../packages/shared/src/index.js';

describe('Security Policies & Sanitization', () => {
  it('blocks unsafe external URL schemes and allows https/http', () => {
    expect(validateSafeExternalUrl('https://github.com/xtermjs/xterm.js').ok).toBe(true);
    expect(validateSafeExternalUrl('http://localhost:3000').ok).toBe(true);
    expect(validateSafeExternalUrl('javascript:alert(1)').ok).toBe(false);
    expect(validateSafeExternalUrl('file:///C:/Windows/System32/cmd.exe').ok).toBe(false);
    expect(validateSafeExternalUrl('ms-msdt:/id').ok).toBe(false);
  });

  it('redacts sensitive tokens and private keys from diagnostic text', () => {
    const raw = 'api_key=supersecretvalue12345 and ghp_abcdefghijklmnopqrstuvwxyz123456';
    const redacted = redactSensitiveText(raw);
    expect(redacted).not.toContain('supersecretvalue12345');
    expect(redacted).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz123456');
    expect(redacted).toContain('[REDACTED]');
  });

  it('requires explicit confirmation for non-interactive command execution origins', () => {
    expect(DEFAULT_AUTHORIZATION_POLICIES['user-interactive'].allowAutoExecute).toBe(true);
    expect(DEFAULT_AUTHORIZATION_POLICIES['workflow-automation'].allowAutoExecute).toBe(false);
    expect(DEFAULT_AUTHORIZATION_POLICIES['ai-agent'].allowAutoExecute).toBe(false);
    expect(DEFAULT_AUTHORIZATION_POLICIES.plugin.allowAutoExecute).toBe(false);
  });
});

describe('Platform Adapters & Default Terminal Policy', () => {
  it('enforces disabled default-terminal auto-registration across all platforms', () => {
    const adapters = [
      new WindowsPlatformAdapter(),
      new MacOsPlatformAdapter(),
      new LinuxPlatformAdapter(),
    ];
    for (const adapter of adapters) {
      const policy = adapter.getDefaultTerminalPolicy();
      expect(policy.autoRegistrationEnabled).toBe(false);
      expect(policy.phase1RegistrationImplemented).toBe(false);
    }
  });

  it('discovers real installed shells on the local platform', async () => {
    const adapter = createPlatformAdapter();
    const shells = await adapter.discoverShells();
    expect(shells.length).toBeGreaterThan(0);
    expect(shells.some((s) => s.isDefault)).toBe(true);
    if (process.platform === 'win32') {
      const kinds = shells.map((s) => s.shellKind);
      expect(kinds).toContain('cmd');
      expect(kinds).toContain('powershell');
    }
  });
});

describe('Split-Pane Layout Tree', () => {
  it('splits, resizes, navigates, and removes panes cleanly', () => {
    const leaf1 = createLeafPane('s1', 'p1') as Extract<PaneNode, { type: 'leaf' }>;
    const leaf2 = createLeafPane('s2', 'p1') as Extract<PaneNode, { type: 'leaf' }>;
    const leaf3 = createLeafPane('s3', 'p1') as Extract<PaneNode, { type: 'leaf' }>;

    const splitV = splitPaneNode(leaf1, leaf1.id, 'vertical', leaf2);
    expect(splitV.type).toBe('split');
    expect(collectLeafPanes(splitV)).toHaveLength(2);

    const splitVH = splitPaneNode(splitV, leaf2.id, 'horizontal', leaf3);
    expect(collectLeafPanes(splitVH)).toHaveLength(3);

    const resized = updateSplitRatio(splitVH, splitVH.id, 0.99);
    expect(resized.type === 'split' && resized.ratio).toBe(0.82);

    expect(getAdjacentLeafId(splitVH, leaf1.id, 1)).toBe(leaf2.id);
    expect(getAdjacentLeafId(splitVH, leaf1.id, -1)).toBe(leaf3.id);

    const afterRemove = removePaneNode(splitVH, leaf2.id)!;
    expect(collectLeafPanes(afterRemove).map((l) => l.sessionId)).toEqual(['s1', 's3']);
  });
});
