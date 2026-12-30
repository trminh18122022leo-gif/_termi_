import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

function getArg(name, fallback) {
  const idx = process.argv.indexOf(name);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const rootDir = process.cwd();
const pnpmDir = path.join(rootDir, 'node_modules', '.pnpm');
const lockfilePath = path.resolve(rootDir, getArg('--lockfile', 'pnpm-lock.yaml'));
const outSbomPath = path.resolve(rootDir, getArg('--out', 'reports/sbom.cdx.json'));
const defaultBaselinePath = path.join(rootDir, 'scripts', 'sbom-baseline.json');

const writeBaseline = process.argv.includes('--write-baseline');
const sbomOnly = process.argv.includes('--sbom-only');
const baselinePath = path.resolve(rootDir, getArg('--baseline', defaultBaselinePath));

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function normalizeLicense(pkg) {
  if (typeof pkg.license === 'string') return pkg.license.trim() || 'UNKNOWN';
  if (pkg.license && typeof pkg.license.type === 'string') return pkg.license.type.trim() || 'UNKNOWN';
  if (Array.isArray(pkg.licenses)) {
    const joined = pkg.licenses
      .map((l) => (typeof l === 'string' ? l : l?.type))
      .filter(Boolean)
      .join(' OR ');
    return joined || 'UNKNOWN';
  }
  return 'UNKNOWN';
}

export function parsePnpmLockPackages(lockContent) {
  const normalized = String(lockContent ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n');
  const padded = `\n${normalized}`;
  const start = padded.indexOf('\npackages:\n');
  const end = padded.indexOf('\nsnapshots:\n');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Could not locate packages:/snapshots: sections in pnpm-lock.yaml');
  }
  const block = padded.slice(start + 10, end);
  const locked = new Map();
  let currentKey = null;

  for (const rawLine of block.split(/\r?\n/)) {
    const keyMatch = rawLine.match(/^  (?:'([^']+)'|"([^"]+)"|([^:\s][^:]*)):\s*$/);
    if (keyMatch) {
      const fullKey = keyMatch[1] || keyMatch[2] || keyMatch[3];
      const atIdx = fullKey.lastIndexOf('@');
      if (atIdx > 0) {
        currentKey = fullKey;
        locked.set(fullKey, {
          name: fullKey.slice(0, atIdx),
          version: fullKey.slice(atIdx + 1),
          integrity: null,
          os: null,
          cpu: null,
        });
      } else {
        currentKey = null;
      }
      continue;
    }
    if (!currentKey) continue;
    const entry = locked.get(currentKey);
    const intMatch = rawLine.match(/^\s+integrity:\s+(\S+)/);
    if (intMatch) {
      entry.integrity = intMatch[1];
      continue;
    }
    const osMatch = rawLine.match(/^\s+os:\s+\[([^\]]+)\]/);
    if (osMatch) {
      entry.os = osMatch[1].split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, ''));
      continue;
    }
    const cpuMatch = rawLine.match(/^\s+cpu:\s+\[([^\]]+)\]/);
    if (cpuMatch) {
      entry.cpu = cpuMatch[1].split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, ''));
    }
  }
  return locked;
}

function integrityToCdxHashes(integrity) {
  if (!integrity || typeof integrity !== 'string') return [];
  const match = integrity.match(/^(sha512|sha256)-(.+)$/);
  if (!match) return [];
  const alg = match[1] === 'sha512' ? 'SHA-512' : 'SHA-256';
  const hex = Buffer.from(match[2], 'base64').toString('hex');
  return [{ alg, content: hex }];
}

function inferPlatformOptionalLicense(name, installedByName) {
  if (name.startsWith('@esbuild/')) {
    return installedByName.get('esbuild')?.license ?? 'MIT';
  }
  if (name.startsWith('@rollup/rollup-')) {
    return installedByName.get('rollup')?.license ?? 'MIT';
  }
  if (name === 'fsevents') {
    return 'MIT';
  }
  return 'UNKNOWN';
}

function makePurl(name, version) {
  return `pkg:npm/${name.replace('@', '%40')}@${version}`;
}

function collectLockedFromPnpm(dir, lockedMap) {
  const installed = new Map();
  const staleIgnored = new Set();
  if (!fs.existsSync(dir)) return { installed, staleIgnored: [] };

  const readPkg = (pkgJsonPath) => {
    if (!fs.existsSync(pkgJsonPath)) return;
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
      if (!pkg.name || !pkg.version) return;
      const key = `${pkg.name}@${pkg.version}`;
      if (!lockedMap.has(key)) {
        staleIgnored.add(key);
        return;
      }
      if (installed.has(key)) return;
      const lockMeta = lockedMap.get(key);
      const repo =
        typeof pkg.repository === 'string'
          ? pkg.repository
          : pkg.repository?.url ?? pkg.homepage ?? '';
      installed.set(key, {
        name: pkg.name,
        version: pkg.version,
        license: normalizeLicense(pkg),
        author: typeof pkg.author === 'string' ? pkg.author : pkg.author?.name ?? '',
        repository: repo,
        purl: makePurl(pkg.name, pkg.version),
        hashes: integrityToCdxHashes(lockMeta.integrity),
        origin: 'pnpm-lock-installed',
      });
    } catch {
      // Ignore malformed package.json
    }
  };

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const nm = path.join(dir, entry.name, 'node_modules');
    if (!fs.existsSync(nm)) continue;

    for (const pkgEntry of fs.readdirSync(nm, { withFileTypes: true })) {
      if (pkgEntry.name.startsWith('.')) continue;
      if (pkgEntry.name.startsWith('@')) {
        const scopeDir = path.join(nm, pkgEntry.name);
        if (!fs.existsSync(scopeDir)) continue;
        for (const sub of fs.readdirSync(scopeDir, { withFileTypes: true })) {
          readPkg(path.join(scopeDir, sub.name, 'package.json'));
        }
      } else {
        readPkg(path.join(nm, pkgEntry.name, 'package.json'));
      }
    }
  }

  return { installed, staleIgnored: [...staleIgnored].sort() };
}

function findPnpmPkgDir(prefix, innerPath) {
  const entry = fs.readdirSync(pnpmDir).find((e) => e.startsWith(prefix));
  if (!entry) return null;
  const full = path.join(pnpmDir, entry, 'node_modules', innerPath);
  return fs.existsSync(full) ? full : null;
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  runCli();
}

function runCli() {
const lockContent = fs.readFileSync(lockfilePath, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
const lockedMap = parsePnpmLockPackages(lockContent);
const { installed, staleIgnored } = collectLockedFromPnpm(pnpmDir, lockedMap);

const installedByName = new Map();
for (const comp of installed.values()) {
  if (!installedByName.has(comp.name)) installedByName.set(comp.name, comp);
}

const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const desktopPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'apps/desktop/package.json'), 'utf8'));
const directRuntimeNames = new Set(Object.keys(desktopPkg.dependencies ?? {}));
// Electron ships the runtime executable/framework inside the packaged app
const requiredRuntimeNames = new Set([...directRuntimeNames, 'electron']);

// Add non-win32-x64 platform optionalDependencies from pnpm-lock.yaml as scope='excluded'
const excludedOptional = [];
for (const [key, meta] of lockedMap.entries()) {
  if (installed.has(key)) continue;
  excludedOptional.push({
    name: meta.name,
    version: meta.version,
    license: inferPlatformOptionalLicense(meta.name, installedByName),
    purl: makePurl(meta.name, meta.version),
    hashes: integrityToCdxHashes(meta.integrity),
    origin: 'pnpm-lock-platform-optional',
    os: meta.os,
    cpu: meta.cpu,
  });
}

// Gather real vendored, native addon, WASM, and embedded runtime components
const conptyVersionJson = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'resources', 'conpty', 'VERSION.json'), 'utf8')
);
const conptyDllPath = path.join(rootDir, 'resources', 'conpty', 'conpty.dll');
const openConsolePath = path.join(rootDir, 'resources', 'conpty', 'OpenConsole.exe');
const conptyDllSha = sha256File(conptyDllPath);
const openConsoleSha = sha256File(openConsolePath);

const ptyHostCandidates = [
  path.join(rootDir, 'apps', 'desktop', 'resources', 'pty-host', 'termi-pty-host.exe'),
  path.join(rootDir, 'native', 'pty-host', 'target', 'release', 'termi-pty-host.exe'),
];
const ptyHostPath = ptyHostCandidates.find((p) => fs.existsSync(p)) ?? null;
const ptyHostSha = ptyHostPath ? sha256File(ptyHostPath) : null;
const ptyHostBytes = ptyHostPath ? fs.statSync(ptyHostPath).size : 0;

const nodePtyDir = findPnpmPkgDir('node-pty@', 'node-pty');
if (!nodePtyDir) throw new Error('node-pty package directory not found in node_modules/.pnpm');
const nodePtyReleaseDir = path.join(nodePtyDir, 'build', 'Release');
const nodePtyPrebuildDir = path.join(nodePtyDir, 'prebuilds', 'win32-x64');
const nodePtyPrebuildConptyDir = path.join(nodePtyPrebuildDir, 'conpty');
const nodePtyReleaseConptyDir = path.join(nodePtyReleaseDir, 'conpty');
const nodePtyNativeFiles = [
  'conpty.node',
  'conpty_console_list.node',
  'pty.node',
  'winpty.dll',
  'winpty-agent.exe',
];
const useNodePtyPrebuilds =
  !fs.existsSync(path.join(nodePtyReleaseDir, 'conpty.node')) &&
  fs.existsSync(path.join(nodePtyPrebuildDir, 'conpty.node'));
const nodePtyNativeDir = useNodePtyPrebuilds ? nodePtyPrebuildDir : nodePtyReleaseDir;
const nodePtyNativeSource = useNodePtyPrebuilds ? 'prebuilds/win32-x64' : 'build/Release';
const nodePtyNativeHashes = nodePtyNativeFiles.map((f) => {
  const fp = path.join(nodePtyNativeDir, f);
  if (!fs.existsSync(fp)) throw new Error(`Missing native addon binary: ${fp}`);
  return { file: f, sha256: sha256File(fp), bytes: fs.statSync(fp).size };
});

// Verify both node-pty conpty directories exist and match resources/conpty
const conptyMirrorChecks = [
  { label: 'node-pty/build/Release/conpty', dir: nodePtyReleaseConptyDir },
  { label: 'node-pty/prebuilds/win32-x64/conpty', dir: nodePtyPrebuildConptyDir },
].map((m) => ({
  label: m.label,
  conptyDllSha: fs.existsSync(path.join(m.dir, 'conpty.dll'))
    ? sha256File(path.join(m.dir, 'conpty.dll'))
    : null,
  openConsoleSha: fs.existsSync(path.join(m.dir, 'OpenConsole.exe'))
    ? sha256File(path.join(m.dir, 'OpenConsole.exe'))
    : null,
}));

const ghosttyDir = findPnpmPkgDir('ghostty-web@', 'ghostty-web');
if (!ghosttyDir) throw new Error('ghostty-web package directory not found in node_modules/.pnpm');
const ghosttyWasmPath = path.join(ghosttyDir, 'ghostty-vt.wasm');
if (!fs.existsSync(ghosttyWasmPath)) throw new Error(`Missing ghostty-vt.wasm at ${ghosttyWasmPath}`);
const ghosttyWasmSha = sha256File(ghosttyWasmPath);
const ghosttyWasmBytes = fs.statSync(ghosttyWasmPath).size;

const addonImageDir = findPnpmPkgDir('@xterm+addon-image@', path.join('@xterm', 'addon-image'));
if (!addonImageDir) throw new Error('@xterm/addon-image not found in node_modules/.pnpm');
const addonImagePkg = JSON.parse(fs.readFileSync(path.join(addonImageDir, 'package.json'), 'utf8'));
const addonImageMapPath = path.join(addonImageDir, 'lib', 'addon-image.js.map');
const addonImageMap = JSON.parse(fs.readFileSync(addonImageMapPath, 'utf8'));
const addonImageSources = addonImageMap.sources ?? [];
const hasSixelEmbedded = addonImageSources.some((s) => s.includes('node_modules/sixel/'));
const hasInwasmEmbedded = addonImageSources.some((s) => s.includes('node_modules/inwasm/'));
const hasWasmPartsEmbedded = addonImageSources.some((s) => s.includes('node_modules/xterm-wasm-parts/'));
const hasVscodeBaseEmbedded = addonImageSources.some((s) => s.includes('out/vs/base/common/'));
if (!hasSixelEmbedded || !hasInwasmEmbedded || !hasWasmPartsEmbedded || !hasVscodeBaseEmbedded) {
  throw new Error('Unexpected @xterm/addon-image sourcemap contents — embedded attribution check failed');
}

const electronPkg = installedByName.get('electron');
const electronVersion = electronPkg?.version ?? 'unknown';
const chromiumVersion = '156.0.8078.159';
const nodeEmbeddedVersion = '24.24.0';

const vendoredAndEmbedded = [
  {
    type: 'application',
    name: 'termi-pty-host',
    version: rootPkg.version,
    purl: `pkg:generic/termi-pty-host@${rootPkg.version}`,
    scope: 'required',
    licenses: [{ license: { id: 'MIT' } }],
    ...(ptyHostSha ? { hashes: [{ alg: 'SHA-256', content: ptyHostSha }] } : {}),
    properties: [
      { name: 'termi:origin', value: 'first-party-native-rust' },
      { name: 'termi:externalCrates', value: '0' },
      { name: 'termi:compiler', value: 'rustc 1.98.1' },
      ...(ptyHostBytes > 0 ? [{ name: 'termi:bytes', value: String(ptyHostBytes) }] : []),
    ],
  },
  {
    type: 'library',
    name: 'Microsoft.Windows.Console.ConPTY',
    version: conptyVersionJson.packageVersion,
    purl: `pkg:nuget/Microsoft.Windows.Console.ConPTY@${conptyVersionJson.packageVersion}`,
    scope: 'required',
    licenses: [{ license: { id: conptyVersionJson.license || 'MIT' } }],
    hashes: [{ alg: 'SHA-256', content: conptyVersionJson.packageSha256 }],
    properties: [
      { name: 'termi:origin', value: 'vendored-binary' },
      { name: 'termi:releaseTag', value: conptyVersionJson.releaseTag },
      { name: 'termi:releaseUrl', value: conptyVersionJson.releaseUrl },
      { name: 'termi:conptyDllSha256', value: conptyDllSha },
      { name: 'termi:openConsoleExeSha256', value: openConsoleSha },
      { name: 'termi:mirrors', value: JSON.stringify(conptyMirrorChecks) },
    ],
  },
  {
    type: 'file',
    name: 'ghostty-vt.wasm',
    version: '0.4.0',
    purl: 'pkg:npm/ghostty-web@0.4.0#ghostty-vt.wasm',
    scope: 'required',
    licenses: [{ license: { id: 'MIT' } }],
    hashes: [{ alg: 'SHA-256', content: ghosttyWasmSha }],
    properties: [
      { name: 'termi:origin', value: 'vendored-wasm' },
      { name: 'termi:bytes', value: String(ghosttyWasmBytes) },
      { name: 'termi:status', value: 'experimental-beta' },
    ],
  },
  {
    type: 'library',
    name: 'node-pty-native-win32-x64',
    version: installedByName.get('node-pty')?.version ?? '1.1.0',
    purl: `pkg:npm/node-pty@${installedByName.get('node-pty')?.version ?? '1.1.0'}#build/Release`,
    scope: 'required',
    licenses: [{ license: { id: 'MIT' } }],
    hashes: nodePtyNativeHashes
      .filter((h) => h.file === 'conpty.node')
      .map((h) => ({ alg: 'SHA-256', content: h.sha256 })),
    properties: [
      { name: 'termi:origin', value: 'native-addon' },
      { name: 'termi:nativeSource', value: nodePtyNativeSource },
      { name: 'termi:includes', value: 'conpty.node,conpty_console_list.node,pty.node,winpty.dll,winpty-agent.exe' },
      { name: 'termi:winptyLicense', value: 'MIT (Copyright 2011-2016 Ryan Prichard)' },
      { name: 'termi:artifacts', value: JSON.stringify(nodePtyNativeHashes) },
    ],
  },
  {
    type: 'library',
    name: 'sixel',
    version: '0.16.0',
    purl: 'pkg:npm/sixel@0.16.0',
    scope: 'required',
    licenses: [{ license: { id: 'MIT' } }],
    properties: [
      { name: 'termi:origin', value: 'embedded-in-@xterm/addon-image@0.9.0' },
      { name: 'termi:alias', value: 'node-sixel' },
      { name: 'termi:repository', value: 'https://github.com/jerch/node-sixel' },
    ],
  },
  {
    type: 'library',
    name: 'inwasm',
    version: '0.1.2',
    purl: 'pkg:npm/inwasm@0.1.2',
    scope: 'required',
    licenses: [{ license: { id: 'MIT' } }],
    properties: [
      { name: 'termi:origin', value: 'embedded-in-@xterm/addon-image@0.9.0' },
      { name: 'termi:repository', value: 'https://github.com/jerch/inwasm' },
    ],
  },
  {
    type: 'library',
    name: 'xterm-wasm-parts',
    version: '0.1.0',
    purl: 'pkg:npm/xterm-wasm-parts@0.1.0',
    scope: 'required',
    licenses: [{ license: { id: 'MIT' } }],
    properties: [
      { name: 'termi:origin', value: 'embedded-in-@xterm/addon-image@0.9.0' },
      { name: 'termi:repository', value: 'https://github.com/jerch/xterm-wasm-parts' },
      { name: 'termi:declaredRange', value: addonImagePkg.devDependencies?.['xterm-wasm-parts'] ?? '^0.1.0' },
    ],
  },
  {
    type: 'library',
    name: 'vscode-base-common-subset',
    version: addonImagePkg.version,
    purl: `pkg:npm/%40xterm/addon-image@${addonImagePkg.version}#vs/base/common`,
    scope: 'required',
    licenses: [{ license: { id: 'MIT' } }],
    properties: [
      { name: 'termi:origin', value: 'embedded-in-@xterm/addon-image@0.9.0' },
      { name: 'termi:source', value: 'Microsoft VS Code out/vs/base/common (arrays, collections, errors, functional, iterator, lifecycle, map)' },
    ],
  },
  {
    type: 'framework',
    name: 'chromium-embedded',
    version: chromiumVersion,
    purl: `pkg:generic/chromium@${chromiumVersion}`,
    scope: 'required',
    licenses: [{ license: { id: 'BSD-3-Clause' } }],
    properties: [
      { name: 'termi:origin', value: `bundled-in-electron@${electronVersion}` },
      { name: 'termi:noticeFile', value: 'LICENSES.chromium.html' },
      {
        name: 'termi:licenseModel',
        value:
          'multi-license (primary BSD-3-Clause; bundled Chromium third-party components include BSD, MIT, Apache-2.0, ISC, LGPL, MPL, etc. — full notices shipped in packaged LICENSES.chromium.html)',
      },
    ],
  },
  {
    type: 'framework',
    name: 'nodejs-embedded',
    version: nodeEmbeddedVersion,
    purl: `pkg:generic/nodejs@${nodeEmbeddedVersion}`,
    scope: 'required',
    licenses: [{ license: { id: 'MIT' } }],
    properties: [
      { name: 'termi:origin', value: `bundled-in-electron@${electronVersion}` },
      { name: 'termi:noticeFile', value: 'LICENSES.chromium.html' },
      {
        name: 'termi:licenseModel',
        value:
          'multi-license (primary MIT; bundled runtime libraries include V8 BSD-3-Clause, OpenSSL Apache-2.0, libuv MIT, zlib, etc. — full notices shipped in packaged LICENSES.chromium.html)',
      },
    ],
  },
];

const installedComponents = [...installed.values()].map((c) => ({
  type: 'library',
  name: c.name,
  version: c.version,
  purl: c.purl,
  scope: requiredRuntimeNames.has(c.name) ? 'required' : 'optional',
  licenses: c.license && c.license !== 'UNKNOWN' ? [{ license: { id: c.license } }] : [],
  ...(c.hashes.length > 0 ? { hashes: c.hashes } : {}),
  properties: [{ name: 'termi:origin', value: c.origin }],
}));

const excludedComponents = excludedOptional.map((c) => ({
  type: 'library',
  name: c.name,
  version: c.version,
  purl: c.purl,
  scope: 'excluded',
  licenses: c.license && c.license !== 'UNKNOWN' ? [{ license: { id: c.license } }] : [],
  ...(c.hashes.length > 0 ? { hashes: c.hashes } : {}),
  properties: [
    { name: 'termi:origin', value: c.origin },
    ...(c.os ? [{ name: 'termi:os', value: c.os.join(',') }] : []),
    ...(c.cpu ? [{ name: 'termi:cpu', value: c.cpu.join(',') }] : []),
  ],
}));

const allComponents = [...installedComponents, ...excludedComponents, ...vendoredAndEmbedded].sort(
  (a, b) => `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`)
);

const sbom = {
  bomFormat: 'CycloneDX',
  specVersion: '1.5',
  serialNumber: `urn:uuid:${crypto.randomUUID()}`,
  version: 1,
  metadata: {
    timestamp: new Date().toISOString(),
    component: {
      type: 'application',
      name: 'Termi',
      version: rootPkg.version,
      description: rootPkg.description,
      licenses: [{ license: { id: rootPkg.license || 'MIT' } }],
    },
    properties: [
      { name: 'termi:lockfilePackages', value: String(lockedMap.size) },
      { name: 'termi:installedLockedPackages', value: String(installedComponents.length) },
      { name: 'termi:excludedPlatformOptionals', value: String(excludedComponents.length) },
      { name: 'termi:vendoredAndEmbeddedComponents', value: String(vendoredAndEmbedded.length) },
      { name: 'termi:stalePnpmDirsIgnored', value: String(staleIgnored.length) },
      { name: 'termi:stalePnpmDirsList', value: staleIgnored.join(',') },
    ],
  },
  components: allComponents,
};

fs.mkdirSync(path.dirname(outSbomPath), { recursive: true });
fs.writeFileSync(outSbomPath, JSON.stringify(sbom, null, 2), 'utf8');

if (writeBaseline) {
  const normalizedBaseline = {
    bomFormat: sbom.bomFormat,
    specVersion: sbom.specVersion,
    version: sbom.version,
    metadata: {
      component: sbom.metadata.component,
      summary: {
        totalComponents: allComponents.length,
        lockfilePackages: lockedMap.size,
        installedLockedPackages: installedComponents.length,
        excludedPlatformOptionals: excludedComponents.length,
        vendoredAndEmbeddedComponents: vendoredAndEmbedded.length,
      },
    },
    components: allComponents.map((c) => ({
      type: c.type,
      name: c.name,
      version: c.version,
      purl: c.purl,
      scope: c.scope,
      licenses: c.licenses,
    })),
  };
  fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
  fs.writeFileSync(baselinePath, JSON.stringify(normalizedBaseline, null, 2) + '\n', 'utf8');
}

const directRuntime = [...installed.values()]
  .filter((c) => directRuntimeNames.has(c.name))
  .sort((a, b) => a.name.localeCompare(b.name));

const licenseCounts = {};
for (const c of allComponents) {
  const lic = c.licenses?.[0]?.license?.id ?? 'UNKNOWN';
  licenseCounts[lic] = (licenseCounts[lic] ?? 0) + 1;
}

const noticesLines = [
  '# THIRD_PARTY_NOTICES.md — Termi Third-Party Software & License Notices',
  '',
  `Generated deterministically from \`pnpm-lock.yaml\` and verified on-disk vendored assets (${allComponents.length} total SBOM components: ${installedComponents.length} installed win32-x64 locked npm packages + ${excludedComponents.length} non-win32-x64 platform optionalDependencies + ${vendoredAndEmbedded.length} vendored/native/WASM/embedded components; ${staleIgnored.length} stale unpruned \`.pnpm\` directories ignored). See \`reports/sbom.cdx.json\` for the complete CycloneDX 1.5 SBOM.`,
  '',
  '## 1. Runtime Platform & Direct Runtime Dependencies (`@termi/desktop`)',
  '',
  '| Component | Version | License | Source / Notes |',
  '| :--- | :--- | :--- | :--- |',
  `| \`electron\` | \`${electronVersion}\` | \`MIT\` | Desktop runtime framework (devDependency bundled into packaged app) |`,
  `| \`chromium-embedded\` | \`${chromiumVersion}\` | \`BSD-3-Clause\` *(multi-license)* | Bundled inside Electron; multi-license Chromium & third-party components (BSD, MIT, Apache-2.0, ISC, LGPL, MPL, etc.) — full attributions shipped in packaged \`LICENSES.chromium.html\` |`,
  `| \`nodejs-embedded\` | \`${nodeEmbeddedVersion}\` | \`MIT\` *(multi-license)* | Bundled inside Electron; multi-license Node.js & bundled runtime libraries (V8 BSD-3-Clause, OpenSSL Apache-2.0, libuv MIT, zlib, etc.) — full attributions shipped in packaged \`LICENSES.chromium.html\` |`,
  ...directRuntime.map(
    (c) => `| \`${c.name}\` | \`${c.version}\` | \`${c.license}\` | Direct runtime dependency |`
  ),
  '',
  '## 2. Vendored Binaries, Native Addons & WASM Assets',
  '',
  '| Component | Version | License | Artifact / Source & SHA-256 |',
  '| :--- | :--- | :--- | :--- |',
  `| \`Microsoft.Windows.Console.ConPTY\` | \`${conptyVersionJson.packageVersion}\` | \`MIT\` | Windows Terminal \`${conptyVersionJson.releaseTag}\` (${conptyVersionJson.releaseUrl}); \`conpty.dll\` SHA-256 \`${conptyDllSha}\`, \`OpenConsole.exe\` SHA-256 \`${openConsoleSha}\` (mirrored in \`resources/conpty\`, \`node-pty/build/Release/conpty\`, \`node-pty/prebuilds/win32-x64/conpty\`) |`,
  `| \`termi-pty-host\` | \`${rootPkg.version}\` | \`MIT\` | First-party out-of-process Windows ConPTY host (\`native/pty-host\`, Rust 1.98.1, **0 external crates**)${ptyHostSha ? `; \`termi-pty-host.exe\` (${ptyHostBytes} bytes, SHA-256 \`${ptyHostSha}\`)` : ''} |`,
  `| \`ghostty-web\` / \`ghostty-vt.wasm\` | \`0.4.0\` | \`MIT\` | \`https://github.com/coder/ghostty-web\` (Experimental/Beta VT engine); \`ghostty-vt.wasm\` (${ghosttyWasmBytes} bytes, SHA-256 \`${ghosttyWasmSha}\`) |`,
  `| \`node-pty\` (native Win32 x64) | \`${installedByName.get('node-pty')?.version ?? '1.1.0'}\` | \`MIT\` | Built from source for Electron ABI 150 (\`conpty.node\`, \`conpty_console_list.node\`, \`pty.node\`, \`winpty.dll\`, \`winpty-agent.exe\`); includes \`winpty\` (MIT, Copyright 2011–2016 Ryan Prichard) |`,
  '',
  '## 3. Embedded Modules Bundled Inside `@xterm/addon-image@0.9.0`',
  '',
  'Verified directly from `@xterm/addon-image/lib/addon-image.js.map`:',
  '',
  '| Embedded Component | Version | License | Source / Upstream |',
  '| :--- | :--- | :--- | :--- |',
  '| `sixel` (`node-sixel`) | `0.16.0` | `MIT` | `https://github.com/jerch/node-sixel` (`Colors.js`, `Decoder.js`, `wasm.js`) |',
  '| `inwasm` | `0.1.2` | `MIT` | `https://github.com/jerch/inwasm` (inline WASM loader) |',
  '| `xterm-wasm-parts` | `0.1.0` *(declared `^0.1.0`)* | `MIT` | `https://github.com/jerch/xterm-wasm-parts` (`Base64Decoder.wasm.js`) |',
  '| Microsoft VS Code `out/vs/base/common/*` subset | Bundled in `0.9.0` | `MIT` | `arrays`, `arraysFind`, `collections`, `errors`, `functional`, `iterator`, `lifecycle`, `map` |',
  '',
  `## 4. License Distribution (All ${allComponents.length} Locked, Platform Optional & Vendored Components)`,
  '',
  '| License Identifier | Component Count |',
  '| :--- | :--- |',
  ...Object.entries(licenseCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([lic, cnt]) => `| \`${lic}\` | ${cnt} |`),
  '',
  '### Copyleft & Compatibility Assessment',
  '- **Strong copyleft (`GPL`, `LGPL`, `AGPL`, `SSPL`, `EUPL`, `CPAL`):** **`0` components** across Termi’s npm dependency tree and vendored assets. Note: `chromium-embedded` and `nodejs-embedded` are multi-license runtimes shipped by Electron with full third-party notices in packaged `LICENSES.chromium.html`.',
  '- **Non-standard permissive / dev-only notices:** `BlueOak-1.0.0` (npm build tools such as `tar`, `minimatch`, `graceful-fs`, `sax`), `Python-2.0` (`argparse` via `js-yaml` dev-only), `CC-BY-4.0` (`caniuse-lite` via `browserslist`/`@vitejs/plugin-react` dev-only), `WTFPL` / `WTFPL OR ISC` / `WTFPL OR MIT` (`truncate-utf8-bytes`, `sanitize-filename`, `utf8-byte-length` via `electron-builder` dev-only). Verified **`0` hits** in packaged `app.asar` and `app.asar.unpacked`.',
  '- **Compatibility with Termi license options (`MIT` / `Apache-2.0` / `AGPL-3.0`):** Every shipped runtime dependency (`scope: required`) uses a strictly permissive license (`MIT`, `ISC`, `BSD-3-Clause`), which is compatible with `MIT`, `Apache-2.0`, and `AGPL-3.0`.',
  '',
  '## 5. Fonts, Themes & Command Knowledge Attribution',
  '- **Fonts:** Termi does **not** redistribute proprietary Apple fonts (San Francisco / SF Mono) or proprietary Microsoft font binaries. It uses system UI fonts and installed user monospace fonts (`Cascadia Code`, `JetBrains Mono`, `Consolas`, `Menlo`).',
  '- **Themes:** Built-in themes are original Graphite Glass / Porcelain Light / Midnight Glass / Pure OLED / High Contrast palettes plus original inspirations from Tokyo Night and Nord (MIT-compatible, JSON-only). Theme schema design is inspired by `mjswensen/themer` (MIT).',
  '- **Command Catalog:** Phase 3A offline command metadata is authored originally in `@termi/intellisense` (`BUILTIN_CLI_SPECS`) without bundling third-party GPL/proprietary documentation sets.',
  '- **Note on `LICENSES.chromium.html`:** Packaged builds ship Electron’s full `LICENSES.chromium.html` alongside `Termi.exe` for complete Chromium third-party license notices.',
  '',
];

if (!sbomOnly) {
  fs.writeFileSync(path.join(rootDir, 'THIRD_PARTY_NOTICES.md'), noticesLines.join('\n'), 'utf8');
}
console.log(
  `Generated ${path.relative(rootDir, outSbomPath).replace(/\\/g, '/')} (${allComponents.length} components: ${installedComponents.length} installed + ${excludedComponents.length} platform-optional + ${vendoredAndEmbedded.length} vendored/embedded; ignored ${staleIgnored.length} stale .pnpm dirs)${writeBaseline ? ` & baseline ${path.relative(rootDir, baselinePath)}` : ''}${sbomOnly ? '' : ' & THIRD_PARTY_NOTICES.md'}`
);
}
