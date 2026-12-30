import { Menu, type MenuItemConstructorOptions } from 'electron';

export interface MacMenuCallbacks {
  onNewTab: () => void;
  onOpenSettings: () => void;
  onQuit: () => void;
}

/**
 * Installs a minimal standard macOS Application Menu so native Cmd+C / Cmd+V /
 * Cmd+X / Cmd+A / Cmd+Z / Cmd+Q / Cmd+, shortcuts work properly across all
 * inputs, modals, and terminal views on Darwin without altering Windows/Linux menus.
 */
export function installMacApplicationMenu(callbacks: MacMenuCallbacks): void {
  if (process.platform !== 'darwin') return;

  const template: MenuItemConstructorOptions[] = [
    {
      label: 'Termi',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        {
          label: 'Settings…',
          accelerator: 'Command+,',
          click: () => callbacks.onOpenSettings(),
        },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        {
          label: 'Quit Termi',
          accelerator: 'Command+Q',
          click: () => callbacks.onQuit(),
        },
      ],
    },
    {
      label: 'Shell',
      submenu: [
        {
          label: 'New Tab',
          accelerator: 'Command+T',
          click: () => callbacks.onNewTab(),
        },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        { role: 'front' },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
