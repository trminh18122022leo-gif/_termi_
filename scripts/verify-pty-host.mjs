import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPeVersionInfo } from './verify-conpty.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const IMAGE_FILE_MACHINE_AMD64 = 0x8664;
const IMAGE_SUBSYSTEM_WINDOWS_GUI = 2;
const DLL_CHAR_HIGH_ENTROPY_VA = 0x0020;
const DLL_CHAR_DYNAMIC_BASE = 0x0040;
const DLL_CHAR_NX_COMPAT = 0x0100;
const DLL_CHAR_GUARD_CF = 0x4000;
const LOAD_CFG_GUARD_CF_INSTRUMENTED = 0x00000100;
const LOAD_CFG_GUARD_CF_TABLE_PRESENT = 0x00000400;

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').toLowerCase();
}

export function inspectPe64Security(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 0x100 || buf[0] !== 0x4d || buf[1] !== 0x5a) {
    return { ok: false, errors: ['Missing MZ header'] };
  }
  const peOff = buf.readUInt32LE(0x3c);
  if (peOff + 24 > buf.length || buf.readUInt32LE(peOff) !== 0x00004550) {
    return { ok: false, errors: ['Invalid PE signature'] };
  }
  const machine = buf.readUInt16LE(peOff + 4);
  const optOff = peOff + 24;
  const optMagic = buf.readUInt16LE(optOff);
  if (optMagic !== 0x20b) {
    return { ok: false, errors: [`Expected PE32+ (0x20b), got 0x${optMagic.toString(16)}`] };
  }
  const subsystem = buf.readUInt16LE(optOff + 68);
  const dllChars = buf.readUInt16LE(optOff + 70);
  const numDataDirs = buf.readUInt32LE(optOff + 108);

  // Locate IMAGE_DIRECTORY_ENTRY_LOAD_CONFIG (index 10) to inspect GuardFlags
  let guardFlags = 0;
  let hasLoadConfig = false;
  if (numDataDirs > 10) {
    const loadCfgDirOff = optOff + 112 + 10 * 8;
    const lcRva = buf.readUInt32LE(loadCfgDirOff);
    const lcSize = buf.readUInt32LE(loadCfgDirOff + 4);
    if (lcRva > 0 && lcSize >= 0x94) {
      const numSections = buf.readUInt16LE(peOff + 6);
      const sizeOfOptHeader = buf.readUInt16LE(peOff + 20);
      const secTableOff = optOff + sizeOfOptHeader;
      for (let i = 0; i < numSections; i++) {
        const sOff = secTableOff + i * 40;
        const vSize = buf.readUInt32LE(sOff + 8);
        const vAddr = buf.readUInt32LE(sOff + 12);
        const rawSize = buf.readUInt32LE(sOff + 16);
        const rawPtr = buf.readUInt32LE(sOff + 20);
        const span = Math.max(vSize, rawSize);
        if (lcRva >= vAddr && lcRva < vAddr + span) {
          const fileOff = rawPtr + (lcRva - vAddr);
          if (fileOff + 0x94 <= buf.length) {
            hasLoadConfig = true;
            // GuardFlags offset inside IMAGE_LOAD_CONFIG_DIRECTORY64 is 0x90
            guardFlags = buf.readUInt32LE(fileOff + 0x90);
          }
          break;
        }
      }
    }
  }

  return {
    ok: true,
    machine,
    subsystem,
    dllCharacteristics: dllChars,
    highEntropyVa: Boolean(dllChars & DLL_CHAR_HIGH_ENTROPY_VA),
    dynamicBase: Boolean(dllChars & DLL_CHAR_DYNAMIC_BASE),
    nxCompat: Boolean(dllChars & DLL_CHAR_NX_COMPAT),
    guardCfDllChar: Boolean(dllChars & DLL_CHAR_GUARD_CF),
    hasLoadConfig,
    guardFlags,
    cfgInstrumented: Boolean(guardFlags & LOAD_CFG_GUARD_CF_INSTRUMENTED),
    cfgTablePresent: Boolean(guardFlags & LOAD_CFG_GUARD_CF_TABLE_PRESENT),
    errors: [],
  };
}

export function verifyPtyHostBinary(exePath) {
  const errors = [];
  if (!exePath || !fs.existsSync(exePath)) {
    return { ok: false, path: exePath, errors: [`Missing binary: ${exePath}`] };
  }
  const bytes = fs.statSync(exePath).size;
  const sha256 = sha256File(exePath);
  const peSec = inspectPe64Security(exePath);
  const peVer = readPeVersionInfo(exePath);

  if (!peSec.ok) {
    errors.push(...peSec.errors);
  } else {
    if (peSec.machine !== IMAGE_FILE_MACHINE_AMD64) {
      errors.push(`Expected AMD64 machine (0x8664), got 0x${peSec.machine.toString(16)}`);
    }
    if (peSec.subsystem !== IMAGE_SUBSYSTEM_WINDOWS_GUI) {
      errors.push(`Expected WINDOWS_GUI subsystem (2), got ${peSec.subsystem}`);
    }
    if (!peSec.highEntropyVa) errors.push('Missing HIGH_ENTROPY_VA (/HIGHENTROPYVA)');
    if (!peSec.dynamicBase) errors.push('Missing DYNAMIC_BASE (/DYNAMICBASE)');
    if (!peSec.nxCompat) errors.push('Missing NX_COMPAT (/NXCOMPAT)');
    if (!peSec.guardCfDllChar) errors.push('Missing GUARD_CF DLL characteristic (0x4000)');
    if (!peSec.cfgInstrumented) {
      errors.push(`Missing Control Flow Guard instrumentation (GuardFlags=0x${peSec.guardFlags.toString(16)})`);
    }
    if (!peSec.cfgTablePresent) {
      errors.push(`Missing Control Flow Guard function table flag (0x400, GuardFlags=0x${peSec.guardFlags.toString(16)})`);
    }
  }

  if (!peVer || !peVer.fileVersion || !peVer.productVersion) {
    errors.push('Missing valid PE VS_VERSION_INFO resource');
  }

  return {
    ok: errors.length === 0,
    path: exePath,
    bytes,
    sha256,
    peSecurity: peSec,
    peVersion: peVer,
    errors,
  };
}

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : null;
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isCli) {
  const dir = getArg('--dir');
  const exe = getArg('--exe');
  const target = exe
    ? path.resolve(exe)
    : dir
      ? path.resolve(dir, 'resources', 'pty-host', 'termi-pty-host.exe')
      : path.join(repoRoot, 'apps', 'desktop', 'resources', 'pty-host', 'termi-pty-host.exe');
  const result = verifyPtyHostBinary(target);
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}
