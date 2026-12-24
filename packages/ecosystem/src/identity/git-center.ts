import path from 'node:path';
import type { ExecutionPolicyEngine } from '../execution/policy-engine.js';
import type { SafeProcessRunner } from '../execution/safe-runner.js';
import type { ApprovalChallenge } from '../execution/types.js';

export interface GitCommitSummary {
  hash: string;
  shortHash: string;
  author: string;
  date: string;
  subject: string;
  localSignatureStatus: 'valid' | 'bad' | 'unknown-key' | 'expired' | 'unsigned';
  signer: string;
}

export interface GitConfigScopeSnapshot {
  userName: string | null;
  userEmail: string | null;
  gpgSign: string | null;
  gpgFormat: string | null;
  signingKey: string | null;
}

export interface GitRepositoryOverview {
  isRepo: boolean;
  repoRoot: string | null;
  branch: string | null;
  statusEntries: Array<{ code: string; filePath: string }>;
  branches: string[];
  worktrees: Array<{ path: string; branch: string }>;
  recentCommits: GitCommitSummary[];
  diffStat: string;
  localConfig: GitConfigScopeSnapshot;
  globalConfig: GitConfigScopeSnapshot;
  verificationNote: string;
}

function mapGitSigCode(code: string): GitCommitSummary['localSignatureStatus'] {
  if (code === 'G') return 'valid';
  if (code === 'B') return 'bad';
  if (code === 'E' || code === 'U') return 'unknown-key';
  if (code === 'X' || code === 'Y') return 'expired';
  return 'unsigned';
}

/**
 * Real Git Center & Git Signing Manager.
 * - Strictly distinguishes repo-local vs global configuration (prefers repo-local).
 * - Never rewrites history, never force-pushes, never auto-enables signing.
 * - Clearly distinguishes local cryptographic verification from hosting provider badges.
 */
export class GitCenterService {
  constructor(
    private readonly policy: ExecutionPolicyEngine,
    private readonly runner: SafeProcessRunner
  ) {}

  private async readGitConfigValue(cwd: string, scope: '--local' | '--global', key: string): Promise<string | null> {
    const res = await this.runner.run({
      id: `git_cfg_${scope}_${key}`,
      source: 'app-generated',
      action: 'git-config-read',
      executable: 'git',
      args: ['config', scope, '--get', key],
      cwd,
      timeoutMs: 3000,
      readOnly: true,
    });
    return res.ok ? res.stdout.trim() || null : null;
  }

  private async readConfigScope(cwd: string, scope: '--local' | '--global'): Promise<GitConfigScopeSnapshot> {
    const [userName, userEmail, gpgSign, gpgFormat, signingKey] = await Promise.all([
      this.readGitConfigValue(cwd, scope, 'user.name'),
      this.readGitConfigValue(cwd, scope, 'user.email'),
      this.readGitConfigValue(cwd, scope, 'commit.gpgsign'),
      this.readGitConfigValue(cwd, scope, 'gpg.format'),
      this.readGitConfigValue(cwd, scope, 'user.signingkey'),
    ]);
    return { userName, userEmail, gpgSign, gpgFormat, signingKey };
  }

  public async inspectRepository(cwd: string): Promise<GitRepositoryOverview> {
    const resolved = path.resolve(cwd);
    const rootRes = await this.runner.run({
      id: `git_root_${Date.now()}`,
      source: 'app-generated',
      action: 'git-rev-parse',
      executable: 'git',
      args: ['rev-parse', '--show-toplevel'],
      cwd: resolved,
      timeoutMs: 3000,
      readOnly: true,
    });

    const globalConfig = await this.readConfigScope(resolved, '--global');

    if (!rootRes.ok) {
      return {
        isRepo: false,
        repoRoot: null,
        branch: null,
        statusEntries: [],
        branches: [],
        worktrees: [],
        recentCommits: [],
        diffStat: '',
        localConfig: { userName: null, userEmail: null, gpgSign: null, gpgFormat: null, signingKey: null },
        globalConfig,
        verificationNote: 'Current working directory is not inside a Git repository.',
      };
    }

    const repoRoot = rootRes.stdout.trim();
    const [branchRes, statusRes, branchesRes, logRes, diffRes, wtRes, localConfig] = await Promise.all([
      this.runner.run({
        id: 'git_branch_cur',
        source: 'app-generated',
        action: 'git-branch-cur',
        executable: 'git',
        args: ['branch', '--show-current'],
        cwd: repoRoot,
        timeoutMs: 3000,
        readOnly: true,
      }),
      this.runner.run({
        id: 'git_status',
        source: 'app-generated',
        action: 'git-status',
        executable: 'git',
        args: ['status', '--porcelain'],
        cwd: repoRoot,
        timeoutMs: 3000,
        readOnly: true,
      }),
      this.runner.run({
        id: 'git_branches',
        source: 'app-generated',
        action: 'git-branches',
        executable: 'git',
        args: ['branch', '--format=%(refname:short)'],
        cwd: repoRoot,
        timeoutMs: 3000,
        readOnly: true,
      }),
      this.runner.run({
        id: 'git_log',
        source: 'app-generated',
        action: 'git-log',
        executable: 'git',
        args: ['log', '-n', '15', '--format=%H%x1f%h%x1f%an%x1f%cs%x1f%G?%x1f%GS%x1f%s'],
        cwd: repoRoot,
        timeoutMs: 4000,
        readOnly: true,
      }),
      this.runner.run({
        id: 'git_diff_stat',
        source: 'app-generated',
        action: 'git-diff-stat',
        executable: 'git',
        args: ['diff', '--stat'],
        cwd: repoRoot,
        timeoutMs: 3000,
        readOnly: true,
      }),
      this.runner.run({
        id: 'git_worktree',
        source: 'app-generated',
        action: 'git-worktree-list',
        executable: 'git',
        args: ['worktree', 'list', '--porcelain'],
        cwd: repoRoot,
        timeoutMs: 3000,
        readOnly: true,
      }),
      this.readConfigScope(repoRoot, '--local'),
    ]);

    const statusEntries = statusRes.ok
      ? statusRes.stdout
          .split(/\r?\n/)
          .filter((l) => l.length >= 4)
          .slice(0, 80)
          .map((l) => ({ code: l.slice(0, 2).trim() || 'M', filePath: l.slice(3).trim() }))
      : [];

    const branches = branchesRes.ok
      ? branchesRes.stdout.split(/\r?\n/).map((b) => b.trim()).filter(Boolean)
      : [];

    const recentCommits: GitCommitSummary[] = logRes.ok
      ? logRes.stdout
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line) => {
            const [hash = '', shortHash = '', author = '', date = '', sigCode = 'N', signer = '', subject = ''] =
              line.split('\x1f');
            return {
              hash,
              shortHash,
              author,
              date,
              subject,
              localSignatureStatus: mapGitSigCode(sigCode),
              signer,
            };
          })
      : [];

    const worktrees: Array<{ path: string; branch: string }> = [];
    if (wtRes.ok) {
      let curPath = '';
      for (const line of wtRes.stdout.split(/\r?\n/)) {
        if (line.startsWith('worktree ')) curPath = line.slice(9).trim();
        else if (line.startsWith('branch ') && curPath) {
          worktrees.push({ path: curPath, branch: line.slice(7).replace('refs/heads/', '') });
          curPath = '';
        }
      }
      if (curPath) worktrees.push({ path: curPath, branch: 'detached' });
    }

    return {
      isRepo: true,
      repoRoot,
      branch: branchRes.stdout.trim() || 'HEAD (detached)',
      statusEntries,
      branches,
      worktrees,
      recentCommits,
      diffStat: diffRes.ok ? diffRes.stdout.trim() : '',
      localConfig,
      globalConfig,
      verificationNote:
        'Signature statuses reflect local Git cryptographic verification (`%G?`) against your local keyring/allowed_signers — separate from GitHub/GitLab hosting badges.',
    };
  }

  /**
   * Creates an explicit ApprovalChallenge for repo-local signing configuration.
   * Never mutates global ~/.gitconfig silently and never re-signs historical commits.
   */
  public createLocalSigningConfigApproval(params: {
    repoRoot: string;
    format: 'openpgp' | 'ssh';
    signingKey: string;
    enableCommitSigning: boolean;
  }): { ok: true; challenge: ApprovalChallenge; commands: string[][] } | { ok: false; error: string } {
    const cleanKey = params.signingKey.trim();
    if (!cleanKey || cleanKey.startsWith('-') || /[\r\n\0]/.test(cleanKey)) {
      return { ok: false, error: 'Invalid signing key identifier or public key path.' };
    }
    const commands: string[][] = [
      ['config', '--local', '--', 'gpg.format', params.format],
      ['config', '--local', '--', 'user.signingkey', cleanKey],
      ['config', '--local', '--', 'commit.gpgsign', params.enableCommitSigning ? 'true' : 'false'],
    ];

    const challenge = this.policy.createApprovalChallenge({
      source: 'credential-op',
      action: 'git:local-signing-config',
      executable: 'git',
      args: commands.flatMap((c) => ['&&', ...c]).slice(1),
      cwd: path.resolve(params.repoRoot),
      expectedChanges: `Updates ONLY repository-local .git/config in ${params.repoRoot} (gpg.format=${params.format}, commit.gpgsign=${params.enableCommitSigning}). Existing commits are NOT rewritten or re-signed.`,
    });

    return { ok: true, challenge, commands };
  }

  public async applyApprovedLocalSigningConfig(params: {
    repoRoot: string;
    format: 'openpgp' | 'ssh';
    signingKey: string;
    enableCommitSigning: boolean;
    approvalToken: string;
  }): Promise<{ ok: boolean; error?: string }> {
    const cleanKey = params.signingKey.trim();
    if (!cleanKey || cleanKey.startsWith('-') || /[\r\n\0]/.test(cleanKey)) {
      return { ok: false, error: 'Invalid signing key identifier or public key path.' };
    }
    const repoRoot = path.resolve(params.repoRoot);
    const commands: string[][] = [
      ['config', '--local', '--', 'gpg.format', params.format],
      ['config', '--local', '--', 'user.signingkey', cleanKey],
      ['config', '--local', '--', 'commit.gpgsign', params.enableCommitSigning ? 'true' : 'false'],
    ];

    const auth = this.policy.authorizeRequest({
      id: `git_sign_auth_${Date.now()}`,
      source: 'credential-op',
      action: 'git:local-signing-config',
      executable: 'git',
      args: commands.flatMap((c) => ['&&', ...c]).slice(1),
      cwd: repoRoot,
      approvalToken: params.approvalToken,
    });
    if (!auth.ok) return { ok: false, error: auth.reason };

    for (const args of commands) {
      const res = await this.runner.run({
        id: `git_sign_${args[2]}`,
        source: 'credential-op',
        action: `git:${args[2]}`,
        executable: 'git',
        args,
        cwd: repoRoot,
        timeoutMs: 4000,
        readOnly: true,
      });
      if (!res.ok) return { ok: false, error: res.stderr || res.error || `Failed to set ${args[2]}` };
    }

    this.policy.recordAudit({
      source: 'credential-op',
      action: 'git:local-signing-config',
      executable: 'git',
      args: ['config', '--local', `gpg.format=${params.format}`, `commit.gpgsign=${params.enableCommitSigning}`],
      cwd: repoRoot,
      riskLevel: 'caution',
      approved: true,
      ok: true,
      exitCode: 0,
      elapsedMs: 1,
    });

    return { ok: true };
  }

  /**
   * Read-only unified diff inspection for the Multi-Agent AI Cockpit Review Drawer.
   * Strictly bounded to 120 KB and validates optional relative `filePath`.
   */
  public async getUnifiedDiff(
    cwd: string,
    filePath?: string
  ): Promise<{
    ok: boolean;
    repoRoot: string | null;
    diffText: string;
    truncated: boolean;
    files: Array<{ code: string; filePath: string }>;
  }> {
    const resolved = path.resolve(cwd);
    const rootRes = await this.runner.run({
      id: `git_diff_root_${Date.now()}`,
      source: 'app-generated',
      action: 'git-rev-parse',
      executable: 'git',
      args: ['rev-parse', '--show-toplevel'],
      cwd: resolved,
      timeoutMs: 3000,
      readOnly: true,
    });
    if (!rootRes.ok) {
      return { ok: false, repoRoot: null, diffText: '', truncated: false, files: [] };
    }
    const repoRoot = rootRes.stdout.trim();

    let cleanFile: string | undefined;
    if (filePath && filePath.trim()) {
      const f = filePath.trim();
      if (f.startsWith('-') || f.includes('..') || /[\r\n\0]/.test(f)) {
        return { ok: false, repoRoot, diffText: 'Invalid file path.', truncated: false, files: [] };
      }
      cleanFile = f;
    }

    const [statusRes, diffRes] = await Promise.all([
      this.runner.run({
        id: 'git_diff_status',
        source: 'app-generated',
        action: 'git-status',
        executable: 'git',
        args: ['status', '--porcelain'],
        cwd: repoRoot,
        timeoutMs: 3000,
        readOnly: true,
      }),
      this.runner.run({
        id: 'git_diff_full',
        source: 'app-generated',
        action: 'git-diff',
        executable: 'git',
        args: cleanFile ? ['diff', '--no-color', '--', cleanFile] : ['diff', '--no-color'],
        cwd: repoRoot,
        timeoutMs: 5000,
        readOnly: true,
      }),
    ]);

    const files = statusRes.ok
      ? statusRes.stdout
          .split(/\r?\n/)
          .filter((l) => l.length >= 4)
          .slice(0, 80)
          .map((l) => ({ code: l.slice(0, 2).trim() || 'M', filePath: l.slice(3).trim() }))
      : [];

    const maxChars = 120 * 1024;
    const rawDiff = diffRes.ok ? diffRes.stdout : '';
    const truncated = rawDiff.length > maxChars;
    return {
      ok: true,
      repoRoot,
      diffText: truncated ? rawDiff.slice(0, maxChars) : rawDiff,
      truncated,
      files,
    };
  }
}
