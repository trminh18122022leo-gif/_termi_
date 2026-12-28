import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { finished, pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const pnpmStoreDir = path.join(repoRoot, 'node_modules', '.pnpm');

function findPnpmPkgDir(dirPrefix: string, innerSubpath: string): string {
  const entries = fs.readdirSync(pnpmStoreDir, { withFileTypes: true });
  const match = entries.find((e) => e.isDirectory() && e.name.startsWith(dirPrefix));
  if (!match) {
    throw new Error(`Could not find ${dirPrefix} in ${pnpmStoreDir}`);
  }
  return path.join(pnpmStoreDir, match.name, 'node_modules', innerSubpath);
}

describe('P1 Build-Dependency Overrides Compatibility Smoke Test (node-gyp 13 / tar 8 / minimatch 11 / semver 7.8.6)', () => {
  const appBuilderLibPkg = path.join(findPnpmPkgDir('app-builder-lib@', 'app-builder-lib'), 'package.json');
  const electronRebuildPkg = path.join(findPnpmPkgDir('@electron+rebuild@', '@electron/rebuild'), 'package.json');
  const universalDir = findPnpmPkgDir('@electron+universal@', '@electron/universal');
  const universalPkg = path.join(universalDir, 'package.json');

  const reqAppBuilder = createRequire(appBuilderLibPkg);
  const reqElectronRebuild = createRequire(electronRebuildPkg);
  // Resolve node-gyp through @electron/rebuild so we always inspect the active graph entry,
  // never a stale unreferenced directory left in node_modules/.pnpm.
  const nodeGypPkg = reqElectronRebuild.resolve('node-gyp/package.json');
  const reqNodeGyp = createRequire(nodeGypPkg);
  const reqUniversal = createRequire(universalPkg);

  it('resolves exact patched versions scoped to each parent package', () => {
    expect(reqElectronRebuild('node-gyp/package.json').version).toBe('13.2.0');
    expect(reqAppBuilder('tar/package.json').version).toBe('8.2.3');
    expect(reqNodeGyp('tar/package.json').version).toBe('8.2.3');
    expect(reqAppBuilder('minimatch/package.json').version).toBe('11.0.28');
    expect(reqUniversal('minimatch/package.json').version).toBe('11.0.28');
    expect(reqAppBuilder('semver/package.json').version).toBe('7.8.6');
  });

  it('matches @electron/rebuild@4.2.1 <-> node-gyp@13.2.0 worker.js programmatic invocation contract', () => {
    const NodeGypRunner = reqElectronRebuild('node-gyp') as () => {
      package: { version: string };
      devDir: string;
      opts: Record<string, unknown>;
      todo: Array<{ name: string; args: string[] }>;
      commands: Record<string, (args: string[]) => unknown>;
      parseArgv: (argv: string[]) => void;
    };
    const tmpDevDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-er-gyp-contract-'));
    try {
      const nodeGyp = NodeGypRunner();
      expect(nodeGyp.package.version).toBe('13.2.0');

      // Exact argument shape built by @electron/rebuild/lib/module-type/node-gyp/node-gyp.js
      nodeGyp.parseArgv([
        'node',
        'node-gyp',
        'rebuild',
        '--runtime=electron',
        '--target=45.8.2',
        '--arch=x64',
        '--dist-url=https://www.electronjs.org/headers',
        '--build-from-source',
        '--silent',
      ]);
      nodeGyp.devDir = tmpDevDir;

      expect(nodeGyp.devDir).toBe(tmpDevDir);
      expect(nodeGyp.opts.runtime).toBe('electron');
      expect(nodeGyp.opts.target).toBe('45.8.2');
      expect(nodeGyp.opts.arch).toBe('x64');
      expect(nodeGyp.opts['dist-url']).toBe('https://www.electronjs.org/headers');

      const command = nodeGyp.todo.shift();
      expect(command).toBeDefined();
      expect(command?.name).toBe('rebuild');
      expect(Array.isArray(command?.args)).toBe(true);
      expect(typeof nodeGyp.commands[command!.name]).toBe('function');
      expect(typeof nodeGyp.commands.configure).toBe('function');
      expect(typeof nodeGyp.commands.build).toBe('function');
      expect(typeof nodeGyp.commands.clean).toBe('function');
      expect(typeof nodeGyp.commands.install).toBe('function');
    } finally {
      fs.rmSync(tmpDevDir, { recursive: true, force: true });
    }
  });

  it('matches app-builder-lib archive.js create() and electronGet.js extract() patterns (tar & tar.gz)', async () => {
    const tar = reqAppBuilder('tar') as typeof import('tar');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-tar-ab-smoke-'));
    try {
      const srcDir = path.join(tmpRoot, 'src');
      const nestedDir = path.join(srcDir, 'nested');
      fs.mkdirSync(nestedDir, { recursive: true });
      fs.writeFileSync(path.join(srcDir, 'hello.txt'), 'termi-tar-smoke', 'utf8');
      fs.writeFileSync(path.join(nestedDir, 'data.json'), JSON.stringify({ ok: true }), 'utf8');

      const tarFile = path.join(tmpRoot, 'out.tar');
      const tgzFile = path.join(tmpRoot, 'out.tar.gz');

      // Pattern: app-builder-lib/out/targets/archive.js:39
      await tar.create(
        {
          file: tarFile,
          portable: true,
          cwd: srcDir,
          prefix: 'termi-smoke',
        },
        ['.']
      );
      expect(fs.statSync(tarFile).size).toBeGreaterThan(0);

      await tar.create(
        {
          file: tgzFile,
          gzip: true,
          portable: true,
          cwd: srcDir,
          prefix: 'termi-smoke',
        },
        ['.']
      );
      expect(fs.statSync(tgzFile).size).toBeGreaterThan(0);

      // Pattern: app-builder-lib/out/util/electronGet.js:217 & :234
      const extractTarDir = path.join(tmpRoot, 'extracted-tar');
      const extractTgzDir = path.join(tmpRoot, 'extracted-tgz');
      fs.mkdirSync(extractTarDir, { recursive: true });
      fs.mkdirSync(extractTgzDir, { recursive: true });

      await tar.extract({ file: tarFile, cwd: extractTarDir, strip: 1 });
      await tar.extract({ file: tgzFile, cwd: extractTgzDir, strip: 1 });

      expect(fs.readFileSync(path.join(extractTarDir, 'hello.txt'), 'utf8')).toBe('termi-tar-smoke');
      expect(fs.readFileSync(path.join(extractTarDir, 'nested', 'data.json'), 'utf8')).toBe('{"ok":true}');
      expect(fs.readFileSync(path.join(extractTgzDir, 'hello.txt'), 'utf8')).toBe('termi-tar-smoke');
      expect(fs.readFileSync(path.join(extractTgzDir, 'nested', 'data.json'), 'utf8')).toBe('{"ok":true}');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('matches node-gyp install.js file extract() and streaming pipeline(extract()) patterns', async () => {
    const tar = reqNodeGyp('tar') as typeof import('tar');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-tar-gyp-smoke-'));
    try {
      const srcDir = path.join(tmpRoot, 'node-v45.8.2');
      fs.mkdirSync(path.join(srcDir, 'include', 'node'), { recursive: true });
      fs.writeFileSync(path.join(srcDir, 'include', 'node', 'node.h'), '// header', 'utf8');
      fs.writeFileSync(path.join(srcDir, 'skip.txt'), 'should-be-filtered', 'utf8');

      const tgzFile = path.join(tmpRoot, 'headers.tar.gz');
      await tar.create(
        {
          file: tgzFile,
          gzip: true,
          portable: true,
          cwd: tmpRoot,
        },
        ['node-v45.8.2']
      );

      const isValid = (entryPath: string): boolean => !entryPath.endsWith('skip.txt');
      const warnings: string[] = [];
      const onwarn = (_code: string, message: string): void => {
        warnings.push(message);
      };

      // Pattern: node-gyp/lib/install.js:211
      const fileExtractDir = path.join(tmpRoot, 'file-out');
      fs.mkdirSync(fileExtractDir, { recursive: true });
      await tar.extract({
        file: tgzFile,
        strip: 1,
        filter: isValid,
        onwarn,
        cwd: fileExtractDir,
      });
      expect(fs.readFileSync(path.join(fileExtractDir, 'include', 'node', 'node.h'), 'utf8')).toBe('// header');
      expect(fs.existsSync(path.join(fileExtractDir, 'skip.txt'))).toBe(false);

      // Pattern: node-gyp@13.2.0/lib/install.js:226-246 (input iterator inside stream/promises pipeline)
      const streamExtractDir = path.join(tmpRoot, 'stream-out');
      fs.mkdirSync(streamExtractDir, { recursive: true });
      await pipeline(
        fs.createReadStream(tgzFile),
        async (source) => {
          await (
            tar.extract as unknown as (opts: {
              input: AsyncIterable<Buffer>;
              strip: number;
              cwd: string;
              filter: (entryPath: string) => boolean;
              onwarn: (code: string, message: string) => void;
            }) => Promise<void>
          )({
            input: source.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>,
            strip: 1,
            cwd: streamExtractDir,
            filter: isValid,
            onwarn,
          });
          await finished(source.resume());
        }
      );
      expect(fs.readFileSync(path.join(streamExtractDir, 'include', 'node', 'node.h'), 'utf8')).toBe('// header');
      expect(fs.existsSync(path.join(streamExtractDir, 'skip.txt'))).toBe(false);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('matches app-builder-lib fileMatcher.js / filter.js Minimatch class, set/hasMagic, negate, and partial match', () => {
    const { Minimatch } = reqAppBuilder('minimatch') as {
      Minimatch: new (
        pattern: string,
        options?: { dot?: boolean }
      ) => {
        set: Array<Array<unknown>>;
        negate: boolean;
        match: (p: string, partial?: boolean) => boolean;
      };
    };

    const hasMagic = (mm: { set: Array<Array<unknown>> }): boolean => {
      if (mm.set.length > 1) return true;
      return mm.set[0].some((i) => typeof i !== 'string');
    };

    const staticPat = new Minimatch('dist/main/index.cjs', { dot: true });
    expect(Array.isArray(staticPat.set)).toBe(true);
    expect(hasMagic(staticPat)).toBe(false);
    expect(staticPat.negate).toBe(false);
    expect(staticPat.match('dist/main/index.cjs', false)).toBe(true);
    expect(staticPat.match('dist', true)).toBe(true);

    const globPat = new Minimatch('dist/**', { dot: true });
    expect(hasMagic(globPat)).toBe(true);
    expect(globPat.match('dist/renderer/index.html', false)).toBe(true);
    expect(globPat.match('dist', true)).toBe(true);

    const negPat = new Minimatch('!node_modules/@(electron-download|electron)/**/*', { dot: true });
    expect(negPat.negate).toBe(true);
    expect(negPat.match('node_modules/electron/index.js', false)).toBe(false);
    expect(negPat.match('src/index.ts', false)).toBe(true);
  });

  it('matches @electron/universal CJS and ESM minimatch(..., { matchBase: true }) patterns', async () => {
    const { minimatch: cjsMinimatch } = reqUniversal('minimatch') as {
      minimatch: (file: string, pattern: string, options?: { matchBase?: boolean }) => boolean;
    };
    expect(cjsMinimatch('Contents/Resources/app.asar', '*.asar', { matchBase: true })).toBe(true);
    expect(cjsMinimatch('Contents/MacOS/Termi', '*.dylib', { matchBase: true })).toBe(false);
    expect(cjsMinimatch('Contents/Frameworks/Helper.app/Contents/Info.plist', '**/Info.plist', { matchBase: true })).toBe(true);

    const universalMinimatchEsm = reqUniversal.resolve('minimatch');
    const esmDir = path.join(path.dirname(path.dirname(universalMinimatchEsm)), 'esm', 'index.js');
    const esmMod = (await import(pathToFileURL(esmDir).href)) as {
      minimatch: (file: string, pattern: string, options?: { matchBase?: boolean }) => boolean;
    };
    expect(esmMod.minimatch('Contents/Resources/app.asar', '*.asar', { matchBase: true })).toBe(true);
    expect(esmMod.minimatch('Contents/MacOS/Termi', '*.node', { matchBase: true })).toBe(false);
  });
});
