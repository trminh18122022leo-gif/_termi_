import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const rootDir = process.cwd();
const pnpmDir = path.join(rootDir, 'node_modules', '.pnpm');

const components = new Map();

function collectFromDir(dir) {
  if (!fs.existsSync(dir)) return;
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
          readPackageJson(path.join(scopeDir, sub.name, 'package.json'));
        }
      } else {
        readPackageJson(path.join(nm, pkgEntry.name, 'package.json'));
      }
    }
  }
}

function normalizeLicense(pkg) {
  if (typeof pkg.license === 'string') return pkg.license;
  if (pkg.license && typeof pkg.license.type === 'string') return pkg.license.type;
  if (Array.isArray(pkg.licenses)) {
    return pkg.licenses.map((l) => (typeof l === 'string' ? l : l.type)).filter(Boolean).join(' OR ');
  }
  return 'UNKNOWN';
}

function readPackageJson(pkgJsonPath) {
  if (!fs.existsSync(pkgJsonPath)) return;
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
    if (!pkg.name || !pkg.version) return;
    const key = `${pkg.name}@${pkg.version}`;
    if (components.has(key)) return;
    const license = normalizeLicense(pkg);
    const repo =
      typeof pkg.repository === 'string'
        ? pkg.repository
        : pkg.repository?.url ?? pkg.homepage ?? '';
    components.set(key, {
      name: pkg.name,
      version: pkg.version,
      license,
      author: typeof pkg.author === 'string' ? pkg.author : pkg.author?.name ?? '',
      repository: repo,
      purl: `pkg:npm/${pkg.name.replace('@', '%40')}@${pkg.version}`,
    });
  } catch {
    // Ignore malformed package.json
  }
}

collectFromDir(pnpmDir);

const sorted = [...components.values()].sort((a, b) =>
  `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`)
);

const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const desktopPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'apps/desktop/package.json'), 'utf8'));
const directRuntimeNames = new Set(Object.keys(desktopPkg.dependencies ?? {}));
const directRuntime = sorted.filter((c) => directRuntimeNames.has(c.name));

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
  },
  components: sorted.map((c) => ({
    type: 'library',
    name: c.name,
    version: c.version,
    purl: c.purl,
    scope: directRuntimeNames.has(c.name) ? 'required' : 'optional',
    licenses: c.license && c.license !== 'UNKNOWN' ? [{ license: { id: c.license } }] : [],
  })),
};

fs.mkdirSync(path.join(rootDir, 'reports'), { recursive: true });
fs.writeFileSync(path.join(rootDir, 'reports/sbom.cdx.json'), JSON.stringify(sbom, null, 2), 'utf8');

const licenseCounts = {};
for (const c of sorted) {
  licenseCounts[c.license] = (licenseCounts[c.license] ?? 0) + 1;
}

const noticesLines = [
  '# THIRD_PARTY_NOTICES.md — Termi Third-Party Software & License Notices',
  '',
  `Generated from the actual locked dependency tree in \`node_modules/.pnpm\` (${sorted.length} resolved packages; see \`reports/sbom.cdx.json\` for the complete CycloneDX 1.5 SBOM).`,
  '',
  '## 1. Direct Runtime Dependencies (`@termi/desktop`)',
  '',
  '| Package | Version | License |',
  '| :--- | :--- | :--- |',
  ...directRuntime.map((c) => `| \`${c.name}\` | \`${c.version}\` | \`${c.license}\` |`),
  '',
  '## 2. License Distribution (All Resolved Workspace & Dev/Build Dependencies)',
  '',
  '| License Identifier | Package Count |',
  '| :--- | :--- |',
  ...Object.entries(licenseCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([lic, cnt]) => `| \`${lic}\` | ${cnt} |`),
  '',
  '## 3. Fonts, Themes & Command Knowledge Attribution',
  '- **Fonts:** Termi does **not** redistribute proprietary Apple fonts (San Francisco / SF Mono) or proprietary Microsoft font binaries. It uses system UI fonts and installed user monospace fonts (`Cascadia Code`, `JetBrains Mono`, `Consolas`, `Menlo`).',
  '- **Themes:** Built-in themes are original Graphite Glass / Porcelain Light / Midnight Glass / Pure OLED / High Contrast palettes plus original inspirations from Tokyo Night and Nord (MIT-compatible, JSON-only). Theme schema design is inspired by `mjswensen/themer` (MIT).',
  '- **Command Catalog:** Phase 3A offline command metadata is authored originally in `@termi/intellisense` (`BUILTIN_CLI_SPECS`) without bundling third-party GPL/proprietary documentation sets.',
  '- **Native Runtime:** Electron (MIT), Chromium (BSD-style), Node.js (MIT), `xterm.js` (MIT), and `node-pty` (MIT).',
  '',
];

fs.writeFileSync(path.join(rootDir, 'THIRD_PARTY_NOTICES.md'), noticesLines.join('\n'), 'utf8');
console.log(`Generated reports/sbom.cdx.json (${sorted.length} components) & THIRD_PARTY_NOTICES.md`);
