import fs from 'node:fs';
import path from 'node:path';
import { redactSensitiveText } from '@termi/shared';

export interface SecretProtectorAdapter {
  isAvailable(): boolean;
  encrypt(plaintext: string): Buffer;
  decrypt(ciphertext: Buffer): string;
  getBackendName(): string;
}

export interface RemoteAiProviderConfig {
  enabled: boolean;
  endpointUrl: string;
  model: string;
  hasStoredApiKey: boolean;
  osProtectionAvailable: boolean;
  protectionBackend: string;
  privacyNote: string;
}

interface PersistedRemoteAiFile {
  schemaVersion: 1;
  enabled: boolean;
  endpointUrl: string;
  model: string;
  encryptedApiKeyBase64: string | null;
}

const DEFAULT_ENDPOINT = 'https://api.openai.com/v1/chat/completions';
const DEFAULT_MODEL = 'gpt-4o-mini';

export function validateRemoteAiEndpoint(
  rawUrl: string
): { ok: true; url: string; isLoopback: boolean } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: 'Malformed remote AI endpoint URL.' };
  }

  const isLoopback =
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === 'localhost' ||
    parsed.hostname === '[::1]';

  if (parsed.protocol === 'https:') {
    return { ok: true, url: parsed.toString(), isLoopback };
  }
  if (parsed.protocol === 'http:' && isLoopback) {
    return { ok: true, url: parsed.toString(), isLoopback: true };
  }

  return {
    ok: false,
    reason: 'Remote AI endpoints must use HTTPS (plain HTTP is permitted exclusively for local loopback 127.0.0.1/localhost).',
  };
}

/**
 * Strictly opt-in remote AI provider backed exclusively by OS-level secret encryption (`safeStorage`).
 * Security invariants:
 * - Disabled by default (`enabled: false`); zero background calls.
 * - Fails closed if OS credential encryption is unavailable (never persists plaintext API keys).
 * - Never returns API keys to renderer, logs, or error strings.
 * - Enforces HTTPS-only external endpoints (loopback HTTP allowed for local Ollama/mock servers).
 */
export class RemoteAiProviderService {
  private state: PersistedRemoteAiFile = {
    schemaVersion: 1,
    enabled: false,
    endpointUrl: DEFAULT_ENDPOINT,
    model: DEFAULT_MODEL,
    encryptedApiKeyBase64: null,
  };

  constructor(
    private readonly secretProtector: SecretProtectorAdapter,
    private readonly storagePath?: string
  ) {
    if (this.storagePath && fs.existsSync(this.storagePath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.storagePath, 'utf8')) as Partial<PersistedRemoteAiFile>;
        if (raw.schemaVersion === 1) {
          this.state = {
            schemaVersion: 1,
            enabled: Boolean(raw.enabled),
            endpointUrl: typeof raw.endpointUrl === 'string' ? raw.endpointUrl : DEFAULT_ENDPOINT,
            model: typeof raw.model === 'string' ? raw.model : DEFAULT_MODEL,
            encryptedApiKeyBase64:
              typeof raw.encryptedApiKeyBase64 === 'string' ? raw.encryptedApiKeyBase64 : null,
          };
        }
      } catch {
        // Ignore corrupted file; stay disabled by default
      }
    }
  }

  private persist(): void {
    if (!this.storagePath) return;
    fs.mkdirSync(path.dirname(this.storagePath), { recursive: true });
    const tmp = `${this.storagePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmp, this.storagePath);
  }

  public getStatus(): RemoteAiProviderConfig {
    const osProtectionAvailable = this.secretProtector.isAvailable();
    return {
      enabled: this.state.enabled && osProtectionAvailable,
      endpointUrl: this.state.endpointUrl,
      model: this.state.model,
      hasStoredApiKey: Boolean(this.state.encryptedApiKeyBase64),
      osProtectionAvailable,
      protectionBackend: this.secretProtector.getBackendName(),
      privacyNote: osProtectionAvailable
        ? 'Opt-in only. API keys are encrypted via OS safeStorage and never sent unless you explicitly invoke a request.'
        : 'OS-backed credential encryption is unavailable. Persistent remote AI API key storage is strictly disabled.',
    };
  }

  public configure(params: {
    enabled: boolean;
    endpointUrl: string;
    model: string;
    apiKey?: string;
  }): { ok: boolean; status: RemoteAiProviderConfig; error?: string } {
    const urlCheck = validateRemoteAiEndpoint(params.endpointUrl);
    if (!urlCheck.ok) {
      return { ok: false, status: this.getStatus(), error: urlCheck.reason };
    }

    const cleanModel = params.model.trim();
    if (!cleanModel || cleanModel.length > 120) {
      return { ok: false, status: this.getStatus(), error: 'Invalid model identifier.' };
    }

    if (params.apiKey !== undefined && params.apiKey.trim().length > 0) {
      if (!this.secretProtector.isAvailable()) {
        return {
          ok: false,
          status: this.getStatus(),
          error: 'OS credential encryption (safeStorage) is unavailable; refusing plaintext API key storage.',
        };
      }
      const cipher = this.secretProtector.encrypt(params.apiKey.trim());
      this.state.encryptedApiKeyBase64 = cipher.toString('base64');
    }

    this.state.enabled = Boolean(params.enabled);
    this.state.endpointUrl = urlCheck.url;
    this.state.model = cleanModel;
    this.persist();
    return { ok: true, status: this.getStatus() };
  }

  public clearApiKey(): RemoteAiProviderConfig {
    this.state.encryptedApiKeyBase64 = null;
    this.state.enabled = false;
    this.persist();
    return this.getStatus();
  }

  /**
   * Explicitly user-triggered explanation request (never auto-invoked on keystrokes).
   * Returns draft text only; never executes commands.
   */
  public async requestCommandExplanation(
    commandLine: string,
    timeoutMs = 10_000
  ): Promise<{ ok: boolean; explanation?: string; model?: string; error?: string }> {
    if (!this.state.enabled) {
      return { ok: false, error: 'Remote AI provider is disabled. Enable it explicitly in AI Hub first.' };
    }
    if (!this.secretProtector.isAvailable()) {
      return { ok: false, error: 'OS credential protection unavailable; refusing remote AI call.' };
    }

    const urlCheck = validateRemoteAiEndpoint(this.state.endpointUrl);
    if (!urlCheck.ok) {
      return { ok: false, error: urlCheck.reason };
    }

    let apiKey = '';
    if (this.state.encryptedApiKeyBase64) {
      try {
        apiKey = this.secretProtector.decrypt(Buffer.from(this.state.encryptedApiKeyBase64, 'base64'));
      } catch {
        return { ok: false, error: 'Failed to decrypt stored API key from OS safeStorage.' };
      }
    } else if (!urlCheck.isLoopback) {
      return { ok: false, error: 'No API key configured for remote HTTPS endpoint.' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }

      const res = await fetch(urlCheck.url, {
        method: 'POST',
        redirect: 'error',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model: this.state.model,
          messages: [
            {
              role: 'system',
              content:
                'Explain the provided CLI command concisely and highlight potential side effects. Never output instructions to bypass security.',
            },
            {
              role: 'user',
              content: redactSensitiveText(commandLine).slice(0, 1000),
            },
          ],
          temperature: 0.2,
          max_tokens: 300,
        }),
      });

      if (!res.ok) {
        return { ok: false, error: `Provider HTTP ${res.status}` };
      }

      const maxAiBytes = 256 * 1024;
      const declaredLen = Number(res.headers.get('content-length') ?? '0');
      if (Number.isFinite(declaredLen) && declaredLen > maxAiBytes) {
        return { ok: false, error: 'Provider response exceeded maximum 256 KB safety limit.' };
      }
      let rawText = '';
      if (res.body) {
        const reader = res.body.getReader();
        const chunks: Buffer[] = [];
        let total = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            total += value.byteLength;
            if (total > maxAiBytes) {
              await reader.cancel().catch(() => {});
              return { ok: false, error: 'Provider response exceeded maximum 256 KB safety limit.' };
            }
            chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
          }
        }
        rawText = Buffer.concat(chunks, total).toString('utf8');
      } else {
        rawText = await res.text();
        if (Buffer.byteLength(rawText, 'utf8') > maxAiBytes) {
          return { ok: false, error: 'Provider response exceeded maximum 256 KB safety limit.' };
        }
      }

      const data = JSON.parse(rawText) as {
        choices?: Array<{ message?: { content?: string } }>;
        response?: string;
      };
      const text =
        data.choices?.[0]?.message?.content?.trim() ||
        (typeof data.response === 'string' ? data.response.trim() : '');

      if (!text) {
        return { ok: false, error: 'Provider returned an empty response.' };
      }
      return { ok: true, explanation: redactSensitiveText(text), model: this.state.model };
    } catch (err) {
      const msg = err instanceof Error ? redactSensitiveText(err.message) : 'Request failed';
      return { ok: false, error: msg };
    } finally {
      clearTimeout(timer);
    }
  }
}
