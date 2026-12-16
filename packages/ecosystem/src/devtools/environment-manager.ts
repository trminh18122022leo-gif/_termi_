import fs from 'node:fs';
import path from 'node:path';
import type { SafeProcessRunner } from '../execution/safe-runner.js';

export interface RuntimeInfo {
  id: string;
  name: string;
  ecosystem: 'node' | 'python' | 'java' | 'rust' | 'go' | 'dotnet' | 'cpp' | 'docker' | 'manager';
  installed: boolean;
  executable: string | null;
  version: string | null;
}

export interface ProjectDnaReport {
  cwd: string;
  projectName: string;
  detectedTypes: string[];
  manifests: string[];
  lockfiles: string[];
  packageManager: string | null;
  scripts: Array<{ name: string; command: string }>;
  dependenciesCount: number;
  devDependenciesCount: number;
  localEnvironments: string[];
  recommendedSetupPlan: Array<{ step: string; command: string; note: string }>;
  diagnostics: Array<{ severity: 'info' | 'warning' | 'error'; message: string }>;
}

const RUNTIME_PROBES: Array<{
  id: string;
  name: string;
  ecosystem: RuntimeInfo['ecosystem'];
  bins: string[];
  args: string[];
}> = [
  { id: 'node', name: 'Node.js', ecosystem: 'node', bins: ['node.exe', 'node'], args: ['--version'] },
  { id: 'npm', name: 'npm', ecosystem: 'node', bins: ['npm.cmd', 'npm'], args: ['--version'] },
  { id: 'pnpm', name: 'pnpm', ecosystem: 'node', bins: ['pnpm.cmd', 'pnpm'], args: ['--version'] },
  { id: 'yarn', name: 'Yarn', ecosystem: 'node', bins: ['yarn.cmd', 'yarn'], args: ['--version'] },
  { id: 'python', name: 'Python', ecosystem: 'python', bins: ['python.exe', 'python3', 'python'], args: ['--version'] },
  { id: 'pip', name: 'pip', ecosystem: 'python', bins: ['pip.exe', 'pip3', 'pip'], args: ['--version'] },
  { id: 'uv', name: 'uv', ecosystem: 'python', bins: ['uv.exe', 'uv'], args: ['--version'] },
  { id: 'java', name: 'Java (JDK)', ecosystem: 'java', bins: ['java.exe', 'java'], args: ['-version'] },
  { id: 'mvn', name: 'Maven', ecosystem: 'java', bins: ['mvn.cmd', 'mvn'], args: ['--version'] },
  { id: 'gradle', name: 'Gradle', ecosystem: 'java', bins: ['gradle.bat', 'gradle'], args: ['--version'] },
  { id: 'rustc', name: 'Rust (rustc)', ecosystem: 'rust', bins: ['rustc.exe', 'rustc'], args: ['--version'] },
  { id: 'cargo', name: 'Cargo', ecosystem: 'rust', bins: ['cargo.exe', 'cargo'], args: ['--version'] },
  { id: 'rustup', name: 'rustup', ecosystem: 'rust', bins: ['rustup.exe', 'rustup'], args: ['--version'] },
  { id: 'go', name: 'Go', ecosystem: 'go', bins: ['go.exe', 'go'], args: ['version'] },
  { id: 'dotnet', name: '.NET SDK', ecosystem: 'dotnet', bins: ['dotnet.exe', 'dotnet'], args: ['--version'] },
  { id: 'cmake', name: 'CMake', ecosystem: 'cpp', bins: ['cmake.exe', 'cmake'], args: ['--version'] },
  { id: 'gcc', name: 'GCC', ecosystem: 'cpp', bins: ['gcc.exe', 'gcc'], args: ['--version'] },
  { id: 'vcpkg', name: 'vcpkg', ecosystem: 'cpp', bins: ['vcpkg.exe', 'vcpkg'], args: ['version'] },
  { id: 'conan', name: 'Conan', ecosystem: 'cpp', bins: ['conan.exe', 'conan'], args: ['--version'] },
  { id: 'docker', name: 'Docker', ecosystem: 'docker', bins: ['docker.exe', 'docker'], args: ['--version'] },
  { id: 'mise', name: 'mise', ecosystem: 'manager', bins: ['mise.exe', 'mise'], args: ['--version'] },
];

function findBin(bins: string[]): string | null {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const b of bins) {
      const full = path.join(dir, b);
      try {
        if (fs.statSync(full).isFile()) return full;
      } catch {
        try {
          const ls = fs.lstatSync(full);
          if (ls.isFile() || ls.isSymbolicLink() || !ls.isDirectory()) return full;
        } catch {}
      }
    }
  }
  return null;
}

export class EnvironmentManagerService {
  private cachedRuntimes: RuntimeInfo[] | null = null;
  private cacheExpiresAt = 0;

  constructor(private readonly runner: SafeProcessRunner) {}

  public async discoverRuntimes(forceRefresh = false): Promise<RuntimeInfo[]> {
    if (!forceRefresh && this.cachedRuntimes && Date.now() < this.cacheExpiresAt) {
      return this.cachedRuntimes;
    }

    const results = await Promise.all(
      RUNTIME_PROBES.map(async (probe): Promise<RuntimeInfo> => {
        const exe = findBin(probe.bins);
        if (!exe) {
          return {
            id: probe.id,
            name: probe.name,
            ecosystem: probe.ecosystem,
            installed: false,
            executable: null,
            version: null,
          };
        }

        const res = await this.runner.run({
          id: `rt_${probe.id}`,
          source: 'app-generated',
          action: `probe-${probe.id}`,
          executable: exe,
          args: probe.args,
          cwd: process.cwd(),
          timeoutMs: 3000,
          readOnly: true,
        });

        // java -version prints to stderr
        const combined = `${res.stdout}\n${res.stderr}`.trim();
        const firstLine = combined.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim().slice(0, 72) ?? null;

        return {
          id: probe.id,
          name: probe.name,
          ecosystem: probe.ecosystem,
          installed: true,
          executable: exe,
          version: firstLine,
        };
      })
    );

    this.cachedRuntimes = results;
    this.cacheExpiresAt = Date.now() + 60_000;
    return results;
  }

  /**
   * Static read-only Project DNA inspection. Never executes untrusted project scripts.
   */
  public async analyzeProjectDna(cwd: string): Promise<ProjectDnaReport> {
    const resolved = path.resolve(cwd);
    const exists = (rel: string) => {
      try {
        return fs.existsSync(path.join(resolved, rel));
      } catch {
        return false;
      }
    };

    const detectedTypes = new Set<string>();
    const manifests: string[] = [];
    const lockfiles: string[] = [];
    const localEnvironments: string[] = [];
    const scripts: Array<{ name: string; command: string }> = [];
    const recommendedSetupPlan: Array<{ step: string; command: string; note: string }> = [];
    const diagnostics: Array<{ severity: 'info' | 'warning' | 'error'; message: string }> = [];

    let projectName = path.basename(resolved);
    let packageManager: string | null = null;
    let dependenciesCount = 0;
    let devDependenciesCount = 0;

    // 1. Node / JS / TS ecosystem
    if (exists('package.json')) {
      manifests.push('package.json');
      detectedTypes.add('Node.js');
      try {
        const pkg = JSON.parse(fs.readFileSync(path.join(resolved, 'package.json'), 'utf8')) as {
          name?: string;
          packageManager?: string;
          scripts?: Record<string, string>;
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        };
        if (pkg.name) projectName = pkg.name;
        if (pkg.packageManager) packageManager = pkg.packageManager;
        if (pkg.scripts) {
          for (const [name, command] of Object.entries(pkg.scripts)) {
            if (typeof command === 'string') scripts.push({ name, command });
          }
        }
        dependenciesCount = Object.keys(pkg.dependencies ?? {}).length;
        devDependenciesCount = Object.keys(pkg.devDependencies ?? {}).length;

        const allDeps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
        if ('typescript' in allDeps || exists('tsconfig.json')) detectedTypes.add('TypeScript');
        if ('electron' in allDeps) detectedTypes.add('Electron');
        if ('react' in allDeps) detectedTypes.add('React');
        if ('vite' in allDeps) detectedTypes.add('Vite');
        if ('next' in allDeps) detectedTypes.add('Next.js');
      } catch {
        diagnostics.push({ severity: 'warning', message: 'package.json could not be parsed cleanly.' });
      }
    }

    if (exists('pnpm-workspace.yaml')) {
      manifests.push('pnpm-workspace.yaml');
      detectedTypes.add('pnpm Workspace');
    }

    for (const lf of ['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lockb', 'uv.lock', 'Cargo.lock', 'go.sum']) {
      if (exists(lf)) lockfiles.push(lf);
    }

    const nodeLockfiles = lockfiles.filter((l) => ['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock'].includes(l));
    if (nodeLockfiles.length > 1) {
      diagnostics.push({
        severity: 'warning',
        message: `Multiple Node lockfiles detected (${nodeLockfiles.join(', ')}). Consolidate to avoid dependency drift.`,
      });
    }

    if (exists('node_modules')) {
      localEnvironments.push('node_modules/');
    } else if (manifests.includes('package.json')) {
      const pmCmd = lockfiles.includes('pnpm-lock.yaml')
        ? 'corepack pnpm install'
        : lockfiles.includes('yarn.lock')
          ? 'yarn install'
          : 'npm install';
      recommendedSetupPlan.push({
        step: 'Install Node.js dependencies',
        command: pmCmd,
        note: 'node_modules/ is not present yet.',
      });
    }

    // 2. Python ecosystem
    if (exists('pyproject.toml')) {
      manifests.push('pyproject.toml');
      detectedTypes.add('Python');
    }
    if (exists('requirements.txt')) {
      manifests.push('requirements.txt');
      detectedTypes.add('Python');
    }
    for (const venvDir of ['.venv', 'venv', '.conda']) {
      if (exists(venvDir)) localEnvironments.push(`${venvDir}/`);
    }
    if (detectedTypes.has('Python') && !localEnvironments.some((e) => e.includes('venv'))) {
      recommendedSetupPlan.push({
        step: 'Create project-local Python virtual environment',
        command: lockfiles.includes('uv.lock') ? 'uv sync' : 'python -m venv .venv',
        note: 'Avoids polluting global Python site-packages.',
      });
    }

    // 3. Rust, Go, Java, .NET, C++, Docker, mise
    if (exists('Cargo.toml')) {
      manifests.push('Cargo.toml');
      detectedTypes.add('Rust');
    }
    if (exists('go.mod')) {
      manifests.push('go.mod');
      detectedTypes.add('Go');
    }
    if (exists('pom.xml') || exists('build.gradle') || exists('build.gradle.kts')) {
      if (exists('pom.xml')) manifests.push('pom.xml');
      if (exists('build.gradle')) manifests.push('build.gradle');
      if (exists('build.gradle.kts')) manifests.push('build.gradle.kts');
      detectedTypes.add('Java');
    }
    if (exists('CMakeLists.txt')) {
      manifests.push('CMakeLists.txt');
      detectedTypes.add('C/C++ (CMake)');
    }
    if (exists('Dockerfile') || exists('docker-compose.yml') || exists('compose.yml')) {
      if (exists('Dockerfile')) manifests.push('Dockerfile');
      if (exists('docker-compose.yml')) manifests.push('docker-compose.yml');
      detectedTypes.add('Docker');
    }
    if (exists('mise.toml') || exists('.mise.toml')) {
      manifests.push(exists('mise.toml') ? 'mise.toml' : '.mise.toml');
      detectedTypes.add('mise');
    }
    try {
      const rootEntries = fs.readdirSync(resolved);
      if (rootEntries.some((f) => f.endsWith('.csproj') || f.endsWith('.sln'))) {
        detectedTypes.add('.NET');
      }
    } catch {}

    // Cross-check installed runtimes against detected ecosystems
    const runtimes = await this.discoverRuntimes();
    const isInstalled = (id: string) => runtimes.some((r) => r.id === id && r.installed);

    if (detectedTypes.has('Node.js') && !isInstalled('node')) {
      diagnostics.push({ severity: 'error', message: 'Node.js manifest detected, but `node` is not installed on PATH.' });
    }
    if (detectedTypes.has('Python') && !isInstalled('python')) {
      diagnostics.push({ severity: 'error', message: 'Python manifest detected, but `python` is not installed on PATH.' });
    }
    if (detectedTypes.has('Rust') && !isInstalled('cargo')) {
      diagnostics.push({ severity: 'error', message: 'Cargo.toml detected, but `cargo` is not installed on PATH.' });
    }
    if (detectedTypes.has('Docker') && !isInstalled('docker')) {
      diagnostics.push({ severity: 'warning', message: 'Docker files found, but Docker CLI is not installed on PATH.' });
    }

    if (diagnostics.length === 0) {
      diagnostics.push({ severity: 'info', message: 'Environment Doctor found no missing runtimes or lockfile conflicts.' });
    }

    return {
      cwd: resolved,
      projectName,
      detectedTypes: Array.from(detectedTypes),
      manifests,
      lockfiles,
      packageManager,
      scripts,
      dependenciesCount,
      devDependenciesCount,
      localEnvironments,
      recommendedSetupPlan,
      diagnostics,
    };
  }

  public async exportEnvironmentManifest(cwd: string): Promise<string> {
    const [runtimes, projectDna] = await Promise.all([
      this.discoverRuntimes(),
      this.analyzeProjectDna(cwd),
    ]);
    return JSON.stringify(
      {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        platform: process.platform,
        arch: process.arch,
        runtimes: runtimes.filter((r) => r.installed).map((r) => ({ id: r.id, version: r.version })),
        project: {
          name: projectDna.projectName,
          types: projectDna.detectedTypes,
          manifests: projectDna.manifests,
          lockfiles: projectDna.lockfiles,
        },
      },
      null,
      2
    );
  }
}
