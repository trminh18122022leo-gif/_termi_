import { z } from 'zod';
import { TermiThemePackAmbientSchema, TermiThemeSchema } from '../themes/schema.js';

/**
 * Wave 4 Two-Tier Secure Extensibility Schemas:
 * - Tier 1: Declarative Zero-Code Community Packs (`.termi-pack.json`, strictly Zod v4 validated).
 * - Tier 2: Capability-Gated WebAssembly (WASM) Sandbox Plugin Manifests (inspired by Zellij).
 *
 * Pure browser + Node ES (zero `node:*` imports).
 * Zero arbitrary JavaScript / CSS / HTML execution permitted in either tier.
 */

export const MAX_COMMUNITY_PACK_BYTES = 512 * 1024;

export const CommunityPackWorkflowSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9._-]{2,64}$/),
    name: z.string().min(1).max(100),
    description: z.string().max(260),
    steps: z
      .array(
        z
          .object({
            id: z.string().regex(/^[a-z0-9._-]{1,48}$/),
            name: z.string().min(1).max(80),
            command: z.string().min(1).max(512),
            dependsOn: z.array(z.string().max(48)).max(8).optional(),
          })
          .strict()
      )
      .min(1)
      .max(20),
  })
  .strict();

export const CommunityPackSnippetSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9._-]{2,64}$/),
    title: z.string().min(1).max(100),
    description: z.string().max(240),
    template: z.string().min(1).max(512),
    category: z.string().max(40).default('general'),
  })
  .strict();

export const CommunityPackCliSpecSchema = z
  .object({
    command: z.string().regex(/^[A-Za-z0-9._-]{1,48}$/),
    description: z.string().min(1).max(200),
    subcommands: z
      .array(
        z
          .object({
            name: z.string().min(1).max(48),
            description: z.string().max(200),
          })
          .strict()
      )
      .max(40)
      .optional(),
    flags: z
      .array(
        z
          .object({
            names: z.array(z.string().regex(/^--?[A-Za-z0-9][A-Za-z0-9_-]*$/)).min(1).max(4),
            description: z.string().max(200),
          })
          .strict()
      )
      .max(60)
      .optional(),
  })
  .strict();

export const CommunityPackSkillSchema = z
  .object({
    name: z.string().regex(/^[a-z0-9._-]{2,64}$/),
    description: z.string().min(1).max(240),
    markdown: z.string().min(1).max(16_384),
  })
  .strict();

export const TermiCommunityPackSchema = z
  .object({
    schemaVersion: z.literal(1),
    format: z.literal('termi-pack'),
    id: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/),
    name: z.string().min(1).max(80),
    version: z.string().regex(/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/),
    author: z.string().min(1).max(80),
    license: z.enum(['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'CC-BY-4.0']),
    description: z.string().min(1).max(320),
    themes: z
      .array(
        z
          .object({
            theme: TermiThemeSchema,
            ambient: TermiThemePackAmbientSchema.optional(),
          })
          .strict()
      )
      .max(8)
      .optional(),
    workflows: z.array(CommunityPackWorkflowSchema).max(10).optional(),
    cliSpecs: z.array(CommunityPackCliSpecSchema).max(20).optional(),
    snippets: z.array(CommunityPackSnippetSchema).max(30).optional(),
    skills: z.array(CommunityPackSkillSchema).max(10).optional(),
  })
  .strict();

export type TermiCommunityPack = z.infer<typeof TermiCommunityPackSchema>;

const FORBIDDEN_PACK_KEYS_RE = /"(?:script|javascript|__proto__|constructor|prototype|html|customCss|glsl|hlsl|executable|eval)"\s*:/i;

export function parseAndValidateCommunityPack(rawJson: string):
  | { ok: true; pack: TermiCommunityPack; warnings: string[] }
  | { ok: false; errors: string[]; warnings: string[] } {
  const warnings: string[] = [];
  if (typeof rawJson !== 'string' || rawJson.length === 0) {
    return { ok: false, errors: ['Pack JSON is empty.'], warnings };
  }
  if (rawJson.length > MAX_COMMUNITY_PACK_BYTES) {
    return { ok: false, errors: [`Pack JSON exceeds ${MAX_COMMUNITY_PACK_BYTES} byte safety limit.`], warnings };
  }
  if (FORBIDDEN_PACK_KEYS_RE.test(rawJson)) {
    return {
      ok: false,
      errors: ['Pack JSON contains forbidden executable/unsafe key (script, html, customCss, glsl, __proto__, etc.).'],
      warnings,
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJson);
  } catch (err) {
    return {
      ok: false,
      errors: [err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid JSON syntax.'],
      warnings,
    };
  }

  const res = TermiCommunityPackSchema.safeParse(parsedJson);
  if (!res.success) {
    return {
      ok: false,
      errors: res.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
      warnings,
    };
  }

  const hasContent =
    (res.data.themes?.length ?? 0) > 0 ||
    (res.data.workflows?.length ?? 0) > 0 ||
    (res.data.cliSpecs?.length ?? 0) > 0 ||
    (res.data.snippets?.length ?? 0) > 0 ||
    (res.data.skills?.length ?? 0) > 0;
  if (!hasContent) {
    warnings.push('Pack contains no themes, workflows, CLI specs, snippets, or skills.');
  }

  return { ok: true, pack: res.data, warnings };
}

// --- Tier 2: Capability-Gated WebAssembly (WASM) Sandbox Plugin Contracts ---

export const WasmPluginCapabilitySchema = z.enum([
  'read_status_bar',
  'register_command_palette_action',
  'provide_intellisense_items',
  'format_block_output',
]);

export type WasmPluginCapability = z.infer<typeof WasmPluginCapabilitySchema>;

export const WasmPluginManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/),
    name: z.string().min(1).max(80),
    version: z.string().min(1).max(24),
    author: z.string().min(1).max(80),
    description: z.string().min(1).max(260),
    capabilities: z.array(WasmPluginCapabilitySchema).min(1).max(4),
    maxMemoryPages: z.number().int().min(1).max(256).default(16), // 16 pages = 1 MB default, max 16 MB
    timeoutMs: z.number().int().min(50).max(1000).default(250),
    builtIn: z.boolean().default(false),
  })
  .strict();

export type WasmPluginManifest = z.infer<typeof WasmPluginManifestSchema>;
