import { z } from 'zod';
import { TermiThemeSchema } from '../themes/schema.js';
import { CommunityPackSnippetSchema } from './community-pack.js';

/**
 * Termi Plugin SDK v2 — Signed `.termi-pack.json` Schema, Permission Catalog & Canonical JSON.
 *
 * Pure browser + Node ES module (ZERO `node:*` imports, ZERO DOM globals).
 * - Detached Ed25519 signature over deterministic canonical JSON (`canonicalizeTermiPackPayload`).
 * - Strict relative asset path validation (blocks `..`, backslashes, absolute/drive/UNC paths).
 * - Explicit least-privilege permission catalog separating low-risk vs sensitive capabilities.
 * - Zero arbitrary JavaScript/CSS/HTML execution.
 */

export const MAX_SIGNED_PACK_BYTES = 4 * 1024 * 1024; // 4 MB

export const TermiPackPermissionSchema = z.enum([
  'theme.register',
  'snippet.register',
  'keymap.register',
  'wasm.execute',
  'terminal.read_output',
  'terminal.transform_line',
  'workspace.read_metadata',
]);

export type TermiPackPermission = z.infer<typeof TermiPackPermissionSchema>;

export type TermiPackPermissionRisk = 'low' | 'sensitive';

export interface TermiPackPermissionMeta {
  id: TermiPackPermission;
  risk: TermiPackPermissionRisk;
  hostImports: readonly string[];
}

export const TERMI_PACK_PERMISSION_CATALOG: Readonly<
  Record<TermiPackPermission, TermiPackPermissionMeta>
> = {
  'theme.register': {
    id: 'theme.register',
    risk: 'low',
    hostImports: [],
  },
  'snippet.register': {
    id: 'snippet.register',
    risk: 'low',
    hostImports: [],
  },
  'keymap.register': {
    id: 'keymap.register',
    risk: 'low',
    hostImports: [],
  },
  'wasm.execute': {
    id: 'wasm.execute',
    risk: 'low',
    hostImports: ['termi.log_metric'],
  },
  'terminal.read_output': {
    id: 'terminal.read_output',
    risk: 'sensitive',
    hostImports: ['termi.read_output_len'],
  },
  'terminal.transform_line': {
    id: 'terminal.transform_line',
    risk: 'sensitive',
    hostImports: ['termi.transform_line_emit'],
  },
  'workspace.read_metadata': {
    id: 'workspace.read_metadata',
    risk: 'sensitive',
    hostImports: ['termi.read_workspace_hash'],
  },
};

export const TERMI_SDK_HOST_IMPORT_PERMISSIONS: Readonly<Record<string, TermiPackPermission>> = {
  'termi.log_metric': 'wasm.execute',
  'termi.read_output_len': 'terminal.read_output',
  'termi.transform_line_emit': 'terminal.transform_line',
  'termi.read_workspace_hash': 'workspace.read_metadata',
};

/**
 * Validates that a pack asset path is strictly relative, POSIX-style, and free of traversal.
 */
export function isSafeRelativeAssetPath(relPath: string): boolean {
  if (typeof relPath !== 'string') return false;
  if (relPath.length === 0 || relPath.length > 240) return false;
  // Reject control chars / null bytes
  if (/[\x00-\x1f\x7f]/.test(relPath)) return false;
  // Reject backslashes (Windows traversal / UNC)
  if (relPath.includes('\\')) return false;
  // Reject leading slash (absolute POSIX path) or UNC
  if (relPath.startsWith('/')) return false;
  // Reject Windows drive letter prefixes (e.g. C: or C:/)
  if (/^[A-Za-z]:/.test(relPath)) return false;
  // Reject URL schemes
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(relPath)) return false;

  const segments = relPath.split('/');
  for (const seg of segments) {
    if (seg.length === 0 || seg === '.' || seg === '..') {
      return false;
    }
  }
  return true;
}

export const TermiPackSafePathSchema = z
  .string()
  .min(1)
  .max(240)
  .refine(isSafeRelativeAssetPath, {
    message: 'Asset path must be a safe relative POSIX path without traversal (..).',
  });

export const TermiPackSha256Schema = z.string().regex(/^[a-f0-9]{64}$/);

export const TermiPackKeymapBindingSchema = z
  .object({
    action: z.string().min(1).max(80),
    shortcut: z.string().min(1).max(64),
  })
  .strict();

export const TermiPackThemeAssetSchema = z
  .object({
    path: TermiPackSafePathSchema,
    sha256: TermiPackSha256Schema,
    byteLength: z.number().int().min(1).max(256 * 1024),
    theme: TermiThemeSchema,
  })
  .strict();

export const TermiPackSnippetAssetSchema = z
  .object({
    path: TermiPackSafePathSchema,
    sha256: TermiPackSha256Schema,
    byteLength: z.number().int().min(1).max(256 * 1024),
    items: z.array(CommunityPackSnippetSchema).min(1).max(30),
  })
  .strict();

export const TermiPackKeymapAssetSchema = z
  .object({
    path: TermiPackSafePathSchema,
    sha256: TermiPackSha256Schema,
    byteLength: z.number().int().min(1).max(128 * 1024),
    bindings: z.array(TermiPackKeymapBindingSchema).min(1).max(30),
  })
  .strict();

export const TermiPackWasmAssetSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/),
    name: z.string().min(1).max(80),
    path: TermiPackSafePathSchema,
    sha256: TermiPackSha256Schema,
    byteLength: z.number().int().min(8).max(2 * 1024 * 1024),
    exportName: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/),
    maxMemoryPages: z.number().int().min(1).max(256).default(16),
    timeoutMs: z.number().int().min(50).max(1000).default(250),
    requiredPermissions: z.array(TermiPackPermissionSchema).min(1).max(8),
    wasmBase64: z
      .string()
      .min(8)
      .max(3_000_000)
      .regex(/^[A-Za-z0-9+/=]+$/),
  })
  .strict();

export const TermiPackAssetsSchema = z
  .object({
    themes: z.array(TermiPackThemeAssetSchema).max(8).optional(),
    snippets: z.array(TermiPackSnippetAssetSchema).max(16).optional(),
    keymaps: z.array(TermiPackKeymapAssetSchema).max(8).optional(),
    wasmModules: z.array(TermiPackWasmAssetSchema).max(8).optional(),
  })
  .strict();

export const TermiPackPublisherSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/),
    name: z.string().min(1).max(80),
    keyId: TermiPackSha256Schema,
  })
  .strict();

export const TermiPackSignatureSchema = z
  .object({
    algorithm: z.literal('ed25519'),
    keyId: TermiPackSha256Schema,
    publicKeyPem: z.string().min(60).max(512),
    value: z.string().min(64).max(256),
    signedAt: z.string().min(10).max(40),
  })
  .strict();

export const TermiUnsignedPackSchema = z
  .object({
    schemaVersion: z.literal(2),
    format: z.literal('termi-pack'),
    id: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/),
    name: z.string().min(1).max(80),
    version: z.string().regex(/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/),
    publisher: TermiPackPublisherSchema,
    description: z.string().min(1).max(320),
    license: z.enum(['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'CC-BY-4.0']),
    engines: z
      .object({
        termi: z.string().min(1).max(32),
      })
      .strict(),
    permissions: z.array(TermiPackPermissionSchema).max(16),
    assets: TermiPackAssetsSchema,
  })
  .strict();

export type TermiUnsignedPack = z.infer<typeof TermiUnsignedPackSchema>;

export const TermiSignedPackSchema = TermiUnsignedPackSchema.extend({
  signature: TermiPackSignatureSchema,
}).strict();

export type TermiSignedPack = z.infer<typeof TermiSignedPackSchema>;
export type TermiPackWasmAsset = z.infer<typeof TermiPackWasmAssetSchema>;
export type TermiPackSignature = z.infer<typeof TermiPackSignatureSchema>;

export type SignedPackErrorCode =
  | 'INVALID_JSON'
  | 'PAYLOAD_TOO_LARGE'
  | 'FORBIDDEN_KEY'
  | 'PATH_TRAVERSAL'
  | 'INVALID_MANIFEST'
  | 'UNSIGNED_PACK'
  | 'UNSUPPORTED_SIGNATURE_ALGORITHM'
  | 'UNTRUSTED_PUBLISHER'
  | 'KEY_ID_MISMATCH'
  | 'INVALID_SIGNATURE'
  | 'CHECKSUM_MISMATCH'
  | 'PERMISSION_MISMATCH'
  | 'WASM_VALIDATION_FAILED'
  | 'PERMISSION_APPROVAL_REQUIRED';

const FORBIDDEN_PACK_KEY_SET = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'script',
  'javascript',
  'eval',
  'html',
  'customCss',
  'glsl',
  'hlsl',
  'executable',
  'privateKey',
]);

/**
 * Recursively serializes a JSON-compatible value deterministically with
 * lexicographically sorted object keys and `undefined` object properties omitted.
 */
export function canonicalizeTermiPackPayload(value: unknown): string {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'boolean' || t === 'string') return JSON.stringify(value);
  if (t === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('Non-finite numbers are not allowed in canonical pack JSON.');
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalizeTermiPackPayload(item))).join(',')}]`;
  }
  if (t === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const parts: string[] = [];
    for (const k of keys) {
      parts.push(`${JSON.stringify(k)}:${canonicalizeTermiPackPayload(obj[k])}`);
    }
    return `{${parts.join(',')}}`;
  }
  return 'null';
}

/**
 * Recursively scans parsed JSON object keys (never string values) for forbidden
 * executable or prototype-pollution keys.
 */
export function findForbiddenPackKey(value: unknown, depth = 0): string | null {
  if (depth > 32 || value === null || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findForbiddenPackKey(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  const obj = value as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_PACK_KEY_SET.has(key)) {
      return key;
    }
    const hit = findForbiddenPackKey(obj[key], depth + 1);
    if (hit) return hit;
  }
  return null;
}

/**
 * Extracts all declared asset `path` strings from untrusted parsed JSON so
 * path traversal can be rejected early with a clear `PATH_TRAVERSAL` error code.
 */
export function collectPackAssetPaths(raw: unknown): string[] {
  const paths: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return paths;
  const assets = (raw as Record<string, unknown>).assets;
  if (!assets || typeof assets !== 'object' || Array.isArray(assets)) return paths;
  const assetsObj = assets as Record<string, unknown>;
  for (const groupKey of ['themes', 'snippets', 'keymaps', 'wasmModules']) {
    const group = assetsObj[groupKey];
    if (!Array.isArray(group)) continue;
    for (const entry of group) {
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const p = (entry as Record<string, unknown>).path;
        if (typeof p === 'string') {
          paths.push(p);
        }
      }
    }
  }
  return paths;
}
