/**
 * Multi-format SSH host importer parsers with preview, duplicate detection,
 * explicit skip reasons, and strict path-traversal / injection defenses.
 *
 * Supported formats:
 * - OpenSSH `~/.ssh/config` (including `Include`) & `~/.ssh/known_hosts`
 * - PuTTY `.reg` exports & `reg.exe query` stdout (read-only)
 * - MobaXterm `.mobaconf` & `.mxtsession` INI files
 * - RFC 4180 CSV (CRLF/LF, quoted fields, spreadsheet formula & shell injection guards)
 *
 * Pure browser + Node ES (zero `node:*` imports).
 */
import type { SshEnvTag } from '../terminal/resilient-session.js';
import type { ConnectionSource } from './models.js';

export type ImportFormatKind =
  | 'ssh-config'
  | 'known-hosts'
  | 'putty-reg'
  | 'putty-registry'
  | 'mobaxterm'
  | 'csv';

export interface ImportedHostCandidate {
  name: string;
  hostName: string;
  port: number;
  user?: string;
  groupPath?: string;
  tag?: SshEnvTag;
  identityFile?: string;
  certificateFile?: string;
  proxyJump?: string;
  tmuxAttach?: boolean;
  source: ConnectionSource;
}

export interface ImportSkippedEntry {
  line?: number;
  raw: string;
  reason: string;
}

export interface ImportedKnownHostEntry {
  host: string;
  keyType: string;
  fingerprintPreview: string;
}

export interface HostImportPreview {
  format: ImportFormatKind;
  valid: ImportedHostCandidate[];
  duplicates: ImportedHostCandidate[];
  skipped: ImportSkippedEntry[];
  knownHosts: ImportedKnownHostEntry[];
  warnings: string[];
}

const SHELL_META_RE = /[;|&$`<>\r\n\0'"\\]/;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const SAFE_HOST_RE = /^[A-Za-z0-9._:[\]-]+$/;
const SAFE_USER_RE = /^[A-Za-z0-9._@-]+$/;
const FORMULA_PREFIX_RE = /^[=+\-@]/;

export function sanitizeImportHostName(
  raw: string
): { ok: true; value: string } | { ok: false; reason: string } {
  const val = raw.trim();
  if (!val) return { ok: false, reason: 'empty_hostname' };
  if (val.length > 260) return { ok: false, reason: 'hostname_too_long' };
  if (val.startsWith('-')) return { ok: false, reason: 'unsafe_hostname_leading_dash' };
  if (CONTROL_CHAR_RE.test(val) || SHELL_META_RE.test(val)) {
    return { ok: false, reason: 'unsafe_hostname_characters' };
  }
  if (val.includes('..') || val.includes('/') || /\s/.test(val)) {
    return { ok: false, reason: 'unsafe_hostname_traversal_or_space' };
  }
  if (!SAFE_HOST_RE.test(val)) {
    return { ok: false, reason: 'unsafe_hostname_format' };
  }
  return { ok: true, value: val };
}

export function sanitizeImportAlias(
  raw: string
): { ok: true; value: string } | { ok: false; reason: string } {
  const val = raw.trim();
  if (!val) return { ok: false, reason: 'empty_alias' };
  if (val.length > 128) return { ok: false, reason: 'alias_too_long' };
  if (val.startsWith('-') || FORMULA_PREFIX_RE.test(val)) {
    return { ok: false, reason: 'unsafe_alias_prefix' };
  }
  if (CONTROL_CHAR_RE.test(val) || /[;|&$`<>\r\n\0]/.test(val)) {
    return { ok: false, reason: 'unsafe_alias_characters' };
  }
  if (val.includes('..')) {
    return { ok: false, reason: 'unsafe_alias_traversal' };
  }
  return { ok: true, value: val };
}

export function sanitizeImportUser(
  raw: string
): { ok: true; value: string } | { ok: false; reason: string } {
  const val = raw.trim();
  if (!val) return { ok: true, value: '' };
  if (val.length > 128) return { ok: false, reason: 'user_too_long' };
  if (val.startsWith('-')) return { ok: false, reason: 'unsafe_user_leading_dash' };
  if (CONTROL_CHAR_RE.test(val) || SHELL_META_RE.test(val) || !SAFE_USER_RE.test(val)) {
    return { ok: false, reason: 'unsafe_user_characters' };
  }
  return { ok: true, value: val };
}

export function sanitizeImportKeyPath(
  raw: string
): { ok: true; value: string } | { ok: false; reason: string } {
  const val = raw.trim().replace(/^['"]|['"]$/g, '');
  if (!val) return { ok: true, value: '' };
  if (val.length > 512) return { ok: false, reason: 'key_path_too_long' };
  if (val.startsWith('-')) return { ok: false, reason: 'unsafe_path_leading_dash' };
  if (CONTROL_CHAR_RE.test(val) || /[;|&$`<>\r\n\0]/.test(val)) {
    return { ok: false, reason: 'unsafe_path_characters' };
  }
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(val)) {
    return { ok: false, reason: 'unsafe_path_traversal' };
  }
  return { ok: true, value: val };
}

export function sanitizeImportProxyJump(
  raw: string
): { ok: true; value: string } | { ok: false; reason: string } {
  const val = raw.trim();
  if (!val) return { ok: true, value: '' };
  if (val.length > 260) return { ok: false, reason: 'proxy_jump_too_long' };
  if (val.startsWith('-')) return { ok: false, reason: 'unsafe_proxy_leading_dash' };
  if (CONTROL_CHAR_RE.test(val) || SHELL_META_RE.test(val)) {
    return { ok: false, reason: 'unsafe_proxy_characters' };
  }
  const hops = val.split(',').map((h) => h.trim());
  for (const hop of hops) {
    if (!hop || !/^[A-Za-z0-9._:@[\]-]+$/.test(hop) || hop.includes('..')) {
      return { ok: false, reason: 'unsafe_proxy_hop' };
    }
  }
  return { ok: true, value: hops.join(',') };
}

export function sanitizeImportGroupPath(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..' && !CONTROL_CHAR_RE.test(seg) && !/[;|&$`<>]/.test(seg))
    .map((seg) => seg.replace(/^[=+\-@]+/, '').slice(0, 60))
    .filter((seg) => seg.length > 0);
  return cleaned.length > 0 ? cleaned.join('/') : undefined;
}

function parseTag(raw?: string): SshEnvTag | undefined {
  if (!raw) return undefined;
  const lower = raw.trim().toLowerCase();
  if (lower === 'prod' || lower === 'staging' || lower === 'dev' || lower === 'default') {
    return lower;
  }
  return undefined;
}

function parsePort(raw?: string): { ok: true; value: number } | { ok: false; reason: string } {
  if (!raw || !raw.trim()) return { ok: true, value: 22 };
  const s = raw.trim();
  if (!/^\d{1,5}$/.test(s)) return { ok: false, reason: 'invalid_port' };
  const n = Number.parseInt(s, 10);
  if (!Number.isInteger(n) || n < 1 || n > 65535) return { ok: false, reason: 'port_out_of_range' };
  return { ok: true, value: n };
}

function makeDedupKey(c: Pick<ImportedHostCandidate, 'name' | 'hostName' | 'port'>): string {
  return `${c.name.toLowerCase()}|${c.hostName.toLowerCase()}|${c.port}`;
}

function pushCandidate(
  candidate: ImportedHostCandidate,
  existingKeys: Set<string>,
  existingNames: Set<string>,
  valid: ImportedHostCandidate[],
  duplicates: ImportedHostCandidate[]
): void {
  const key = makeDedupKey(candidate);
  if (existingKeys.has(key) || existingNames.has(candidate.name.toLowerCase())) {
    duplicates.push(candidate);
    return;
  }
  existingKeys.add(key);
  existingNames.add(candidate.name.toLowerCase());
  valid.push(candidate);
}

function buildExistingSets(opts?: {
  existingHostNames?: Iterable<string>;
  existingKeys?: Iterable<string>;
}): { existingNames: Set<string>; existingKeys: Set<string> } {
  const existingNames = new Set<string>();
  const existingKeys = new Set<string>();
  if (opts?.existingHostNames) {
    for (const n of opts.existingHostNames) {
      existingNames.add(n.trim().toLowerCase());
    }
  }
  if (opts?.existingKeys) {
    for (const k of opts.existingKeys) {
      existingKeys.add(k.toLowerCase());
    }
  }
  return { existingNames, existingKeys };
}

function stripBom(input: string): string {
  return input.replace(/^\uFEFF/, '');
}

/**
 * Parses OpenSSH config text (with optional recursive `Include` resolver).
 */
export function parseSshConfigImport(
  content: string,
  opts?: {
    existingHostNames?: Iterable<string>;
    existingKeys?: Iterable<string>;
    resolveInclude?: (pattern: string) => Array<{ path: string; content: string }>;
    maxIncludeDepth?: number;
  }
): HostImportPreview {
  const valid: ImportedHostCandidate[] = [];
  const duplicates: ImportedHostCandidate[] = [];
  const skipped: ImportSkippedEntry[] = [];
  const warnings: string[] = [];
  const { existingNames, existingKeys } = buildExistingSets(opts);
  const visitedIncludes = new Set<string>();
  const maxDepth = Math.min(4, Math.max(0, opts?.maxIncludeDepth ?? 3));

  interface RawBlock {
    aliases: string[];
    line: number;
    hostName?: string;
    port?: string;
    user?: string;
    identityFile?: string;
    certificateFile?: string;
    proxyJump?: string;
    tag?: string;
    folder?: string;
    tmuxAttach?: boolean;
  }

  const flushBlock = (block: RawBlock | null) => {
    if (!block) return;
    for (const rawAlias of block.aliases) {
      if (/[*?!]/.test(rawAlias)) {
        skipped.push({
          line: block.line,
          raw: `Host ${rawAlias}`,
          reason: 'wildcard_host_skipped',
        });
        continue;
      }
      const aliasRes = sanitizeImportAlias(rawAlias);
      if (!aliasRes.ok) {
        skipped.push({ line: block.line, raw: `Host ${rawAlias}`, reason: aliasRes.reason });
        continue;
      }
      const targetHostRaw = block.hostName ?? aliasRes.value;
      const hostRes = sanitizeImportHostName(targetHostRaw);
      if (!hostRes.ok) {
        skipped.push({ line: block.line, raw: `${rawAlias} -> ${targetHostRaw}`, reason: hostRes.reason });
        continue;
      }
      const portRes = parsePort(block.port);
      if (!portRes.ok) {
        skipped.push({ line: block.line, raw: `${rawAlias} port=${block.port}`, reason: portRes.reason });
        continue;
      }
      const userRes = block.user ? sanitizeImportUser(block.user) : { ok: true as const, value: '' };
      if (!userRes.ok) {
        skipped.push({ line: block.line, raw: `${rawAlias} user=${block.user}`, reason: userRes.reason });
        continue;
      }
      const idRes = block.identityFile
        ? sanitizeImportKeyPath(block.identityFile)
        : { ok: true as const, value: '' };
      if (!idRes.ok) {
        skipped.push({
          line: block.line,
          raw: `${rawAlias} IdentityFile=${block.identityFile}`,
          reason: idRes.reason,
        });
        continue;
      }
      const certRes = block.certificateFile
        ? sanitizeImportKeyPath(block.certificateFile)
        : { ok: true as const, value: '' };
      if (!certRes.ok) {
        skipped.push({
          line: block.line,
          raw: `${rawAlias} CertificateFile=${block.certificateFile}`,
          reason: certRes.reason,
        });
        continue;
      }
      const pjRes = block.proxyJump
        ? sanitizeImportProxyJump(block.proxyJump)
        : { ok: true as const, value: '' };
      if (!pjRes.ok) {
        skipped.push({
          line: block.line,
          raw: `${rawAlias} ProxyJump=${block.proxyJump}`,
          reason: pjRes.reason,
        });
        continue;
      }

      pushCandidate(
        {
          name: aliasRes.value,
          hostName: hostRes.value,
          port: portRes.value,
          user: userRes.value || undefined,
          groupPath: sanitizeImportGroupPath(block.folder),
          tag: parseTag(block.tag),
          identityFile: idRes.value || undefined,
          certificateFile: certRes.value || undefined,
          proxyJump: pjRes.value || undefined,
          tmuxAttach: block.tmuxAttach,
          source: 'ssh-config',
        },
        existingKeys,
        existingNames,
        valid,
        duplicates
      );
    }
  };

  const processText = (text: string, depth: number) => {
    const lines = stripBom(text).split(/\r?\n/);
    let current: RawBlock | null = null;
    let pendingTag: string | undefined;
    let pendingFolder: string | undefined;
    let pendingTmux: boolean | undefined;

    for (let i = 0; i < lines.length; i += 1) {
      const lineNum = i + 1;
      const trimmed = lines[i].trim();
      if (!trimmed) continue;

      if (trimmed.startsWith('#')) {
        const tagMatch = /^#\s*@termi-tag\s+(.+)$/i.exec(trimmed);
        if (tagMatch) {
          if (current) current.tag = tagMatch[1].trim();
          else pendingTag = tagMatch[1].trim();
        }
        const folderMatch = /^#\s*@termi-folder\s+(.+)$/i.exec(trimmed);
        if (folderMatch) {
          if (current) current.folder = folderMatch[1].trim();
          else pendingFolder = folderMatch[1].trim();
        }
        const tmuxMatch = /^#\s*@termi-tmux\s+(true|1|yes)$/i.exec(trimmed);
        if (tmuxMatch) {
          if (current) current.tmuxAttach = true;
          else pendingTmux = true;
        }
        continue;
      }

      const match = /^([A-Za-z][A-Za-z0-9]*)\s*=?\s*(.+)$/.exec(trimmed);
      if (!match) continue;
      const key = match[1].toLowerCase();
      const val = match[2].trim();

      if (key === 'include') {
        flushBlock(current);
        current = null;
        if (depth >= maxDepth) {
          warnings.push(`Include depth limit reached for: ${val}`);
          continue;
        }
        if (opts?.resolveInclude) {
          const included = opts.resolveInclude(val);
          if (included.length === 0) {
            warnings.push(`Include matched no files: ${val}`);
          }
          for (const inc of included) {
            if (visitedIncludes.has(inc.path)) continue;
            visitedIncludes.add(inc.path);
            processText(inc.content, depth + 1);
          }
        } else {
          warnings.push(`Include directive not expanded (no resolver): ${val}`);
        }
        continue;
      }

      if (key === 'host') {
        flushBlock(current);
        const aliases = val.split(/\s+/).filter(Boolean);
        current = {
          aliases,
          line: lineNum,
          tag: pendingTag,
          folder: pendingFolder,
          tmuxAttach: pendingTmux,
        };
        pendingTag = undefined;
        pendingFolder = undefined;
        pendingTmux = undefined;
        continue;
      }

      if (key === 'match') {
        flushBlock(current);
        current = null;
        skipped.push({ line: lineNum, raw: trimmed, reason: 'match_block_skipped' });
        continue;
      }

      if (!current) continue;
      switch (key) {
        case 'hostname':
          current.hostName = val;
          break;
        case 'port':
          current.port = val;
          break;
        case 'user':
          current.user = val;
          break;
        case 'identityfile':
          if (!current.identityFile) current.identityFile = val;
          break;
        case 'certificatefile':
          if (!current.certificateFile) current.certificateFile = val;
          break;
        case 'proxyjump':
          current.proxyJump = val;
          break;
      }
    }
    flushBlock(current);
  };

  processText(content, 0);

  return {
    format: 'ssh-config',
    valid,
    duplicates,
    skipped,
    knownHosts: [],
    warnings,
  };
}

/**
 * Parses OpenSSH `known_hosts` lines (supports standard & hashed `|1|...` entries).
 */
export function parseKnownHostsImport(content: string): HostImportPreview {
  const skipped: ImportSkippedEntry[] = [];
  const knownHosts: ImportedKnownHostEntry[] = [];
  const lines = stripBom(content).split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 3 || parts[0].startsWith('@')) {
      skipped.push({ line: i + 1, raw: trimmed.slice(0, 80), reason: 'invalid_known_hosts_line' });
      continue;
    }
    const [hostField, keyType, keyData] = parts;
    if (!/^(?:ssh-|ecdsa-|sk-)/.test(keyType) || keyData.length < 16) {
      skipped.push({ line: i + 1, raw: trimmed.slice(0, 80), reason: 'unsupported_known_hosts_key' });
      continue;
    }
    knownHosts.push({
      host: hostField,
      keyType,
      fingerprintPreview: `${keyData.slice(0, 12)}…${keyData.slice(-6)}`,
    });
  }

  return {
    format: 'known-hosts',
    valid: [],
    duplicates: [],
    skipped,
    knownHosts,
    warnings: [],
  };
}

function decodePuttySessionName(encoded: string): string {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return encoded;
  }
}

function unescapeRegString(raw: string): string {
  return raw.replace(/\\\\/g, '\\').replace(/\\"/g, '"');
}

function finalizePuttySession(
  rawSessionName: string,
  props: Map<string, string>,
  existingKeys: Set<string>,
  existingNames: Set<string>,
  valid: ImportedHostCandidate[],
  duplicates: ImportedHostCandidate[],
  skipped: ImportSkippedEntry[],
  line?: number
): void {
  const decodedName = decodePuttySessionName(rawSessionName).trim();
  if (!decodedName || decodedName.toLowerCase() === 'default settings') {
    skipped.push({
      line,
      raw: rawSessionName,
      reason: 'putty_default_session_skipped',
    });
    return;
  }

  const protocol = (props.get('protocol') ?? 'ssh').toLowerCase();
  if (protocol !== 'ssh') {
    skipped.push({
      line,
      raw: `${decodedName} (protocol=${protocol})`,
      reason: 'unsupported_protocol_skipped',
    });
    return;
  }

  const rawHost = props.get('hostname') ?? '';
  const hostRes = sanitizeImportHostName(rawHost);
  if (!hostRes.ok) {
    skipped.push({ line, raw: `${decodedName} HostName=${rawHost}`, reason: hostRes.reason });
    return;
  }

  const aliasRes = sanitizeImportAlias(decodedName);
  if (!aliasRes.ok) {
    skipped.push({ line, raw: decodedName, reason: aliasRes.reason });
    return;
  }

  const rawPort = props.get('portnumber');
  const portRes = parsePort(rawPort ?? '22');
  if (!portRes.ok) {
    skipped.push({ line, raw: `${decodedName} Port=${rawPort}`, reason: portRes.reason });
    return;
  }

  const rawUser = props.get('username') ?? '';
  const userRes = rawUser ? sanitizeImportUser(rawUser) : { ok: true as const, value: '' };
  if (!userRes.ok) {
    skipped.push({ line, raw: `${decodedName} User=${rawUser}`, reason: userRes.reason });
    return;
  }

  const rawKey = props.get('publickeyfile') ?? '';
  const keyRes = rawKey ? sanitizeImportKeyPath(rawKey) : { ok: true as const, value: '' };
  if (!keyRes.ok) {
    skipped.push({ line, raw: `${decodedName} Key=${rawKey}`, reason: keyRes.reason });
    return;
  }

  pushCandidate(
    {
      name: aliasRes.value,
      hostName: hostRes.value,
      port: portRes.value,
      user: userRes.value || undefined,
      identityFile: keyRes.value || undefined,
      source: 'putty',
    },
    existingKeys,
    existingNames,
    valid,
    duplicates
  );
}

/**
 * Parses Windows `.reg` exports from `HKCU\Software\SimonTatham\PuTTY\Sessions`.
 */
export function parsePuttyRegImport(
  content: string,
  opts?: { existingHostNames?: Iterable<string>; existingKeys?: Iterable<string> }
): HostImportPreview {
  const valid: ImportedHostCandidate[] = [];
  const duplicates: ImportedHostCandidate[] = [];
  const skipped: ImportSkippedEntry[] = [];
  const { existingNames, existingKeys } = buildExistingSets(opts);

  const lines = stripBom(content).split(/\r?\n/);
  let currentName: string | null = null;
  let currentLine = 0;
  let props = new Map<string, string>();

  const flush = () => {
    if (currentName !== null) {
      finalizePuttySession(currentName, props, existingKeys, existingNames, valid, duplicates, skipped, currentLine);
    }
  };

  const sectionRe = /^\[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\([^\]]+)\]$/i;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith(';')) continue;
    if (trimmed.startsWith('[')) {
      flush();
      const m = sectionRe.exec(trimmed);
      if (m) {
        currentName = m[1];
        currentLine = i + 1;
        props = new Map();
      } else {
        currentName = null;
      }
      continue;
    }
    if (currentName === null) continue;

    const strMatch = /^"([^"]+)"="(.*)"$/.exec(trimmed);
    if (strMatch) {
      props.set(strMatch[1].toLowerCase(), unescapeRegString(strMatch[2]));
      continue;
    }
    const dwordMatch = /^"([^"]+)"=dword:([0-9a-fA-F]+)$/i.exec(trimmed);
    if (dwordMatch) {
      props.set(dwordMatch[1].toLowerCase(), String(Number.parseInt(dwordMatch[2], 16)));
    }
  }
  flush();

  return {
    format: 'putty-reg',
    valid,
    duplicates,
    skipped,
    knownHosts: [],
    warnings: [],
  };
}

/**
 * Parses read-only stdout from `reg.exe query HKCU\Software\SimonTatham\PuTTY\Sessions /s`.
 */
export function parsePuttyRegQueryOutput(
  stdout: string,
  opts?: { existingHostNames?: Iterable<string>; existingKeys?: Iterable<string> }
): HostImportPreview {
  const valid: ImportedHostCandidate[] = [];
  const duplicates: ImportedHostCandidate[] = [];
  const skipped: ImportSkippedEntry[] = [];
  const { existingNames, existingKeys } = buildExistingSets(opts);

  const lines = stripBom(stdout).split(/\r?\n/);
  let currentName: string | null = null;
  let props = new Map<string, string>();
  const headerRe = /^HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\(.+)$/i;

  const flush = () => {
    if (currentName !== null) {
      finalizePuttySession(currentName, props, existingKeys, existingNames, valid, duplicates, skipped);
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const h = headerRe.exec(trimmed);
    if (h) {
      flush();
      currentName = h[1];
      props = new Map();
      continue;
    }
    if (currentName === null) continue;
    const kv = /^([A-Za-z0-9_]+)\s+(REG_SZ|REG_DWORD)\s*(.*)$/i.exec(trimmed);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    const type = kv[2].toUpperCase();
    const rawVal = kv[3].trim();
    if (type === 'REG_DWORD') {
      const hex = rawVal.startsWith('0x') ? Number.parseInt(rawVal, 16) : Number.parseInt(rawVal, 10);
      if (Number.isFinite(hex)) props.set(key, String(hex));
    } else {
      props.set(key, rawVal);
    }
  }
  flush();

  return {
    format: 'putty-registry',
    valid,
    duplicates,
    skipped,
    knownHosts: [],
    warnings: [],
  };
}

/**
 * Parses MobaXterm `.mobaconf` and `.mxtsession` INI bookmark files.
 * SSH bookmarks start with `#109#0%<host>%<port>%<user>%...`.
 */
export function parseMobaXtermImport(
  content: string,
  opts?: { existingHostNames?: Iterable<string>; existingKeys?: Iterable<string> }
): HostImportPreview {
  const valid: ImportedHostCandidate[] = [];
  const duplicates: ImportedHostCandidate[] = [];
  const skipped: ImportSkippedEntry[] = [];
  const { existingNames, existingKeys } = buildExistingSets(opts);

  const lines = stripBom(content).split(/\r?\n/);
  let inBookmarks = false;
  let currentSubRep = '';

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith(';')) continue;
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      const sec = trimmed.slice(1, -1).trim();
      inBookmarks = /^Bookmarks(?:_\d+)?$/i.test(sec);
      currentSubRep = '';
      continue;
    }
    if (!inBookmarks) continue;

    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();

    if (key.toLowerCase() === 'subrep') {
      currentSubRep = val;
      continue;
    }
    if (key.toLowerCase() === 'imgnum') continue;

    // Only SSH bookmark entries (`#109#...`) are imported; others (RDP #91, VNC, Telnet, etc.) are skipped
    const typeMatch = /^#(\d+)#([^%]*)(.*)$/.exec(val);
    if (!typeMatch) {
      skipped.push({ line: i + 1, raw: `${key}=${val.slice(0, 40)}`, reason: 'unrecognized_mobaxterm_entry' });
      continue;
    }
    const imgType = typeMatch[1];
    if (imgType !== '109') {
      skipped.push({ line: i + 1, raw: `${key} (#${imgType})`, reason: 'unsupported_protocol_skipped' });
      continue;
    }

    const parts = val.split('%');
    // parts[0] = "#109#0", parts[1] = host, parts[2] = port, parts[3] = user
    const rawHost = parts[1] ?? '';
    const rawPort = parts[2] ?? '22';
    const rawUser = parts[3] ?? '';
    // Key file is often stored in field 14 for MobaXterm SSH sessions when present
    const rawKey = parts.length > 14 ? parts[14].replace(/^_CurrentDrive_:/i, '') : '';

    const aliasRes = sanitizeImportAlias(key);
    if (!aliasRes.ok) {
      skipped.push({ line: i + 1, raw: key, reason: aliasRes.reason });
      continue;
    }
    const hostRes = sanitizeImportHostName(rawHost);
    if (!hostRes.ok) {
      skipped.push({ line: i + 1, raw: `${key} host=${rawHost}`, reason: hostRes.reason });
      continue;
    }
    const portRes = parsePort(rawPort);
    if (!portRes.ok) {
      skipped.push({ line: i + 1, raw: `${key} port=${rawPort}`, reason: portRes.reason });
      continue;
    }
    const userRes = rawUser ? sanitizeImportUser(rawUser) : { ok: true as const, value: '' };
    if (!userRes.ok) {
      skipped.push({ line: i + 1, raw: `${key} user=${rawUser}`, reason: userRes.reason });
      continue;
    }
    const keyRes = rawKey ? sanitizeImportKeyPath(rawKey) : { ok: true as const, value: '' };
    if (!keyRes.ok) {
      skipped.push({ line: i + 1, raw: `${key} key=${rawKey}`, reason: keyRes.reason });
      continue;
    }

    pushCandidate(
      {
        name: aliasRes.value,
        hostName: hostRes.value,
        port: portRes.value,
        user: userRes.value || undefined,
        groupPath: sanitizeImportGroupPath(currentSubRep),
        identityFile: keyRes.value || undefined,
        source: 'mobaxterm',
      },
      existingKeys,
      existingNames,
      valid,
      duplicates
    );
  }

  return {
    format: 'mobaxterm',
    valid,
    duplicates,
    skipped,
    knownHosts: [],
    warnings: [],
  };
}

/**
 * RFC 4180 CSV parser supporting CRLF/LF, quoted fields, and escaped quotes (`""`).
 */
export function parseCsvRows(input: string): string[][] {
  const rows: string[][] = [];
  const text = stripBom(input);
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim().length > 0));
}

/**
 * Parses CSV host exports with columns:
 * `name,hostname,port,user,group,tag,identity_file,certificate_file,proxy_jump`
 */
export function parseCsvHostsImport(
  content: string,
  opts?: { existingHostNames?: Iterable<string>; existingKeys?: Iterable<string> }
): HostImportPreview {
  const valid: ImportedHostCandidate[] = [];
  const duplicates: ImportedHostCandidate[] = [];
  const skipped: ImportSkippedEntry[] = [];
  const warnings: string[] = [];
  const { existingNames, existingKeys } = buildExistingSets(opts);

  const rows = parseCsvRows(content);
  if (rows.length === 0) {
    return { format: 'csv', valid, duplicates, skipped, knownHosts: [], warnings: ['empty_csv'] };
  }

  const header = rows[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  const findCol = (aliases: string[]): number => header.findIndex((h) => aliases.includes(h));

  const nameIdx = findCol(['name', 'alias', 'label', 'host_alias']);
  const hostIdx = findCol(['hostname', 'host', 'ip', 'address', 'server']);
  const portIdx = findCol(['port']);
  const userIdx = findCol(['user', 'username', 'login']);
  const groupIdx = findCol(['group', 'folder', 'group_path', 'category']);
  const tagIdx = findCol(['tag', 'env', 'environment']);
  const keyIdx = findCol(['identity_file', 'identityfile', 'key', 'private_key', 'ssh_key']);
  const certIdx = findCol(['certificate_file', 'certificatefile', 'cert', 'ssh_cert']);
  const proxyIdx = findCol(['proxy_jump', 'proxyjump', 'proxy', 'bastion']);

  if (hostIdx === -1) {
    return {
      format: 'csv',
      valid,
      duplicates,
      skipped: [{ line: 1, raw: rows[0].join(','), reason: 'missing_hostname_column' }],
      knownHosts: [],
      warnings: ['CSV header must contain a hostname/host/ip column.'],
    };
  }

  for (let i = 1; i < rows.length; i += 1) {
    const r = rows[i];
    const line = i + 1;
    const rawHost = (r[hostIdx] ?? '').trim();
    const rawName = (nameIdx >= 0 ? r[nameIdx] ?? '' : '').trim() || rawHost;
    const rawLine = r.join(',');

    if (FORMULA_PREFIX_RE.test(rawHost) || FORMULA_PREFIX_RE.test(rawName)) {
      skipped.push({ line, raw: rawLine, reason: 'formula_injection_blocked' });
      continue;
    }

    const hostRes = sanitizeImportHostName(rawHost);
    if (!hostRes.ok) {
      skipped.push({ line, raw: rawLine, reason: hostRes.reason });
      continue;
    }
    const aliasRes = sanitizeImportAlias(rawName);
    if (!aliasRes.ok) {
      skipped.push({ line, raw: rawLine, reason: aliasRes.reason });
      continue;
    }
    const portRes = parsePort(portIdx >= 0 ? r[portIdx] : undefined);
    if (!portRes.ok) {
      skipped.push({ line, raw: rawLine, reason: portRes.reason });
      continue;
    }
    const rawUser = userIdx >= 0 ? r[userIdx] ?? '' : '';
    const userRes = rawUser.trim() ? sanitizeImportUser(rawUser) : { ok: true as const, value: '' };
    if (!userRes.ok) {
      skipped.push({ line, raw: rawLine, reason: userRes.reason });
      continue;
    }
    const rawKey = keyIdx >= 0 ? r[keyIdx] ?? '' : '';
    const keyRes = rawKey.trim() ? sanitizeImportKeyPath(rawKey) : { ok: true as const, value: '' };
    if (!keyRes.ok) {
      skipped.push({ line, raw: rawLine, reason: keyRes.reason });
      continue;
    }
    const rawCert = certIdx >= 0 ? r[certIdx] ?? '' : '';
    const certRes = rawCert.trim() ? sanitizeImportKeyPath(rawCert) : { ok: true as const, value: '' };
    if (!certRes.ok) {
      skipped.push({ line, raw: rawLine, reason: certRes.reason });
      continue;
    }
    const rawProxy = proxyIdx >= 0 ? r[proxyIdx] ?? '' : '';
    const proxyRes = rawProxy.trim() ? sanitizeImportProxyJump(rawProxy) : { ok: true as const, value: '' };
    if (!proxyRes.ok) {
      skipped.push({ line, raw: rawLine, reason: proxyRes.reason });
      continue;
    }

    pushCandidate(
      {
        name: aliasRes.value,
        hostName: hostRes.value,
        port: portRes.value,
        user: userRes.value || undefined,
        groupPath: groupIdx >= 0 ? sanitizeImportGroupPath(r[groupIdx]) : undefined,
        tag: tagIdx >= 0 ? parseTag(r[tagIdx]) : undefined,
        identityFile: keyRes.value || undefined,
        certificateFile: certRes.value || undefined,
        proxyJump: proxyRes.value || undefined,
        source: 'csv',
      },
      existingKeys,
      existingNames,
      valid,
      duplicates
    );
  }

  return {
    format: 'csv',
    valid,
    duplicates,
    skipped,
    knownHosts: [],
    warnings,
  };
}
