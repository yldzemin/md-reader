import './app.css';
import { t, setLang, getLang } from './i18n.js';
import { renderMarkdown, highlightLines, drawDiagrams, copyButton, icon } from './render.js';

const api = window.api;
const $ = (id) => document.getElementById(id);
const main = $('main');
const side = $('side');
/** h('div.cls', {onclick, title}, ...children) */
function h(sel, props, ...kids) {
  const [tag, ...cls] = sel.split('.');
  const el = document.createElement(tag || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k in el && k !== 'list') el[k] = v; else el.setAttribute(k, v);
  }
  el.append(...kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}
const iconBtn = (name, title, onclick, cls = '', key = '') => h('button.icon-btn' + cls, { title: t(title) + key, 'aria-label': t(title), onclick }, icon(name));

let S; // settings
let cur = null; // open file/folder as returned by api.open
let view = 'preview'; // preview | code | raw
const hist = [];
let at = -1;
let token = 0;

/* ---------- toast ---------- */
let toastTimer;
function toast(msg) {
  $('toast').textContent = msg;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4000);
}
const guard = (p) => p.catch((e) => toast(e.code === 'ENOENT' ? t('File not found') : e.message));

/* ---------- themes ---------- */
const THEMES = {
  light: { light: 'Light default', light_high_contrast: 'Light high contrast', light_colorblind: 'Light Protanopia & Deuteranopia', light_tritanopia: 'Light Tritanopia', sepia: 'Sepia', mint: 'Mint' },
  dark: { dark: 'Dark default', dark_dimmed: 'Soft dark', dark_high_contrast: 'Dark high contrast', dark_colorblind: 'Dark Protanopia & Deuteranopia', dark_tritanopia: 'Dark Tritanopia', nord: 'Nord', dracula: 'Dracula', midnight: 'Midnight' },
};
// Palettes in palettes.css are layered over GitHub's default light/dark theme.
const PALETTES = new Set(['sepia', 'mint', 'nord', 'dracula', 'midnight']);
const themeAttrs = (mode, id) => ({ 'data-color-mode': mode, [`data-${mode}-theme`]: PALETTES.has(id) ? mode : id, 'data-palette': PALETTES.has(id) ? id : null });
const prefersDark = matchMedia('(prefers-color-scheme: dark)');
function applyTheme(force) {
  const root = document.documentElement;
  const mode = force || (S.mode === 'auto' ? (prefersDark.matches ? 'dark' : 'light') : S.mode);
  const changed = root.dataset.colorMode !== mode;
  root.dataset.colorMode = mode;
  for (const [k, v] of Object.entries(themeAttrs(mode, force ? 'light' : S[mode]))) if (v) root.setAttribute(k, v); else root.removeAttribute(k);
  if (S && $('top').childElementCount) drawTop();
  return changed ? drawDiagrams(main) : Promise.resolve();
}
async function setTheme(patch) {
  Object.assign(S, patch);
  api.settings(patch);
  await api.themeSource(S.mode);
  applyTheme();
}
prefersDark.addEventListener('change', () => applyTheme());

/* ---------- menus ---------- */
function openMenu(anchor, items) {
  closeMenu();
  const menu = h('div.menu', { role: 'menu' }, items.map((it) => {
    if (it === '-') return h('hr');
    if (it.heading) return h('div.label', null, t(it.heading));
    return h('button', { role: 'menuitem', onclick: () => { closeMenu(); it.run(); } },
      'checked' in it ? (it.checked ? icon('check') : h('span', { style: 'width:16px' })) : it.icon && icon(it.icon),
      it.swatch && h('span.swatch', themeAttrs(...it.swatch)), t(it.label), it.key && h('span.k', null, it.key));
  }));
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  menu.style.top = r.bottom + 4 + 'px';
  menu.style.left = Math.max(8, Math.min(r.left, innerWidth - menu.offsetWidth - 8)) + 'px';
  menu.querySelector('button')?.focus();
  menu.onkeydown = (e) => {
    const b = [...menu.querySelectorAll('button')];
    const i = b.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') b[(i + 1) % b.length].focus();
    else if (e.key === 'ArrowUp') b[(i - 1 + b.length) % b.length].focus();
    else if (e.key === 'Escape') { closeMenu(); anchor.focus(); } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  setTimeout(() => addEventListener('mousedown', outside), 0);
}
const outside = (e) => { if (!e.target.closest('.menu')) closeMenu(); };
function closeMenu() {
  document.querySelector('.menu')?.remove();
  removeEventListener('mousedown', outside);
}
const themeMenu = (e) => openMenu(e.currentTarget, [
  { heading: 'Appearance' },
  { label: 'Sync with system', checked: S.mode === 'auto', run: () => setTheme({ mode: 'auto' }) }, '-',
  ...['light', 'dark'].flatMap((m) => [{ heading: m === 'light' ? 'Light themes' : 'Dark themes' },
    ...Object.entries(THEMES[m]).map(([id, label]) => ({ label, swatch: [m, id], checked: S[m] === id && (S.mode === m || S.mode === 'auto'),
      // While syncing, picking a theme sets it for its own mode, as in GitHub's settings.
      run: () => setTheme(S.mode === 'auto' ? { [m]: id, ...((prefersDark.matches ? 'dark' : 'light') === m ? {} : { mode: m }) } : { mode: m, [m]: id }) }))]),
  '-', { label: 'Settings…', icon: 'gear', key: 'Ctrl+,', run: openSettings },
]);
const mainMenu = (e) => openMenu(e.currentTarget, [
  { label: 'Open file…', icon: 'file', key: 'Ctrl+O', run: () => command('open-file') },
  { label: 'Open folder…', icon: 'file-directory-fill', key: 'Ctrl+Shift+O', run: () => command('open-folder') },
  { label: 'New window', icon: 'link-external', key: 'Ctrl+N', run: () => api.newWindow(null) },
  ...(cur ? ['-',
    { label: 'Find in page', icon: 'search', key: 'Ctrl+F', run: () => command('find') },
    { label: 'Export as PDF…', icon: 'download', key: 'Ctrl+Shift+E', run: () => command('pdf') },
    { label: 'Print…', icon: 'file', key: 'Ctrl+Shift+P', run: () => command('print') },
    { label: 'Show in file manager', icon: 'file-directory-open-fill', run: () => api.reveal(cur.path) }] : []),
  '-', { label: 'Settings…', icon: 'gear', key: 'Ctrl+,', run: openSettings },
]);

/* ---------- settings ---------- */
function openSettings() {
  document.querySelector('dialog')?.remove();
  const dlg = h('dialog.settings', { 'aria-label': t('Settings'), onclose: () => dlg.remove(), onclick: (e) => { if (e.target === dlg) dlg.close(); } });
  const draw = () => {
    const choice = (name, value, label, checked, run, extra) => h('label.choice', null,
      h('input', { type: 'radio', name, value, checked, onchange: async () => { await run(); draw(); dlg.querySelector(`input[name="${name}"][value="${value}"]`)?.focus(); } }), extra, h('span', null, label));
    const card = (m, id, label) => {
      const pv = h('span.preview', themeAttrs(m, id), h('i.bar'), h('i.t1'), h('i.t2'), h('i.t3'), h('i.dots', null, h('b.a'), h('b.g'), h('b.p'), h('b.r')));
      const el = choice('theme-' + m, id, t(label), S[m] === id, () => setTheme({ [m]: id, ...(S.mode === 'auto' ? {} : { mode: m }) }), pv);
      el.classList.add('card');
      return el;
    };
    const top = dlg.querySelector('.body')?.scrollTop || 0;
    dlg.replaceChildren(
      h('div.head', null, h('h2', null, t('Settings')), iconBtn('x', 'Close', () => dlg.close(), '.sm')),
      h('div.body', null,
        h('h3', null, t('Language')),
        h('div.row', null, [['auto', t('System language')], ['tr', 'Türkçe'], ['en', 'English']].map(([v, l]) => choice('lang', v, l, S.lang === v, () => setLanguage(v)))),
        h('h3', null, t('Theme mode')),
        h('div.row', null, [['auto', 'Sync with system'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => choice('mode', v, t(l), S.mode === v, () => setTheme({ mode: v })))),
        ['light', 'dark'].map((m) => [h('h3', null, t(m === 'light' ? 'Light themes' : 'Dark themes')),
          S.mode === 'auto' && h('p.muted', null, t(m === 'light' ? 'Used when the system is light.' : 'Used when the system is dark.')),
          h('div.cards', null, Object.entries(THEMES[m]).map(([id, l]) => card(m, id, l)))])));
    dlg.querySelector('.body').scrollTop = top;
  };
  draw();
  document.body.append(dlg);
  dlg.showModal();
}
async function setLanguage(lang) {
  S.lang = lang;
  await relabel(await api.settings({ lang }));
}
async function relabel(locale) {
  setLang(locale);
  buildFindBar();
  if (!cur) return welcome();
  const y = main.scrollTop;
  drawTop();
  await drawSide(true);
  await drawMain(++token);
  main.scrollTop = y;
  return undefined;
}

/* ---------- header ---------- */
function drawTop() {
  $('top').replaceChildren(
    iconBtn('three-bars', 'Menu', mainMenu, '.bordered'),
    h('span.logo', null, icon('markdown')),
    ...(cur ? [h('button.repo', { title: cur.root, onclick: () => go(cur.root) }, cur.crumbs[0].name)] : [h('strong', null, 'MD Reader')]),
    h('span.grow'),
    ...(cur ? [h('button.nav-search', { onclick: () => command('goto') }, icon('search'), h('span', null, t('Go to file')), h('kbd.hint', null, 't'))] : []),
    Object.assign(iconBtn('arrow-left', 'Back', () => step(-1), '', ' (Alt+←)'), { disabled: at <= 0 }),
    Object.assign(iconBtn('arrow-right', 'Forward', () => step(1), '', ' (Alt+→)'), { disabled: at >= hist.length - 1 }),
    iconBtn(document.documentElement.dataset.colorMode === 'dark' ? 'moon' : 'sun', 'Appearance', themeMenu, '.bordered'),
  );
}

/* ---------- file tree ---------- */
let treeRoot = null;
let treeEl = null;
let files = null;
const openDirs = new Set();
const isImage = (n) => /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i.test(n);
const fileIcon = (n) => icon(isImage(n) ? 'file-media' : 'file');
/** Click opens here; Ctrl+click or middle click opens a new window. */
function opener(p, hash = '') {
  const run = (e) => { e.preventDefault(); if (e.ctrlKey || e.button === 1) api.newWindow(p, hash); else go(p, hash); };
  return { href: '#', onclick: run, onauxclick: (e) => { if (e.button === 1) run(e); } };
}
async function branchRows(dir, depth) {
  const out = [];
  for (const e of await api.list(dir)) {
    const pad = `padding-left:${8 + depth * 12}px`;
    if (!e.dir) { out.push(h('a.row', { ...opener(e.path), style: pad, title: e.name, 'data-path': e.path }, h('span.tog'), fileIcon(e.name), h('span.n', null, e.name))); continue; }
    const kids = h('div');
    const tog = h('span.tog', null, icon('chevron-right'));
    const ic = h('span', null, icon('file-directory-fill'));
    const set = async (on) => {
      openDirs[on ? 'add' : 'delete'](e.path);
      tog.replaceChildren(icon(on ? 'chevron-down' : 'chevron-right'));
      ic.replaceChildren(icon(on ? 'file-directory-open-fill' : 'file-directory-fill'));
      kids.replaceChildren(...(on ? await branchRows(e.path, depth + 1).catch(() => []) : []));
      markTree(false);
    };
    tog.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); set(!openDirs.has(e.path)); };
    const nav = opener(e.path);
    const row = h('a.row', { ...nav, onclick: (ev) => { nav.onclick(ev); if (!ev.ctrlKey && !openDirs.has(e.path)) set(true); }, style: pad, title: e.name, 'data-path': e.path }, tog, ic, h('span.n', null, e.name));
    if (openDirs.has(e.path)) await set(true);
    out.push(row, kids);
  }
  return out;
}
function markTree(scroll = true) {
  for (const r of side.querySelectorAll('.row[data-path]')) {
    const on = r.dataset.path === cur?.path;
    r.classList.toggle('on', on);
    if (on && scroll) r.scrollIntoView({ block: 'nearest' });
  }
}
async function drawSide(force) {
  side.style.width = S.sidebarWidth + 'px';
  side.hidden = $('resizer').hidden = !S.sidebar || !cur;
  if (!cur || side.hidden) return;
  const missing = cur.crumbs.slice(1, -1).filter((c) => !openDirs.has(c.path));
  missing.forEach((c) => openDirs.add(c.path));
  if (!force && treeRoot === cur.root && !missing.length && treeEl) { if (!$('goto').value) markTree(); return; }
  if (treeRoot !== cur.root) files = null;
  treeRoot = cur.root;
  const input = h('input', { id: 'goto', placeholder: t('Go to file'), spellcheck: false, 'aria-label': t('Go to file') });
  treeEl = h('div.tree', null, await branchRows(cur.root, 0));
  const results = h('div.tree', { hidden: true });
  let pick = 0;
  const show = () => {
    results.querySelectorAll('.row').forEach((r, i) => { r.classList.toggle('on', i === pick); if (i === pick) r.scrollIntoView({ block: 'nearest' }); });
  };
  const close = () => { input.value = ''; results.hidden = true; treeEl.hidden = false; markTree(); };
  input.oninput = async () => {
    const q = input.value.trim();
    if (!q) return close();
    files ??= await api.walk(cur.root);
    if (input.value.trim() !== q) return;
    const hits = search(files, q);
    results.replaceChildren(...(hits.length ? hits.map((f) => {
      const o = opener(f.path);
      return h('a.row.hit', { ...o, onclick: (e) => { o.onclick(e); close(); }, title: f.rel }, fileIcon(f.rel), h('span.n', null, h('bdi', null, f.rel)));
    }) : [h('div.empty', null, t('No matches found'))]));
    results.hidden = false;
    treeEl.hidden = true;
    pick = 0;
    show();
  };
  input.onkeydown = (e) => {
    const n = results.querySelectorAll('.row').length;
    if (e.key === 'ArrowDown') pick = Math.min(n - 1, pick + 1);
    else if (e.key === 'ArrowUp') pick = Math.max(0, pick - 1);
    else if (e.key === 'Enter') { results.querySelectorAll('.row')[pick]?.click(); main.focus(); } else if (e.key === 'Escape') { close(); main.focus(); } else return;
    e.preventDefault();
    show();
  };
  side.replaceChildren(
    h('div.head', null,
      h('div.title', null, iconBtn('sidebar-expand', 'Collapse file tree', () => command('sidebar'), '', ' (Ctrl+B)'), h('h2', null, t('Files'))),
      cur.branch && h('div.btn.branch', { title: t('Current branch') }, icon('git-branch'), h('span', null, cur.branch)),
      h('label.field', null, icon('search'), input, h('kbd.hint', null, 't'))),
    treeEl, results);
  markTree();
}
/** Subsequence match; prefers matches in the file name, contiguous runs and short paths. */
function search(list, q) {
  q = q.toLowerCase().replace(/\s+/g, '');
  const out = [];
  for (const f of list) {
    const s = f.rel.toLowerCase();
    const name = s.slice(s.lastIndexOf('/') + 1);
    let score;
    if (name.includes(q)) score = 1000 - name.indexOf(q);
    else if (s.includes(q)) score = 500;
    else {
      let i = 0;
      let gaps = 0;
      let last = -1;
      for (const c of q) { const j = s.indexOf(c, i); if (j < 0) { i = -1; break; } if (last >= 0) gaps += j - last - 1; last = j; i = j + 1; }
      if (i < 0) continue;
      score = 200 - gaps;
    }
    out.push([score - s.length / 100, f]);
  }
  return out.sort((a, b) => b[0] - a[0]).slice(0, 100).map((x) => x[1]);
}

/* ---------- navigation ---------- */
async function go(p, hash = '', { push = true, scroll = 0, keepView = false } = {}) {
  const my = ++token;
  let next;
  try { next = await api.open(p, cur?.root); } catch (e) { toast(e.code === 'ENOENT' ? `${t('File not found')}: ${p}` : e.message); return false; }
  if (my !== token) return false;
  if (push) {
    if (hist[at]) hist[at].scroll = main.scrollTop;
    hist.splice(at + 1);
    hist.push({ path: next.path, hash, scroll: 0 });
    at = hist.length - 1;
  }
  cur = next;
  if (!keepView) view = 'preview';
  drawTop();
  guard(drawSide());
  await drawMain(my);
  if (my !== token) return false;
  if (hash) jump(hash); else main.scrollTop = scroll;
  return true;
}
async function step(d) {
  const e = hist[at + d];
  if (!e) return;
  hist[at].scroll = main.scrollTop;
  at += d;
  await go(e.path, '', { push: false, scroll: e.scroll });
}
function jump(hash) {
  let id = hash;
  try { id = decodeURIComponent(hash); } catch { /* literal */ }
  const line = /^L(\d+)/.exec(id);
  if (line && main.querySelector('.code')) return main.querySelectorAll('.code .line')[line[1] - 1]?.querySelector('.ln').click();
  const art = main.querySelector('.markdown-body');
  if (!art) return undefined;
  for (const v of [id, id.toLowerCase(), hash]) {
    const k = CSS.escape('user-content-' + v);
    const el = art.querySelector(`[id="${k}"], [name="${k}"]`);
    if (el) {
      for (let d = el.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
      (el.classList.contains('anchor') ? el.parentElement : el).scrollIntoView({ block: 'start' });
      return true;
    }
  }
  if (id === 'top' || id === '') main.scrollTop = 0;
  return undefined;
}

/* ---------- main column ---------- */
const fmtSize = (n) => (n < 1024 ? `${n} ${t('Bytes')}` : n < 1048576 ? `${+(n / 1024).toFixed(2)} KB` : `${+(n / 1048576).toFixed(2)} MB`);
function ago(ms) {
  if (!ms) return '';
  const s = (Date.now() - ms) / 1000;
  const f = new Intl.RelativeTimeFormat(getLang(), { numeric: 'auto' });
  for (const [u, n] of [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]]) if (s >= n) return f.format(-Math.floor(s / n), u);
  return t('now');
}
function crumbs() {
  const out = [];
  cur.crumbs.forEach((c, i) => {
    const last = i === cur.crumbs.length - 1;
    if (i) out.push(h('span.sep', null, '/'));
    out.push(last && i ? h('strong', null, c.name) : h('a', opener(c.path), c.name));
  });
  return h('div.crumbs', null, !S.sidebar && iconBtn('sidebar-collapse', 'Expand file tree', () => command('sidebar'), '', ' (Ctrl+B)'), out, copyButton(() => cur.rel || cur.path));
}
async function codeView(text, name) {
  const src = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  const hl = src.length < 600000 ? await highlightLines(src, name) : null;
  const rows = (hl || src.split('\n')).map((l, i) => h('div.line', null, h('span.ln', null, String(i + 1)), h('span.tx', null, l)));
  let from = 0;
  const el = h('div.code', { onclick: (e) => {
    const ln = e.target.closest('.ln');
    if (!ln) return;
    const i = rows.indexOf(ln.parentElement);
    if (!e.shiftKey) from = i;
    rows.forEach((r, j) => r.classList.toggle('sel', j >= Math.min(from, i) && j <= Math.max(from, i)));
    if (!e.isTrusted) ln.scrollIntoView({ block: 'center' });
  } }, rows);
  return el;
}
async function drawMain(my = token) {
  const page = h('div.page', null, crumbs());
  const cols = h('div.columns');
  page.append(cols);
  let art = null;
  if (cur.kind === 'dir') {
    const parent = cur.crumbs.at(-2);
    const stack = h('div.stack', null, h('div.box', null, h('table.files', null,
      h('thead', null, h('tr', null, h('th', null, t('Name')), h('th', null, t('Last modified')))),
      h('tbody', null,
        parent && h('tr', null, h('td', { colSpan: 2 }, h('a', opener(parent.path), icon('file-directory-fill'), '..'))),
        cur.entries.map((e) => h('tr', null, h('td', null, e.dir ? icon('file-directory-fill') : fileIcon(e.name), h('a', { ...opener(e.path), title: e.name }, e.name)), h('td', null, ago(e.mtime))))))));
    if (cur.readme) {
      const r = cur.readme;
      art = r.markdown ? await renderMarkdown(r.text, { base: r.path, root: cur.root }) : h('pre.raw', null, r.text);
      stack.append(h('div.box.readme', null,
        h('div.toolbar', null, h('div.tabs', null, h('a.tab', { ...opener(r.path), title: r.name }, icon('book'), h('span', { style: 'color:var(--fgColor-default)' }, 'README'))), h('span.grow'), r.markdown && outlineBtn()),
        h('div.doc', null, art)));
    }
    cols.append(stack);
  } else {
    const bar = h('div.toolbar');
    const box = h('div.box', null, bar);
    const isText = cur.kind === 'text';
    const info = [];
    if (isText) {
      const lines = cur.text ? cur.text.replace(/\r?\n$/, '').split('\n') : [];
      info.push(t('{0} lines ({1} loc)', lines.length, lines.filter((l) => l.trim()).length));
    }
    info.push(fmtSize(cur.size));
    if (cur.markdown) {
      const seg = (v, label) => h('button', { 'aria-pressed': String(view === v), 'data-t': label, onclick: () => setView(v) }, label);
      bar.append(h('div.segmented', { role: 'group', 'aria-label': t('File view') }, seg('preview', t('Preview')), seg('code', t('Code'))));
    } else if (isText) bar.append(h('div.segmented', null, h('button', { 'aria-pressed': String(view !== 'raw'), 'data-t': t('Code'), onclick: () => setView('code') }, t('Code'))));
    bar.append(h('span.meta', null, info.join(' · ')), h('span.grow'));
    bar.append(h('div.group', null,
      isText && h('button.btn.sm', { onclick: () => setView(view === 'raw' ? 'preview' : 'raw'), title: t('View raw file') }, t('Raw')),
      isText && h('button.btn.sm', { title: t('Copy raw file'), 'aria-label': t('Copy raw file'), onclick: async (e) => {
        const b = e.currentTarget;
        await api.copy(cur.text);
        b.replaceChildren(icon('check', 'color-success'));
        setTimeout(() => b.replaceChildren(icon('copy')), 2000);
      } }, icon('copy')),
      h('button.btn.sm', { title: t('Download raw file'), 'aria-label': t('Download raw file'), onclick: () => guard(api.download(cur.path)) }, icon('download'))));
    if (cur.markdown && view === 'preview') bar.append(outlineBtn());
    if (cur.kind === 'image') box.append(h('div.center', null, h('img', { alt: cur.name, src: `local://f/?${new URLSearchParams({ b: cur.path, r: cur.root, s: encodeURIComponent(cur.name), v: Date.now() })}` })));
    else if (!isText) box.append(h('div.center.muted', null, t('This file can’t be shown here: it is binary or too large.')));
    else if (view === 'raw') box.append(h('pre.raw', null, cur.text));
    else if (cur.markdown && view === 'preview') {
      art = await renderMarkdown(cur.text, { base: cur.path, root: cur.root });
      box.append(h('div.doc', null, art));
    } else box.append(await codeView(cur.text, cur.markdown ? 'markdown' : cur.name));
    cols.append(box);
  }
  if (my !== token) return;
  main.replaceChildren(page);
  drawOutline();
  if (!$('find').hidden) runFind(false);
  if (art) await drawDiagrams(art);
}
async function setView(v) {
  if (view === v) return;
  view = v;
  await drawMain(++token);
  main.scrollTop = 0;
}
main.addEventListener('click', onLink);
main.addEventListener('auxclick', (e) => { if (e.button === 1) onLink(e); });
async function onLink(e) {
  const a = e.target.closest('.markdown-body a[href]');
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute('href');
  const other = e.ctrlKey || e.button === 1;
  const base = cur.kind === 'dir' ? cur.readme.path : cur.path;
  if (href.startsWith('#')) {
    if (other) { api.newWindow(base, href.slice(1)); return; }
    hist[at].scroll = main.scrollTop;
    if (jump(href.slice(1))) { hist.splice(at + 1); hist.push({ path: cur.path, hash: href.slice(1), scroll: main.scrollTop }); at++; drawTop(); }
    return;
  }
  if (href.startsWith('local:')) {
    const to = await api.resolve(base, cur.root, new URL(href).searchParams.get('s'));
    if (other) api.newWindow(to.path); else go(to.path);
    return;
  }
  if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) { guard(api.external(href.replace(/^\/\//, 'https://'))); return; }
  const to = await api.resolve(base, cur.root, href);
  if (other) api.newWindow(to.path, to.hash); else go(to.path, to.hash);
}

/* ---------- outline ---------- */
const outlineBtn = () => h('button.icon-btn.sm', { id: 'outline-btn', title: t('Outline'), 'aria-label': t('Outline'), 'aria-pressed': String(S.outline), onclick: () => command('outline') }, icon('list-unordered'));
let spy = [];
function drawOutline() {
  main.querySelector('.outline')?.remove();
  spy = [];
  $('outline-btn')?.setAttribute('aria-pressed', String(S.outline));
  const heads = [...main.querySelectorAll('.markdown-body .markdown-heading')].filter((x) => x.querySelector('.anchor'));
  if (!S.outline || !$('outline-btn')) return;
  const min = Math.min(...heads.map((x) => +x.firstElementChild.tagName[1]));
  const items = h('div.items', null, heads.length ? heads.map((x) => {
    const a = h('a', { href: '#', title: x.firstElementChild.textContent, style: `padding-left:${8 + (x.firstElementChild.tagName[1] - min) * 16}px`,
      onclick: (e) => { e.preventDefault(); jump(x.querySelector('.anchor').getAttribute('href').slice(1)); } }, x.firstElementChild.textContent.trim());
    spy.push([x, a]);
    return a;
  }) : h('div.muted', { style: 'padding:8px' }, t('No headings')));
  main.querySelector('.columns').append(h('nav.outline', { 'aria-label': t('Outline') },
    h('div.head', null, t('Outline'), iconBtn('x', 'Close', () => command('outline'), '.sm')),
    h('label.field', null, h('input', { placeholder: t('Filter headings'), 'aria-label': t('Filter headings'), oninput: (e) => {
      const q = e.target.value.toLowerCase();
      for (const [, a] of spy) a.hidden = !a.textContent.toLowerCase().includes(q);
    } })), items));
  onScroll();
}
function onScroll() {
  if (!spy.length) return;
  const y = main.getBoundingClientRect().top + 120;
  let on = 0;
  spy.forEach(([x], i) => { if (x.getBoundingClientRect().top <= y) on = i; });
  spy.forEach(([, a], i) => a.classList.toggle('on', i === on));
}
main.addEventListener('scroll', () => requestAnimationFrame(onScroll), { passive: true });

/* ---------- find in page ---------- */
const findInput = h('input', { spellcheck: false });
const findCount = h('span.count');
function buildFindBar() {
  findInput.placeholder = t('Find in page');
  findInput.setAttribute('aria-label', t('Find in page'));
  $('find').replaceChildren(findInput, findCount, iconBtn('chevron-up', 'Previous', () => moveFind(-1), '.sm'), iconBtn('chevron-down', 'Next', () => moveFind(1), '.sm'), iconBtn('x', 'Close', closeFind, '.sm'));
}
let ranges = [];
let findAt = 0;
function runFind(scroll = true) {
  CSS.highlights.clear();
  ranges = [];
  // Length-preserving fold: "İ".toLowerCase() is two UTF-16 units and would shift offsets.
  const fold = (s) => s.replace(/[İIı]/g, 'i').toLowerCase();
  const q = fold(findInput.value);
  const scope = main.querySelector('.doc, .code, .raw');
  if (q && scope) {
    const nodes = [];
    let text = '';
    const w = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, (n) => (n.parentElement.closest('.ln, svg, style, .katex-mathml, .sr-only') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
    let block = null;
    while (w.nextNode()) {
      const b = w.currentNode.parentElement.closest('p,li,td,th,h1,h2,h3,h4,h5,h6,pre,.line,summary,div');
      if (b !== block) { text += '\u0000'; block = b; }
      nodes.push([text.length, w.currentNode]);
      text += w.currentNode.data;
    }
    text = fold(text);
    let k = 0;
    const locate = (pos) => { while (k + 1 < nodes.length && nodes[k + 1][0] <= pos) k++; return [nodes[k][1], pos - nodes[k][0]]; };
    for (let i = text.indexOf(q); i >= 0 && ranges.length < 5000; i = text.indexOf(q, i + q.length)) {
      const r = new Range();
      r.setStart(...locate(i));
      const [n, o] = locate(i + q.length - 1);
      r.setEnd(n, o + 1);
      ranges.push(r);
    }
  }
  findAt = scroll ? 0 : Math.min(findAt, Math.max(0, ranges.length - 1));
  paintFind(scroll);
}
function paintFind(scroll) {
  findCount.textContent = findInput.value ? `${ranges.length ? findAt + 1 : 0}/${ranges.length}` : '';
  if (!ranges.length) return;
  CSS.highlights.set('find', new Highlight(...ranges));
  const c = new Highlight(ranges[findAt]);
  c.priority = 1;
  CSS.highlights.set('find-current', c);
  if (!scroll) return;
  const host = ranges[findAt].startContainer.parentElement;
  for (let d = host.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
  host.scrollIntoView({ block: 'center' });
}
function moveFind(d) { if (ranges.length) { findAt = (findAt + d + ranges.length) % ranges.length; paintFind(true); } }
function closeFind() { $('find').hidden = true; CSS.highlights.clear(); main.focus(); }
findInput.oninput = () => runFind();
findInput.onkeydown = (e) => {
  if (e.key === 'Enter') moveFind(e.shiftKey ? -1 : 1);
  if (e.key === 'Escape') { e.stopPropagation(); closeFind(); }
};

/* ---------- commands ---------- */
async function forPaper(fn) {
  // GitHub prints in the light theme.
  if (!$('find').hidden) closeFind();
  if (view !== 'preview') await setView('preview');
  await api.themeSource('light');
  await applyTheme('light');
  try { await fn(); } finally { await api.themeSource(S.mode); applyTheme(); }
}
async function command(name) {
  switch (name) {
    case 'open-file': case 'open-folder': { const p = await api.dialog(name.slice(5)); if (p) go(p); break; }
    case 'back': step(-1); break;
    case 'forward': step(1); break;
    case 'reload': reload(); break;
    case 'sidebar': S.sidebar = !S.sidebar; api.settings({ sidebar: S.sidebar }); if (cur) { guard(drawSide()); main.querySelector('.crumbs')?.replaceWith(crumbs()); } break;
    case 'outline': S.outline = !S.outline; api.settings({ outline: S.outline }); drawOutline(); break;
    case 'toggle-code': if (cur?.markdown) setView(view === 'preview' ? 'code' : 'preview'); break;
    case 'find': if (cur) { $('find').hidden = false; findInput.focus(); findInput.select(); runFind(false); } break;
    case 'goto': if (cur) { if (!S.sidebar) { S.sidebar = true; api.settings({ sidebar: true }); await drawSide(); main.querySelector('.crumbs')?.replaceWith(crumbs()); } $('goto')?.focus(); $('goto')?.select(); } break;
    case 'settings': openSettings(); break;
    case 'pdf': if (cur) guard(forPaper(async () => { if (await api.pdf(cur.path)) toast(t('PDF saved')); })); break;
    case 'print': if (cur) guard(forPaper(() => api.print())); break;
    default:
  }
}
async function reload() {
  if (!cur) return;
  const y = main.scrollTop;
  files = null;
  if (await go(cur.path, '', { push: false, scroll: y, keepView: true })) guard(drawSide(true));
}
api.onCmd(command);
api.onSettings((patch, locale) => {
  Object.assign(S, patch);
  applyTheme();
  if (locale !== getLang()) relabel(locale);
});
api.onChanged(async (p) => {
  if (p !== cur?.path) return;
  const y = main.scrollTop;
  await go(p, '', { push: false, scroll: y, keepView: true });
});
addEventListener('keydown', (e) => {
  if (e.target.matches('input') || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 't' || e.key === '/') { e.preventDefault(); command('goto'); }
  if (e.key === 'Escape') { closeMenu(); if (!$('find').hidden) closeFind(); }
});
for (const ev of ['dragover', 'dragleave', 'drop']) {
  addEventListener(ev, (e) => {
    e.preventDefault();
    document.body.classList.toggle('drag', ev === 'dragover');
    if (ev === 'drop' && e.dataTransfer.files[0]) go(api.pathOf(e.dataTransfer.files[0]));
  });
}
$('resizer').onpointerdown = (e) => {
  $('resizer').setPointerCapture(e.pointerId);
  $('resizer').onpointermove = (m) => { S.sidebarWidth = Math.round(Math.max(200, Math.min(innerWidth * 0.5, m.clientX))); side.style.width = S.sidebarWidth + 'px'; };
  $('resizer').onpointerup = () => { $('resizer').onpointermove = null; api.settings({ sidebarWidth: S.sidebarWidth }); };
};

/* ---------- start ---------- */
async function welcome() {
  drawTop();
  drawSide();
  const recent = await api.recent();
  const logo = icon('markdown');
  logo.setAttribute('width', 64);
  logo.setAttribute('height', 64);
  main.replaceChildren(h('div.welcome', null, logo, h('h1', null, t('Open a Markdown file')), h('div.muted', null, t('Drop a file or folder here, or choose one.')),
    h('div.actions', null, h('button.btn.primary', { onclick: () => command('open-file') }, t('Open file')), h('button.btn', { onclick: () => command('open-folder') }, t('Open folder'))),
    recent.length ? h('div.recent', null, h('h2', null, t('Recent')), recent.map((p) => h('a', { ...opener(p), title: p }, icon('history'), p.split(/[\\/]/).pop(), h('span.muted', null, p)))) : null));
}
const boot = await api.init();
S = boot.settings;
setLang(boot.locale);
buildFindBar();
applyTheme();
if (boot.platform !== 'win32') addEventListener('mouseup', (e) => { if (e.button === 3) step(-1); if (e.button === 4) step(1); });
if (!boot.initial || !(await go(boot.initial.path, boot.initial.hash))) await welcome();
