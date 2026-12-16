import type { PlatformKind } from '@termi/shared';
import type { PlatformAdapter } from './adapters/types.js';
import { WindowsPlatformAdapter } from './adapters/windows.js';
import { LinuxPlatformAdapter, MacOsPlatformAdapter } from './adapters/unix.js';

export function createPlatformAdapter(platform: NodeJS.Platform = process.platform): PlatformAdapter {
  if (platform === 'win32') return new WindowsPlatformAdapter();
  if (platform === 'darwin') return new MacOsPlatformAdapter();
  return new LinuxPlatformAdapter();
}

export function getPlatformKind(platform: NodeJS.Platform = process.platform): PlatformKind {
  if (platform === 'win32') return 'win32';
  if (platform === 'darwin') return 'darwin';
  return 'linux';
}

export * from './adapters/types.js';
export {
  WindowsPlatformAdapter,
  parseWslListVerbose,
  toWslPath,
  quoteForWslBash,
  type WslDistroInfo,
} from './adapters/windows.js';
export { MacOsPlatformAdapter, LinuxPlatformAdapter } from './adapters/unix.js';
