import { describe, expect, it, vi } from 'vitest';
import { TERMI_ACTION_DEFINITIONS } from '../../packages/shared/src/index.js';

vi.mock('../../apps/desktop/src/renderer/store/useTermiStore.js', () => ({
  useTermiStore: () => 'en',
}));

import { UI_MESSAGES } from '../../apps/desktop/src/renderer/i18n/messages.js';

function flattenStringLeaves(obj: unknown, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  if (typeof obj === 'string') {
    out.set(prefix, obj);
    return out;
  }
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const nextKey = prefix ? `${prefix}.${k}` : k;
    for (const [leafKey, leafVal] of flattenStringLeaves(v, nextKey)) {
      out.set(leafKey, leafVal);
    }
  }
  return out;
}

// Strict explicit allowlist of keys whose value is legitimately identical in en and vi
// (brand names, technical acronyms, protocol labels, short color codes, or intentionally empty suffixes).
const IDENTICAL_ALLOWLIST = new Set([
  'nav.terminal',
  'badges.quake',
  'settings.searchTabLabels.terminal',
  'settings.searchTabLabels.intellisense',
  'settings.colorBg',
  'settings.colorFg',
  'settings.tabIntellisense',
  'settings.backdropMica',
  'settings.backdropAcrylic',
  'settings.backdropTabbed',
  'settings.syncUrlPlaceholder',
  'settings.updateReasonDisabledVi',
  'settings.defaultTerminalNoteVi',
  'extensions.securityDescSuffix',
  'zeroSecret.providerNames.onepassword',
  'zeroSecret.providerNames.bitwarden',
  'zeroSecret.providerNames.keepassxc',
  'zeroSecret.secretRefPlaceholder',
  'gitSync.cryptoBadge',
]);

// High-signal English UI phrases that must never leak verbatim into `vi` strings.
const FORBIDDEN_EN_PHRASES = [
  'Scrollback Buffer',
  'Right-Click Behavior',
  'Font Size',
  'Per-Profile Overrides',
  'Display Name',
  'Starting Directory',
  'Color Scheme Override',
  'Custom Background Image',
  'Reset Defaults',
  'Reset Profile Overrides',
  'Completion Engine Mode',
  'UI & Suggestion Controls',
  'Completion Popup',
  'Inline Ghost Text',
  'Parameter Documentation',
  'Local Command History',
  'Clear History',
  'Engine Telemetry',
  'Renderer Isolation',
  'OS Credential Protection',
  'Auto-Update',
  'MSIX Identity',
  'Window Ready',
  'Process Tree RAM',
  'Active PTYs',
  'Bytes streamed',
  'Backpressure pauses',
  'Owned PIDs',
  'ConPTY Runtime',
  'Approve Permissions',
  'Test in Sandbox',
  'Validate & Compute',
  'Install Validated Pack',
  'Approval Required',
  'Choose Media',
  'Rollback Pack',
  'Hold Alt to compare',
  'Comparing previous theme',
  'Opaque (Default)',
  'System Default',
  'Start Fresh',
  'Follow Global Theme',
  'Delete Custom Theme',
  'Leave blank to start',
  'Press shortcut',
  'Unbound',
  'Sandboxed WebAssembly',
];

describe('i18n en ↔ vi parity & anti-leak guard', () => {
  const enLeaves = flattenStringLeaves(UI_MESSAGES.en);
  const viLeaves = flattenStringLeaves(UI_MESSAGES.vi);

  it('has exact recursive key parity between en and vi', () => {
    const missingInVi = [...enLeaves.keys()].filter((k) => !viLeaves.has(k));
    const extraInVi = [...viLeaves.keys()].filter((k) => !enLeaves.has(k));
    expect(missingInVi).toEqual([]);
    expect(extraInVi).toEqual([]);
  });

  it('has zero empty translation strings (except explicit optional suffixes)', () => {
    const optionalEmptyKeys = new Set([
      'settings.updateReasonDisabledVi',
      'settings.defaultTerminalNoteVi',
      'extensions.securityDescSuffix',
    ]);
    const emptyEn = [...enLeaves.entries()]
      .filter(([k, v]) => !optionalEmptyKeys.has(k) && v.trim().length === 0)
      .map(([k]) => k);
    const emptyVi = [...viLeaves.entries()]
      .filter(([k, v]) => !optionalEmptyKeys.has(k) && v.trim().length === 0)
      .map(([k]) => k);
    expect(emptyEn).toEqual([]);
    expect(emptyVi).toEqual([]);
  });

  it('contains no untranslated English UI strings in vi locale', () => {
    const identicalUnexpected = [...enLeaves.entries()]
      .filter(([k, enVal]) => {
        if (IDENTICAL_ALLOWLIST.has(k)) return false;
        const viVal = viLeaves.get(k);
        return enVal.trim().length > 0 && viVal === enVal;
      })
      .map(([k, v]) => `${k} = "${v}"`);
    expect(identicalUnexpected).toEqual([]);

    const leakedPhrases: string[] = [];
    for (const [k, viVal] of viLeaves.entries()) {
      for (const phrase of FORBIDDEN_EN_PHRASES) {
        if (viVal.includes(phrase)) {
          leakedPhrases.push(`${k}: leaked "${phrase}" in "${viVal}"`);
        }
      }
    }
    expect(leakedPhrases).toEqual([]);
  });

  it('has complete en/vi labels for every action definition in TERMI_ACTION_DEFINITIONS', () => {
    const missing = TERMI_ACTION_DEFINITIONS.filter(
      (def) => !def.labelEn.trim() || !def.labelVi.trim() || def.labelEn === def.labelVi
    ).map((def) => def.id);
    expect(missing).toEqual([]);
  });
});
