import type { AppLocale } from '@termi/shared';
import { useTermiStore } from '../store/useTermiStore.js';

export interface UiMessages {
  nav: {
    workspace: string;
    terminal: string;
    commands: string;
    workflows: string;
    devtools: string;
    aiHub: string;
    sessions: string;
    shellProfiles: string;
    oscReady: string;
    nativePty: string;
  };
  badges: {
    admin: string;
    readOnly: string;
    broadcast: string;
    markMode: string;
    quake: string;
    zoomed: string;
  };
  titlebar: {
    toggleSidebar: string;
    newTab: string;
    newWindow: string;
    quakeMode: string;
    openAsAdmin: string;
    selectShellProfile: string;
    installedShells: string;
    defaultBadge: string;
    splitVertical: string;
    splitHorizontal: string;
    commandsBtn: string;
    focusMode: string;
    settings: string;
    closeTab: string;
    exited: string;
    renameTab: string;
    tabColor: string;
    clearTabColor: string;
    duplicateTab: string;
    moveTabNewWindow: string;
    moveTabToWindow: string;
    closeOtherTabs: string;
    closeTabsRight: string;
  };
  contextMenu: {
    copy: string;
    paste: string;
    search: string;
    splitRight: string;
    splitDown: string;
    paneZoom: string;
    duplicatePane: string;
    swapPane: string;
    movePaneNewTab: string;
    readOnly: string;
    broadcastInput: string;
    markMode: string;
    copyLastOutput: string;
    exportBuffer: string;
    clearBuffer: string;
    openInExplorer: string;
  };
  modals: {
    multiLinePasteTitle: string;
    multiLinePasteDesc: string;
    pasteAnyway: string;
    cancel: string;
    osc52ReadTitle: string;
    osc52ReadDesc: string;
    deny: string;
    allowOnce: string;
    tabSwitcherTitle: string;
    tabSwitcherPlaceholder: string;
    settingsJsonTitle: string;
    settingsJsonDesc: string;
    formatJson: string;
    saveJson: string;
    savedJson: string;
  };
  statusbar: {
    noSession: string;
    idle: string;
    secretSafe: string;
    alternateScreen: string;
    intellisenseOff: string;
    nativePty: string;
    changeTheme: string;
  };
  activity: {
    download: string;
    install: string;
    build: string;
    test: string;
    git: string;
    running: string;
    paused: string;
    completed: string;
    failed: string;
  };
  settings: {
    title: string;
    close: string;
    tabAppearance: string;
    tabTerminal: string;
    tabProfiles: string;
    tabKeybindings: string;
    tabIntellisense: string;
    tabSecurity: string;
    tabDiagnostics: string;
    languageSection: string;
    languageLabel: string;
    languageDesc: string;
    themesTitle: string;
    followSystem: string;
    followSystemDesc: string;
    customStudioTitle: string;
    customStudioDesc: string;
    generateApply: string;
    autoThemeWallpaper: string;
    cvdSimulator: string;
    adaptiveAmbientTitle: string;
    scheduledSwitch: string;
    scheduledSwitchDesc: string;
    uiDensity: string;
    tabLayout: string;
    tabLayoutDesc: string;
    motionLevel: string;
    zenMode: string;
    zenModeDesc: string;
    contextTinting: string;
    contextTintingDesc: string;
    unfocusedDim: string;
    tier3Title: string;
    cursorTrail: string;
    cursorTrailDesc: string;
    ambientBackdrop: string;
    ambientBackdropDesc: string;
    contrastScrim: string;
    pauseOnBattery: string;
    pauseWhenUnfocused: string;
    modesTitle: string;
    backdropMaterial: string;
    backdropMaterialDesc: string;
    retroEffect: string;
    retroEffectDesc: string;
    cleanMode: string;
    cleanModeDesc: string;
    focusMode: string;
    focusModeDesc: string;
    reducedMotion: string;
    reducedMotionDesc: string;
    performanceMode: string;
    performanceModeDesc: string;
    surfaceOpacity: string;
    surfaceOpacityDesc: string;
    importExportTitle: string;
    validateImport: string;
    exportTermiJson: string;
    copiedTermiJson: string;
    exportWtJson: string;
    copiedWtJson: string;
    resetPrefs: string;
    typographyTitle: string;
    fontFamily: string;
    fontFamilyDesc: string;
    fontWeightLigatures: string;
    fontWeightLigaturesDesc: string;
    lineHeight: string;
    cursorStyle: string;
    cursorBlink: string;
    cursorBlinkDesc: string;
    renderingEngine: string;
    renderingEngineDesc: string;
    rendererAuto: string;
    rendererWebgl: string;
    rendererWasm: string;
    rendererDom: string;
    scrollbackBuffer: string;
    scrollbackBufferDesc: string;
    linesUnit: string;
    lowMemoryTag: string;
    defaultTag: string;
    copyOnSelect: string;
    copyOnSelectDesc: string;
    preWarmTray: string;
    preWarmTrayDesc: string;
    sixelImages: string;
    sixelImagesDesc: string;
    deepPsReadLine: string;
    deepPsReadLineDesc: string;
    dynamicSpecsTitle: string;
    dynamicSpecsDesc: string;
    indexLocalClis: string;
    communitySpecSyncTitle: string;
    communitySpecSyncDesc: string;
    syncSpecBundle: string;
    defaultProfileTitle: string;
    defaultShellProfile: string;
    defaultShellDesc: string;
    defaultWorkingDir: string;
    restoreLayout: string;
    restoreLayoutDesc: string;
    startupBehavior: string;
    rightClickAction: string;
    rightClickActionDesc: string;
    rightClickContextMenu: string;
    rightClickQuickPaste: string;
    warnMultiLinePaste: string;
    warnMultiLinePasteDesc: string;
    bellStyle: string;
    bellStyleDesc: string;
    bellVisual: string;
    bellAudible: string;
    bellNone: string;
    quakeTitle: string;
    windowsShellTitle: string;
    explorerContextMenu: string;
    explorerContextMenuDesc: string;
    cliPathShim: string;
    cliPathShimDesc: string;
    openWinDefaultTerminal: string;
    openSettingsJson: string;
    securityPostureTitle: string;
    securityShieldTitle: string;
    osc52ReadPolicy: string;
    osc52ReadPolicyDesc: string;
    osc52WritePolicy: string;
    osc52WritePolicyDesc: string;
    blockDangerousQueries: string;
    blockDangerousQueriesDesc: string;
    kittyKeyboard: string;
    kittyKeyboardDesc: string;
    globalSearchPlaceholder: string;
    updateIntegrityTitle: string;
    defaultTerminalPolicyTitle: string;
    shortcutsTitle: string;
    telemetryTitle: string;
    refresh: string;
  };
  palette: {
    title: string;
    placeholder: string;
    noMatches: string;
  };
}

export const UI_MESSAGES: Record<AppLocale, UiMessages> = {
  en: {
    nav: {
      workspace: 'Workspace',
      terminal: 'Terminal',
      commands: 'Commands',
      workflows: 'Workflows',
      devtools: 'Developer Tools',
      aiHub: 'AI Hub',
      sessions: 'Sessions',
      shellProfiles: 'Shell Profiles',
      oscReady: 'OSC ready',
      nativePty: 'Native PTY',
    },
    badges: {
      admin: 'ADMIN',
      readOnly: 'READ-ONLY',
      broadcast: 'BROADCAST',
      markMode: 'MARK MODE',
      quake: 'QUAKE',
      zoomed: 'ZOOMED',
    },
    titlebar: {
      toggleSidebar: 'Toggle Sidebar',
      newTab: 'New Tab',
      newWindow: 'New Window',
      quakeMode: 'Toggle Quake Window',
      openAsAdmin: 'Open as Administrator',
      selectShellProfile: 'Select Shell Profile',
      installedShells: 'Installed Shells',
      defaultBadge: 'default',
      splitVertical: 'Split Right (Vertical)',
      splitHorizontal: 'Split Down (Horizontal)',
      commandsBtn: 'Commands',
      focusMode: 'Focus Mode',
      settings: 'Settings',
      closeTab: 'Close Tab',
      exited: 'exited',
      renameTab: 'Rename Tab',
      tabColor: 'Tab Color',
      clearTabColor: 'Clear Color',
      duplicateTab: 'Duplicate Tab',
      moveTabNewWindow: 'Move Tab to New Window',
      moveTabToWindow: 'Move Tab to',
      closeOtherTabs: 'Close Other Tabs',
      closeTabsRight: 'Close Tabs to the Right',
    },
    contextMenu: {
      copy: 'Copy',
      paste: 'Paste',
      search: 'Find in Terminal',
      splitRight: 'Split Right',
      splitDown: 'Split Down',
      paneZoom: 'Toggle Pane Zoom',
      duplicatePane: 'Duplicate Pane',
      swapPane: 'Swap Pane with Neighbor',
      movePaneNewTab: 'Move Pane to New Tab',
      readOnly: 'Read-Only Mode',
      broadcastInput: 'Broadcast Input to Tab',
      markMode: 'Mark Mode (Keyboard Select)',
      copyLastOutput: 'Copy Last Command Output',
      exportBuffer: 'Export Buffer to File...',
      clearBuffer: 'Clear Buffer',
      openInExplorer: 'Open Current Folder in Explorer',
    },
    modals: {
      multiLinePasteTitle: 'Multi-Line Paste Warning',
      multiLinePasteDesc:
        'Clipboard text contains multiple lines and may immediately execute commands in your shell. Review before pasting:',
      pasteAnyway: 'Paste Anyway',
      cancel: 'Cancel',
      osc52ReadTitle: 'Clipboard Read Request (OSC 52)',
      osc52ReadDesc:
        'A terminal program is asking to read your system clipboard via OSC 52. Deny unless you explicitly trust the active command.',
      deny: 'Deny',
      allowOnce: 'Allow Once',
      tabSwitcherTitle: 'Switch Tab',
      tabSwitcherPlaceholder: 'Filter open tabs by title or directory...',
      settingsJsonTitle: 'Settings JSON Editor',
      settingsJsonDesc:
        'Direct Zod v4-validated editing of Termi settings.json with atomic disk writes.',
      formatJson: 'Format JSON',
      saveJson: 'Validate & Save',
      savedJson: 'Settings saved and synchronized across all windows.',
    },
    statusbar: {
      noSession: 'No session',
      idle: 'Idle',
      secretSafe: 'Secret Input Safe',
      alternateScreen: 'Alternate Screen',
      intellisenseOff: 'IntelliSense Off',
      nativePty: 'Native PTY',
      changeTheme: 'Change Theme',
    },
    activity: {
      download: 'Downloading',
      install: 'Installing',
      build: 'Building',
      test: 'Testing',
      git: 'Syncing Git',
      running: 'Running',
      paused: 'Paused',
      completed: 'Done',
      failed: 'Exit',
    },
    settings: {
      title: 'Preferences',
      close: 'Close Settings',
      tabAppearance: 'Appearance & Themes',
      tabTerminal: 'Terminal & Profiles',
      tabProfiles: 'Profile Overrides',
      tabKeybindings: 'Keyboard Shortcuts',
      tabIntellisense: 'IntelliSense',
      tabSecurity: 'Shell & Security',
      tabDiagnostics: 'Diagnostics',
      languageSection: 'Language & Localization',
      languageLabel: 'Interface Language',
      languageDesc:
        'Applies to UI chrome only. Raw terminal output, shell commands, package IDs, and fingerprints are never translated.',
      themesTitle: 'Themes (Live Preview · Zero PTY Reset)',
      followSystem: 'Follow System Appearance',
      followSystemDesc:
        'Automatically switch between your chosen dark and light themes with OS settings.',
      customStudioTitle: 'Appearance & OKLCH Palette Studio',
      customStudioDesc:
        'Generate perceptually uniform OKLCH palettes with live WCAG 2.2 AA, APCA Lc, and CVD contrast auditing.',
      generateApply: 'Generate OKLCH & Apply',
      autoThemeWallpaper: 'From Wallpaper',
      cvdSimulator: 'CVD Simulator Preview',
      adaptiveAmbientTitle: 'Tier 2 — Context-Reactive Ambient & Layout',
      scheduledSwitch: 'Scheduled Dark/Light Auto-Switch',
      scheduledSwitchDesc: 'Switch between preferred Light and Dark themes by local hour (0–23).',
      uiDensity: 'UI Density',
      tabLayout: 'Tab Layout',
      tabLayoutDesc: 'Switch between classic horizontal tabs and collapsible vertical sidebar tabs.',
      motionLevel: 'Motion Level',
      zenMode: 'Zen / Minimal Mode',
      zenModeDesc: 'Hide chrome bars for distraction-free terminal work.',
      contextTinting: 'Context & Safety Tinting',
      contextTintingDesc: 'Subtle top accent & CVD-safe [PROD]/[ADMIN]/[STAGING]/[WSL] badges.',
      unfocusedDim: 'Unfocused Pane Dimming',
      tier3Title: 'Tier 3 — Opt-In Controlled Motion & Ambient Backdrop',
      cursorTrail: 'Smooth Cursor Trail',
      cursorTrailDesc: 'Event-driven overlay that rests at 0% GPU while the cursor is idle.',
      ambientBackdrop: 'Local Ambient Backdrop (Image / Muted Video)',
      ambientBackdropDesc: 'Local PNG/JPG/WEBP/GIF (<=8 MB) or MP4/WebM (<=12 MB). Zero external URLs.',
      contrastScrim: 'Mandatory Contrast Scrim',
      pauseOnBattery: 'Pause Tier 3 Effects on Battery',
      pauseWhenUnfocused: 'Pause Tier 3 Effects When Unfocused',
      modesTitle: 'Interface Modes, Materials & Motion',
      backdropMaterial: 'Windows 11 Backdrop Material',
      backdropMaterialDesc:
        'Native DWM Mica, Acrylic, or Tabbed backdrop (automatically disabled in Performance Mode).',
      retroEffect: 'Retro CRT Scanline Effect',
      retroEffectDesc:
        'Subtle optional CRT scanline & phosphor glow overlay (disabled in Performance / Reduced Motion modes).',
      cleanMode: 'Clean Mode',
      cleanModeDesc: 'Hides secondary toolbar chrome and pane headers for a quieter workspace.',
      focusMode: 'Focus Mode',
      focusModeDesc: 'Devotes the entire window exclusively to the terminal viewport.',
      reducedMotion: 'Reduced Motion',
      reducedMotionDesc: 'Disables UI transitions, smooth scrolling, and cursor blinking.',
      performanceMode: 'Performance Mode',
      performanceModeDesc: 'Uses opaque surfaces with zero blur and minimal transition overhead.',
      surfaceOpacity: 'Surface Opacity',
      surfaceOpacityDesc: 'Adjust overlay surface translucency (72% – 100%).',
      importExportTitle: 'Theme Import / Export (JSON-Only · Read-Only External Export)',
      validateImport: 'Validate & Import JSON',
      exportTermiJson: 'Export Termi Theme JSON',
      copiedTermiJson: 'Copied Termi Theme JSON',
      exportWtJson: 'Copy Windows Terminal Scheme',
      copiedWtJson: 'Copied Windows Terminal Scheme',
      resetPrefs: 'Reset Preferences',
      typographyTitle: 'Typography, Cursor & Interaction',
      fontFamily: 'Terminal Font Family',
      fontFamilyDesc: 'Uses installed monospace fonts; never bundles proprietary fonts.',
      fontWeightLigatures: 'Font Weight & Ligatures',
      fontWeightLigaturesDesc: 'Adjust monospace weight and toggle programming ligatures live (disabled in Performance Mode).',
      cursorStyle: 'Cursor Style',
      cursorBlink: 'Cursor Blink',
      cursorBlinkDesc: 'Blinks the terminal caret when focused (automatically disabled in Reduced Motion).',
      renderingEngine: 'Rendering Engine',
      renderingEngineDesc:
        'Standard WebGL2 is the default and currently delivers lower interactive echo latency on Windows; automatic DOM fallback on context loss.',
      rendererAuto: 'Auto (Standard WebGL2 → DOM Fallback)',
      rendererWebgl: 'Standard WebGL2 GPU (Recommended)',
      rendererWasm: 'WASM High-Throughput (Experimental / Beta)',
      rendererDom: 'Low-Memory DOM Fallback',
      lineHeight: 'Line Height',
      scrollbackBuffer: 'Scrollback Buffer',
      scrollbackBufferDesc:
        'Lower values reduce per-session renderer RAM without interrupting running shells.',
      linesUnit: 'lines',
      lowMemoryTag: 'Low Memory',
      defaultTag: 'Default',
      copyOnSelect: 'Copy on Select',
      copyOnSelectDesc: 'Automatically copy highlighted terminal text to the clipboard.',
      preWarmTray: 'Keep Pre-Warmed in System Tray',
      preWarmTrayDesc:
        'Opt-in instant launch: closing the last window hides Termi to the tray instead of exiting (use Tray → Quit to exit completely).',
      sixelImages: 'Sixel & Inline Images (Memory-Bounded)',
      sixelImagesDesc:
        'Enables Sixel / iTerm2 inline graphics live with strict 4 MP / 32 MB anti-DoS caps (disabled in Performance Mode).',
      deepPsReadLine: 'Deep PowerShell Buffer Sync (PSReadLine)',
      deepPsReadLineDesc:
        'Session-only opt-in hook syncing PowerShell Up/Down history recall to IntelliSense via OSC 633;P;BufferB64 (never edits $PROFILE).',
      dynamicSpecsTitle: 'Dynamic Local CLI & PowerShell Specs',
      dynamicSpecsDesc:
        'Safely inspects installed allowlisted CLI tools (--help, shell: false) and read-only PowerShell cmdlets with local mtime caching.',
      indexLocalClis: 'Index Local CLIs',
      communitySpecSyncTitle: 'Opt-In Community Spec / TLDR Bundle Sync',
      communitySpecSyncDesc:
        'Downloads a user-specified HTTPS JSON spec bundle verified by constant-time SHA-256 (zero network calls at startup).',
      syncSpecBundle: 'Verify & Sync',
      defaultProfileTitle: 'Default Profile, Startup & Quake Mode',
      defaultShellProfile: 'Default Shell Profile',
      defaultShellDesc: 'Discovered automatically from installed shells on this system.',
      defaultWorkingDir: 'Default Working Directory',
      restoreLayout: 'Restore Workspace Layout',
      restoreLayoutDesc:
        'Reopens saved tabs, split panes, profiles, and directories on launch (does not restore terminated processes).',
      startupBehavior: 'Startup Behavior',
      rightClickAction: 'Right-Click Behavior',
      rightClickActionDesc:
        'Show Windows Terminal–style context menu or quick-paste on right-click.',
      rightClickContextMenu: 'Context Menu',
      rightClickQuickPaste: 'Copy / Quick Paste',
      warnMultiLinePaste: 'Warn Before Multi-Line Paste',
      warnMultiLinePasteDesc:
        'Prompt with a preview before pasting multi-line clipboard text into a live shell.',
      bellStyle: 'Terminal Bell Style',
      bellStyleDesc: 'Visual border flash, subtle audible chime, or silent.',
      bellVisual: 'Visual Flash',
      bellAudible: 'Audible Tone',
      bellNone: 'None',
      quakeTitle: 'Quake Mode Dropdown Window',
      windowsShellTitle: 'Windows Shell Integration (Per-User HKCU · Opt-In & Reversible)',
      explorerContextMenu: 'Explorer Context Menu ("Open in Termi")',
      explorerContextMenuDesc:
        'Registers HKCU Directory & Background shell entries only. Cleanly removed on uninstall; never touches HKLM or Windows Terminal.',
      cliPathShim: 'Install `termi` CLI Launcher on User PATH',
      cliPathShimDesc:
        'Adds per-user `%LOCALAPPDATA%\\Termi\\bin\\termi.cmd` to HKCU PATH without conflicting with `wt.exe`.',
      openWinDefaultTerminal: 'Open Windows Default Terminal Settings',
      openSettingsJson: 'Open Settings JSON (Ctrl+Shift+,)',
      securityPostureTitle: 'Security & Privacy Posture',
      securityShieldTitle: '2026 Terminal Security Shield (CWE-150)',
      osc52ReadPolicy: 'OSC 52 Clipboard Read Policy',
      osc52ReadPolicyDesc:
        'Controls whether terminal apps can read your clipboard via OSC 52 (`?`). Defaults to Deny.',
      osc52WritePolicy: 'OSC 52 Clipboard Write Policy',
      osc52WritePolicyDesc:
        'Allows apps to copy text via OSC 52 only while this Termi window is actively focused.',
      blockDangerousQueries: 'Block Dangerous VT Queries (CSI 21 t / DECRQSS)',
      blockDangerousQueriesDesc:
        'Prevents title/state echo loops and zero-click query injection from untrusted output.',
      kittyKeyboard: 'Kitty Keyboard Protocol (CSI u)',
      kittyKeyboardDesc:
        'Progressive enhancement for Shift+Enter, Ctrl+Shift+*, Neovim, and modern AI CLIs.',
      globalSearchPlaceholder: 'Search all settings...',
      updateIntegrityTitle: 'Update Integrity & Distribution Channel',
      defaultTerminalPolicyTitle: 'Windows Default Terminal Delegation (MSIX / ITerminalHandoff)',
      shortcutsTitle: 'Keyboard Shortcuts',
      telemetryTitle: 'Runtime Telemetry (Real Measured Process Metrics)',
      refresh: 'Refresh',
    },
    palette: {
      title: 'Command Palette',
      placeholder: 'Type a command, action, shell profile, or theme...',
      noMatches: 'No matching commands.',
    },
  },
  vi: {
    nav: {
      workspace: 'Không gian làm việc',
      terminal: 'Terminal',
      commands: 'Thư viện lệnh',
      workflows: 'Tự động hóa',
      devtools: 'Công cụ lập trình',
      aiHub: 'Trung tâm AI',
      sessions: 'Phiên đang chạy',
      shellProfiles: 'Cấu hình Shell',
      oscReady: 'Hỗ trợ OSC',
      nativePty: 'PTY nguyên bản',
    },
    badges: {
      admin: 'QUẢN TRỊ',
      readOnly: 'CHỈ ĐỌC',
      broadcast: 'NHẬP ĐỒNG LOẠT',
      markMode: 'CHỌN PHÍM',
      quake: 'QUAKE',
      zoomed: 'PHÓNG TO',
    },
    titlebar: {
      toggleSidebar: 'Ẩn/hiện thanh bên',
      newTab: 'Tab mới',
      newWindow: 'Cửa sổ mới',
      quakeMode: 'Bật/Tắt cửa sổ Quake',
      openAsAdmin: 'Mở với quyền Quản trị (Admin)',
      selectShellProfile: 'Chọn cấu hình Shell',
      installedShells: 'Shell đã cài đặt',
      defaultBadge: 'mặc định',
      splitVertical: 'Chia dọc sang phải',
      splitHorizontal: 'Chia ngang xuống dưới',
      commandsBtn: 'Lệnh nhanh',
      focusMode: 'Chế độ tập trung',
      settings: 'Cài đặt',
      closeTab: 'Đóng tab',
      exited: 'đã thoát',
      renameTab: 'Đổi tên Tab',
      tabColor: 'Màu Tab',
      clearTabColor: 'Xóa màu',
      duplicateTab: 'Nhân đôi Tab',
      moveTabNewWindow: 'Tách Tab sang cửa sổ mới',
      moveTabToWindow: 'Chuyển Tab sang',
      closeOtherTabs: 'Đóng các Tab khác',
      closeTabsRight: 'Đóng các Tab bên phải',
    },
    contextMenu: {
      copy: 'Sao chép',
      paste: 'Dán',
      search: 'Tìm trong Terminal',
      splitRight: 'Chia dọc sang phải',
      splitDown: 'Chia ngang xuống dưới',
      paneZoom: 'Phóng to / Thu gọn khung',
      duplicatePane: 'Nhân đôi khung',
      swapPane: 'Đổi vị trí khung',
      movePaneNewTab: 'Tách khung thành Tab mới',
      readOnly: 'Chế độ Chỉ đọc',
      broadcastInput: 'Nhập đồng loạt vào tất cả khung',
      markMode: 'Mark Mode (Chọn văn bản bằng phím)',
      copyLastOutput: 'Sao chép kết quả lệnh gần nhất',
      exportBuffer: 'Xuất nội dung Terminal ra tệp...',
      clearBuffer: 'Xóa màn hình đệm',
      openInExplorer: 'Mở thư mục hiện tại bằng Explorer',
    },
    modals: {
      multiLinePasteTitle: 'Cảnh báo dán nhiều dòng',
      multiLinePasteDesc:
        'Nội dung trong bảng tạm chứa nhiều dòng và có thể tự chạy lệnh ngay trong shell. Kiểm tra lại trước khi dán:',
      pasteAnyway: 'Vẫn dán',
      cancel: 'Hủy',
      osc52ReadTitle: 'Yêu cầu đọc bảng tạm (OSC 52)',
      osc52ReadDesc:
        'Một chương trình trong terminal đang yêu cầu đọc clipboard của bạn qua OSC 52. Hãy từ chối nếu bạn không hoàn toàn tin tưởng lệnh đang chạy.',
      deny: 'Từ chối',
      allowOnce: 'Cho phép 1 lần',
      tabSwitcherTitle: 'Chuyển nhanh Tab',
      tabSwitcherPlaceholder: 'Lọc tab đang mở theo tên hoặc thư mục...',
      settingsJsonTitle: 'Trình chỉnh sửa Settings JSON',
      settingsJsonDesc:
        'Chỉnh sửa trực tiếp tệp settings.json với kiểm tra lược đồ Zod v4 và ghi tệp nguyên tử an toàn.',
      formatJson: 'Định dạng JSON',
      saveJson: 'Kiểm tra & Lưu',
      savedJson: 'Đã lưu cấu hình và đồng bộ tất cả cửa sổ.',
    },
    statusbar: {
      noSession: 'Chưa có phiên',
      idle: 'Sẵn sàng',
      secretSafe: 'Bảo vệ mật khẩu',
      alternateScreen: 'Màn hình thay thế',
      intellisenseOff: 'Tắt IntelliSense',
      nativePty: 'PTY nguyên bản',
      changeTheme: 'Đổi giao diện',
    },
    activity: {
      download: 'Đang tải xuống',
      install: 'Đang cài đặt',
      build: 'Đang biên dịch',
      test: 'Đang kiểm thử',
      git: 'Đang đồng bộ Git',
      running: 'Đang thực thi',
      paused: 'Tạm dừng',
      completed: 'Hoàn tất',
      failed: 'Lỗi mã',
    },
    settings: {
      title: 'Tùy chỉnh',
      close: 'Đóng cài đặt',
      tabAppearance: 'Giao diện & Chủ đề',
      tabTerminal: 'Terminal & Khởi động',
      tabProfiles: 'Hồ sơ Shell',
      tabKeybindings: 'Phím tắt',
      tabIntellisense: 'IntelliSense',
      tabSecurity: 'Tích hợp Windows & Bảo mật',
      tabDiagnostics: 'Chẩn đoán',
      languageSection: 'Ngôn ngữ & Bản địa hóa',
      languageLabel: 'Ngôn ngữ giao diện',
      languageDesc:
        'Chỉ áp dụng cho giao diện điều khiển. Đầu ra terminal gốc, lệnh shell, mã gói và dấu vân tay khóa không bị dịch.',
      themesTitle: 'Chủ đề (Xem trước trực tiếp · Không ngắt PTY)',
      followSystem: 'Theo giao diện hệ thống',
      followSystemDesc:
        'Tự động chuyển giữa chủ đề tối và sáng theo thiết lập của hệ điều hành.',
      customStudioTitle: 'Studio Bảng màu OKLCH & Tương phản',
      customStudioDesc:
        'Tạo bảng màu OKLCH đồng đều tri giác kèm kiểm tra trực tiếp WCAG 2.2 AA, APCA Lc và mô phỏng mù màu (CVD).',
      generateApply: 'Tạo OKLCH & Áp dụng',
      autoThemeWallpaper: 'Từ ảnh nền',
      cvdSimulator: 'Mô phỏng thị giác màu (CVD)',
      adaptiveAmbientTitle: 'Tầng 2 — Giao diện phản ứng ngữ cảnh & Bố cục',
      scheduledSwitch: 'Tự động đổi Sáng/Tối theo giờ',
      scheduledSwitchDesc: 'Tự chuyển đổi giữa giao diện Sáng và Tối theo giờ hệ thống (0–23).',
      uiDensity: 'Mật độ giao diện',
      tabLayout: 'Bố cục Tab',
      tabLayoutDesc: 'Chuyển giữa tab ngang truyền thống và tab dọc trong thanh bên.',
      motionLevel: 'Mức độ chuyển động',
      zenMode: 'Chế độ Zen tối giản',
      zenModeDesc: 'Ẩn toàn bộ thanh công cụ để tập trung tuyệt đối vào terminal.',
      contextTinting: 'Nhấn màu ngữ cảnh & an toàn',
      contextTintingDesc: 'Viền màu tinh tế kèm nhãn [PROD]/[ADMIN]/[STAGING]/[WSL] dễ phân biệt cho CVD.',
      unfocusedDim: 'Làm dịu khung chia không chọn',
      tier3Title: 'Tầng 3 — Chuyển động & Nền động tự chọn (An toàn pin)',
      cursorTrail: 'Vệt mượt con trỏ',
      cursorTrailDesc: 'Chỉ dựng hình khi con trỏ di chuyển, nghỉ ở 0% GPU khi đứng yên.',
      ambientBackdrop: 'Nền động cục bộ (Ảnh / Video tắt tiếng)',
      ambientBackdropDesc: 'Chỉ nhận file cục bộ PNG/JPG/WEBP/GIF (<=8 MB) hoặc MP4/WebM (<=12 MB).',
      contrastScrim: 'Lớp phủ tương phản bắt buộc',
      pauseOnBattery: 'Tạm dừng Tầng 3 khi dùng pin',
      pauseWhenUnfocused: 'Tạm dừng Tầng 3 khi mất tiêu điểm',
      modesTitle: 'Chế độ hiển thị, Vật liệu nền & Chuyển động',
      backdropMaterial: 'Vật liệu nền Windows 11',
      backdropMaterialDesc:
        'Hiệu ứng DWM Mica, Acrylic hoặc Tabbed nguyên bản (tự tắt ở Chế độ hiệu năng).',
      retroEffect: 'Hiệu ứng màn hình CRT cổ điển',
      retroEffectDesc:
        'Lớp quét dòng CRT nhẹ tùy chọn (tự tắt khi bật Chế độ hiệu năng hoặc Giảm chuyển động).',
      cleanMode: 'Chế độ tối giản',
      cleanModeDesc: 'Ẩn thanh công cụ phụ và tiêu đề khung để tập trung hơn.',
      focusMode: 'Chế độ tập trung',
      focusModeDesc: 'Dành toàn bộ cửa sổ cho vùng hiển thị terminal.',
      reducedMotion: 'Giảm chuyển động',
      reducedMotionDesc: 'Tắt hiệu ứng chuyển tiếp, cuộn mượt và nhấp nháy con trỏ.',
      performanceMode: 'Chế độ hiệu năng',
      performanceModeDesc: 'Dùng bề mặt đặc không làm mờ để tối ưu tài nguyên.',
      surfaceOpacity: 'Độ trong suốt bề mặt',
      surfaceOpacityDesc: 'Điều chỉnh độ trong suốt lớp phủ (72% – 100%).',
      importExportTitle: 'Nhập / Xuất chủ đề (Chỉ JSON · Xuất ngoài chỉ đọc)',
      validateImport: 'Kiểm tra & Nhập JSON',
      exportTermiJson: 'Xuất JSON chủ đề Termi',
      copiedTermiJson: 'Đã sao chép JSON Termi',
      exportWtJson: 'Sao chép bảng màu Windows Terminal',
      copiedWtJson: 'Đã sao chép bảng màu Windows Terminal',
      resetPrefs: 'Đặt lại mặc định',
      typographyTitle: 'Phông chữ, Con trỏ & Tương tác',
      fontFamily: 'Phông chữ Terminal',
      fontFamilyDesc: 'Sử dụng phông chữ monospace có sẵn trên máy; không đóng gói phông độc quyền.',
      fontWeightLigatures: 'Độ đậm chữ & Ligatures',
      fontWeightLigaturesDesc: 'Điều chỉnh độ đậm chữ và bật/tắt ghép ký tự lập trình trực tiếp (tự tắt ở Chế độ hiệu năng).',
      cursorStyle: 'Kiểu con trỏ',
      cursorBlink: 'Nhấp nháy con trỏ',
      cursorBlinkDesc: 'Nhấp nháy con trỏ khi đang chọn (tự tắt khi bật Giảm chuyển động).',
      renderingEngine: 'Bộ kết xuất đồ họa',
      renderingEngineDesc:
        'Standard WebGL2 là mặc định và hiện cho độ trễ phản hồi phím tương tác thấp hơn trên Windows; tự chuyển về DOM khi mất GPU.',
      rendererAuto: 'Tự động (Standard WebGL2 → Dự phòng DOM)',
      rendererWebgl: 'Standard WebGL2 GPU (Khuyên dùng)',
      rendererWasm: 'Lõi WASM hiệu năng cao (Thử nghiệm / Beta)',
      rendererDom: 'Chế độ DOM tiết kiệm RAM',
      lineHeight: 'Chiều cao dòng',
      scrollbackBuffer: 'Bộ đệm cuộn ngược',
      scrollbackBufferDesc:
        'Giá trị thấp hơn giúp giảm RAM cho từng phiên mà không làm gián đoạn shell đang chạy.',
      linesUnit: 'dòng',
      lowMemoryTag: 'Tiết kiệm RAM',
      defaultTag: 'Mặc định',
      copyOnSelect: 'Tự sao chép khi bôi đen',
      copyOnSelectDesc: 'Tự động đưa văn bản bôi đen trong terminal vào bảng tạm.',
      preWarmTray: 'Giữ sẵn nền ở khay hệ thống (System Tray)',
      preWarmTrayDesc:
        'Tùy chọn mở tức thì: đóng cửa sổ cuối sẽ ẩn Termi vào khay thay vì thoát (chọn Tray → Quit để thoát hẳn).',
      sixelImages: 'Ảnh nội tuyến Sixel / iTerm2 (Giới hạn RAM)',
      sixelImagesDesc:
        'Bật/tắt trực tiếp hiển thị đồ họa Sixel / iTerm2 với giới hạn chống DoS 4 MP / 32 MB (tự tắt ở Chế độ hiệu năng).',
      deepPsReadLine: 'Đồng bộ bộ đệm PowerShell sâu (PSReadLine)',
      deepPsReadLineDesc:
        'Hook tự chọn chỉ có hiệu lực theo phiên đồng bộ phím Lên/Xuống PowerShell qua OSC 633;P;BufferB64 (không sửa $PROFILE).',
      dynamicSpecsTitle: 'Tự lập chỉ mục CLI & PowerShell trên máy',
      dynamicSpecsDesc:
        'Quét an toàn các công cụ CLI trong danh sách cho phép (--help, shell: false) và PowerShell cmdlet kèm cache theo mtime.',
      indexLocalClis: 'Quét CLI trên máy',
      communitySpecSyncTitle: 'Đồng bộ gói Spec / TLDR cộng đồng (Tự chọn)',
      communitySpecSyncDesc:
        'Tải gói JSON từ URL HTTPS do bạn chỉ định và xác thực toàn vẹn SHA-256 (không gọi mạng khi khởi động).',
      syncSpecBundle: 'Xác thực & Đồng bộ',
      defaultProfileTitle: 'Hồ sơ mặc định, Khởi động & Chế độ Quake',
      defaultShellProfile: 'Hồ sơ Shell mặc định',
      defaultShellDesc: 'Tự động phát hiện từ các shell đã cài trên hệ thống.',
      defaultWorkingDir: 'Thư mục làm việc mặc định',
      restoreLayout: 'Khôi phục bố cục làm việc',
      restoreLayoutDesc:
        'Mở lại các tab, khung chia, hồ sơ và thư mục khi khởi chạy (không khôi phục tiến trình đã tắt).',
      startupBehavior: 'Hành vi khi khởi chạy',
      rightClickAction: 'Hành vi chuột phải',
      rightClickActionDesc:
        'Hiển thị menu ngữ cảnh kiểu Windows Terminal hoặc dán nhanh khi nhấp chuột phải.',
      rightClickContextMenu: 'Menu ngữ cảnh',
      rightClickQuickPaste: 'Sao chép / Dán nhanh',
      warnMultiLinePaste: 'Cảnh báo trước khi dán nhiều dòng',
      warnMultiLinePasteDesc:
        'Hiển thị bản xem trước trước khi dán văn bản nhiều dòng từ bảng tạm vào shell đang chạy.',
      bellStyle: 'Kiểu chuông báo Terminal',
      bellStyleDesc: 'Nháy viền trực quan, âm báo nhẹ hoặc tắt tiếng.',
      bellVisual: 'Nháy viền',
      bellAudible: 'Âm báo',
      bellNone: 'Tắt',
      quakeTitle: 'Cửa sổ thả xuống Quake Mode',
      windowsShellTitle: 'Tích hợp Windows Shell (Chỉ HKCU người dùng · Tự chọn & Hoàn tác sạch)',
      explorerContextMenu: 'Menu chuột phải Explorer ("Open in Termi")',
      explorerContextMenuDesc:
        'Chỉ ghi khóa HKCU cho thư mục. Gỡ cài đặt sẽ xóa sạch hoàn toàn; không bao giờ chạm HKLM hay Windows Terminal.',
      cliPathShim: 'Cài lệnh `termi` vào User PATH',
      cliPathShimDesc:
        'Thêm `%LOCALAPPDATA%\\Termi\\bin\\termi.cmd` vào HKCU PATH, không xung đột với `wt.exe`.',
      openWinDefaultTerminal: 'Mở Cài đặt Terminal mặc định của Windows',
      openSettingsJson: 'Mở Settings JSON (Ctrl+Shift+,)',
      securityPostureTitle: 'Trạng thái bảo mật & Quyền riêng tư',
      securityShieldTitle: 'Lá chắn bảo mật Terminal 2026 (CWE-150)',
      osc52ReadPolicy: 'Chính sách đọc clipboard OSC 52',
      osc52ReadPolicyDesc:
        'Kiểm soát quyền ứng dụng trong terminal đọc bảng tạm qua OSC 52 (`?`). Mặc định: Từ chối.',
      osc52WritePolicy: 'Chính sách ghi clipboard OSC 52',
      osc52WritePolicyDesc:
        'Chỉ cho phép ghi vào bảng tạm qua OSC 52 khi cửa sổ Termi đang được focus trực tiếp.',
      blockDangerousQueries: 'Chặn truy vấn VT nguy hiểm (CSI 21 t / DECRQSS)',
      blockDangerousQueriesDesc:
        'Ngăn chặn vòng lặp echo tiêu đề/trạng thái và tấn công zero-click từ đầu ra không tin cậy.',
      kittyKeyboard: 'Giao thức bàn phím Kitty (CSI u)',
      kittyKeyboardDesc:
        'Hỗ trợ đầy đủ Shift+Enter, Ctrl+Shift+*, Neovim và các AI CLI hiện đại.',
      globalSearchPlaceholder: 'Tìm nhanh cài đặt...',
      updateIntegrityTitle: 'Toàn vẹn cập nhật & Kênh phát hành',
      defaultTerminalPolicyTitle: 'Ủy quyền Terminal mặc định trên Windows (MSIX / ITerminalHandoff)',
      shortcutsTitle: 'Phím tắt bàn phím',
      telemetryTitle: 'Thông số tiến trình thực tế',
      refresh: 'Làm mới',
    },
    palette: {
      title: 'Bảng lệnh nhanh',
      placeholder: 'Nhập lệnh, thao tác, hồ sơ shell hoặc chủ đề...',
      noMatches: 'Không tìm thấy lệnh phù hợp.',
    },
  },
};

export function useI18n(): UiMessages {
  const locale = useTermiStore((s) => s.settings.locale ?? 'en');
  return UI_MESSAGES[locale] ?? UI_MESSAGES.en;
}
