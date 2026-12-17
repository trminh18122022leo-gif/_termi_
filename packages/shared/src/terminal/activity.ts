import { redactSensitiveBufferLines } from '../security/secret-redactor.js';

export type CommandActivityKind =
  | 'download'
  | 'install'
  | 'build'
  | 'test'
  | 'git'
  | 'running';

export interface CommandActivityClassification {
  kind: CommandActivityKind;
  preview: string;
}

const DOWNLOAD_RE =
  /^(?:curl|wget|iwr|invoke-webrequest|invoke-restmethod|aria2c|bitsadmin|yt-dlp|scp|rsync|sftp)\b|\b(?:winget\s+(?:download|install|upgrade)|scoop\s+(?:install|update)|choco\s+(?:install|upgrade)|git\s+(?:clone|fetch|pull)|docker\s+pull|gh\s+release\s+download|az\s+storage\s+blob\s+download|aws\s+s3\s+(?:cp|sync))\b/i;

const INSTALL_RE =
  /\b(?:(?:corepack\s+)?pnpm\s+(?:i|install|add|up|update|dlx)|npm\s+(?:i|install|ci|update)|yarn\s+(?:add|install)|pip3?\s+install|uv\s+(?:pip|sync|add|tool\s+install)|cargo\s+(?:install|add|fetch)|dotnet\s+(?:add|restore)|brew\s+(?:install|upgrade)|apt(?:-get)?\s+install|dnf\s+install|pacman\s+-S|mise\s+install)\b/i;

const BUILD_RE =
  /\b(?:(?:corepack\s+)?pnpm\s+(?:run\s+)?(?:build|package|compile)|npm\s+run\s+(?:build|package)|vite\s+build|tsc\b|esbuild\b|webpack\b|cargo\s+build|dotnet\s+(?:build|publish)|cmake\b|make\b|msbuild\b|gradle\b|mvn\b|go\s+build|docker\s+build|electron-builder)\b/i;

const TEST_RE =
  /\b(?:vitest\b|playwright\b|jest\b|pytest\b|cargo\s+test|dotnet\s+test|go\s+test|(?:corepack\s+)?pnpm\s+(?:run\s+)?test|npm\s+(?:run\s+)?test)\b/i;

const GIT_RE = /^git\s+(?:push|rebase|merge|commit|checkout|switch|status|diff|log|submodule)\b/i;

/**
 * Classifies a real shell command line into a semantic UI activity category
 * and produces a secret-redacted, bounded display preview. Never fabricates metrics.
 */
export function classifyCommandActivity(commandLine?: string): CommandActivityClassification {
  const raw = (commandLine ?? '').trim();
  if (!raw) {
    return { kind: 'running', preview: '' };
  }

  const redacted = redactSensitiveBufferLines([raw], 1).lines[0] ?? '';
  const singleLine = redacted.replace(/\s+/g, ' ').trim();
  const preview = singleLine.length > 44 ? `${singleLine.slice(0, 41)}...` : singleLine;

  if (DOWNLOAD_RE.test(singleLine)) return { kind: 'download', preview };
  if (INSTALL_RE.test(singleLine)) return { kind: 'install', preview };
  if (BUILD_RE.test(singleLine)) return { kind: 'build', preview };
  if (TEST_RE.test(singleLine)) return { kind: 'test', preview };
  if (GIT_RE.test(singleLine)) return { kind: 'git', preview };
  return { kind: 'running', preview };
}

export function formatActivityDuration(ms: number): string {
  const safeMs = Math.max(0, Math.round(ms));
  if (safeMs < 1000) return `${safeMs}ms`;
  const totalSec = safeMs / 1000;
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
