import fs from 'node:fs';
import path from 'node:path';
import type { ExecutionPolicyEngine } from '../execution/policy-engine.js';
import type { SafeProcessRunner } from '../execution/safe-runner.js';
import type { ApprovalChallenge, ExecutionResult } from '../execution/types.js';

export type PackageManagerId =
  | 'winget'
  | 'scoop'
  | 'choco'
  | 'brew'
  | 'apt'
  | 'dnf'
  | 'pacman'
  | 'mise';

export interface PackageManagerStatus {
  id: PackageManagerId;
  name: string;
  supportedOnPlatform: boolean;
  installed: boolean;
  executable: string | null;
  version: string | null;
  note: string;
}

export interface PackageEntry {
  id: string;
  name: string;
  version: string;
  source: PackageManagerId;
  publisher?: string;
  installed?: boolean;
}

export interface PathDiagnosticEntry {
  dir: string;
  exists: boolean;
  duplicate: boolean;
}

export interface ToolCollection {
  id: string;
  name: string;
  description: string;
  tools: Array<{ label: string; wingetId?: string; brewFormula?: string; aptPackage?: string; binary: string }>;
}

const VALID_PACKAGE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._+@/-]{0,120}$/;

export function isValidPackageId(id: string): boolean {
  return VALID_PACKAGE_ID_RE.test(id) && !id.includes('..');
}

export function buildPackageOperationArgs(
  managerId: PackageManagerId,
  operation: 'install' | 'upgrade' | 'uninstall',
  packageId: string
): string[] | null {
  if (!isValidPackageId(packageId)) return null;
  if (managerId === 'winget') {
    return [operation, '--id', packageId, '--exact', '--accept-source-agreements'];
  }
  if (managerId === 'brew') {
    return [operation, packageId];
  }
  if (managerId === 'scoop') {
    return [operation === 'upgrade' ? 'update' : operation, packageId];
  }
  if (managerId === 'choco') {
    return [operation, packageId];
  }
  if (managerId === 'mise') {
    return [operation === 'install' ? 'use' : operation, packageId];
  }
  return null;
}

export function parseScoopList(stdout: string): PackageEntry[] {
  const entries: PackageEntry[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || /^Installed apps/i.test(trimmed) || /^Name\s+Version/i.test(trimmed) || /^-{4,}/.test(trimmed)) {
      continue;
    }
    const parts = trimmed.split(/\s+/);
    const name = parts[0] ?? '';
    const version = parts[1] ?? 'unknown';
    if (!name || !isValidPackageId(name)) continue;
    entries.push({ id: name, name, version, source: 'scoop', installed: true });
  }
  return entries;
}

export function parseChocoList(stdout: string): PackageEntry[] {
  const entries: PackageEntry[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || /^Chocolatey\s+v/i.test(trimmed) || /^\d+\s+packages?\s+installed/i.test(trimmed)) {
      continue;
    }
    const parts = trimmed.includes('|') ? trimmed.split('|') : trimmed.split(/\s+/);
    const name = parts[0]?.trim() ?? '';
    const version = parts[1]?.trim() ?? 'unknown';
    if (!name || !isValidPackageId(name)) continue;
    entries.push({ id: name, name, version, source: 'choco', installed: true });
  }
  return entries;
}

function findExecutableOnPath(names: string[]): string | null {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        // Support WindowsApps NTFS reparse points (e.g., winget.exe)
        try {
          const ls = fs.lstatSync(candidate);
          if (ls.isFile() || ls.isSymbolicLink() || !ls.isDirectory()) return candidate;
        } catch {}
      }
    }
  }
  return null;
}

export const CURATED_TOOL_COLLECTIONS: readonly ToolCollection[] = [
  {
    id: 'web-ts',
    name: 'Modern TypeScript & Web',
    description: 'Core JavaScript/TypeScript runtimes and fast CLI search tools.',
    tools: [
      { label: 'Node.js LTS', wingetId: 'OpenJS.NodeJS.LTS', brewFormula: 'node', aptPackage: 'nodejs', binary: 'node' },
      { label: 'Git', wingetId: 'Git.Git', brewFormula: 'git', aptPackage: 'git', binary: 'git' },
      { label: 'ripgrep', wingetId: 'BurntSushi.ripgrep.MSVC', brewFormula: 'ripgrep', aptPackage: 'ripgrep', binary: 'rg' },
      { label: 'GitHub CLI', wingetId: 'GitHub.cli', brewFormula: 'gh', aptPackage: 'gh', binary: 'gh' },
    ],
  },
  {
    id: 'python-modern',
    name: 'Modern Python (uv + Python 3)',
    description: 'Fast Python toolchain with uv virtual environments.',
    tools: [
      { label: 'Python 3', wingetId: 'Python.Python.3.13', brewFormula: 'python@3.13', aptPackage: 'python3', binary: 'python' },
      { label: 'uv', wingetId: 'astral-sh.uv', brewFormula: 'uv', binary: 'uv' },
    ],
  },
  {
    id: 'systems-rust',
    name: 'Systems & Security',
    description: 'Rust toolchain, CMake, and GnuPG signing utilities.',
    tools: [
      { label: 'Rustup', wingetId: 'Rustlang.Rustup', brewFormula: 'rustup', binary: 'rustup' },
      { label: 'CMake', wingetId: 'Kitware.CMake', brewFormula: 'cmake', aptPackage: 'cmake', binary: 'cmake' },
      { label: 'GnuPG', wingetId: 'GnuPG.Gpg4win', brewFormula: 'gnupg', aptPackage: 'gnupg', binary: 'gpg' },
    ],
  },
];

export class ToolStoreService {
  private cachedManagers: PackageManagerStatus[] | null = null;
  private cacheExpiresAt = 0;

  constructor(
    private readonly policy: ExecutionPolicyEngine,
    private readonly runner: SafeProcessRunner
  ) {}

  public async discoverPackageManagers(forceRefresh = false): Promise<PackageManagerStatus[]> {
    if (!forceRefresh && this.cachedManagers && Date.now() < this.cacheExpiresAt) {
      return this.cachedManagers;
    }

    const platform = process.platform;
    const defs: Array<{
      id: PackageManagerId;
      name: string;
      platforms: NodeJS.Platform[];
      bins: string[];
      versionArgs: string[];
    }> = [
      { id: 'winget', name: 'WinGet', platforms: ['win32'], bins: ['winget.exe'], versionArgs: ['--version'] },
      { id: 'scoop', name: 'Scoop', platforms: ['win32'], bins: ['scoop.cmd', 'scoop.ps1'], versionArgs: ['--version'] },
      { id: 'choco', name: 'Chocolatey', platforms: ['win32'], bins: ['choco.exe'], versionArgs: ['--version'] },
      { id: 'brew', name: 'Homebrew', platforms: ['darwin', 'linux'], bins: ['brew'], versionArgs: ['--version'] },
      { id: 'apt', name: 'APT', platforms: ['linux'], bins: ['apt'], versionArgs: ['--version'] },
      { id: 'dnf', name: 'DNF', platforms: ['linux'], bins: ['dnf'], versionArgs: ['--version'] },
      { id: 'pacman', name: 'Pacman', platforms: ['linux'], bins: ['pacman'], versionArgs: ['--version'] },
      { id: 'mise', name: 'mise', platforms: ['win32', 'darwin', 'linux'], bins: ['mise.exe', 'mise'], versionArgs: ['--version'] },
    ];

    const results = await Promise.all(
      defs.map(async (def): Promise<PackageManagerStatus> => {
        const supportedOnPlatform = def.platforms.includes(platform);
        if (!supportedOnPlatform) {
          return {
            id: def.id,
            name: def.name,
            supportedOnPlatform: false,
            installed: false,
            executable: null,
            version: null,
            note: `Not native on ${platform}.`,
          };
        }

        const exe = findExecutableOnPath(def.bins);
        if (!exe) {
          return {
            id: def.id,
            name: def.name,
            supportedOnPlatform: true,
            installed: false,
            executable: null,
            version: null,
            note: 'Not installed (Termi never silently bootstraps package managers).',
          };
        }

        let version: string | null = null;
        const probe = await this.runner.run({
          id: `pm_ver_${def.id}`,
          source: 'app-generated',
          action: `probe-${def.id}-version`,
          executable: exe,
          args: def.versionArgs,
          cwd: process.cwd(),
          timeoutMs: 3500,
          readOnly: true,
        });
        if (probe.ok) {
          version = probe.stdout.trim().split(/\r?\n/)[0]?.slice(0, 64) ?? null;
        }

        return {
          id: def.id,
          name: def.name,
          supportedOnPlatform: true,
          installed: true,
          executable: exe,
          version,
          note: 'Ready via real native adapter.',
        };
      })
    );

    this.cachedManagers = results;
    this.cacheExpiresAt = Date.now() + 60_000;
    return results;
  }

  public async listInstalledPackages(managerId: PackageManagerId, limit = 60): Promise<{
    ok: boolean;
    packages: PackageEntry[];
    error?: string;
  }> {
    const managers = await this.discoverPackageManagers();
    const mgr = managers.find((m) => m.id === managerId);
    if (!mgr || !mgr.installed || !mgr.executable) {
      return { ok: false, packages: [], error: `Package manager "${managerId}" is not installed on this system.` };
    }

    if (managerId === 'winget') {
      const res = await this.runner.run({
        id: `winget_list_${Date.now()}`,
        source: 'package-op',
        action: 'winget-list',
        executable: mgr.executable,
        args: ['list', '--disable-interactivity', '--accept-source-agreements'],
        cwd: process.cwd(),
        timeoutMs: 12_000,
        readOnly: true,
      });
      if (!res.ok) {
        return { ok: false, packages: [], error: res.stderr || res.error || 'winget list failed' };
      }
      return { ok: true, packages: parseWingetTable(res.stdout, 'winget', true).slice(0, limit) };
    }

    if (managerId === 'brew') {
      const res = await this.runner.run({
        id: `brew_list_${Date.now()}`,
        source: 'package-op',
        action: 'brew-list',
        executable: mgr.executable,
        args: ['list', '--versions'],
        cwd: process.cwd(),
        timeoutMs: 10_000,
        readOnly: true,
      });
      if (!res.ok) return { ok: false, packages: [], error: res.stderr || 'brew list failed' };
      const pkgs = res.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, limit)
        .map((line) => {
          const [name, version = ''] = line.split(/\s+/);
          return { id: name, name, version, source: 'brew' as const, installed: true };
        });
      return { ok: true, packages: pkgs };
    }

    if (managerId === 'scoop') {
      const res = await this.runner.run({
        id: `scoop_list_${Date.now()}`,
        source: 'package-op',
        action: 'scoop-list',
        executable: mgr.executable,
        args: ['list'],
        cwd: process.cwd(),
        timeoutMs: 10_000,
        readOnly: true,
      });
      if (!res.ok) return { ok: false, packages: [], error: res.stderr || 'scoop list failed' };
      return { ok: true, packages: parseScoopList(res.stdout).slice(0, limit) };
    }

    if (managerId === 'choco') {
      const res = await this.runner.run({
        id: `choco_list_${Date.now()}`,
        source: 'package-op',
        action: 'choco-list',
        executable: mgr.executable,
        args: ['list', '--local-only', '--limit-output'],
        cwd: process.cwd(),
        timeoutMs: 10_000,
        readOnly: true,
      });
      if (!res.ok) return { ok: false, packages: [], error: res.stderr || 'choco list failed' };
      return { ok: true, packages: parseChocoList(res.stdout).slice(0, limit) };
    }

    if (managerId === 'apt') {
      const res = await this.runner.run({
        id: `dpkg_list_${Date.now()}`,
        source: 'package-op',
        action: 'apt-list',
        executable: 'dpkg-query',
        args: ['-W', '-f=${Package}\t${Version}\n'],
        cwd: process.cwd(),
        timeoutMs: 10_000,
        readOnly: true,
      });
      if (!res.ok) return { ok: false, packages: [], error: res.stderr || 'dpkg-query failed' };
      const pkgs = res.stdout
        .split(/\r?\n/)
        .filter(Boolean)
        .slice(0, limit)
        .map((line) => {
          const [name, version = ''] = line.split('\t');
          return { id: name, name, version, source: 'apt' as const, installed: true };
        });
      return { ok: true, packages: pkgs };
    }

    if (managerId === 'mise') {
      const res = await this.runner.run({
        id: `mise_list_${Date.now()}`,
        source: 'package-op',
        action: 'mise-list',
        executable: mgr.executable,
        args: ['ls', '--current'],
        cwd: process.cwd(),
        timeoutMs: 8_000,
        readOnly: true,
      });
      if (!res.ok) return { ok: false, packages: [], error: res.stderr || 'mise ls failed' };
      const pkgs = res.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, limit)
        .map((line) => {
          const [name, version = ''] = line.split(/\s+/);
          return { id: name, name, version, source: 'mise' as const, installed: true };
        });
      return { ok: true, packages: pkgs };
    }

    return {
      ok: false,
      packages: [],
      error: `Listing installed packages for "${managerId}" is not implemented for this package manager.`,
    };
  }

  public async searchPackages(managerId: PackageManagerId, query: string): Promise<{
    ok: boolean;
    packages: PackageEntry[];
    error?: string;
  }> {
    const cleanQuery = query.trim();
    if (!cleanQuery || cleanQuery.length > 80 || /[\r\n;&|`$]/.test(cleanQuery)) {
      return { ok: false, packages: [], error: 'Invalid search query.' };
    }

    const managers = await this.discoverPackageManagers();
    const mgr = managers.find((m) => m.id === managerId);
    if (!mgr || !mgr.installed || !mgr.executable) {
      return { ok: false, packages: [], error: `Package manager "${managerId}" is not installed.` };
    }

    if (managerId === 'winget') {
      const res = await this.runner.run({
        id: `winget_search_${Date.now()}`,
        source: 'package-op',
        action: 'winget-search',
        executable: mgr.executable,
        args: ['search', cleanQuery, '--disable-interactivity', '--accept-source-agreements'],
        cwd: process.cwd(),
        timeoutMs: 15_000,
        readOnly: true,
      });
      if (!res.ok) {
        return { ok: false, packages: [], error: res.stderr || res.error || 'winget search failed' };
      }
      return { ok: true, packages: parseWingetTable(res.stdout, 'winget', false).slice(0, 30) };
    }

    if (managerId === 'scoop') {
      const res = await this.runner.run({
        id: `scoop_search_${Date.now()}`,
        source: 'package-op',
        action: 'scoop-search',
        executable: mgr.executable,
        args: ['search', cleanQuery],
        cwd: process.cwd(),
        timeoutMs: 15_000,
        readOnly: true,
      });
      if (!res.ok) return { ok: false, packages: [], error: res.stderr || 'scoop search failed' };
      return { ok: true, packages: parseScoopList(res.stdout).map((p) => ({ ...p, installed: false })).slice(0, 30) };
    }

    if (managerId === 'choco') {
      const res = await this.runner.run({
        id: `choco_search_${Date.now()}`,
        source: 'package-op',
        action: 'choco-search',
        executable: mgr.executable,
        args: ['search', cleanQuery, '--limit-output'],
        cwd: process.cwd(),
        timeoutMs: 15_000,
        readOnly: true,
      });
      if (!res.ok) return { ok: false, packages: [], error: res.stderr || 'choco search failed' };
      return { ok: true, packages: parseChocoList(res.stdout).map((p) => ({ ...p, installed: false })).slice(0, 30) };
    }

    return { ok: false, packages: [], error: `Search adapter for "${managerId}" is unavailable on this platform.` };
  }

  /**
   * Generates a mandatory ApprovalChallenge previewing exact structured package-manager args.
   * Never executes installation/upgrade/uninstall without an explicit unconsumed approval token.
   */
  public async createPackageOperationApproval(params: {
    managerId: PackageManagerId;
    operation: 'install' | 'upgrade' | 'uninstall';
    packageId: string;
    cwd: string;
  }): Promise<{ ok: true; challenge: ApprovalChallenge } | { ok: false; error: string }> {
    if (!isValidPackageId(params.packageId)) {
      return { ok: false, error: `Invalid package identifier: "${params.packageId}".` };
    }

    const managers = await this.discoverPackageManagers();
    const mgr = managers.find((m) => m.id === params.managerId);
    if (!mgr || !mgr.installed || !mgr.executable) {
      return { ok: false, error: `Package manager "${params.managerId}" is not installed.` };
    }

    const args = buildPackageOperationArgs(params.managerId, params.operation, params.packageId);
    if (!args) {
      return { ok: false, error: `Unsupported mutation adapter "${params.managerId}" on ${process.platform}.` };
    }

    const challenge = this.policy.createApprovalChallenge({
      source: 'package-op',
      action: `${params.managerId}:${params.operation}:${params.packageId}`,
      executable: mgr.executable,
      args,
      cwd: params.cwd,
      expectedChanges: `${params.operation.toUpperCase()} package "${params.packageId}" via ${mgr.name}. OS/UAC prompts remain preserved.`,
      limitationsNote: 'Package operations modify system or user-scoped installations and cannot be universally rolled back automatically.',
    });

    return { ok: true, challenge };
  }

  public async executeApprovedPackageOperation(params: {
    managerId: PackageManagerId;
    operation: 'install' | 'upgrade' | 'uninstall';
    packageId: string;
    cwd: string;
    approvalToken: string;
  }): Promise<ExecutionResult> {
    const now = Date.now();
    if (!isValidPackageId(params.packageId)) {
      return {
        requestId: `pkg_${now}`,
        source: 'package-op',
        ok: false,
        exitCode: null,
        stdout: '',
        stderr: `Invalid package identifier: "${params.packageId}".`,
        truncated: false,
        cancelled: false,
        timedOut: false,
        elapsedMs: 0,
        startedAt: now,
        finishedAt: now,
        error: `Invalid package identifier: "${params.packageId}".`,
      };
    }

    const managers = await this.discoverPackageManagers();
    const mgr = managers.find((m) => m.id === params.managerId);
    const args = buildPackageOperationArgs(params.managerId, params.operation, params.packageId);
    if (!mgr || !mgr.installed || !mgr.executable || !args) {
      const msg = `Package manager "${params.managerId}" is not installed or unsupported for mutations.`;
      return {
        requestId: `pkg_${now}`,
        source: 'package-op',
        ok: false,
        exitCode: null,
        stdout: '',
        stderr: msg,
        truncated: false,
        cancelled: false,
        timedOut: false,
        elapsedMs: 0,
        startedAt: now,
        finishedAt: now,
        error: msg,
      };
    }

    return this.runner.run({
      id: `pkg_${now}`,
      source: 'package-op',
      action: `${params.managerId}:${params.operation}:${params.packageId}`,
      executable: mgr.executable,
      args,
      cwd: params.cwd,
      approvalToken: params.approvalToken,
      timeoutMs: 120_000,
    });
  }

  public diagnosePath(): { entries: PathDiagnosticEntry[]; missingCount: number; duplicateCount: number } {
    const raw = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
    const seen = new Set<string>();
    const entries: PathDiagnosticEntry[] = [];
    let missingCount = 0;
    let duplicateCount = 0;

    for (const dir of raw) {
      const norm = process.platform === 'win32' ? dir.toLowerCase() : dir;
      const duplicate = seen.has(norm);
      seen.add(norm);
      let exists = false;
      try {
        exists = fs.existsSync(dir) && fs.statSync(dir).isDirectory();
      } catch {
        exists = false;
      }
      if (!exists) missingCount += 1;
      if (duplicate) duplicateCount += 1;
      entries.push({ dir, exists, duplicate });
    }

    return { entries, missingCount, duplicateCount };
  }

  public getToolCollections(): readonly ToolCollection[] {
    return CURATED_TOOL_COLLECTIONS;
  }
}

function parseWingetTable(stdout: string, source: PackageManagerId, installed: boolean): PackageEntry[] {
  const lines = stdout.split(/\r?\n/);
  const sepIdx = lines.findIndex((l) => /^-{10,}/.test(l.trim()));
  if (sepIdx < 1) return [];

  const headerLine = lines[sepIdx - 1];
  const idCol = headerLine.indexOf('Id');
  const verCol = headerLine.indexOf('Version');
  if (idCol < 0 || verCol < 0) return [];

  const entries: PackageEntry[] = [];
  for (let i = sepIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.trim().length < 4) continue;
    if (/^\d+\s+upgrades?\s+available/i.test(line.trim())) break;

    const name = line.slice(0, idCol).trim();
    const rest = line.slice(idCol).trim();
    const parts = rest.split(/\s{2,}/);
    const id = parts[0]?.trim() ?? '';
    const version = parts[1]?.trim() ?? '';
    if (!id || !VALID_PACKAGE_ID_RE.test(id)) continue;

    entries.push({
      id,
      name: name || id,
      version: version || 'unknown',
      source,
      installed,
    });
  }
  return entries;
}
