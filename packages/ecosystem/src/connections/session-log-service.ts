/**
 * Per-host Local Session Log Service:
 * - Strictly local-only (ZERO cloud sync, ZERO telemetry)
 * - Mandatory secret redaction BEFORE writing to disk (multi-line streaming PEM tracking,
 *   API/cloud/VCS/JWT/Bearer/MCP tokens, `sudo`/interactive password prompts, URL credentials)
 * - Optional AES-256-GCM encryption at rest with a 32-byte master key protected by OS `safeStorage`
 *   (strictly fail-closed: refuses enabling encryption if `safeStorage` is unavailable)
 * - Full-text search, bookmarks, retention policy (days & max total MB), and purge/clear
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  SessionLogRedactor,
  type SessionLogBookmark,
  type SessionLogMetadata,
  type SessionLogRetentionConfig,
} from '@termi/shared';
import type { SecretProtectorAdapter } from '../ai/remote-ai-provider.js';

interface PersistedLogIndex {
  schemaVersion: 1;
  config: SessionLogRetentionConfig;
  logs: SessionLogMetadata[];
  bookmarks: SessionLogBookmark[];
}

interface EncryptedLineEnvelope {
  v: 1;
  iv: string;
  tag: string;
  ct: string;
}

export interface SessionLogSearchMatch {
  logId: string;
  hostId: string;
  hostName: string;
  lineNumber: number;
  lineText: string;
  encrypted: boolean;
}

export interface SessionLogStateSnapshot {
  config: SessionLogRetentionConfig;
  logs: SessionLogMetadata[];
  bookmarks: SessionLogBookmark[];
  activeSessionIds: string[];
  osEncryptionAvailable: boolean;
  encryptionBackend: string;
  totalBytes: number;
}

export type SessionLogErrorCode = 'SAFE_STORAGE_UNAVAILABLE' | 'NOT_FOUND' | 'INVALID_INPUT';
export type SessionLogResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: SessionLogErrorCode; error: string };

const DEFAULT_CONFIG: SessionLogRetentionConfig = {
  enabledByDefault: false,
  encryptAtRest: false,
  retentionDays: 30,
  maxTotalMb: 100,
};

interface ActiveLogHandle {
  logId: string;
  redactor: SessionLogRedactor;
  decoder: InstanceType<typeof TextDecoder>;
}

function atomicWriteFile(filePath: string, data: string | Buffer): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, filePath);
}

export class SessionLogService {
  private readonly logsDir: string | null;
  private readonly indexPath: string | null;
  private readonly masterKeyPath: string | null;
  private activeTokensProvider: (() => Iterable<string>) | undefined;

  private index: PersistedLogIndex = {
    schemaVersion: 1,
    config: { ...DEFAULT_CONFIG },
    logs: [],
    bookmarks: [],
  };

  private readonly activeSessions = new Map<string, ActiveLogHandle>();
  private cachedMasterKey: Buffer | null = null;

  constructor(
    storageDir: string | undefined,
    private readonly secretProtector: SecretProtectorAdapter,
    opts?: { activeTokensProvider?: () => Iterable<string> }
  ) {
    this.logsDir = storageDir ? path.join(storageDir, 'session-logs') : null;
    this.indexPath = this.logsDir ? path.join(this.logsDir, 'index.json') : null;
    this.masterKeyPath = this.logsDir ? path.join(this.logsDir, 'master-key.bin') : null;
    this.activeTokensProvider = opts?.activeTokensProvider;
    this.loadIndex();
  }

  public setActiveTokensProvider(provider: () => Iterable<string>): void {
    this.activeTokensProvider = provider;
  }

  private loadIndex(): void {
    if (!this.indexPath || !fs.existsSync(this.indexPath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.indexPath, 'utf8')) as Partial<PersistedLogIndex>;
      if (parsed && parsed.schemaVersion === 1) {
        this.index = {
          schemaVersion: 1,
          config: { ...DEFAULT_CONFIG, ...(parsed.config ?? {}) },
          logs: Array.isArray(parsed.logs) ? parsed.logs : [],
          bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [],
        };
      }
    } catch {
      // Keep clean default index on corruption
    }
  }

  private saveIndex(): void {
    if (!this.indexPath) return;
    atomicWriteFile(this.indexPath, JSON.stringify(this.index, null, 2));
  }

  private getOrCreateMasterKey(): SessionLogResult<Buffer> {
    if (this.cachedMasterKey) return { ok: true, data: this.cachedMasterKey };
    if (!this.secretProtector.isAvailable()) {
      return {
        ok: false,
        code: 'SAFE_STORAGE_UNAVAILABLE',
        error:
          'OS credential encryption (safeStorage) is unavailable; refusing to use unencrypted log key.',
      };
    }

    if (this.masterKeyPath && fs.existsSync(this.masterKeyPath)) {
      try {
        const enc = fs.readFileSync(this.masterKeyPath);
        const b64 = this.secretProtector.decrypt(enc);
        const key = Buffer.from(b64, 'base64');
        if (key.byteLength !== 32) {
          throw new Error('Invalid decrypted master key length');
        }
        this.cachedMasterKey = key;
        return { ok: true, data: key };
      } catch {
        return {
          ok: false,
          code: 'SAFE_STORAGE_UNAVAILABLE',
          error: 'Failed to decrypt session log master key via OS safeStorage.',
        };
      }
    }

    const key = crypto.randomBytes(32);
    if (this.masterKeyPath) {
      fs.mkdirSync(this.logsDir!, { recursive: true });
      const encrypted = this.secretProtector.encrypt(key.toString('base64'));
      atomicWriteFile(this.masterKeyPath, encrypted);
    }
    this.cachedMasterKey = key;
    return { ok: true, data: key };
  }

  private encryptChunk(plaintext: string, logId: string, key: Buffer): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(logId, 'utf8'));
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    const env: EncryptedLineEnvelope = {
      v: 1,
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ct: ct.toString('base64'),
    };
    return JSON.stringify(env) + '\n';
  }

  private decryptFileContent(raw: string, logId: string, key: Buffer): string {
    const lines = raw.split(/\r?\n/);
    let out = '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const env = JSON.parse(trimmed) as EncryptedLineEnvelope;
      if (env.v !== 1 || !env.iv || !env.tag || env.ct === undefined) continue;
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(env.iv, 'base64'));
      decipher.setAAD(Buffer.from(logId, 'utf8'));
      decipher.setAuthTag(Buffer.from(env.tag, 'base64'));
      const pt = Buffer.concat([decipher.update(Buffer.from(env.ct, 'base64')), decipher.final()]);
      out += pt.toString('utf8');
    }
    return out;
  }

  public getConfig(): SessionLogRetentionConfig {
    return { ...this.index.config };
  }

  public getState(): SessionLogStateSnapshot {
    const totalBytes = this.index.logs.reduce((sum, l) => sum + (l.byteSize || 0), 0);
    return {
      config: { ...this.index.config },
      logs: [...this.index.logs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      bookmarks: [...this.index.bookmarks],
      activeSessionIds: [...this.activeSessions.keys()],
      osEncryptionAvailable: this.secretProtector.isAvailable(),
      encryptionBackend: this.secretProtector.getBackendName(),
      totalBytes,
    };
  }

  public updateConfig(patch: Partial<SessionLogRetentionConfig>): SessionLogResult<SessionLogRetentionConfig> {
    if (patch.encryptAtRest === true) {
      const keyRes = this.getOrCreateMasterKey();
      if (!keyRes.ok) return keyRes;
    }

    this.index.config = {
      enabledByDefault:
        patch.enabledByDefault !== undefined
          ? Boolean(patch.enabledByDefault)
          : this.index.config.enabledByDefault,
      encryptAtRest:
        patch.encryptAtRest !== undefined
          ? Boolean(patch.encryptAtRest)
          : this.index.config.encryptAtRest,
      retentionDays:
        patch.retentionDays !== undefined
          ? Math.min(365, Math.max(1, Math.floor(patch.retentionDays)))
          : this.index.config.retentionDays,
      maxTotalMb:
        patch.maxTotalMb !== undefined
          ? Math.min(2048, Math.max(1, Math.floor(patch.maxTotalMb)))
          : this.index.config.maxTotalMb,
    };
    this.saveIndex();
    return { ok: true, data: { ...this.index.config } };
  }

  public isSessionLogging(sessionId: string): boolean {
    return this.activeSessions.has(sessionId);
  }

  public startSessionLog(
    sessionId: string,
    hostId: string,
    hostName: string
  ): SessionLogResult<SessionLogMetadata> {
    const existingHandle = this.activeSessions.get(sessionId);
    if (existingHandle) {
      const existingMeta = this.index.logs.find((l) => l.id === existingHandle.logId);
      if (existingMeta) return { ok: true, data: existingMeta };
    }

    const encrypt = this.index.config.encryptAtRest;
    if (encrypt) {
      const keyRes = this.getOrCreateMasterKey();
      if (!keyRes.ok) return keyRes;
    }

    const logId = `log-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const ext = encrypt ? '.log.enc' : '.log';
    const fileName = `${logId}${ext}`;
    const now = new Date().toISOString();

    const meta: SessionLogMetadata = {
      id: logId,
      sessionId,
      hostId: hostId || 'local',
      hostName: (hostName || 'Local Session').slice(0, 128),
      startedAt: now,
      updatedAt: now,
      encrypted: encrypt,
      byteSize: 0,
      lineCount: 0,
      redactedCount: 0,
      fileName,
    };

    if (this.logsDir) {
      fs.mkdirSync(this.logsDir, { recursive: true });
      const filePath = path.join(this.logsDir, fileName);
      if (!fs.existsSync(filePath)) {
        fs.writeFileSync(filePath, '');
      }
    }

    this.index.logs.push(meta);
    this.activeSessions.set(sessionId, {
      logId,
      redactor: new SessionLogRedactor(),
      decoder: new TextDecoder('utf-8', { fatal: false }),
    });
    this.saveIndex();
    return { ok: true, data: meta };
  }

  /**
   * Appends PTY output for a logged session.
   * Fast no-op when session is not actively recording.
   * Strictly redacts ALL secrets & strips ANSI/OSC escapes BEFORE writing to disk.
   */
  public appendSessionOutput(sessionId: string, chunk: string | Uint8Array): void {
    const handle = this.activeSessions.get(sessionId);
    if (!handle) return;

    const text = typeof chunk === 'string' ? chunk : handle.decoder.decode(chunk, { stream: true });
    if (!text) return;

    const tokens = this.activeTokensProvider?.();
    const res = handle.redactor.processChunk(text, tokens);
    if (!res.text && res.redactedCount === 0) return;

    this.writeScrubbedText(handle.logId, res.text, res.redactedCount);
  }

  public stopSessionLog(sessionId: string): void {
    const handle = this.activeSessions.get(sessionId);
    if (!handle) return;

    const trailing = handle.decoder.decode();
    const tokens = this.activeTokensProvider?.();
    if (trailing) {
      const mid = handle.redactor.processChunk(trailing, tokens);
      this.writeScrubbedText(handle.logId, mid.text, mid.redactedCount);
    }
    const flushed = handle.redactor.flush(tokens);
    this.writeScrubbedText(handle.logId, flushed.text, flushed.redactedCount);

    const meta = this.index.logs.find((l) => l.id === handle.logId);
    if (meta) {
      meta.endedAt = new Date().toISOString();
      meta.updatedAt = meta.endedAt;
    }
    this.activeSessions.delete(sessionId);
    this.saveIndex();
  }

  private writeScrubbedText(logId: string, scrubbed: string, redactedCount: number): void {
    const meta = this.index.logs.find((l) => l.id === logId);
    if (!meta) return;

    if (redactedCount > 0) {
      meta.redactedCount += redactedCount;
    }

    if (scrubbed.length > 0) {
      const lineInc = (scrubbed.match(/\n/g) ?? []).length;
      meta.lineCount += lineInc;

      if (this.logsDir) {
        const filePath = path.join(this.logsDir, meta.fileName);
        if (meta.encrypted) {
          const keyRes = this.getOrCreateMasterKey();
          if (!keyRes.ok) {
            // Fail-closed: never fall back to plaintext when encryption is required
            return;
          }
          const encLine = this.encryptChunk(scrubbed, logId, keyRes.data);
          fs.appendFileSync(filePath, encLine, 'utf8');
          meta.byteSize += Buffer.byteLength(encLine, 'utf8');
        } else {
          fs.appendFileSync(filePath, scrubbed, 'utf8');
          meta.byteSize += Buffer.byteLength(scrubbed, 'utf8');
        }
      }
      meta.updatedAt = new Date().toISOString();
      this.saveIndex();
    } else if (redactedCount > 0) {
      meta.updatedAt = new Date().toISOString();
      this.saveIndex();
    }
  }

  private readFullText(meta: SessionLogMetadata): SessionLogResult<string> {
    if (!this.logsDir) return { ok: true, data: '' };
    const filePath = path.join(this.logsDir, meta.fileName);
    if (!fs.existsSync(filePath)) return { ok: true, data: '' };
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!meta.encrypted) return { ok: true, data: raw };

    const keyRes = this.getOrCreateMasterKey();
    if (!keyRes.ok) return keyRes;
    try {
      return { ok: true, data: this.decryptFileContent(raw, meta.id, keyRes.data) };
    } catch {
      return {
        ok: false,
        code: 'SAFE_STORAGE_UNAVAILABLE',
        error: 'Failed to decrypt session log entries.',
      };
    }
  }

  public readLog(
    logId: string,
    opts?: { offsetLine?: number; limitLines?: number }
  ): SessionLogResult<{
    metadata: SessionLogMetadata;
    lines: Array<{ lineNumber: number; text: string }>;
    totalLines: number;
    bookmarks: SessionLogBookmark[];
  }> {
    const meta = this.index.logs.find((l) => l.id === logId);
    if (!meta) return { ok: false, code: 'NOT_FOUND', error: `Log "${logId}" not found.` };

    // Flush active redactor pending line view safely only for persisted bytes
    const fullRes = this.readFullText(meta);
    if (!fullRes.ok) return fullRes;

    const split = fullRes.data.split('\n');
    if (split.length > 0 && split[split.length - 1] === '') split.pop();
    const totalLines = split.length;
    const offset = Math.max(0, opts?.offsetLine ?? 0);
    const limit = Math.max(1, Math.min(5000, opts?.limitLines ?? 1000));
    const sliced = split.slice(offset, offset + limit).map((text, idx) => ({
      lineNumber: offset + idx + 1,
      text,
    }));

    return {
      ok: true,
      data: {
        metadata: { ...meta },
        lines: sliced,
        totalLines,
        bookmarks: this.index.bookmarks.filter((b) => b.logId === logId),
      },
    };
  }

  public searchLogs(
    query: string,
    opts?: { hostId?: string; maxMatches?: number }
  ): { matches: SessionLogSearchMatch[]; skippedEncryptedCount: number } {
    const q = query.trim().toLowerCase();
    if (!q) return { matches: [], skippedEncryptedCount: 0 };
    const maxMatches = Math.max(1, Math.min(500, opts?.maxMatches ?? 100));
    const matches: SessionLogSearchMatch[] = [];
    let skippedEncryptedCount = 0;

    const sortedLogs = [...this.index.logs]
      .filter((l) => !opts?.hostId || l.hostId === opts.hostId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    for (const meta of sortedLogs) {
      if (matches.length >= maxMatches) break;
      const textRes = this.readFullText(meta);
      if (!textRes.ok) {
        if (meta.encrypted) skippedEncryptedCount += 1;
        continue;
      }
      const lines = textRes.data.split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        if (lines[i].toLowerCase().includes(q)) {
          matches.push({
            logId: meta.id,
            hostId: meta.hostId,
            hostName: meta.hostName,
            lineNumber: i + 1,
            lineText: lines[i].slice(0, 300),
            encrypted: meta.encrypted,
          });
          if (matches.length >= maxMatches) break;
        }
      }
    }

    return { matches, skippedEncryptedCount };
  }

  public addBookmark(req: {
    logId: string;
    lineNumber: number;
    label: string;
  }): SessionLogResult<SessionLogBookmark> {
    const meta = this.index.logs.find((l) => l.id === req.logId);
    if (!meta) return { ok: false, code: 'NOT_FOUND', error: `Log "${req.logId}" not found.` };
    const label = req.label.trim().slice(0, 120);
    if (!label) return { ok: false, code: 'INVALID_INPUT', error: 'Bookmark label is required.' };

    let excerpt = '';
    const readRes = this.readFullText(meta);
    if (readRes.ok) {
      const lines = readRes.data.split('\n');
      excerpt = (lines[req.lineNumber - 1] ?? '').slice(0, 200);
    }

    const bookmark: SessionLogBookmark = {
      id: `bmk-${crypto.randomUUID().slice(0, 12)}`,
      logId: req.logId,
      lineNumber: Math.max(1, Math.floor(req.lineNumber)),
      label,
      excerpt,
      createdAt: new Date().toISOString(),
    };
    this.index.bookmarks.push(bookmark);
    this.saveIndex();
    return { ok: true, data: bookmark };
  }

  public removeBookmark(bookmarkId: string): boolean {
    const before = this.index.bookmarks.length;
    this.index.bookmarks = this.index.bookmarks.filter((b) => b.id !== bookmarkId);
    if (this.index.bookmarks.length !== before) {
      this.saveIndex();
      return true;
    }
    return false;
  }

  public enforceRetention(nowMs = Date.now()): { deletedLogCount: number; freedBytes: number } {
    const maxAgeMs = this.index.config.retentionDays * 24 * 60 * 60 * 1000;
    const maxBytes = this.index.config.maxTotalMb * 1024 * 1024;
    const activeLogIds = new Set([...this.activeSessions.values()].map((h) => h.logId));

    let deletedLogCount = 0;
    let freedBytes = 0;
    const deletedIds = new Set<string>();

    // 1. Expire by age (never delete actively recording logs)
    this.index.logs = this.index.logs.filter((meta) => {
      if (activeLogIds.has(meta.id)) return true;
      const updatedMs = Date.parse(meta.updatedAt);
      if (Number.isFinite(updatedMs) && nowMs - updatedMs > maxAgeMs) {
        this.deleteLogFile(meta);
        deletedIds.add(meta.id);
        deletedLogCount += 1;
        freedBytes += meta.byteSize;
        return false;
      }
      return true;
    });

    // 2. Enforce maxTotalMb (oldest first, excluding active)
    let totalBytes = this.index.logs.reduce((s, l) => s + l.byteSize, 0);
    if (totalBytes > maxBytes) {
      const oldestFirst = [...this.index.logs].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
      for (const meta of oldestFirst) {
        if (totalBytes <= maxBytes) break;
        if (activeLogIds.has(meta.id)) continue;
        this.deleteLogFile(meta);
        deletedIds.add(meta.id);
        totalBytes -= meta.byteSize;
        freedBytes += meta.byteSize;
        deletedLogCount += 1;
      }
      this.index.logs = this.index.logs.filter((l) => !deletedIds.has(l.id));
    }

    if (deletedIds.size > 0) {
      this.index.bookmarks = this.index.bookmarks.filter((b) => !deletedIds.has(b.logId));
      this.saveIndex();
    }

    return { deletedLogCount, freedBytes };
  }

  public clearLogs(hostId?: string): { deletedLogCount: number; freedBytes: number } {
    const deletedIds = new Set<string>();
    let freedBytes = 0;

    // Stop active recording handles matching the purge target
    for (const [sessId, handle] of this.activeSessions.entries()) {
      const meta = this.index.logs.find((l) => l.id === handle.logId);
      if (!hostId || meta?.hostId === hostId) {
        this.activeSessions.delete(sessId);
      }
    }

    this.index.logs = this.index.logs.filter((meta) => {
      if (!hostId || meta.hostId === hostId) {
        this.deleteLogFile(meta);
        deletedIds.add(meta.id);
        freedBytes += meta.byteSize;
        return false;
      }
      return true;
    });

    this.index.bookmarks = this.index.bookmarks.filter((b) => !deletedIds.has(b.logId));
    this.saveIndex();
    return { deletedLogCount: deletedIds.size, freedBytes };
  }

  private deleteLogFile(meta: SessionLogMetadata): void {
    if (!this.logsDir) return;
    try {
      const filePath = path.join(this.logsDir, meta.fileName);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // Best-effort cleanup
    }
  }
}
