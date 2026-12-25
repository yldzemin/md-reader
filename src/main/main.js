'use strict';
const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, nativeTheme, net, protocol, shell } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { pathToFileURL } = require('url');
const F = require('./files');
const TR = require('../i18n.json');

const DIST = path.join(__dirname, '..', '..', 'dist');
const wins = new Map(); // webContents.id -> { initial, watcher }

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'local', privileges: { standard: true, secure: true, stream: true } },
]);

/* ---------- settings ---------- */
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
let settings = { mode: 'auto', light: 'light', dark: 'dark', lang: 'auto', sidebar: true, sidebarWidth: 320, outline: false, zoom: 0, recent: [], bounds: null };
function loadSettings() {
  try { Object.assign(settings, JSON.parse(fs.readFileSync(settingsFile(), 'utf8'))); } catch { /* first run */ }
}
function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  } catch (e) { console.error('settings:', e.message); }
}
function addRecent(p) {
  settings.recent = [p, ...settings.recent.filter((x) => x !== p)].slice(0, 12);
  saveSettings();
}

const locale = () => (settings.lang === 'auto' ? (/^tr/i.test(app.getPreferredSystemLanguages()[0] || app.getLocale()) ? 'tr' : 'en') : settings.lang);
const t = (s) => (locale() === 'tr' && TR[s]) || s;

/* ---------- windows ---------- */
function pathFromArgs(argv, cwd) {
  for (const a of argv.slice(app.isPackaged ? 1 : 2)) {
    if (a.startsWith('-')) continue;
    try {
      const p = a.startsWith('file://') ? require('url').fileURLToPath(a) : path.resolve(cwd, a);
      if (fs.existsSync(p)) return p;
    } catch { /* not a path */ }
  }
  return null;
}

function createWindow(initial, hash = '') {
  const b = settings.bounds || {};
  const offset = wins.size * 28;
  const win = new BrowserWindow({
    width: b.width || 1280, height: b.height || 860, minWidth: 480, minHeight: 360,
    ...(offset && b.x !== undefined ? { x: b.x + offset, y: b.y + offset } : {}),
    title: 'MD Reader', icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    autoHideMenuBar: true, show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0d1117' : '#ffffff',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  const wc = win.webContents;
  const id = wc.id;
  wins.set(id, { initial: initial ? { path: initial, hash } : null, watcher: null });
  win.once('ready-to-show', () => { if (b.maximized && wins.size === 1) win.maximize(); win.show(); });
  win.on('close', () => { settings.bounds = { ...win.getNormalBounds(), maximized: win.isMaximized() }; saveSettings(); });
  win.on('closed', () => { wins.get(id)?.watcher?.close(); wins.delete(id); });
  wc.on('did-finish-load', () => wc.setZoomLevel(settings.zoom || 0));
  // The page itself never navigates; links are routed through IPC.
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('context-menu', (_e, p) => {
    const items = [];
    if (p.selectionText) items.push({ role: 'copy', label: t('Copy') });
    if (p.isEditable) items.push({ role: 'paste', label: t('Paste') });
    if (/^https?:/.test(p.linkURL)) items.push({ label: t('Copy link address'), click: () => clipboard.writeText(p.linkURL) });
    if (p.mediaType === 'image') items.push({ label: t('Copy image'), click: () => wc.copyImageAt(p.x, p.y) });
    items.push({ role: 'selectAll', label: t('Select all') });
    Menu.buildFromTemplate(items).popup({ window: win });
  });
  // Mouse back/forward buttons (Windows)
  win.on('app-command', (_e, cmd) => {
    if (cmd === 'browser-backward') wc.send('cmd', 'back');
    if (cmd === 'browser-forward') wc.send('cmd', 'forward');
  });
  win.loadURL('app://bundle/index.html');
  return win;
}

function buildMenu() {
  const cmd = (label, accelerator, name) => ({ label: t(label), accelerator, click: (_i, w) => w?.webContents.send('cmd', name) });
  const zoom = (d) => (_i, w) => {
    if (!w) return;
    settings.zoom = d === 0 ? 0 : Math.max(-4, Math.min(6, w.webContents.getZoomLevel() + d));
    w.webContents.setZoomLevel(settings.zoom);
    saveSettings();
  };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: t('File'), submenu: [
      cmd('Open file…', 'CmdOrCtrl+O', 'open-file'),
      cmd('Open folder…', 'CmdOrCtrl+Shift+O', 'open-folder'),
      { label: t('New window'), accelerator: 'CmdOrCtrl+N', click: () => createWindow(null) },
      { type: 'separator' },
      cmd('Export as PDF…', 'CmdOrCtrl+Shift+E', 'pdf'),
      cmd('Print…', 'CmdOrCtrl+Shift+P', 'print'),
      { type: 'separator' },
      cmd('Settings…', 'CmdOrCtrl+,', 'settings'),
      { type: 'separator' },
      { label: t('Close window'), accelerator: 'CmdOrCtrl+W', role: 'close' },
      { label: t('Quit'), accelerator: 'CmdOrCtrl+Q', role: 'quit' },
    ] },
    { label: t('Edit'), submenu: [{ role: 'copy', label: t('Copy') }, { role: 'paste', label: t('Paste') }, { role: 'selectAll', label: t('Select all') }, { type: 'separator' }, cmd('Find…', 'CmdOrCtrl+F', 'find')] },
    { label: t('Go'), submenu: [cmd('Back', 'Alt+Left', 'back'), cmd('Forward', 'Alt+Right', 'forward'), cmd('Go to file', 'CmdOrCtrl+P', 'goto')] },
    { label: t('View'), submenu: [
      cmd('Reload', 'CmdOrCtrl+R', 'reload'),
      cmd('Toggle file tree', 'CmdOrCtrl+B', 'sidebar'),
      cmd('Toggle outline', 'CmdOrCtrl+Shift+L', 'outline'),
      cmd('Toggle preview / code', 'CmdOrCtrl+U', 'toggle-code'),
      { type: 'separator' },
      { label: t('Zoom in'), accelerator: 'CmdOrCtrl+Plus', click: zoom(0.5) },
      { label: t('Zoom in'), accelerator: 'CmdOrCtrl+=', visible: false, acceleratorWorksWhenHidden: true, click: zoom(0.5) },
      { label: t('Zoom out'), accelerator: 'CmdOrCtrl+-', click: zoom(-0.5) },
      { label: t('Reset zoom'), accelerator: 'CmdOrCtrl+0', click: zoom(0) },
      { type: 'separator' }, { role: 'togglefullscreen', label: t('Toggle full screen') }, { role: 'toggleDevTools', label: t('Developer tools') },
    ] },
  ]));
}

/* ---------- ipc ---------- */
const winOf = (e) => BrowserWindow.fromWebContents(e.sender);
function handle(name, fn) {
  ipcMain.handle(name, async (e, ...args) => {
    try { return { ok: true, value: await fn(e, ...args) }; } catch (err) { return { ok: false, error: err.message, code: err.code }; }
  });
}
function registerIpc() {
  handle('init', (e) => ({ settings, locale: locale(), initial: wins.get(e.sender.id)?.initial, platform: process.platform }));
  handle('settings', (e, patch) => {
    for (const k of ['mode', 'light', 'dark', 'lang', 'sidebar', 'sidebarWidth', 'outline']) if (k in patch) settings[k] = patch[k];
    saveSettings();
    if ('lang' in patch) buildMenu();
    if (['mode', 'light', 'dark', 'lang'].some((k) => k in patch)) {
      const { mode, light, dark, lang } = settings;
      for (const w of BrowserWindow.getAllWindows()) if (w.webContents !== e.sender) w.webContents.send('settings', { mode, light, dark, lang }, locale());
    }
    return locale();
  });
  // themeSource drives prefers-color-scheme, so <picture> dark/light sources work as on GitHub.
  handle('theme-source', (_e, s) => { nativeTheme.themeSource = ['light', 'dark'].includes(s) ? s : 'system'; });
  handle('open', async (e, p, root) => {
    const r = await F.open(p, root);
    addRecent(r.path);
    watch(e.sender, r.path);
    winOf(e)?.setTitle(`${r.name} · MD Reader`);
    return r;
  });
  handle('list', (_e, dir) => F.list(dir));
  handle('walk', (_e, root) => F.walk(root));
  handle('resolve', (_e, base, root, href) => F.resolveHref(base, root, href));
  handle('new-window', (_e, p, hash) => { createWindow(p, hash); });
  handle('external', async (_e, url) => {
    if (/^(https?|mailto):/i.test(url)) await shell.openExternal(url);
  });
  handle('reveal', (_e, p) => shell.showItemInFolder(p));
  handle('copy', (_e, t) => clipboard.writeText(String(t)));
  handle('recent', () => settings.recent.filter((p) => fs.existsSync(p)));
  handle('dialog', async (e, kind) => {
    const r = await dialog.showOpenDialog(winOf(e), kind === 'folder'
      ? { properties: ['openDirectory'] }
      : { properties: ['openFile'], filters: [{ name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'mdwn', 'mdx'] }, { name: t('All files'), extensions: ['*'] }] });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('download', async (e, p) => {
    const r = await dialog.showSaveDialog(winOf(e), { defaultPath: path.join(app.getPath('downloads'), path.basename(p)) });
    if (r.canceled || path.resolve(r.filePath) === path.resolve(p)) return false;
    await fsp.copyFile(p, r.filePath);
    return true;
  });
  handle('pdf', async (e, p) => {
    const r = await dialog.showSaveDialog(winOf(e), {
      defaultPath: path.join(path.dirname(p), path.parse(p).name + '.pdf'), filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (r.canceled) return false;
    await fsp.writeFile(r.filePath, await e.sender.printToPDF({ pageSize: 'A4', printBackground: true, generateDocumentOutline: true }));
    return true;
  });
  handle('print', (e) => new Promise((res) => e.sender.print({ printBackground: true }, (ok) => res(ok))));
}

function watch(wc, p) {
  const st = wins.get(wc.id);
  if (!st) return;
  st.watcher?.close();
  st.watcher = null;
  let timer;
  try {
    // Watch the directory: many editors save by renaming a temp file over the original.
    const isDir = fs.statSync(p).isDirectory();
    st.watcher = fs.watch(isDir ? p : path.dirname(p), (_ev, name) => {
      if (!isDir && name && name !== path.basename(p)) return;
      clearTimeout(timer);
      timer = setTimeout(() => { if (!wc.isDestroyed()) wc.send('changed', p); }, 120);
    });
    st.watcher.on('error', () => {});
  } catch { /* not watchable, e.g. some network drives */ }
}

/* ---------- protocols ---------- */
function registerProtocols() {
  const forbidden = () => new Response('Not found', { status: 404 });
  protocol.handle('app', (req) => {
    const f = path.join(DIST, path.normalize(decodeURIComponent(new URL(req.url).pathname)));
    return f.startsWith(DIST + path.sep) ? net.fetch(pathToFileURL(f).href) : forbidden();
  });
  // local://f/?b=<base file>&r=<root>&s=<src> - images and media referenced by documents
  protocol.handle('local', async (req) => {
    const q = new URL(req.url).searchParams;
    const { path: f } = F.resolveHref(q.get('b'), q.get('r'), q.get('s'));
    if (!F.MEDIA.test(f)) return forbidden();
    try { return await net.fetch(pathToFileURL(f).href, { headers: req.headers }); } catch { return forbidden(); }
  });
}

/* ---------- lifecycle ---------- */
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.setAppUserModelId('io.github.mdreader');
  app.on('second-instance', (_e, argv, cwd) => createWindow(pathFromArgs(argv, cwd)));
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(() => {
    loadSettings();
    nativeTheme.themeSource = settings.mode === 'auto' ? 'system' : settings.mode;
    registerProtocols();
    registerIpc();
    buildMenu();
    createWindow(pathFromArgs(process.argv, process.cwd()));
  });
}
