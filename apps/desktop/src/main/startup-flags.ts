import path from 'node:path';
import { pathToFileURL } from 'node:url';

export interface StartupRuntimeFlags {
  lowMemoryMode: boolean;
  wasmEngineMode: boolean;
  /**
   * Benchmark-only A/B override (`--termi-no-hidden-suspend` / `TERMI_NO_HIDDEN_SUSPEND=1`).
   * Strictly disabled in packaged production builds so zero hidden CLI overrides ship to users.
   */
  noHiddenSuspendMode: boolean;
  devServerUrl: string | undefined;
  enableDevTools: boolean;
  simulateElevated: boolean;
  updaterSmokeMode: string | undefined;
  updateFeedUrlOverride: string | undefined;
  allowLoopbackUpdateFeed: boolean;
}

const PRODUCTION_CSP_DIRECTIVES = [
  "default-src 'self'",
  // 'wasm-unsafe-eval' allows @xterm/addon-image's Sixel decoder & ghostty-web libghostty-vt WASM without enabling JS eval()
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob: data:",
  "font-src 'self' data:",
  // Strictly local/inline only (zero remote http/https/ws origins); 'data:' permits ghostty-web's embedded libghostty-vt WASM fetch
  "connect-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

const DEV_CSP_DIRECTIVES = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob: data:",
  "font-src 'self' data:",
  "connect-src 'self' data: ws://127.0.0.1:5173 http://127.0.0.1:5173",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

/**
 * Validates that a dev server URL is strictly a plain loopback `http:` origin
 * (`127.0.0.1` or `localhost`). Rejects remote hosts, `https:`, `file:`, `javascript:`, etc.
 */
export function sanitizeLoopbackDevServerUrl(rawUrl: string | undefined): string | undefined {
  if (typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:') return undefined;
    const host = parsed.hostname.toLowerCase();
    if (host !== '127.0.0.1' && host !== 'localhost') return undefined;
    return trimmed;
  } catch {
    return undefined;
  }
}

export function resolveStartupRuntimeFlags(input: {
  isPackaged: boolean;
  argv: string[];
  env: Record<string, string | undefined>;
}): StartupRuntimeFlags {
  const { isPackaged, argv, env } = input;
  if (isPackaged) {
    // Hard lockdown: zero dev/test/benchmark CLI flags or env hooks are honored in packaged builds.
    return {
      lowMemoryMode: false,
      wasmEngineMode: false,
      noHiddenSuspendMode: false,
      devServerUrl: undefined,
      enableDevTools: false,
      simulateElevated: false,
      updaterSmokeMode: undefined,
      updateFeedUrlOverride: undefined,
      allowLoopbackUpdateFeed: false,
    };
  }

  const devServerUrl = sanitizeLoopbackDevServerUrl(env.TERMI_DEV_SERVER_URL);
  const updaterSmokeRaw = env.TERMI_UPDATER_SMOKE?.trim() || undefined;
  const hasIsolatedUserData = Boolean(env.TERMI_USER_DATA_DIR);

  return {
    lowMemoryMode: argv.includes('--termi-low-memory') || env.TERMI_LOW_MEMORY === '1',
    wasmEngineMode: argv.includes('--termi-wasm-engine') || env.TERMI_WASM_ENGINE === '1',
    noHiddenSuspendMode:
      argv.includes('--termi-no-hidden-suspend') || env.TERMI_NO_HIDDEN_SUSPEND === '1',
    devServerUrl,
    enableDevTools: Boolean(devServerUrl) || env.TERMI_ENABLE_DEVTOOLS === '1',
    simulateElevated: env.TERMI_SIMULATE_ELEVATED === '1',
    updaterSmokeMode: hasIsolatedUserData ? updaterSmokeRaw : undefined,
    updateFeedUrlOverride: env.TERMI_UPDATE_FEED_URL?.trim() || undefined,
    allowLoopbackUpdateFeed: Boolean(updaterSmokeRaw && hasIsolatedUserData),
  };
}

export interface WindowSecurityPolicy {
  effectiveRendererUrl: string | undefined;
  isDev: boolean;
  devTools: boolean;
  allowedNavigationPrefix: string;
  cspDirectives: string;
}

export function resolveWindowSecurityPolicy(input: {
  isPackaged: boolean;
  rendererUrl?: string;
  rendererHtmlPath: string;
  enableDevTools?: boolean;
}): WindowSecurityPolicy {
  const fileOriginPrefix = pathToFileURL(path.dirname(input.rendererHtmlPath)).href;
  if (input.isPackaged) {
    return {
      effectiveRendererUrl: undefined,
      isDev: false,
      devTools: false,
      allowedNavigationPrefix: fileOriginPrefix,
      cspDirectives: PRODUCTION_CSP_DIRECTIVES,
    };
  }

  const effectiveRendererUrl = sanitizeLoopbackDevServerUrl(input.rendererUrl);
  const isDev = Boolean(effectiveRendererUrl);
  return {
    effectiveRendererUrl,
    isDev,
    devTools: Boolean(effectiveRendererUrl || input.enableDevTools),
    allowedNavigationPrefix: effectiveRendererUrl ?? fileOriginPrefix,
    cspDirectives: isDev ? DEV_CSP_DIRECTIVES : PRODUCTION_CSP_DIRECTIVES,
  };
}

export function isAuthorizedIpcOrigin(input: {
  isPackaged: boolean;
  devServerUrl?: string;
  expectedFileOriginPrefix: string;
  frameUrl: string;
}): boolean {
  if (!input.frameUrl) return false;
  if (input.isPackaged) {
    return input.frameUrl.startsWith(input.expectedFileOriginPrefix);
  }
  if (input.devServerUrl) {
    const safeDev = sanitizeLoopbackDevServerUrl(input.devServerUrl);
    return Boolean(safeDev && input.frameUrl.startsWith(safeDev));
  }
  return input.frameUrl.startsWith(input.expectedFileOriginPrefix);
}
