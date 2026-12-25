'use strict';
const fsp = require('fs/promises');
const fs = require('fs');
const path = require('path');

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i;
const MEDIA = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif|mp4|webm|mov|ogg|mp3|wav)$/i;
const MARKDOWN = /\.(md|markdown|mdown|mkdn?|mdwn|mdx)$/i;
const MAX_TEXT = 20 * 1024 * 1024;
const SKIP = new Set(['.git', 'node_modules', '.venv', '__pycache__']);
const byName = new Intl.Collator(undefined, { numeric: false, sensitivity: 'variant' }).compare;

function gitRoot(dir) {
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    if (path.dirname(d) === d) return null;
  }
}
function branchOf(root) {
  try {
    const head = fs.readFileSync(path.join(root, '.git', 'HEAD'), 'utf8').trim();
    return head.startsWith('ref: refs/heads/') ? head.slice(16) : head.slice(0, 7);
  } catch { return null; }
}
function inside(root, p) {
  const r = path.relative(root, p);
  return r === '' || (!path.isAbsolute(r) && r.split(path.sep)[0] !== '..');
}
function decode(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  if (buf.subarray(0, 8000).includes(0)) return null;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1254').decode(buf); }
}
async function list(dir) {
  const out = [];
  for (const d of await fsp.readdir(dir, { withFileTypes: true })) {
    if (d.name === '.git') continue;
    const p = path.join(dir, d.name);
    let isDir = d.isDirectory();
    let mtime = 0;
    try { const s = await fsp.stat(p); isDir = s.isDirectory(); mtime = s.mtimeMs; } catch { /* broken link */ }
    out.push({ name: d.name, path: p, dir: isDir, mtime });
  }
  return out.sort((a, b) => b.dir - a.dir || byName(a.name, b.name));
}
/** Every file below root, for "Go to file". Capped so that opening a home folder stays fast. */
async function walk(root, cap = 20000) {
  const out = [];
  const queue = [root];
  while (queue.length && out.length < cap) {
    const dir = queue.shift();
    let ents;
    try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const d of ents) {
      const p = path.join(dir, d.name);
      if (d.isDirectory()) { if (!SKIP.has(d.name)) queue.push(p); } else out.push({ path: p, rel: path.relative(root, p).split(path.sep).join('/') });
    }
  }
  return out.slice(0, cap);
}
async function open(p, currentRoot) {
  p = path.resolve(p);
  const st = await fsp.stat(p);
  const dir = st.isDirectory() ? p : path.dirname(p);
  const root = currentRoot && inside(currentRoot, p) ? currentRoot : gitRoot(dir) || dir;
  const rel = path.relative(root, p);
  const crumbs = [{ name: path.basename(root) || root, path: root }];
  let acc = root;
  for (const s of rel ? rel.split(path.sep) : []) { acc = path.join(acc, s); crumbs.push({ name: s, path: acc }); }
  const res = { path: p, name: path.basename(p) || p, root, branch: branchOf(root), rel: rel.split(path.sep).join('/'), crumbs, size: st.size, markdown: MARKDOWN.test(p) };
  if (st.isDirectory()) {
    res.kind = 'dir';
    res.entries = await list(p);
    const pick = res.entries.filter((e) => !e.dir && /^readme(\.(md|markdown|mdown|mkdn?|txt))?$/i.test(e.name))
      .sort((a, b) => MARKDOWN.test(b.name) - MARKDOWN.test(a.name))[0];
    if (pick) {
      const text = decode(await fsp.readFile(pick.path));
      if (text !== null) res.readme = { path: pick.path, name: pick.name, text, markdown: MARKDOWN.test(pick.name) };
    }
    return res;
  }
  if (IMAGE.test(p)) return { ...res, kind: 'image' };
  if (st.size > MAX_TEXT) return { ...res, kind: 'binary' };
  const text = decode(await fsp.readFile(p));
  return text === null ? { ...res, kind: 'binary' } : { ...res, kind: 'text', text };
}
/** Resolve a relative link the way GitHub does: "/x" is relative to the repository root. */
function resolveHref(base, root, href) {
  const i = href.indexOf('#');
  const hash = i < 0 ? '' : href.slice(i + 1);
  let rel = (i < 0 ? href : href.slice(0, i)).replace(/\?.*$/, '');
  try { rel = decodeURIComponent(rel); } catch { /* keep literal */ }
  const from = rel.startsWith('/') ? root : path.dirname(base);
  // "./" + rel keeps absolute and drive/UNC paths from escaping to another volume.
  return { path: rel ? path.join(from, './' + rel) : base, hash };
}
module.exports = { open, list, walk, resolveHref, gitRoot, decode, MEDIA };
