import { z } from 'zod';

const SECRET_COMMAND_PATTERNS: RegExp[] = [
  /(?:--?password|--?passwd|--?passphrase|--?secret|--?token|--?api[-_]?key|--?auth[-_]?token)\b/i,
  /\b(?:AWS_SECRET_ACCESS_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY|GH_TOKEN|GITHUB_TOKEN|NPM_TOKEN|DATABASE_URL|PRIVATE_KEY)\s*=/i,
  /\bAuthorization\s*:\s*(?:Bearer|Basic|Token)\b/i,
  /\bgh[pousr]_[A-Za-z0-9_]{16,}\b/,
  /\bsk-[A-Za-z0-9_-]{16,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN (?:OPENSSH |RSA |EC |PGP )?PRIVATE KEY-----/,
  /\b(?:gpg|ssh-add|ssh-keygen|openssl|passwd|sudo\s+-S|Read-Host\s+.*-AsSecureString)\b/i,
];

const SENSITIVE_ENV_NAME_PATTERN =
  /(?:SECRET|TOKEN|PASS(?:WORD|PHRASE)?|API_?KEY|PRIVATE_?KEY|AUTH|COOKIE|CREDENTIAL|ACCESS_KEY|CERT|SIGNING|BEARER|SESSION_ID)/i;

/**
 * Returns true if a command line appears to contain or request secrets, credentials,
 * tokens, passphrases, or private key operations. Such lines are NEVER recorded in
 * history or offered as suggestions.
 */
export function isSensitiveCommandLine(commandLine: string): boolean {
  const trimmed = commandLine.trim();
  if (!trimmed) return false;
  return SECRET_COMMAND_PATTERNS.some((re) => re.test(trimmed));
}

/**
 * Filters environment variable names so secret-bearing variable names are never
 * suggested (and values are NEVER read or exposed under any circumstance).
 */
export function isSensitiveEnvVarName(name: string): boolean {
  return SENSITIVE_ENV_NAME_PATTERN.test(name);
}

/**
 * Strips any control characters or newlines from suggestion text so untrusted
 * filenames or metadata cannot inject terminal escape sequences or auto-execute.
 */
export function sanitizeSuggestionText(text: string): string {
  return text.replace(/[\x00-\x1F\x7F]/g, '').slice(0, 512);
}

export const DeclarativeFlagSpecSchema = z.object({
  names: z.array(z.string().min(1).max(64)).min(1),
  description: z.string().max(240),
  takesValue: z.boolean().optional(),
  valueHint: z.string().max(64).optional(),
  documentation: z.string().max(500).optional(),
});

export interface DeclarativeSubcommandSpec {
  name: string;
  aliases?: string[];
  description: string;
  documentation?: string;
  flags?: z.infer<typeof DeclarativeFlagSpecSchema>[];
  subcommands?: DeclarativeSubcommandSpec[];
  argGenerator?: 'git-branches' | 'git-remotes' | 'git-tags' | 'git-refs' | 'project-scripts' | 'paths';
}

export const DeclarativeSubcommandSpecSchema: z.ZodType<DeclarativeSubcommandSpec> = z.lazy(() =>
  z.object({
    name: z.string().min(1).max(64),
    aliases: z.array(z.string().min(1).max(32)).optional(),
    description: z.string().max(240),
    documentation: z.string().max(500).optional(),
    flags: z.array(DeclarativeFlagSpecSchema).optional(),
    subcommands: z.array(DeclarativeSubcommandSpecSchema).optional(),
    argGenerator: z
      .enum(['git-branches', 'git-remotes', 'git-tags', 'git-refs', 'project-scripts', 'paths'])
      .optional(),
  })
);

export const DeclarativeCliSpecSchema = z.object({
  command: z.string().min(1).max(64),
  aliases: z.array(z.string().min(1).max(32)).optional(),
  description: z.string().max(240),
  documentation: z.string().max(600).optional(),
  compatibleShells: z
    .array(z.enum(['pwsh', 'powershell', 'cmd', 'git-bash', 'wsl', 'zsh', 'bash', 'fish', 'sh', 'custom']))
    .optional(),
  flags: z.array(DeclarativeFlagSpecSchema).optional(),
  subcommands: z.array(DeclarativeSubcommandSpecSchema).optional(),
  argGenerator: z
    .enum(['git-branches', 'git-remotes', 'git-tags', 'git-refs', 'project-scripts', 'paths'])
    .optional(),
});

export type DeclarativeCliSpec = z.infer<typeof DeclarativeCliSpecSchema>;
