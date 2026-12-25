// Builds the Windows installer and portable zip. Works on Windows and, without wine, on Linux.
import { createRequire } from 'module';
import path from 'path';
const require = createRequire(import.meta.url);
if (process.platform !== 'win32') {
  // electron-builder runs a stub installer under wine only to obtain the uninstaller.
  // Use its own pure-JS extractor instead (the one it uses on macOS).
  const base = path.join(path.dirname(require.resolve('app-builder-lib/package.json')), 'out');
  const { WineVmManager } = require(path.join(base, 'vm/WineVm.js'));
  const { UninstallerReader } = require(path.join(base, 'targets/nsis/nsisUtil.js'));
  WineVmManager.prototype.exec = async (file) => {
    await UninstallerReader.exec(file, path.join(path.dirname(file), `${path.basename(file, 'exe')}__uninstaller.exe`));
    return '';
  };
}
const { build, Platform } = require('electron-builder');
await build({ targets: Platform.WINDOWS.createTarget(['nsis', 'zip']), config: { directories: { output: 'release/win' } } });
