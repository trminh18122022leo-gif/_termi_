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
  titlebar: {
    toggleSidebar: string;
    newTab: string;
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
  settings: {
    title: string;
    close: string;
    tabAppearance: string;
    tabTerminal: string;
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
    modesTitle: string;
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
    cursorStyle: string;
    cursorBlink: string;
    cursorBlinkDesc: string;
    renderingEngine: string;
    renderingEngineDesc: string;
    copyOnSelect: string;
    copyOnSelectDesc: string;
    defaultProfileTitle: string;
    defaultShellProfile: string;
    defaultShellDesc: string;
    defaultWorkingDir: string;
    restoreLayout: string;
    restoreLayoutDesc: string;
    securityPostureTitle: string;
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
    titlebar: {
      toggleSidebar: 'Toggle Sidebar',
      newTab: 'New Tab',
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
    settings: {
      title: 'Preferences',
      close: 'Close Settings',
      tabAppearance: 'Appearance & Themes',
      tabTerminal: 'Terminal & Profiles',
      tabIntellisense: 'IntelliSense',
      tabSecurity: 'Shell & Security',
      tabDiagnostics: 'Shortcuts & Diagnostics',
      languageSection: 'Language & Localization',
      languageLabel: 'Interface Language',
      languageDesc:
        'Applies to UI chrome only. Raw terminal output, shell commands, package IDs, and fingerprints are never translated.',
      themesTitle: 'Themes (Live Preview · Zero PTY Reset)',
      followSystem: 'Follow System Appearance',
      followSystemDesc:
        'Automatically switch between your chosen dark and light themes with OS settings.',
      customStudioTitle: 'Custom Palette Studio (Themer Generator)',
      customStudioDesc:
        'Derive a coordinated semantic UI and 16-color ANSI palette from your base colors with live WCAG contrast checks.',
      generateApply: 'Generate & Apply Theme',
      modesTitle: 'Interface Modes & Motion',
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
      typographyTitle: 'Typography & Cursor',
      fontFamily: 'Terminal Font Family',
      fontFamilyDesc: 'Uses installed monospace fonts; never bundles proprietary fonts.',
      cursorStyle: 'Cursor Style',
      cursorBlink: 'Cursor Blink',
      cursorBlinkDesc: 'Blinks the terminal caret when focused (automatically disabled in Reduced Motion).',
      renderingEngine: 'Rendering Engine',
      renderingEngineDesc: 'WebGL2 GPU glyph atlas with automatic DOM fallback on context loss.',
      copyOnSelect: 'Copy on Select',
      copyOnSelectDesc: 'Automatically copy highlighted terminal text to the clipboard.',
      defaultProfileTitle: 'Default Profile & Working Directory',
      defaultShellProfile: 'Default Shell Profile',
      defaultShellDesc: 'Discovered automatically from installed shells on this system.',
      defaultWorkingDir: 'Default Working Directory',
      restoreLayout: 'Restore Workspace Layout',
      restoreLayoutDesc:
        'Reopens saved tabs, split panes, profiles, and directories on launch (does not restore terminated processes).',
      securityPostureTitle: 'Security & Privacy Posture',
      updateIntegrityTitle: 'Update Integrity & Distribution Channel',
      defaultTerminalPolicyTitle: 'Optional Default Terminal Policy (Disabled in RC)',
      shortcutsTitle: 'Keyboard Shortcuts',
      telemetryTitle: 'Runtime Telemetry (Real Measured Process Metrics)',
      refresh: 'Refresh',
    },
    palette: {
      title: 'Command Palette',
      placeholder: 'Type a command, shell profile, or theme...',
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
    titlebar: {
      toggleSidebar: 'Ẩn/hiện thanh bên',
      newTab: 'Tab mới',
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
    settings: {
      title: 'Tùy chỉnh',
      close: 'Đóng cài đặt',
      tabAppearance: 'Giao diện & Chủ đề',
      tabTerminal: 'Terminal & Hồ sơ',
      tabIntellisense: 'IntelliSense',
      tabSecurity: 'Shell & Bảo mật',
      tabDiagnostics: 'Phím tắt & Chẩn đoán',
      languageSection: 'Ngôn ngữ & Bản địa hóa',
      languageLabel: 'Ngôn ngữ giao diện',
      languageDesc:
        'Chỉ áp dụng cho giao diện điều khiển. Đầu ra terminal gốc, lệnh shell, mã gói và dấu vân tay khóa không bị dịch.',
      themesTitle: 'Chủ đề (Xem trước trực tiếp · Không ngắt PTY)',
      followSystem: 'Theo giao diện hệ thống',
      followSystemDesc:
        'Tự động chuyển giữa chủ đề tối và sáng theo thiết lập của hệ điều hành.',
      customStudioTitle: 'Tạo bảng màu tùy chỉnh (Themer Studio)',
      customStudioDesc:
        'Tự sinh bộ màu giao diện và bảng 16 màu ANSI đồng bộ kèm kiểm tra độ tương phản WCAG.',
      generateApply: 'Tạo & Áp dụng chủ đề',
      modesTitle: 'Chế độ hiển thị & Chuyển động',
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
      typographyTitle: 'Phông chữ & Con trỏ',
      fontFamily: 'Phông chữ Terminal',
      fontFamilyDesc: 'Sử dụng phông chữ monospace có sẵn trên máy; không đóng gói phông độc quyền.',
      cursorStyle: 'Kiểu con trỏ',
      cursorBlink: 'Nhấp nháy con trỏ',
      cursorBlinkDesc: 'Nhấp nháy con trỏ khi đang chọn (tự tắt khi bật Giảm chuyển động).',
      renderingEngine: 'Bộ kết xuất đồ họa',
      renderingEngineDesc: 'WebGL2 GPU kèm tự động chuyển về DOM khi mất ngữ cảnh đồ họa.',
      copyOnSelect: 'Tự sao chép khi bôi đen',
      copyOnSelectDesc: 'Tự động đưa văn bản bôi đen trong terminal vào bảng tạm.',
      defaultProfileTitle: 'Hồ sơ mặc định & Thư mục làm việc',
      defaultShellProfile: 'Hồ sơ Shell mặc định',
      defaultShellDesc: 'Tự động phát hiện từ các shell đã cài trên hệ thống.',
      defaultWorkingDir: 'Thư mục làm việc mặc định',
      restoreLayout: 'Khôi phục bố cục làm việc',
      restoreLayoutDesc:
        'Mở lại các tab, khung chia, hồ sơ và thư mục khi khởi chạy (không khôi phục tiến trình đã tắt).',
      securityPostureTitle: 'Trạng thái bảo mật & Quyền riêng tư',
      updateIntegrityTitle: 'Toàn vẹn cập nhật & Kênh phát hành',
      defaultTerminalPolicyTitle: 'Chính sách Terminal mặc định (Tắt ở bản RC)',
      shortcutsTitle: 'Phím tắt bàn phím',
      telemetryTitle: 'Thông số tiến trình thực tế',
      refresh: 'Làm mới',
    },
    palette: {
      title: 'Bảng lệnh nhanh',
      placeholder: 'Nhập lệnh, hồ sơ shell hoặc chủ đề...',
      noMatches: 'Không tìm thấy lệnh phù hợp.',
    },
  },
};

export function useI18n(): UiMessages {
  const locale = useTermiStore((s) => s.settings.locale ?? 'en');
  return UI_MESSAGES[locale] ?? UI_MESSAGES.en;
}
