const SENSITIVE_LINE_PATTERNS: RegExp[] = [
  /-----BEGIN (?:OPENSSH |RSA |EC |DSA |PGP )?PRIVATE KEY-----/i,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{16,}\b/,
  /\bsk-[A-Za-z0-9_-]{16,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{30,}\b/,
  /\bAuthorization\s*:\s*(?:Bearer|Basic|Token)\s+\S+/i,
  /\b(?:AWS_SECRET_ACCESS_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY|GITHUB_TOKEN|GH_TOKEN|NPM_TOKEN|DATABASE_URL|PRIVATE_KEY|API_KEY|SECRET_KEY|PASSWORD|PASSWD|PASSPHRASE)\s*[:=]\s*\S+/i,
  /(?:--?password|--?passwd|--?passphrase|--?secret|--?token|--?api[-_]?key)\s*[=\s]\s*\S+/i,
];

const INLINE_SECRET_REPLACERS: Array<[RegExp, string]> = [
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{16,}\b/g, '[REDACTED_TOKEN]'],
  [/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED_KEY]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_AWS_KEY]'],
  [/\bAIza[0-9A-Za-z_-]{30,}\b/g, '[REDACTED_API_KEY]'],
  [/(\bAuthorization\s*:\s*(?:Bearer|Basic|Token)\s+)\S+/gi, '$1[REDACTED]'],
  [/(\b(?:PASSWORD|PASSWD|PASSPHRASE|SECRET|TOKEN|API_KEY|SECRET_KEY|PRIVATE_KEY|DATABASE_URL)\s*[:=]\s*)\S+/gi, '$1[REDACTED]'],
];

/**
 * Redacts credentials, tokens, API keys, and private key blocks from terminal buffer lines
 * before optional session scrollback persistence writes anything to disk.
 */
export function redactSensitiveBufferLines(
  lines: string[],
  maxLines = 200
): { lines: string[]; redactedCount: number } {
  const capped = lines.slice(-Math.max(1, Math.min(500, maxLines)));
  const out: string[] = [];
  let redactedCount = 0;
  let inPrivateKeyBlock = false;

  for (const rawLine of capped) {
    if (/-----BEGIN (?:OPENSSH |RSA |EC |DSA |PGP )?PRIVATE KEY-----/i.test(rawLine)) {
      inPrivateKeyBlock = true;
      redactedCount += 1;
      out.push('[REDACTED PRIVATE KEY BLOCK]');
      continue;
    }
    if (inPrivateKeyBlock) {
      if (/-----END (?:OPENSSH |RSA |EC |DSA |PGP )?PRIVATE KEY-----/i.test(rawLine)) {
        inPrivateKeyBlock = false;
      }
      redactedCount += 1;
      continue;
    }

    let line = rawLine.slice(0, 1024);
    let wasRedacted = false;
    for (const [re, replacement] of INLINE_SECRET_REPLACERS) {
      const next = line.replace(re, replacement);
      if (next !== line) {
        line = next;
        wasRedacted = true;
      }
    }
    if (!wasRedacted && SENSITIVE_LINE_PATTERNS.some((re) => re.test(line))) {
      line = '[REDACTED SENSITIVE LINE]';
      wasRedacted = true;
    }
    if (wasRedacted) redactedCount += 1;
    out.push(line);
  }

  return { lines: out, redactedCount };
}
