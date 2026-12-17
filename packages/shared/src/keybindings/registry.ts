import { z } from 'zod';

export type TermiActionId =
  | 'newTab'
  | 'closePane'
  | 'closeTab'
  | 'newWindow'
  | 'toggleQuake'
  | 'splitVertical'
  | 'splitHorizontal'
  | 'togglePaneZoom'
  | 'resizePaneLeft'
  | 'resizePaneRight'
  | 'resizePaneUp'
  | 'resizePaneDown'
  | 'swapPane'
  | 'duplicatePane'
  | 'toggleReadOnly'
  | 'toggleBroadcast'
  | 'toggleMarkMode'
  | 'jumpPrevPrompt'
  | 'jumpNextPrompt'
  | 'findInTerminal'
  | 'commandPalette'
  | 'openSettings'
  | 'openSettingsJson'
  | 'toggleSidebar'
  | 'toggleFocusMode'
  | 'toggleCleanMode'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomReset'
  | 'nextTab'
  | 'prevTab'
  | 'tabSwitcher'
  | 'focusNextPane'
  | 'focusPrevPane';

export interface TermiActionDefinition {
  id: TermiActionId;
  labelEn: string;
  labelVi: string;
  category: 'tabs' | 'panes' | 'navigation' | 'window' | 'view';
  defaultWindows: string;
  defaultMac: string;
}

export const TERMI_ACTION_DEFINITIONS: TermiActionDefinition[] = [
  { id: 'newTab', labelEn: 'New Tab', labelVi: 'Mở Tab mới', category: 'tabs', defaultWindows: 'Ctrl+Shift+T', defaultMac: 'Meta+T' },
  { id: 'closePane', labelEn: 'Close Active Pane', labelVi: 'Đóng khung đang chọn', category: 'panes', defaultWindows: 'Ctrl+Shift+W', defaultMac: 'Meta+W' },
  { id: 'closeTab', labelEn: 'Close Active Tab', labelVi: 'Đóng Tab đang chọn', category: 'tabs', defaultWindows: 'Ctrl+Alt+W', defaultMac: 'Meta+Shift+W' },
  { id: 'newWindow', labelEn: 'New Window', labelVi: 'Mở Cửa sổ mới', category: 'window', defaultWindows: 'Ctrl+Shift+N', defaultMac: 'Meta+N' },
  { id: 'toggleQuake', labelEn: 'Toggle Quake Dropdown Window', labelVi: 'Bật/Tắt cửa sổ Quake', category: 'window', defaultWindows: 'Ctrl+Alt+`', defaultMac: 'Ctrl+Alt+`' },
  { id: 'splitVertical', labelEn: 'Split Pane Right (Vertical)', labelVi: 'Chia khung dọc sang phải', category: 'panes', defaultWindows: 'Ctrl+Shift+D', defaultMac: 'Meta+D' },
  { id: 'splitHorizontal', labelEn: 'Split Pane Down (Horizontal)', labelVi: 'Chia khung ngang xuống dưới', category: 'panes', defaultWindows: 'Ctrl+Shift+E', defaultMac: 'Meta+Shift+D' },
  { id: 'togglePaneZoom', labelEn: 'Toggle Pane Zoom', labelVi: 'Phóng to / Thu gọn khung', category: 'panes', defaultWindows: 'Ctrl+Shift+Enter', defaultMac: 'Meta+Shift+Enter' },
  { id: 'resizePaneLeft', labelEn: 'Resize Split Left', labelVi: 'Chỉnh khung sang trái', category: 'panes', defaultWindows: 'Alt+Shift+ArrowLeft', defaultMac: 'Alt+Shift+ArrowLeft' },
  { id: 'resizePaneRight', labelEn: 'Resize Split Right', labelVi: 'Chỉnh khung sang phải', category: 'panes', defaultWindows: 'Alt+Shift+ArrowRight', defaultMac: 'Alt+Shift+ArrowRight' },
  { id: 'resizePaneUp', labelEn: 'Resize Split Up', labelVi: 'Chỉnh khung lên trên', category: 'panes', defaultWindows: 'Alt+Shift+ArrowUp', defaultMac: 'Alt+Shift+ArrowUp' },
  { id: 'resizePaneDown', labelEn: 'Resize Split Down', labelVi: 'Chỉnh khung xuống dưới', category: 'panes', defaultWindows: 'Alt+Shift+ArrowDown', defaultMac: 'Alt+Shift+ArrowDown' },
  { id: 'swapPane', labelEn: 'Swap Pane with Neighbor', labelVi: 'Đổi vị trí khung lân cận', category: 'panes', defaultWindows: 'Ctrl+Alt+S', defaultMac: 'Meta+Alt+S' },
  { id: 'duplicatePane', labelEn: 'Duplicate Active Pane', labelVi: 'Nhân đôi khung đang chọn', category: 'panes', defaultWindows: 'Alt+Shift+D', defaultMac: 'Alt+Shift+D' },
  { id: 'toggleReadOnly', labelEn: 'Toggle Read-Only Pane', labelVi: 'Khóa / Mở khóa chỉ đọc khung', category: 'panes', defaultWindows: 'Ctrl+Shift+R', defaultMac: 'Meta+Shift+R' },
  { id: 'toggleBroadcast', labelEn: 'Toggle Broadcast Input to Tab', labelVi: 'Bật/Tắt nhập đồng loạt vào Tab', category: 'panes', defaultWindows: 'Ctrl+Shift+B', defaultMac: 'Meta+Shift+B' },
  { id: 'toggleMarkMode', labelEn: 'Toggle Mark Mode (Keyboard Select)', labelVi: 'Bật/Tắt Mark Mode (Chọn bằng phím)', category: 'navigation', defaultWindows: 'Ctrl+Shift+M', defaultMac: 'Meta+Shift+M' },
  { id: 'jumpPrevPrompt', labelEn: 'Jump to Previous Command Mark', labelVi: 'Nhảy tới lệnh trước (OSC 133)', category: 'navigation', defaultWindows: 'Ctrl+Shift+ArrowUp', defaultMac: 'Meta+Shift+ArrowUp' },
  { id: 'jumpNextPrompt', labelEn: 'Jump to Next Command Mark', labelVi: 'Nhảy tới lệnh tiếp (OSC 133)', category: 'navigation', defaultWindows: 'Ctrl+Shift+ArrowDown', defaultMac: 'Meta+Shift+ArrowDown' },
  { id: 'findInTerminal', labelEn: 'Find in Terminal', labelVi: 'Tìm trong Terminal', category: 'navigation', defaultWindows: 'Ctrl+Shift+F', defaultMac: 'Meta+F' },
  { id: 'commandPalette', labelEn: 'Open Command Palette', labelVi: 'Mở Bảng lệnh nhanh', category: 'view', defaultWindows: 'Ctrl+Shift+P', defaultMac: 'Meta+Shift+P' },
  { id: 'openSettings', labelEn: 'Open Settings', labelVi: 'Mở Cài đặt', category: 'view', defaultWindows: 'Ctrl+,', defaultMac: 'Meta+,' },
  { id: 'openSettingsJson', labelEn: 'Open Settings JSON Editor', labelVi: 'Mở trình sửa Settings JSON', category: 'view', defaultWindows: 'Ctrl+Shift+,', defaultMac: 'Meta+Shift+,' },
  { id: 'toggleSidebar', labelEn: 'Toggle Sidebar', labelVi: 'Ẩn/Hiện thanh bên', category: 'view', defaultWindows: 'Ctrl+B', defaultMac: 'Meta+B' },
  { id: 'toggleFocusMode', labelEn: 'Toggle Focus Mode', labelVi: 'Bật/Tắt Chế độ tập trung', category: 'view', defaultWindows: 'Ctrl+Shift+Z', defaultMac: 'Meta+Shift+Z' },
  { id: 'toggleCleanMode', labelEn: 'Toggle Clean Mode', labelVi: 'Bật/Tắt Chế độ tối giản', category: 'view', defaultWindows: 'Ctrl+Shift+L', defaultMac: 'Meta+Shift+L' },
  { id: 'zoomIn', labelEn: 'Increase Terminal Font Size', labelVi: 'Phóng to cỡ chữ Terminal', category: 'view', defaultWindows: 'Ctrl+=', defaultMac: 'Meta+=' },
  { id: 'zoomOut', labelEn: 'Decrease Terminal Font Size', labelVi: 'Thu nhỏ cỡ chữ Terminal', category: 'view', defaultWindows: 'Ctrl+-', defaultMac: 'Meta+-' },
  { id: 'zoomReset', labelEn: 'Reset Terminal Font Size', labelVi: 'Đặt lại cỡ chữ mặc định', category: 'view', defaultWindows: 'Ctrl+0', defaultMac: 'Meta+0' },
  { id: 'nextTab', labelEn: 'Next Tab (MRU / Tab Switcher)', labelVi: 'Chuyển Tab tiếp theo', category: 'tabs', defaultWindows: 'Ctrl+Tab', defaultMac: 'Ctrl+Tab' },
  { id: 'prevTab', labelEn: 'Previous Tab', labelVi: 'Chuyển Tab trước đó', category: 'tabs', defaultWindows: 'Ctrl+Shift+Tab', defaultMac: 'Ctrl+Shift+Tab' },
  { id: 'tabSwitcher', labelEn: 'Open Visual Tab Switcher', labelVi: 'Mở danh sách chuyển nhanh Tab', category: 'tabs', defaultWindows: 'Ctrl+Alt+Tab', defaultMac: 'Ctrl+Alt+Tab' },
  { id: 'focusNextPane', labelEn: 'Focus Next Pane', labelVi: 'Chuyển tiêu điểm khung kế tiếp', category: 'navigation', defaultWindows: 'Alt+ArrowRight', defaultMac: 'Alt+ArrowRight' },
  { id: 'focusPrevPane', labelEn: 'Focus Previous Pane', labelVi: 'Chuyển tiêu điểm khung trước', category: 'navigation', defaultWindows: 'Alt+ArrowLeft', defaultMac: 'Alt+ArrowLeft' },
];

export const KeybindingsMapSchema = z.record(z.string().min(1).max(48), z.string().max(48));

export function normalizeKeyChord(chord: string): string {
  const raw = chord.trim();
  if (!raw) return '';
  const parts = raw.split('+').map((p) => p.trim()).filter(Boolean);
  const mods = new Set<string>();
  let key = '';
  for (const part of parts) {
    const low = part.toLowerCase();
    if (low === 'ctrl' || low === 'control') mods.add('Ctrl');
    else if (low === 'alt' || low === 'option') mods.add('Alt');
    else if (low === 'shift') mods.add('Shift');
    else if (low === 'meta' || low === 'cmd' || low === 'command' || low === 'win' || low === 'super') mods.add('Meta');
    else {
      if (low === '~') key = '`';
      else if (low === '+') key = '=';
      else if (low === 'esc') key = 'Escape';
      else if (low === 'up') key = 'ArrowUp';
      else if (low === 'down') key = 'ArrowDown';
      else if (low === 'left') key = 'ArrowLeft';
      else if (low === 'right') key = 'ArrowRight';
      else if (part.length === 1) key = part.toUpperCase();
      else key = part;
    }
  }
  const ordered: string[] = [];
  if (mods.has('Ctrl')) ordered.push('Ctrl');
  if (mods.has('Alt')) ordered.push('Alt');
  if (mods.has('Shift')) ordered.push('Shift');
  if (mods.has('Meta')) ordered.push('Meta');
  if (key) ordered.push(key);
  return ordered.join('+');
}

export function eventToKeyChord(ev: {
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  key: string;
  code?: string;
}): string {
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(ev.key)) return '';
  const parts: string[] = [];
  if (ev.ctrlKey) parts.push('Ctrl');
  if (ev.altKey) parts.push('Alt');
  if (ev.shiftKey) parts.push('Shift');
  if (ev.metaKey) parts.push('Meta');

  let k = ev.key;
  if (k === '~' || ev.code === 'Backquote') k = '`';
  else if (k === '+' || ev.code === 'Equal') k = '=';
  else if (k === '_' || ev.code === 'Minus') k = '-';
  else if (ev.code === 'Comma' || k === '<') k = ',';
  else if (ev.code === 'Digit0' && (ev.ctrlKey || ev.metaKey)) k = '0';
  else if (k.length === 1) k = k.toUpperCase();
  parts.push(k);
  return normalizeKeyChord(parts.join('+'));
}

export function resolveEffectiveKeybindings(
  overrides: Record<string, string> | undefined,
  platform: 'win32' | 'darwin' | 'linux' = 'win32'
): Record<TermiActionId, string> {
  const isMac = platform === 'darwin';
  const resolved = {} as Record<TermiActionId, string>;
  for (const def of TERMI_ACTION_DEFINITIONS) {
    const override = overrides?.[def.id];
    if (override !== undefined) {
      resolved[def.id] = override === '' ? '' : normalizeKeyChord(override);
    } else {
      resolved[def.id] = normalizeKeyChord(isMac ? def.defaultMac : def.defaultWindows);
    }
  }
  return resolved;
}

export interface KeybindingConflict {
  chord: string;
  actions: TermiActionId[];
}

export function detectKeybindingConflicts(
  effective: Record<TermiActionId, string>
): KeybindingConflict[] {
  const byChord = new Map<string, TermiActionId[]>();
  for (const [actionId, chord] of Object.entries(effective) as Array<[TermiActionId, string]>) {
    const norm = normalizeKeyChord(chord);
    if (!norm) continue;
    const list = byChord.get(norm) ?? [];
    list.push(actionId);
    byChord.set(norm, list);
  }
  const conflicts: KeybindingConflict[] = [];
  for (const [chord, actions] of byChord.entries()) {
    if (actions.length > 1) {
      conflicts.push({ chord, actions });
    }
  }
  return conflicts;
}

export function matchKeybindingAction(
  chord: string,
  effective: Record<TermiActionId, string>
): TermiActionId | null {
  const norm = normalizeKeyChord(chord);
  if (!norm) return null;
  for (const [actionId, bound] of Object.entries(effective) as Array<[TermiActionId, string]>) {
    if (bound && normalizeKeyChord(bound) === norm) {
      return actionId;
    }
  }
  return null;
}
