import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { z } from 'zod';
import type { CompletionItem, CompletionProvider, CompletionRequest } from '@termi/shared';
import {
  DeclarativeCliSpecSchema,
  type DeclarativeCliSpec,
  type DeclarativeSubcommandSpec,
} from '../engine/security.js';
import { parseShellCommand } from '../parser/shell-parser.js';

export const ALLOWED_LOCAL_HELP_BINARIES = new Set([
  'git',
  'docker',
  'kubectl',
  'cargo',
  'gh',
  'winget',
  'pnpm',
  'npm',
  'node',
  'python',
  'uv',
  'go',
  'dotnet',
  'rustc',
  'rustup',
  'rg',
  'fd',
  'jq',
  'helm',
  'terraform',
  'aws',
  'az',
  'gcloud',
  'scoop',
  'choco',
  'mise',
  'curl',
  'tar',
  '7z',
  'ffmpeg',
  'sqlite3',
  'psql',
  'tsc',
  'bun',
  'yarn',
  'cmake',
  'make',
  'pytest',
]);

export const SignedSpecBundleSchema = z.object({
  schemaVersion: z.literal(1),
  name: z.string().min(1).max(120),
  version: z.string().min(1).max(40),
  license: z.enum(['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC']),
  publishedAt: z.string().max(64).optional(),
  specs: z.array(DeclarativeCliSpecSchema).max(500),
});

export type SignedSpecBundle = z.infer<typeof SignedSpecBundleSchema>;

export interface CachedDynamicSpecEntry {
  spec: DeclarativeCliSpec;
  source: 'local-help' | 'powershell-cmdlet' | 'community-bundle';
  binaryPath?: string;
  binaryMtimeMs?: number;
  updatedAt: number;
  ttlMs: number;
}

interface DynamicSpecDiskCache {
  schemaVersion: 1;
  pathHash: string;
  entries: Record<string, CachedDynamicSpecEntry>;
}

const DEFAULT_LOCAL_TTL_MS = 24 * 60 * 60 * 1000;
const FAILED_PROBE_TTL_MS = 10 * 60 * 1000;
const MAX_BUNDLE_BYTES = 2 * 1024 * 1024;
const HELP_TIMEOUT_MS = 2000;

async function readResponseWithLimit(resp: Response, maxBytes: number): Promise<Buffer> {
  const declaredLen = Number(resp.headers.get('content-length') ?? '0');
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    throw new Error(`Response exceeds maximum allowed size (${maxBytes} bytes).`);
  }
  if (!resp.body) {
    const ab = await resp.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new Error(`Response exceeds maximum allowed size (${maxBytes} bytes).`);
    }
    return Buffer.from(ab);
  }
  const reader = resp.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`Response exceeds maximum allowed size (${maxBytes} bytes).`);
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  }
  return Buffer.concat(chunks, total);
}

function computePathHash(): string {
  return crypto
    .createHash('sha256')
    .update(process.env.PATH ?? '')
    .digest('hex')
    .slice(0, 16);
}

function resolveBinaryOnPath(binaryName: string): { path: string; mtimeMs: number } | null {
  if (!/^[A-Za-z0-9._-]{1,48}$/.test(binaryName)) return null;
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const exts =
    process.platform === 'win32'
      ? ['.exe']
      : [''];

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, `${binaryName}${ext}`);
      try {
        const st = fs.statSync(candidate);
        if (st.isFile()) {
          return { path: candidate, mtimeMs: Math.round(st.mtimeMs) };
        }
      } catch {
        // Ignore missing candidate
      }
    }
  }
  return null;
}

/**
 * Pure parser extracting subcommands and `--flag` / `-f` options from standard CLI `--help` output.
 * Produces strictly Zod-validated DeclarativeCliSpec data.
 */
export function parseCliHelpOutput(
  commandName: string,
  helpText: string
): DeclarativeCliSpec | null {
  const cleanName = commandName.trim();
  if (!cleanName || !helpText.trim()) return null;

  const lines = helpText.split(/\r?\n/).slice(0, 400);
  const flagsMap = new Map<string, { names: string[]; description: string; takesValue?: boolean; valueHint?: string }>();
  const subcommandsMap = new Map<string, DeclarativeSubcommandSpec>();

  let section: 'none' | 'commands' | 'options' = 'none';
  let summary = `Locally indexed CLI tool (${cleanName})`;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (
      /^(?:commands|subcommands|available commands|management commands|common commands|core commands|the following commands are available)\s*:?$/i.test(
        trimmed
      ) ||
      /^these are common .+ commands/i.test(trimmed)
    ) {
      section = 'commands';
      continue;
    }
    if (
      /^(?:options|flags|global options|global flags|general options|common options)\s*:?$/i.test(
        trimmed
      )
    ) {
      section = 'options';
      continue;
    }

    // Extract flag definitions like:
    //   -v, --verbose       Enable verbose output
    //   --output <file>     Write output to file
    const flagMatch = rawLine.match(
      /^\s{1,8}(-[A-Za-z0-9](?:,\s*--[A-Za-z0-9][A-Za-z0-9_-]*)?|--[A-Za-z0-9][A-Za-z0-9_-]*)(?:[=\s]+(<[^>]+>|[A-Z][A-Z0-9_-]{1,20}))?\s{2,}(.+)$/
    );
    if (flagMatch) {
      const rawNames = flagMatch[1]
        .split(',')
        .map((s) => s.trim())
        .filter((s) => /^--?[A-Za-z0-9][A-Za-z0-9_-]*$/.test(s));
      const valueHint = flagMatch[2]?.replace(/[<>]/g, '').slice(0, 40);
      const desc = flagMatch[3].trim().slice(0, 200);
      if (rawNames.length > 0 && desc) {
        const key = rawNames[rawNames.length - 1].toLowerCase();
        if (!flagsMap.has(key)) {
          flagsMap.set(key, {
            names: rawNames,
            description: desc,
            ...(valueHint ? { takesValue: true, valueHint } : {}),
          });
        }
      }
      continue;
    }

    // Extract subcommand definitions inside a Commands section:
    //   build     Compile the current package
    if (section === 'commands') {
      const subMatch = rawLine.match(/^\s{1,8}([a-z][a-z0-9:_-]{1,32})\s{2,}(.+)$/);
      if (subMatch) {
        const subName = subMatch[1];
        const subDesc = subMatch[2].trim().slice(0, 200);
        if (!subcommandsMap.has(subName) && subDesc.length >= 3) {
          subcommandsMap.set(subName, {
            name: subName,
            description: subDesc,
          });
        }
      }
    } else if (summary.startsWith('Locally indexed') && trimmed.length > 10 && !trimmed.toLowerCase().startsWith('usage:')) {
      summary = trimmed.slice(0, 180);
    }
  }

  const flags = Array.from(flagsMap.values()).slice(0, 60);
  const subcommands = Array.from(subcommandsMap.values()).slice(0, 50);
  if (flags.length === 0 && subcommands.length === 0) return null;

  const candidate = {
    command: cleanName,
    description: summary,
    documentation: `Locally discovered from \`${cleanName} --help\` (${subcommands.length} subcommands, ${flags.length} flags).`,
    ...(flags.length > 0 ? { flags } : {}),
    ...(subcommands.length > 0 ? { subcommands } : {}),
  };

  const parsed = DeclarativeCliSpecSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

/**
 * Pure parser for PowerShell `Get-Command` JSON metadata output.
 */
export function parsePowerShellCmdletJson(rawJson: string): DeclarativeCliSpec[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  const rows = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
  const specs: DeclarativeCliSpec[] = [];

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const rec = row as Record<string, unknown>;
    const name = typeof rec.Name === 'string' ? rec.Name.trim() : '';
    const mod = typeof rec.ModuleName === 'string' ? rec.ModuleName.trim() : 'PowerShell';
    if (!name || !/^[A-Za-z]+-[A-Za-z0-9]+$/.test(name)) continue;
    const paramsRaw = Array.isArray(rec.Parameters) ? rec.Parameters : [];
    const flags = paramsRaw
      .filter((p): p is string => typeof p === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(p))
      .slice(0, 30)
      .map((p) => ({
        names: [`-${p}`],
        description: `PowerShell parameter -${p} (${mod})`,
      }));

    const check = DeclarativeCliSpecSchema.safeParse({
      command: name,
      description: `PowerShell cmdlet from module ${mod}`,
      compatibleShells: ['pwsh', 'powershell'],
      flags,
    });
    if (check.success) {
      specs.push(check.data);
    }
  }
  return specs;
}

/**
 * Validates and verifies a SHA-256 checksummed community spec / tldr bundle JSON payload.
 */
export function verifyAndParseSignedSpecBundle(
  rawBytes: Buffer,
  expectedSha256Hex: string
): { ok: true; bundle: SignedSpecBundle; sha256: string } | { ok: false; error: string } {
  if (rawBytes.byteLength === 0 || rawBytes.byteLength > MAX_BUNDLE_BYTES) {
    return { ok: false, error: `Bundle size out of bounds (max ${MAX_BUNDLE_BYTES} bytes).` };
  }
  const cleanExpected = expectedSha256Hex.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleanExpected)) {
    return { ok: false, error: 'Invalid expected SHA-256 hex digest (must be 64 hex chars).' };
  }

  const actualHex = crypto.createHash('sha256').update(rawBytes).digest('hex');
  const eq = crypto.timingSafeEqual(
    Buffer.from(actualHex, 'hex'),
    Buffer.from(cleanExpected, 'hex')
  );
  if (!eq) {
    return {
      ok: false,
      error: `SHA-256 integrity mismatch: expected ${cleanExpected}, got ${actualHex}.`,
    };
  }

  let json: unknown;
  try {
    json = JSON.parse(rawBytes.toString('utf8'));
  } catch (err) {
    return { ok: false, error: err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid JSON' };
  }

  const validated = SignedSpecBundleSchema.safeParse(json);
  if (!validated.success) {
    return {
      ok: false,
      error: validated.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    };
  }

  return { ok: true, bundle: validated.data, sha256: actualHex };
}

export function validateSpecSyncUrl(
  rawUrl: string,
  options?: { allowLoopbackHttp?: boolean }
): { ok: true; url: URL } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }
  const isLoopback = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  if (parsed.protocol === 'https:') {
    return { ok: true, url: parsed };
  }
  const allowLoopback = options?.allowLoopbackHttp ?? true;
  if (parsed.protocol === 'http:' && isLoopback && allowLoopback) {
    return { ok: true, url: parsed };
  }
  return {
    ok: false,
    error: 'Spec bundle sync requires HTTPS.',
  };
}

/**
 * DynamicLocalSpecProvider (M7.1):
 * - Indexes locally installed allowlisted CLI `--help` output & PowerShell cmdlets on demand.
 * - Supports opt-in user-triggered HTTPS + SHA-256 verified community spec / tldr bundle sync.
 * - Strictly cached in userData with TTL + PATH/mtime invalidation; zero network calls at startup.
 */
export class DynamicLocalSpecProvider implements CompletionProvider {
  public readonly id = 'termi.dynamicSpecs';
  public readonly name = 'Dynamic Local & Synced Specs';
  public readonly source = 'spec' as const;
  public readonly supportedShells = '*' as const;
  public readonly modes = ['basic', 'smart'] as const;
  public readonly priority = 93;
  public readonly timeoutMs = 150;

  private readonly cachePath: string | null;
  private entries = new Map<string, CachedDynamicSpecEntry>();
  private pathHash: string = computePathHash();
  private readonly inflightLocalProbes = new Set<string>();
  private readonly failedProbes = new Map<string, number>();

  constructor(cacheFilePath?: string) {
    this.cachePath = cacheFilePath ?? null;
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!this.cachePath || !fs.existsSync(this.cachePath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.cachePath, 'utf8')) as DynamicSpecDiskCache;
      if (raw?.schemaVersion !== 1 || !raw.entries) return;
      const currentHash = computePathHash();
      for (const [key, entry] of Object.entries(raw.entries)) {
        const parsed = DeclarativeCliSpecSchema.safeParse(entry.spec);
        if (!parsed.success) continue;
        // Keep community bundles across PATH changes; expire local probes if PATH changed or TTL elapsed
        if (entry.source !== 'community-bundle' && raw.pathHash !== currentHash) continue;
        if (Date.now() - entry.updatedAt > entry.ttlMs) continue;
        this.entries.set(key.toLowerCase(), { ...entry, spec: parsed.data });
      }
      this.pathHash = currentHash;
    } catch {
      // Ignore corrupt cache cleanly
    }
  }

  private saveToDisk(): void {
    if (!this.cachePath) return;
    try {
      fs.mkdirSync(path.dirname(this.cachePath), { recursive: true });
      const payload: DynamicSpecDiskCache = {
        schemaVersion: 1,
        pathHash: this.pathHash,
        entries: Object.fromEntries(this.entries.entries()),
      };
      const tmp = `${this.cachePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
      fs.renameSync(tmp, this.cachePath);
    } catch {
      // Best-effort cache write
    }
  }

  public getDynamicSpecs(): DeclarativeCliSpec[] {
    return Array.from(this.entries.values()).map((e) => e.spec);
  }

  public getStatus(): {
    totalDynamicSpecs: number;
    localHelpCount: number;
    powershellCmdletCount: number;
    communityBundleCount: number;
  } {
    let localHelpCount = 0;
    let powershellCmdletCount = 0;
    let communityBundleCount = 0;
    for (const e of this.entries.values()) {
      if (e.source === 'local-help') localHelpCount += 1;
      else if (e.source === 'powershell-cmdlet') powershellCmdletCount += 1;
      else communityBundleCount += 1;
    }
    return {
      totalDynamicSpecs: this.entries.size,
      localHelpCount,
      powershellCmdletCount,
      communityBundleCount,
    };
  }

  public findDynamicSpec(commandName: string): DeclarativeCliSpec | undefined {
    return this.entries.get(commandName.toLowerCase())?.spec;
  }

  /**
   * Opt-in safe local `--help` introspection for an allowlisted binary on PATH.
   * Uses `shell: false`, 2s timeout, bounded buffer, and mtime caching.
   */
  public async indexLocalCliHelp(
    commandName: string,
    force = false
  ): Promise<{ ok: boolean; spec?: DeclarativeCliSpec; cached?: boolean; reason?: string }> {
    const lower = commandName.trim().toLowerCase();
    if (!ALLOWED_LOCAL_HELP_BINARIES.has(lower)) {
      return { ok: false, reason: `Binary "${commandName}" is not in the safe local --help allowlist.` };
    }

    const currentPathHash = computePathHash();
    if (currentPathHash !== this.pathHash) {
      this.pathHash = currentPathHash;
      this.failedProbes.clear();
    }

    if (force) {
      this.failedProbes.delete(lower);
    } else {
      const failedAt = this.failedProbes.get(lower);
      if (failedAt && Date.now() - failedAt < FAILED_PROBE_TTL_MS) {
        return { ok: false, cached: true, reason: `Binary "${lower}" recently unavailable (negative-cached).` };
      }
    }

    const resolved = resolveBinaryOnPath(lower);
    if (!resolved) {
      this.failedProbes.set(lower, Date.now());
      return { ok: false, reason: `Binary "${lower}" not found on PATH.` };
    }

    const existing = this.entries.get(lower);
    if (
      !force &&
      existing &&
      existing.source === 'local-help' &&
      existing.binaryMtimeMs === resolved.mtimeMs &&
      Date.now() - existing.updatedAt < existing.ttlMs
    ) {
      return { ok: true, spec: existing.spec, cached: true };
    }

    return new Promise((resolve) => {
      execFile(
        resolved.path,
        ['--help'],
        {
          shell: false,
          timeout: HELP_TIMEOUT_MS,
          maxBuffer: 256 * 1024,
          windowsHide: true,
        },
        (_err, stdout, stderr) => {
          const text = (stdout || stderr || '').toString();
          const parsed = parseCliHelpOutput(lower, text);
          if (!parsed) {
            this.failedProbes.set(lower, Date.now());
            resolve({ ok: false, reason: `Could not parse structured flags/subcommands from ${lower} --help.` });
            return;
          }
          this.failedProbes.delete(lower);
          this.entries.set(lower, {
            spec: parsed,
            source: 'local-help',
            binaryPath: resolved.path,
            binaryMtimeMs: resolved.mtimeMs,
            updatedAt: Date.now(),
            ttlMs: DEFAULT_LOCAL_TTL_MS,
          });
          this.saveToDisk();
          resolve({ ok: true, spec: parsed, cached: false });
        }
      );
    });
  }

  /**
   * Read-only cached PowerShell cmdlet discovery (strictly bounded, never edits $PROFILE).
   */
  public async indexLocalPowerShellCmdlets(
    limit = 60
  ): Promise<{ ok: boolean; indexedCount: number; reason?: string }> {
    const pwsh = resolveBinaryOnPath('pwsh') ?? resolveBinaryOnPath('powershell');
    if (!pwsh) {
      return { ok: false, indexedCount: 0, reason: 'PowerShell binary not found on PATH.' };
    }
    const safeLimit = Math.max(5, Math.min(120, Math.floor(limit)));
    const psCmd = `Get-Command -CommandType Cmdlet | Select-Object -First ${safeLimit} | ForEach-Object { [PSCustomObject]@{ Name = $_.Name; ModuleName = $_.ModuleName; Parameters = @($_.Parameters.Keys | Select-Object -First 25) } } | ConvertTo-Json -Compress -Depth 3`;

    return new Promise((resolve) => {
      execFile(
        pwsh.path,
        ['-NoProfile', '-NonInteractive', '-Command', psCmd],
        {
          shell: false,
          timeout: 4000,
          maxBuffer: 512 * 1024,
          windowsHide: true,
        },
        (err, stdout) => {
          if (err || !stdout) {
            resolve({ ok: false, indexedCount: 0, reason: 'PowerShell cmdlet introspection timed out or failed.' });
            return;
          }
          const specs = parsePowerShellCmdletJson(stdout);
          for (const spec of specs) {
            this.entries.set(spec.command.toLowerCase(), {
              spec,
              source: 'powershell-cmdlet',
              binaryPath: pwsh.path,
              binaryMtimeMs: pwsh.mtimeMs,
              updatedAt: Date.now(),
              ttlMs: DEFAULT_LOCAL_TTL_MS,
            });
          }
          this.saveToDisk();
          resolve({ ok: true, indexedCount: specs.length });
        }
      );
    });
  }

  /**
   * Opt-in, user-triggered HTTPS + SHA-256 verified community spec / tldr bundle sync.
   * Never executes automatically at startup.
   */
  public async syncSignedSpecBundle(options: {
    url: string;
    expectedSha256: string;
    timeoutMs?: number;
    allowLoopbackHttp?: boolean;
  }): Promise<{
    ok: boolean;
    bundleName?: string;
    version?: string;
    importedCount?: number;
    sha256?: string;
    error?: string;
  }> {
    const urlCheck = validateSpecSyncUrl(options.url, {
      allowLoopbackHttp: options.allowLoopbackHttp ?? true,
    });
    if (!urlCheck.ok) {
      return { ok: false, error: urlCheck.error };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 8000);
    try {
      const resp = await fetch(urlCheck.url.href, {
        method: 'GET',
        redirect: 'error',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!resp.ok) {
        return { ok: false, error: `HTTP ${resp.status} fetching spec bundle.` };
      }
      const rawBuf = await readResponseWithLimit(resp, MAX_BUNDLE_BYTES);
      const verified = verifyAndParseSignedSpecBundle(rawBuf, options.expectedSha256);
      if (!verified.ok) {
        return { ok: false, error: verified.error };
      }

      for (const spec of verified.bundle.specs) {
        this.entries.set(spec.command.toLowerCase(), {
          spec,
          source: 'community-bundle',
          updatedAt: Date.now(),
          ttlMs: 30 * 24 * 60 * 60 * 1000,
        });
      }
      this.saveToDisk();
      return {
        ok: true,
        bundleName: verified.bundle.name,
        version: verified.bundle.version,
        importedCount: verified.bundle.specs.length,
        sha256: verified.sha256,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to fetch spec bundle.',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  public async provideCompletions(request: CompletionRequest): Promise<CompletionItem[]> {
    const parsed = parseShellCommand(
      request.context.commandLine ?? '',
      request.context.cursorIndex ?? 0,
      request.context.shellKind
    );

    if (parsed.isCommandPosition || parsed.isEnvVarPosition) {
      return [];
    }

    const lowerCmd = parsed.commandName.toLowerCase();
    const cached = this.entries.get(lowerCmd);

    // Opportunistically trigger a single background local --help index for allowlisted binaries
    // without EVER blocking the current keystroke completion budget (respecting negative-cache TTL).
    const failedAt = this.failedProbes.get(lowerCmd);
    const isNegativeCached = Boolean(failedAt && Date.now() - failedAt < FAILED_PROBE_TTL_MS);
    if (
      !cached &&
      !isNegativeCached &&
      ALLOWED_LOCAL_HELP_BINARIES.has(lowerCmd) &&
      !this.inflightLocalProbes.has(lowerCmd)
    ) {
      this.inflightLocalProbes.add(lowerCmd);
      void this.indexLocalCliHelp(lowerCmd).finally(() => {
        this.inflightLocalProbes.delete(lowerCmd);
      });
      return [];
    }

    if (!cached) return [];
    const spec = cached.spec;
    const items: CompletionItem[] = [];
    const usedFlags = new Set(parsed.argsBeforeCursor.filter((a) => a.startsWith('-')).map((a) => a.toLowerCase()));

    if (!parsed.isFlagPosition && spec.subcommands) {
      for (const sub of spec.subcommands) {
        items.push({
          id: `dynsub:${spec.command}:${sub.name}`,
          label: sub.name,
          insertText: sub.name,
          kind: 'subcommand',
          source: 'spec',
          detail: sub.description,
          documentation: `[Dynamic ${cached.source}] ${spec.command} ${sub.name} — ${sub.description}`,
          providerId: this.id,
          score: 88,
          confidence: 0.9,
          replaceStart: parsed.replaceStart,
          replaceEnd: parsed.replaceEnd,
          appendSpace: true,
        });
      }
    }

    if ((parsed.isFlagPosition || request.triggerKind === 'invoked') && spec.flags) {
      for (const flag of spec.flags) {
        const primary = flag.names[0];
        if (flag.names.some((n) => usedFlags.has(n.toLowerCase()))) continue;
        items.push({
          id: `dynflag:${spec.command}:${primary}`,
          label: flag.names.join(', '),
          insertText: primary,
          kind: 'flag',
          source: 'spec',
          detail: flag.description,
          documentation: `[Dynamic ${cached.source}] ${flag.names.join(', ')}\n${flag.description}`,
          providerId: this.id,
          score: parsed.isFlagPosition ? 87 : 50,
          confidence: 0.88,
          replaceStart: parsed.replaceStart,
          replaceEnd: parsed.replaceEnd,
          appendSpace: true,
        });
      }
    }

    return items;
  }
}
