import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BrowserWindow, nativeTheme } from 'electron';
import type { TermiTheme } from '@termi/shared';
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
}): BrowserWindow {
  const winBehavior = options.platform.getWindowBehavior();

  const browserWindowOptions: Electron.BrowserWindowConstructorOptions = {
    width: 1280,
    height: 820,
    minWidth: 760,
    minHeight: 480,
    show: false,
    title: 'Termi',
    backgroundColor: options.initialTheme.app.background,
    autoHideMenuBar: true,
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

  if (winBehavior.useCustomTitleBarOverlay) {
    browserWindowOptions.titleBarStyle = 'hidden';
    browserWindowOptions.titleBarOverlay = {
      color: options.initialTheme.app.surface,
      symbolColor: options.initialTheme.app.textSecondary,
      height: winBehavior.titleBarHeightPx,
    };
  } else if (winBehavior.useMacTrafficLights) {
    browserWindowOptions.titleBarStyle = 'hiddenInset';
    browserWindowOptions.trafficLightPosition = { x: 14, y: 12 };
    if (winBehavior.supportsVibrancy && !options.performanceMode) {
      browserWindowOptions.vibrancy = 'under-window';
      browserWindowOptions.visualEffectState = 'active';
    }
  } else {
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
    const allowedPermissions = new Set(['clipboard-sanitized-write']);
    callback(allowedPermissions.has(permission));
  });
  win.webContents.session.setPermissionCheckHandler((_webContents, permission) => {
    return permission === 'clipboard-sanitized-write';
  });

  // Restrictive Content Security Policy via response headers (works in dev & file://)
  const isDev = Boolean(options.rendererUrl);
  const cspDirectives = isDev
    ? [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        "font-src 'self' data:",
        "connect-src 'self' ws://127.0.0.1:5173 http://127.0.0.1:5173",
        "object-src 'none'",
        "base-uri 'self'",
        "frame-ancestors 'none'",
      ].join('; ')
    : [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        "font-src 'self' data:",
        "connect-src 'none'",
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

export function applyWindowThemeChrome(win: BrowserWindow, theme: TermiTheme): void {
  if (win.isDestroyed()) return;
  try {
    win.setBackgroundColor(theme.app.background);
  } catch {
    // Ignore on platforms that disallow dynamic background change
  }
  if (process.platform === 'win32' && typeof win.setTitleBarOverlay === 'function') {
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
