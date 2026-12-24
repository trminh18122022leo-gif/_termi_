import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BrowserWindow, nativeTheme, screen } from 'electron';
import type { BackdropMaterial, TermiTheme } from '@termi/shared';
import type { PlatformAdapter } from '@termi/platform';

export function resolveActiveTheme(
  themes: TermiTheme[],
  settings: {
    appearanceMode: 'system' | 'dark' | 'light';
    themeId: string;
    darkThemeId: string;
    lightThemeId: string;
  }
): TermiTheme {
  const targetId =
    settings.appearanceMode === 'system'
      ? nativeTheme.shouldUseDarkColors
        ? settings.darkThemeId
        : settings.lightThemeId
      : settings.themeId;

  return themes.find((t) => t.meta.id === targetId) ?? themes[0];
}

export function createMainWindow(options: {
  platform: PlatformAdapter;
  preloadPath: string;
  rendererUrl?: string;
  rendererHtmlPath: string;
  initialTheme: TermiTheme;
  performanceMode: boolean;
  backdropMaterial?: BackdropMaterial;
  isQuake?: boolean;
  quakeHeightPercent?: number;
  quakeAlwaysOnTop?: boolean;
  quakeMonitor?: 'active' | 'primary';
  windowName?: string;
  isElevated?: boolean;
}): BrowserWindow {
  const winBehavior = options.platform.getWindowBehavior();
  const isQuake = Boolean(options.isQuake);

  let width = 1280;
  let height = 820;
  let x: number | undefined;
  let y: number | undefined;

  if (isQuake) {
    const display =
      options.quakeMonitor === 'primary'
        ? screen.getPrimaryDisplay()
        : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const workArea = display.workArea;
    width = workArea.width;
    height = Math.max(260, Math.round((workArea.height * (options.quakeHeightPercent ?? 48)) / 100));
    x = workArea.x;
    y = workArea.y;
  }

  // Guardrail #3: never combine frame:false (isQuake) with acrylic/mica/tabbed on Windows 11
  const effectiveMaterial: BackdropMaterial =
    process.platform === 'win32' && !options.performanceMode && !isQuake
      ? (options.backdropMaterial ?? 'none')
      : 'none';

  const browserWindowOptions: Electron.BrowserWindowConstructorOptions = {
    width,
    height,
    ...(x !== undefined ? { x, y } : {}),
    minWidth: isQuake ? 480 : 760,
    minHeight: isQuake ? 220 : 480,
    show: false,
    title: options.isElevated
      ? `Administrator: Termi${options.windowName ? ` — ${options.windowName}` : ''}`
      : options.windowName
        ? `Termi — ${options.windowName}`
        : 'Termi',
    backgroundColor: effectiveMaterial !== 'none' ? '#00000000' : options.initialTheme.app.background,
    autoHideMenuBar: true,
    ...(isQuake
      ? {
          frame: false,
          skipTaskbar: true,
          alwaysOnTop: options.quakeAlwaysOnTop ?? true,
          resizable: true,
          movable: false,
        }
      : {}),
    ...(effectiveMaterial !== 'none' ? { backgroundMaterial: effectiveMaterial } : {}),
    webPreferences: {
      preload: options.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: false,
      devTools: Boolean(options.rendererUrl || process.env.TERMI_ENABLE_DEVTOOLS === '1'),
    },
  };

  if (!isQuake && winBehavior.useCustomTitleBarOverlay) {
    browserWindowOptions.titleBarStyle = 'hidden';
    browserWindowOptions.titleBarOverlay = {
      color: options.initialTheme.app.surface,
      symbolColor: options.initialTheme.app.textSecondary,
      height: winBehavior.titleBarHeightPx,
    };
  } else if (!isQuake && winBehavior.useMacTrafficLights) {
    browserWindowOptions.titleBarStyle = 'hiddenInset';
    browserWindowOptions.trafficLightPosition = { x: 14, y: 12 };
    if (winBehavior.supportsVibrancy && !options.performanceMode) {
      browserWindowOptions.vibrancy = 'under-window';
      browserWindowOptions.visualEffectState = 'active';
    }
  } else if (!isQuake) {
    // Linux compatible frame fallback
    browserWindowOptions.frame = true;
  }

  const win = new BrowserWindow(browserWindowOptions);

  // Strict navigation, webview, and permission lockdown
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
  win.webContents.on('will-navigate', (event, targetUrl) => {
    const allowedPrefix = options.rendererUrl
      ? options.rendererUrl
      : pathToFileURL(path.dirname(options.rendererHtmlPath)).href;
    if (!targetUrl.startsWith(allowedPrefix)) {
      event.preventDefault();
    }
  });

  // Deny unneeded browser device/sensor/external permissions from renderer
  win.webContents.session.setPermissionRequestHandler((_webContents, permission, callback) => {
    const allowedPermissions = new Set(['clipboard-sanitized-write', 'clipboard-read']);
    callback(allowedPermissions.has(permission));
  });
  win.webContents.session.setPermissionCheckHandler((_webContents, permission) => {
    return permission === 'clipboard-sanitized-write' || permission === 'clipboard-read';
  });

  // Restrictive Content Security Policy via response headers (works in dev & file://)
  const isDev = Boolean(options.rendererUrl);
  const cspDirectives = isDev
    ? [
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
      ].join('; ')
    : [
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

  win.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [cspDirectives],
        'X-Content-Type-Options': ['nosniff'],
      },
    });
  });

  if (options.rendererUrl) {
    void win.loadURL(options.rendererUrl);
  } else {
    void win.loadFile(options.rendererHtmlPath);
  }

  return win;
}

export function applyWindowThemeChrome(
  win: BrowserWindow,
  theme: TermiTheme,
  options?: { backdropMaterial?: BackdropMaterial; performanceMode?: boolean; isQuake?: boolean }
): void {
  if (win.isDestroyed()) return;
  const effectiveMaterial: BackdropMaterial =
    process.platform === 'win32' && !options?.performanceMode && !options?.isQuake
      ? (options?.backdropMaterial ?? 'none')
      : 'none';

  if (process.platform === 'win32' && typeof win.setBackgroundMaterial === 'function') {
    try {
      win.setBackgroundMaterial(effectiveMaterial);
    } catch {
      // Unsupported on older Windows builds; keep opaque fallback
    }
  }
  try {
    win.setBackgroundColor(effectiveMaterial !== 'none' ? '#00000000' : theme.app.background);
  } catch {
    // Ignore on platforms that disallow dynamic background change
  }
  if (!options?.isQuake && process.platform === 'win32' && typeof win.setTitleBarOverlay === 'function') {
    try {
      win.setTitleBarOverlay({
        color: theme.app.surface,
        symbolColor: theme.app.textSecondary,
        height: 40,
      });
    } catch {
      // Ignore if frameless overlay unsupported
    }
  }
}
