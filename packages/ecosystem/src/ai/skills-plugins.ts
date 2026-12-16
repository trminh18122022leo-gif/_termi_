import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

export const PluginCapabilitySchema = z.enum([
  'commands:read',
  'intellisense:provide-static',
  'project:read-metadata',
  'ui:panel',
]);

export const TermiPluginManifestSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(2).max(64).regex(/^[a-z0-9.-]+$/),
  name: z.string().min(1).max(64),
  version: z.string().min(1).max(24),
  description: z.string().max(240),
  trustTier: z.enum(['builtin-reviewed', 'third-party-untrusted']),
  capabilities: z.array(PluginCapabilitySchema),
});

export type PluginCapability = z.infer<typeof PluginCapabilitySchema>;
export type TermiPluginManifest = z.infer<typeof TermiPluginManifestSchema>;

export interface DiscoveredSkill {
  name: string;
  description: string;
  sourcePath: string;
  scope: 'project' | 'user';
}

export interface SkillsAndPluginsReport {
  skills: DiscoveredSkill[];
  plugins: Array<TermiPluginManifest & { executionAllowed: boolean; reason: string }>;
  isolationLimitationNotice: string;
}

const BUILTIN_REVIEWED_ADAPTERS: readonly TermiPluginManifest[] = [
  TermiPluginManifestSchema.parse({
    schemaVersion: 1,
    id: 'termi.adapter.command-intelligence',
    name: 'Command Intelligence Adapter',
    version: '0.3.0',
    description: 'Curated offline command documentation, shell translation, and Error Doctor.',
    trustTier: 'builtin-reviewed',
    capabilities: ['commands:read', 'ui:panel'],
  }),
  TermiPluginManifestSchema.parse({
    schemaVersion: 1,
    id: 'termi.adapter.project-dna',
    name: 'Project DNA & Environment Adapter',
    version: '0.3.0',
    description: 'Read-only static project manifest detection and runtime discovery.',
    trustTier: 'builtin-reviewed',
    capabilities: ['project:read-metadata', 'ui:panel'],
  }),
];

function parseSkillFrontmatter(filePath: string): { name: string; description: string } | null {
  try {
    const stat = fs.statSync(filePath);
    if (stat.size > 128 * 1024) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
    if (!fm) {
      return {
        name: path.basename(path.dirname(filePath)),
        description: raw.split(/\r?\n/).find((l) => l.trim() && !l.startsWith('#'))?.slice(0, 140) ?? 'Local skill',
      };
    }
    const block = fm[1];
    const nameMatch = /^name:\s*(.+)$/m.exec(block);
    const descMatch = /^description:\s*(.+)$/m.exec(block);
    return {
      name: (nameMatch?.[1] ?? path.basename(path.dirname(filePath))).replace(/^["']|["']$/g, '').trim(),
      description: (descMatch?.[1] ?? 'Skill definition').replace(/^["']|["']$/g, '').trim().slice(0, 180),
    };
  } catch {
    return null;
  }
}

/**
 * Capability-based Skills & Plugins Foundation.
 * Security invariant:
 * - A permission manifest alone is NOT a security sandbox.
 * - Untrusted third-party plugin code is NEVER loaded or executed in privileged Electron processes.
 * - Only reviewed built-in adapters are permitted to execute; limitation is reported transparently.
 */
export class SkillsPluginsService {
  public evaluatePluginManifest(rawManifest: unknown): {
    ok: boolean;
    manifest?: TermiPluginManifest;
    executionAllowed: boolean;
    reason: string;
  } {
    const parsed = TermiPluginManifestSchema.safeParse(rawManifest);
    if (!parsed.success) {
      return {
        ok: false,
        executionAllowed: false,
        reason: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      };
    }

    if (parsed.data.trustTier !== 'builtin-reviewed') {
      return {
        ok: true,
        manifest: parsed.data,
        executionAllowed: false,
        reason:
          'Third-party plugin code execution is disabled because a permission manifest alone is not an OS/V8 sandbox.',
      };
    }

    return {
      ok: true,
      manifest: parsed.data,
      executionAllowed: true,
      reason: 'Reviewed built-in adapter.',
    };
  }

  public discoverSkillsAndPlugins(projectCwd: string, extraSkillDirs: string[] = []): SkillsAndPluginsReport {
    const home = os.homedir();
    const skillRoots: Array<{ dir: string; scope: 'project' | 'user' }> = [
      { dir: path.join(path.resolve(projectCwd), '.skills'), scope: 'project' },
      { dir: path.join(path.resolve(projectCwd), '.agents', 'skills'), scope: 'project' },
      { dir: path.join(home, '.gemini', 'antigravity', 'skills'), scope: 'user' },
      ...extraSkillDirs.map((d) => ({ dir: path.resolve(d), scope: 'project' as const })),
    ];

    const skills: DiscoveredSkill[] = [];
    const seen = new Set<string>();

    for (const root of skillRoots) {
      if (!fs.existsSync(root.dir)) continue;
      try {
        for (const entry of fs.readdirSync(root.dir, { withFileTypes: true }).slice(0, 60)) {
          if (!entry.isDirectory()) continue;
          const skillMd = path.join(root.dir, entry.name, 'SKILL.md');
          if (!fs.existsSync(skillMd)) continue;
          const parsed = parseSkillFrontmatter(skillMd);
          if (!parsed || seen.has(parsed.name)) continue;
          seen.add(parsed.name);
          skills.push({
            name: parsed.name,
            description: parsed.description,
            sourcePath: skillMd,
            scope: root.scope,
          });
        }
      } catch {}
    }

    const plugins = BUILTIN_REVIEWED_ADAPTERS.map((m) => ({
      ...m,
      executionAllowed: true,
      reason: 'Reviewed built-in adapter.',
    }));

    return {
      skills,
      plugins,
      isolationLimitationNotice:
        'v0.1.0 Production Boundary: Verified Local SKILL.md Discovery & reviewed built-in adapters only. Third-party executable plugins are strictly blocked and deferred to v0.2.0 (out-of-process UtilityProcess sandbox) because a manifest alone is not an OS/V8 sandbox.',
    };
  }
}
