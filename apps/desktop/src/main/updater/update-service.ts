import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  evaluateAuthenticodeVerification,
  evaluateUpdateIntegrityPolicy,
  parseLatestYml,
  compareSemverVersions,
  validateUpdateArtifactFilename,
  validateUpdateSourceUrl,
  verifyBase64Sha512Digest,
  type AuthenticodeSignatureInfo,
  type ParsedLatestYml,
  type UpdateDistributionChannel,
  type UpdaterErrorCode,
  type UpdaterStateSnapshot,
  type UpdateIntegrityStatus,
} from '@termi/shared';

const MAX_MANIFEST_BYTES = 256 * 1024;
const MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024;
const MANIFEST_TIMEOUT_MS = 15_000;
const DOWNLOAD_TIMEOUT_MS = 180_000;

export interface UpdateJournalRecord {
  stage: 'ready' | 'installing' | 'rolled-back';
  previousVersion: string;
  targetVersion: string;
  stagedFilePath: string;
  sha512: string;
  updatedAt: string;
  errorDetail?: string;
}

export interface SpawnInstallerResult {
  started: boolean;
  exitCode?: number | null;
  error?: string;
}

export interface UpdateServiceDeps {
  fetchFn?: typeof fetch;
  verifySignatureFn?: (filePath: string) => Promise<AuthenticodeSignatureInfo>;
  spawnInstallerFn?: (
    installerPath: string,
    args: string[],
    opts: { waitForExit?: boolean }
  ) => Promise<SpawnInstallerResult>;
}

export interface UpdateServiceOptions {
  userDataDir: string;
  currentVersion: string;
  isPackaged: boolean;
  isSignedBuild: boolean;
  isWindowsStore?: boolean;
  releaseChannel?: UpdateDistributionChannel;
  expectedPublisher?: string;
  expectedThumbprint?: string;
  updateOwner?: string;
  updateRepo?: string;
  feedUrlOverride?: string;
  allowLoopbackFeed?: boolean;
  deps?: UpdateServiceDeps;
}

/**
 * Verifies Windows Authenticode signature strictly via PowerShell Get-AuthenticodeSignature.
 * Passes file path via environment variable with `shell: false` (zero command injection).
 */
export async function verifyWindowsAuthenticodeSignature(
  filePath: string
): Promise<AuthenticodeSignatureInfo> {
  if (process.platform !== 'win32') {
    return {
      status: 'UnsupportedPlatform',
      verifierError: true,
      statusMessage: 'Authenticode signature verification requires Windows.',
    };
  }
  return new Promise<AuthenticodeSignatureInfo>((resolve) => {
    const systemRoot = process.env.SystemRoot || 'C:\\Windows';
    const ps5ExeCandidate = path.join(
      systemRoot,
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe'
    );
    const psExe = fs.existsSync(ps5ExeCandidate) ? ps5ExeCandidate : 'powershell.exe';
    const ps5ModulesDir = path.join(
      systemRoot,
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'Modules'
    );
    const childEnv: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (key.toLowerCase() === 'psmodulepath') continue;
      childEnv[key] = value;
    }
    // Isolate Windows PowerShell 5.1 from PowerShell 7 (pwsh) PSModulePath so
    // Microsoft.PowerShell.Security always autoloads cleanly (prevents CouldNotAutoloadMatchingModule).
    childEnv.PSModulePath = ps5ModulesDir;
    childEnv.TERMI_VERIFY_FILE_PATH = filePath;

    const marker = 'TERMI_AUTH_JSON:';
    const psScript = [
      "$ErrorActionPreference = 'Stop'",
      "$ProgressPreference = 'SilentlyContinue'",
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      '$OutputEncoding = [System.Text.Encoding]::UTF8',
      '$sig = Get-AuthenticodeSignature -LiteralPath $env:TERMI_VERIFY_FILE_PATH',
      '$out = [ordered]@{',
      '  status = [string]$sig.Status',
      '  statusMessage = [string]$sig.StatusMessage',
      "  signerSubject = if ($null -ne $sig.SignerCertificate) { [string]$sig.SignerCertificate.Subject } else { '' }",
      "  signerThumbprint = if ($null -ne $sig.SignerCertificate) { [string]$sig.SignerCertificate.Thumbprint } else { '' }",
      '}',
      `Write-Output ('${marker}' + ($out | ConvertTo-Json -Compress))`,
    ].join('\n');
    const encodedCommand = Buffer.from(psScript, 'utf16le').toString('base64');

    const child = spawn(
      psExe,
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-OutputFormat',
        'Text',
        '-EncodedCommand',
        encodedCommand,
      ],
      {
        shell: false,
        windowsHide: true,
        env: childEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );

    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (result: AuthenticodeSignatureInfo) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      finish({
        status: 'Timeout',
        verifierError: true,
        statusMessage: 'Authenticode verification timed out after 30000ms.',
      });
    }, 30_000);

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      finish({
        status: 'VerifierError',
        verifierError: true,
        statusMessage: err.message,
      });
    });
    child.on('close', (code) => {
      if (code !== 0) {
        finish({
          status: 'VerifierError',
          verifierError: true,
          statusMessage: stderr.trim() || stdout.trim() || `PowerShell exited with code ${code}`,
        });
        return;
      }
      const cleaned = stdout.replace(/^\uFEFF/, '');
      const lines = cleaned
        .split(/\r?\n/)
        .map((line) => line.replace(/^\uFEFF/, '').trim())
        .filter(Boolean);
      let jsonLine: string | null = null;
      for (let i = lines.length - 1; i >= 0; i--) {
        if (lines[i].startsWith(marker)) {
          jsonLine = lines[i].slice(marker.length).trim();
          break;
        }
      }
      if (!jsonLine) {
        finish({
          status: 'VerifierError',
          verifierError: true,
          statusMessage: `Missing ${marker} output marker. stdout=${cleaned.trim().slice(0, 400)} stderr=${stderr.trim().slice(0, 400)}`,
        });
        return;
      }
      try {
        const parsed = JSON.parse(jsonLine) as AuthenticodeSignatureInfo;
        finish({
          status: String(parsed.status ?? 'VerifierError'),
          statusMessage: parsed.statusMessage ? String(parsed.statusMessage) : undefined,
          signerSubject: parsed.signerSubject ? String(parsed.signerSubject) : undefined,
          signerThumbprint: parsed.signerThumbprint ? String(parsed.signerThumbprint) : undefined,
        });
      } catch (err) {
        finish({
          status: 'VerifierError',
          verifierError: true,
          statusMessage: `Failed to parse signature output: ${(err as Error).message}; raw=${jsonLine.slice(0, 300)}`,
        });
      }
    });
  });
}

async function defaultSpawnInstaller(
  installerPath: string,
  args: string[],
  opts: { waitForExit?: boolean }
): Promise<SpawnInstallerResult> {
  return new Promise<SpawnInstallerResult>((resolve) => {
    let settled = false;
    const finish = (res: SpawnInstallerResult) => {
      if (!settled) {
        settled = true;
        resolve(res);
      }
    };

    try {
      const child = spawn(installerPath, args, {
        shell: false,
        detached: !opts.waitForExit,
        windowsHide: false,
        stdio: 'ignore',
      });

      child.on('error', (err) => {
        finish({ started: false, exitCode: null, error: err.message });
      });

      if (opts.waitForExit) {
        child.on('close', (code) => {
          finish({ started: true, exitCode: code ?? null });
        });
      } else {
        child.unref();
        // Wait briefly to catch synchronous spawn errors (EACCES/ENOENT)
        setTimeout(() => finish({ started: true, exitCode: null }), 120);
      }
    } catch (err) {
      finish({ started: false, exitCode: null, error: (err as Error).message });
    }
  });
}

function computeFileSha512Base64(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha512');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('base64')));
  });
}

function safeRemoveFile(filePath: string | null | undefined): void {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Non-fatal cleanup
  }
}

export class UpdateService {
  private readonly userDataDir: string;
  private readonly stagingDir: string;
  private readonly journalPath: string;
  private readonly currentVersion: string;
  private readonly expectedPublisher: string;
  private readonly expectedThumbprint: string;
  private readonly policy: UpdateIntegrityStatus;
  private readonly feedBaseUrl: string;
  private readonly allowLoopbackHttp: boolean;
  private readonly fetchFn: typeof fetch;
  private readonly verifySignatureFn: (filePath: string) => Promise<AuthenticodeSignatureInfo>;
  private readonly spawnInstallerFn: (
    installerPath: string,
    args: string[],
    opts: { waitForExit?: boolean }
  ) => Promise<SpawnInstallerResult>;

  private state: UpdaterStateSnapshot;
  private pendingManifest: ParsedLatestYml | null = null;
  private pendingArtifactUrl: string | null = null;
  private listeners = new Set<(snapshot: UpdaterStateSnapshot) => void>();

  constructor(options: UpdateServiceOptions) {
    this.userDataDir = options.userDataDir;
    const updatesRoot = path.join(this.userDataDir, 'updates');
    this.stagingDir = path.join(updatesRoot, 'staging');
    this.journalPath = path.join(updatesRoot, 'update-state.json');
    this.currentVersion = options.currentVersion;
    this.expectedPublisher = (options.expectedPublisher ?? '').trim();
    this.expectedThumbprint = (options.expectedThumbprint ?? '').replace(/\s+/g, '').trim();

    const owner = options.updateOwner || 'trminh18122022leo-gif';
    const repo = options.updateRepo || '_termi_';
    const defaultFeedHost = `github.com/${owner}/${repo}/releases`;
    const defaultFeedBase = `https://${defaultFeedHost}/latest/download/`;

    this.policy = evaluateUpdateIntegrityPolicy({
      isPackaged: options.isPackaged,
      isSignedBuild: options.isSignedBuild,
      isWindowsStore: options.isWindowsStore,
      releaseChannel: options.releaseChannel,
      trustedReleaseHost: defaultFeedHost,
    });

    const rawOverride = (options.feedUrlOverride ?? '').trim();
    let feedBase = defaultFeedBase;
    let allowLoopback = false;
    if (this.policy.autoUpdateEnabled && rawOverride) {
      try {
        const parsed = new URL(rawOverride);
        const normalized = parsed.toString().endsWith('/') ? parsed.toString() : `${parsed.toString()}/`;
        if (
          options.allowLoopbackFeed === true &&
          parsed.hostname === '127.0.0.1' &&
          (parsed.protocol === 'http:' || parsed.protocol === 'https:')
        ) {
          feedBase = normalized;
          allowLoopback = true;
        } else if (validateUpdateSourceUrl(normalized).ok) {
          feedBase = normalized;
        }
      } catch {
        // Ignore malformed override; keep default trusted HTTPS feed
      }
    }

    this.feedBaseUrl = feedBase;
    this.allowLoopbackHttp = allowLoopback;
    this.fetchFn = options.deps?.fetchFn ?? globalThis.fetch;
    this.verifySignatureFn = options.deps?.verifySignatureFn ?? verifyWindowsAuthenticodeSignature;
    this.spawnInstallerFn = options.deps?.spawnInstallerFn ?? defaultSpawnInstaller;

    this.state = {
      phase: this.policy.autoUpdateEnabled ? 'idle' : 'disabled',
      channel: this.policy.channel,
      autoUpdateEnabled: this.policy.autoUpdateEnabled,
      currentVersion: this.currentVersion,
      availableVersion: null,
      downloadedBytes: 0,
      totalBytes: null,
      progressPercent: null,
      stagedFilePath: null,
      verifiedSigner: null,
      lastCheckedAt: null,
      errorCode: null,
      errorDetail: null,
    };
  }

  public getPolicy(): UpdateIntegrityStatus {
    return this.policy;
  }

  public getState(): UpdaterStateSnapshot {
    return { ...this.state };
  }

  public subscribe(listener: (snapshot: UpdaterStateSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getState();
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {
        // Do not let subscriber failures interrupt updater safety flow
      }
    }
  }

  private setState(patch: Partial<UpdaterStateSnapshot>): UpdaterStateSnapshot {
    this.state = { ...this.state, ...patch };
    this.emit();
    return this.getState();
  }

  private readJournal(): UpdateJournalRecord | null {
    try {
      if (!fs.existsSync(this.journalPath)) return null;
      return JSON.parse(fs.readFileSync(this.journalPath, 'utf8')) as UpdateJournalRecord;
    } catch {
      return null;
    }
  }

  private writeJournal(record: UpdateJournalRecord): void {
    fs.mkdirSync(path.dirname(this.journalPath), { recursive: true });
    fs.writeFileSync(this.journalPath, JSON.stringify(record, null, 2), 'utf8');
  }

  private clearJournal(): void {
    safeRemoveFile(this.journalPath);
  }

  private cleanupStagingFiles(): number {
    let removed = 0;
    try {
      if (!fs.existsSync(this.stagingDir)) return 0;
      for (const entry of fs.readdirSync(this.stagingDir)) {
        const full = path.join(this.stagingDir, entry);
        try {
          if (fs.statSync(full).isFile()) {
            fs.unlinkSync(full);
            removed++;
          }
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
    return removed;
  }

  /**
   * Cleans up any leftover `.part` or staged installer files on startup and detects
   * interrupted installations so the existing healthy version stays intact and reports rollback.
   */
  public reconcileStartupRecovery(): UpdaterStateSnapshot {
    const journal = this.readJournal();
    const cleanedFiles = this.cleanupStagingFiles();

    if (!journal) {
      return this.getState();
    }

    if (journal.stage === 'installing') {
      if (this.currentVersion === journal.targetVersion) {
        this.clearJournal();
        return this.setState({
          phase: this.policy.autoUpdateEnabled ? 'up-to-date' : 'disabled',
          availableVersion: null,
          stagedFilePath: null,
          errorCode: null,
          errorDetail: null,
        });
      }

      this.clearJournal();
      return this.setState({
        phase: this.policy.autoUpdateEnabled ? 'rolled-back' : 'disabled',
        availableVersion: null,
        stagedFilePath: null,
        downloadedBytes: 0,
        totalBytes: null,
        progressPercent: null,
        errorCode: this.policy.autoUpdateEnabled ? 'INSTALL_FAILED_ROLLED_BACK' : null,
        errorDetail: this.policy.autoUpdateEnabled
          ? `Previous installation of ${journal.targetVersion} did not complete; kept healthy v${this.currentVersion} and cleaned ${cleanedFiles} staged file(s).`
          : null,
      });
    }

    this.clearJournal();
    return this.getState();
  }

  private failDisabled(): UpdaterStateSnapshot {
    return this.setState({
      phase: 'disabled',
      errorCode: 'UPDATE_DISABLED_CHANNEL',
      errorDetail: this.policy.reason,
    });
  }

  private buildManifestUrl(): string {
    return new URL('latest.yml', this.feedBaseUrl).toString();
  }

  private buildArtifactUrl(fileName: string): string {
    return new URL(fileName, this.feedBaseUrl).toString();
  }

  private getPinExpectation(): { expectedPublisher?: string; expectedThumbprint?: string } {
    return {
      ...(this.expectedPublisher ? { expectedPublisher: this.expectedPublisher } : {}),
      ...(this.expectedThumbprint ? { expectedThumbprint: this.expectedThumbprint } : {}),
    };
  }

  private validatePostRedirectResponseUrl(responseUrl: string): { ok: true } | { ok: false; reason: string } {
    if (!responseUrl) return { ok: true };
    const check = validateUpdateSourceUrl(responseUrl, {
      allowLoopbackHttp: this.allowLoopbackHttp,
    });
    if (!check.ok) {
      return { ok: false, reason: `Redirected response URL rejected: ${check.reason}` };
    }
    return { ok: true };
  }

  private assertContainedStagingPath(candidatePath: string): boolean {
    const resolvedStaging = path.resolve(this.stagingDir);
    const resolvedCandidate = path.resolve(candidatePath);
    if (path.dirname(resolvedCandidate) !== resolvedStaging) {
      return false;
    }
    if (fs.existsSync(resolvedCandidate)) {
      try {
        if (fs.lstatSync(resolvedCandidate).isSymbolicLink()) {
          return false;
        }
      } catch {
        return false;
      }
    }
    return true;
  }

  public async checkForUpdates(): Promise<UpdaterStateSnapshot> {
    if (!this.policy.autoUpdateEnabled) {
      return this.failDisabled();
    }

    const manifestUrl = this.buildManifestUrl();
    const urlCheck = validateUpdateSourceUrl(manifestUrl, {
      allowLoopbackHttp: this.allowLoopbackHttp,
    });
    if (!urlCheck.ok) {
      return this.setState({
        phase: 'error',
        errorCode: 'ORIGIN_UNTRUSTED',
        errorDetail: urlCheck.reason,
      });
    }

    this.pendingManifest = null;
    this.pendingArtifactUrl = null;
    this.setState({
      phase: 'checking',
      errorCode: null,
      errorDetail: null,
      lastCheckedAt: new Date().toISOString(),
    });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), MANIFEST_TIMEOUT_MS);

    let rawManifest = '';
    try {
      const response = await this.fetchFn(urlCheck.url, {
        method: 'GET',
        signal: controller.signal,
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (!response.ok) {
        return this.setState({
          phase: 'error',
          errorCode: 'NETWORK_ERROR',
          errorDetail: `Failed to fetch latest.yml (HTTP ${response.status}).`,
        });
      }
      const redirectCheck = this.validatePostRedirectResponseUrl(response.url);
      if (!redirectCheck.ok) {
        return this.setState({
          phase: 'error',
          errorCode: 'ORIGIN_UNTRUSTED',
          errorDetail: redirectCheck.reason,
        });
      }
      rawManifest = await response.text();
      if (Buffer.byteLength(rawManifest, 'utf8') > MAX_MANIFEST_BYTES) {
        return this.setState({
          phase: 'error',
          errorCode: 'MANIFEST_INVALID',
          errorDetail: 'Update manifest exceeded maximum allowed size (256 KB).',
        });
      }
    } catch (err) {
      return this.setState({
        phase: 'error',
        errorCode: 'NETWORK_ERROR',
        errorDetail: (err as Error).message || 'Network error while checking updates.',
      });
    } finally {
      clearTimeout(timeout);
    }

    const parsed = parseLatestYml(rawManifest);
    if (!parsed.ok) {
      return this.setState({
        phase: 'error',
        errorCode: 'MANIFEST_INVALID',
        errorDetail: parsed.reason,
      });
    }

    const artifactUrl = this.buildArtifactUrl(parsed.manifest.path);
    const artifactCheck = validateUpdateSourceUrl(artifactUrl, {
      allowLoopbackHttp: this.allowLoopbackHttp,
    });
    if (!artifactCheck.ok) {
      return this.setState({
        phase: 'error',
        errorCode: 'ORIGIN_UNTRUSTED',
        errorDetail: artifactCheck.reason,
      });
    }

    let cmp = 0;
    try {
      cmp = compareSemverVersions(parsed.manifest.version, this.currentVersion);
    } catch (err) {
      return this.setState({
        phase: 'error',
        errorCode: 'MANIFEST_INVALID',
        errorDetail: (err as Error).message,
      });
    }

    if (cmp <= 0) {
      return this.setState({
        phase: 'up-to-date',
        availableVersion: null,
        totalBytes: null,
        downloadedBytes: 0,
        progressPercent: null,
        stagedFilePath: null,
        verifiedSigner: null,
        errorCode: null,
        errorDetail: null,
      });
    }

    this.pendingManifest = parsed.manifest;
    this.pendingArtifactUrl = artifactCheck.url;
    return this.setState({
      phase: 'available',
      availableVersion: parsed.manifest.version,
      totalBytes: parsed.manifest.size ?? null,
      downloadedBytes: 0,
      progressPercent: 0,
      stagedFilePath: null,
      verifiedSigner: null,
      errorCode: null,
      errorDetail: null,
    });
  }

  public async downloadUpdate(): Promise<UpdaterStateSnapshot> {
    if (!this.policy.autoUpdateEnabled) {
      return this.failDisabled();
    }
    if (!this.pendingManifest || !this.pendingArtifactUrl) {
      return this.setState({
        phase: 'error',
        errorCode: 'MANIFEST_INVALID',
        errorDetail: 'No verified update manifest available to download.',
      });
    }

    const manifest = this.pendingManifest;
    if (!validateUpdateArtifactFilename(manifest.path)) {
      return this.setState({
        phase: 'error',
        errorCode: 'MANIFEST_INVALID',
        errorDetail: `Unsafe artifact filename rejected: ${manifest.path}`,
      });
    }

    // Defense-in-depth anti-downgrade check before writing anything to disk
    if (compareSemverVersions(manifest.version, this.currentVersion) <= 0) {
      this.pendingManifest = null;
      this.pendingArtifactUrl = null;
      return this.setState({
        phase: 'up-to-date',
        availableVersion: null,
        errorCode: null,
        errorDetail: null,
      });
    }

    fs.mkdirSync(this.stagingDir, { recursive: true });
    const finalPath = path.join(this.stagingDir, manifest.path);
    const partPath = `${finalPath}.part`;
    if (!this.assertContainedStagingPath(finalPath) || !this.assertContainedStagingPath(partPath)) {
      return this.setState({
        phase: 'error',
        errorCode: 'MANIFEST_INVALID',
        errorDetail: 'Staging path failed containment or symlink safety check.',
      });
    }
    safeRemoveFile(partPath);
    safeRemoveFile(finalPath);

    this.setState({
      phase: 'downloading',
      downloadedBytes: 0,
      totalBytes: manifest.size ?? null,
      progressPercent: 0,
      stagedFilePath: null,
      verifiedSigner: null,
      errorCode: null,
      errorDetail: null,
    });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
    let fileHandle: fs.promises.FileHandle | null = null;
    const hash = crypto.createHash('sha512');
    let downloadedBytes = 0;
    let expectedTotalBytes = manifest.size ?? null;

    try {
      const response = await this.fetchFn(this.pendingArtifactUrl, {
        method: 'GET',
        signal: controller.signal,
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (!response.ok || !response.body) {
        throw new Error(`Download failed with HTTP ${response.status}`);
      }
      const redirectCheck = this.validatePostRedirectResponseUrl(response.url);
      if (!redirectCheck.ok) {
        safeRemoveFile(partPath);
        this.clearJournal();
        return this.setState({
          phase: 'error',
          downloadedBytes: 0,
          progressPercent: null,
          stagedFilePath: null,
          verifiedSigner: null,
          errorCode: 'ORIGIN_UNTRUSTED',
          errorDetail: redirectCheck.reason,
        });
      }

      const contentLengthHeader = response.headers.get('content-length');
      if (contentLengthHeader && /^\d+$/.test(contentLengthHeader.trim())) {
        const headerBytes = Number(contentLengthHeader.trim());
        if (headerBytes > MAX_DOWNLOAD_BYTES) {
          throw new Error(`Update exceeds maximum allowed size (${MAX_DOWNLOAD_BYTES} bytes).`);
        }
        if (expectedTotalBytes === null) expectedTotalBytes = headerBytes;
      }

      fileHandle = await fs.promises.open(partPath, 'w');
      const reader = response.body.getReader();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          const buf = Buffer.from(value);
          if (downloadedBytes + buf.byteLength > MAX_DOWNLOAD_BYTES) {
            throw new Error(`Update stream exceeded maximum allowed size (${MAX_DOWNLOAD_BYTES} bytes).`);
          }
          hash.update(buf);
          await fileHandle.write(buf);
          downloadedBytes += buf.byteLength;
          const progressPercent =
            expectedTotalBytes && expectedTotalBytes > 0
              ? Math.min(100, Math.round((downloadedBytes / expectedTotalBytes) * 100))
              : null;
          this.setState({ downloadedBytes, totalBytes: expectedTotalBytes, progressPercent });
        }
      }

      await fileHandle.close();
      fileHandle = null;

      if (downloadedBytes === 0) {
        throw new Error('Downloaded update file was empty (0 bytes).');
      }
      if (manifest.size !== undefined && downloadedBytes !== manifest.size) {
        throw new Error(
          `Incomplete download: received ${downloadedBytes} bytes, expected ${manifest.size} bytes.`
        );
      }
      if (expectedTotalBytes !== null && downloadedBytes < expectedTotalBytes) {
        throw new Error(
          `Download interrupted: received ${downloadedBytes} of ${expectedTotalBytes} bytes.`
        );
      }
    } catch (err) {
      if (fileHandle) {
        try {
          await fileHandle.close();
        } catch {
          // ignore close error during rollback
        }
        fileHandle = null;
      }
      safeRemoveFile(partPath);
      this.clearJournal();
      return this.setState({
        phase: 'rolled-back',
        downloadedBytes: 0,
        progressPercent: null,
        stagedFilePath: null,
        verifiedSigner: null,
        errorCode: 'DOWNLOAD_INTERRUPTED',
        errorDetail: `Download aborted and temporary file removed: ${(err as Error).message}`,
      });
    } finally {
      if (fileHandle) {
        try {
          await fileHandle.close();
        } catch {
          // ignore
        }
      }
      clearTimeout(timeout);
    }

    // Verification phase: SHA-512 first, then strict Authenticode signature + publisher
    this.setState({ phase: 'verifying', downloadedBytes, progressPercent: 100 });

    const actualSha512 = hash.digest('base64');
    if (!verifyBase64Sha512Digest(actualSha512, manifest.sha512)) {
      safeRemoveFile(partPath);
      this.clearJournal();
      return this.setState({
        phase: 'error',
        downloadedBytes: 0,
        progressPercent: null,
        stagedFilePath: null,
        verifiedSigner: null,
        errorCode: 'SHA512_MISMATCH',
        errorDetail: 'Downloaded update failed SHA-512 integrity check; temporary file deleted.',
      });
    }

    const sigInfo = await this.verifySignatureFn(partPath);
    const sigCheck = evaluateAuthenticodeVerification(sigInfo, this.getPinExpectation());
    if (!sigCheck.ok) {
      safeRemoveFile(partPath);
      this.clearJournal();
      const errCode: UpdaterErrorCode = sigCheck.code ?? 'SIGNATURE_INVALID';
      return this.setState({
        phase: 'error',
        downloadedBytes: 0,
        progressPercent: null,
        stagedFilePath: null,
        verifiedSigner: null,
        errorCode: errCode,
        errorDetail: `${sigCheck.reason} Temporary file deleted.`,
      });
    }

    try {
      fs.renameSync(partPath, finalPath);
    } catch (err) {
      safeRemoveFile(partPath);
      return this.setState({
        phase: 'error',
        stagedFilePath: null,
        errorCode: 'DOWNLOAD_INTERRUPTED',
        errorDetail: `Failed to finalize staged update: ${(err as Error).message}`,
      });
    }

    this.writeJournal({
      stage: 'ready',
      previousVersion: this.currentVersion,
      targetVersion: manifest.version,
      stagedFilePath: finalPath,
      sha512: manifest.sha512,
      updatedAt: new Date().toISOString(),
    });

    return this.setState({
      phase: 'ready',
      stagedFilePath: finalPath,
      verifiedSigner: sigCheck.signerSubject ?? null,
      errorCode: null,
      errorDetail: null,
    });
  }

  public async installUpdate(options?: {
    silent?: boolean;
    waitForExit?: boolean;
  }): Promise<UpdaterStateSnapshot> {
    if (!this.policy.autoUpdateEnabled) {
      return this.failDisabled();
    }

    const stagedFilePath = this.state.stagedFilePath;
    const manifest = this.pendingManifest;
    if (
      this.state.phase !== 'ready' ||
      !stagedFilePath ||
      !manifest ||
      !this.assertContainedStagingPath(stagedFilePath) ||
      !fs.existsSync(stagedFilePath)
    ) {
      return this.setState({
        phase: 'error',
        stagedFilePath: null,
        errorCode: 'TOCTOU_VERIFICATION_FAILED',
        errorDetail: 'No verified staged update available to install.',
      });
    }

    if (compareSemverVersions(manifest.version, this.currentVersion) <= 0) {
      safeRemoveFile(stagedFilePath);
      this.clearJournal();
      return this.setState({
        phase: 'rolled-back',
        stagedFilePath: null,
        verifiedSigner: null,
        errorCode: 'TOCTOU_VERIFICATION_FAILED',
        errorDetail: 'Blocked downgrade or same-version installer execution.',
      });
    }

    // TOCTOU defense: re-verify BOTH SHA-512 and Authenticode immediately before executing
    let actualSha512 = '';
    try {
      actualSha512 = await computeFileSha512Base64(stagedFilePath);
    } catch (err) {
      safeRemoveFile(stagedFilePath);
      this.clearJournal();
      return this.setState({
        phase: 'rolled-back',
        stagedFilePath: null,
        verifiedSigner: null,
        errorCode: 'TOCTOU_VERIFICATION_FAILED',
        errorDetail: `Unable to re-read staged installer: ${(err as Error).message}`,
      });
    }

    if (!verifyBase64Sha512Digest(actualSha512, manifest.sha512)) {
      safeRemoveFile(stagedFilePath);
      this.clearJournal();
      return this.setState({
        phase: 'rolled-back',
        stagedFilePath: null,
        verifiedSigner: null,
        errorCode: 'TOCTOU_VERIFICATION_FAILED',
        errorDetail: 'Staged installer SHA-512 changed before execution; deleted and aborted.',
      });
    }

    const sigInfo = await this.verifySignatureFn(stagedFilePath);
    const sigCheck = evaluateAuthenticodeVerification(sigInfo, this.getPinExpectation());
    if (!sigCheck.ok) {
      safeRemoveFile(stagedFilePath);
      this.clearJournal();
      return this.setState({
        phase: 'rolled-back',
        stagedFilePath: null,
        verifiedSigner: null,
        errorCode: 'TOCTOU_VERIFICATION_FAILED',
        errorDetail: `Staged installer signature failed TOCTOU check: ${sigCheck.reason}`,
      });
    }

    this.writeJournal({
      stage: 'installing',
      previousVersion: this.currentVersion,
      targetVersion: manifest.version,
      stagedFilePath,
      sha512: manifest.sha512,
      updatedAt: new Date().toISOString(),
    });
    this.setState({ phase: 'installing', errorCode: null, errorDetail: null });

    const installerArgs = options?.silent ? ['/S'] : [];
    const spawnRes = await this.spawnInstallerFn(stagedFilePath, installerArgs, {
      waitForExit: options?.waitForExit,
    });

    if (!spawnRes.started || (options?.waitForExit && spawnRes.exitCode !== 0)) {
      safeRemoveFile(stagedFilePath);
      this.writeJournal({
        stage: 'rolled-back',
        previousVersion: this.currentVersion,
        targetVersion: manifest.version,
        stagedFilePath,
        sha512: manifest.sha512,
        updatedAt: new Date().toISOString(),
        errorDetail: spawnRes.error || `Installer exited with code ${spawnRes.exitCode}`,
      });
      return this.setState({
        phase: 'rolled-back',
        stagedFilePath: null,
        verifiedSigner: null,
        errorCode: 'INSTALL_FAILED_ROLLED_BACK',
        errorDetail: spawnRes.error
          ? `Installer failed to launch (${spawnRes.error}); kept v${this.currentVersion} intact.`
          : `Installer exited with code ${spawnRes.exitCode}; cleaned staged file and kept v${this.currentVersion} intact.`,
      });
    }

    return this.getState();
  }
}
