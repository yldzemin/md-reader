// Turns sanitized HTML into the final article: links, images, highlighting, math, diagrams.
import DOMPurify from 'dompurify';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { common, createStarryNight } from '@wooorm/starry-night';
import { t } from './i18n.js';
import { toHtml, createSanitizer, icons } from './markdown.js';

const sanitize = createSanitizer(DOMPurify);
const wasm = { getOnigurumaUrlFetch: () => new URL('app://bundle/onig.wasm') };

export function icon(name, cls = '') {
  const t = document.createElement('template');
  t.innerHTML = icons[name];
  const svg = t.content.firstElementChild;
  svg.setAttribute('aria-hidden', 'true');
  if (cls) svg.classList.add(...cls.split(' '));
  return svg;
}

/* ---------- syntax highlighting ---------- */
let commonReady;
let allReady;
async function highlighter(flag) {
  commonReady ??= createStarryNight(common, wasm);
  let sn = await commonReady;
  let scope = sn.flagToScope(flag);
  if (!scope) {
    allReady ??= import('./all-grammars.js').then((m) => createStarryNight(m.default, wasm));
    sn = await allReady;
    scope = sn.flagToScope(flag);
  }
  return scope ? { sn, scope } : null;
}
function hast(node) {
  if (node.type === 'text') return document.createTextNode(node.value);
  const el = document.createElement('span');
  el.className = (node.properties.className || []).join(' ');
  el.append(...node.children.map(hast));
  return el;
}
/** Highlighted code split into one fragment per line. Null when the language is unknown. */
export async function highlightLines(text, flag) {
  const h = await highlighter(flag).catch(() => null);
  if (!h) return null;
  const lines = [document.createDocumentFragment()];
  let stack = [];
  const top = () => stack.at(-1)?.el ?? lines.at(-1);
  const visit = (n) => {
    if (n.type === 'text') {
      n.value.split('\n').forEach((part, i) => {
        if (i) {
          lines.push(document.createDocumentFragment());
          let parent = lines.at(-1);
          stack = stack.map(({ cls }) => { const el = document.createElement('span'); el.className = cls; parent.append(el); parent = el; return { cls, el }; });
        }
        if (part) top().append(part);
      });
      return;
    }
    if (n.type === 'element') {
      const el = document.createElement('span');
      el.className = (n.properties.className || []).join(' ');
      top().append(el);
      stack.push({ cls: el.className, el });
    }
    n.children.forEach(visit);
    if (n.type === 'element') stack.pop();
  };
  visit(h.sn.highlight(text, h.scope));
  return lines;
}

export function copyButton(getText, cls = '') {
  const b = document.createElement('button');
  b.className = 'btn-copy ' + cls;
  b.type = 'button';
  b.title = t('Copy');
  b.setAttribute('aria-label', t('Copy'));
  b.append(icon('copy'));
  b.onclick = async (e) => {
    e.stopPropagation();
    await window.api.copy(getText());
    b.replaceChildren(icon('check', 'color-success'));
    setTimeout(() => b.replaceChildren(icon('copy')), 2000);
  };
  return b;
}

/* ---------- mermaid ---------- */
let mermaidId = 0;
let queue = Promise.resolve();
export function drawDiagrams(root) {
  const nodes = [...root.querySelectorAll('.js-mermaid')];
  if (!nodes.length) return Promise.resolve();
  // mermaid is configured globally, so runs must not overlap.
  queue = queue.then(async () => {
    const { default: mermaid } = await import('mermaid');
    const dark = document.documentElement.dataset.colorMode === 'dark';
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default', suppressErrorRendering: true });
    for (const n of nodes) {
      const id = `mermaid-${++mermaidId}`;
      try {
        const { svg } = await mermaid.render(id, n.source);
        n.innerHTML = svg;
      } catch (e) {
        const p = document.createElement('div');
        p.className = 'render-error';
        p.append(Object.assign(document.createElement('strong'), { textContent: t('Unable to render rich display') }), Object.assign(document.createElement('pre'), { textContent: e.message }));
        n.replaceChildren(p);
      }
      document.getElementById('d' + id)?.remove();
    }
  }).catch((e) => console.error(e));
  return queue;
}

/* ---------- article ---------- */
const ABSOLUTE = /^([a-z][a-z0-9+.-]*:|\/\/)/i;
function mediaUrl(src, base, root) {
  src = src.trim();
  if (ABSOLUTE.test(src)) {
    // GitHub serves blob links used as images from the raw host.
    return src.replace(/^\/\//, 'https://').replace(/^(https:\/\/github\.com\/[^/]+\/[^/]+)\/blob\//, '$1/raw/');
  }
  return `local://f/?${new URLSearchParams({ b: base, r: root, s: src })}`;
}

export async function renderMarkdown(text, { base, root }) {
  const article = document.createElement('article');
  article.className = 'markdown-body';
  article.append(sanitize(toHtml(text)));

  for (const el of article.querySelectorAll('[data-icon]')) if (icons[el.dataset.icon]) el.replaceWith(icon(el.dataset.icon, 'mr-2'));
  for (const s of article.querySelectorAll('.js-math')) {
    try { katex.render(s.textContent, s, { displayMode: s.classList.contains('js-math-display'), throwOnError: false, strict: false }); } catch { /* keep source */ }
  }
  for (const h of article.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    if (h.classList.contains('sr-only')) continue;
    const wrap = document.createElement('div');
    wrap.className = 'markdown-heading';
    if (h.hasAttribute('align')) wrap.setAttribute('align', h.getAttribute('align'));
    h.replaceWith(wrap);
    h.classList.add('heading-element');
    wrap.append(h);
    if (h.id) {
      const a = document.createElement('a');
      a.id = h.id;
      a.className = 'anchor';
      a.href = '#' + h.id.replace(/^user-content-/, '');
      a.setAttribute('aria-label', 'Permalink: ' + h.textContent);
      a.append(icon('link'));
      h.removeAttribute('id');
      wrap.append(a);
    }
  }
  for (const m of article.querySelectorAll('img[src],source[src],video[src]')) m.setAttribute('src', mediaUrl(m.getAttribute('src'), base, root));
  for (const m of article.querySelectorAll('[srcset]')) {
    m.setAttribute('srcset', m.getAttribute('srcset').split(/,\s+/).map((c) => {
      const [u, ...d] = c.trim().split(/\s+/);
      return [mediaUrl(u, base, root), ...d].join(' ');
    }).join(', '));
  }
  for (const v of article.querySelectorAll('video')) v.controls = true;
  for (const img of article.querySelectorAll('img')) {
    if (img.closest('a')) continue;
    const a = document.createElement('a');
    a.dataset.image = '';
    a.href = img.getAttribute('src') || '#';
    const top = img.closest('picture') || img;
    top.replaceWith(a);
    a.append(top);
  }
  for (const table of article.querySelectorAll('table')) {
    if (table.parentElement.closest('table')) continue;
    const box = document.createElement('div');
    box.className = 'table-scroll';
    table.replaceWith(box);
    box.append(table);
  }
  await Promise.all([...article.querySelectorAll('pre')].map(async (pre) => {
    const code = pre.querySelector(':scope > code');
    const source = (code || pre).textContent;
    const lang = pre.getAttribute('lang') || '';
    if (lang.toLowerCase() === 'mermaid') {
      const d = document.createElement('div');
      d.className = 'js-mermaid';
      d.source = source;
      pre.replaceWith(d);
      return;
    }
    const box = document.createElement('div');
    box.className = 'highlight snippet-clipboard-content';
    pre.replaceWith(box);
    box.append(pre);
    const holder = document.createElement('div');
    holder.className = 'zeroclipboard-container';
    holder.append(copyButton(() => source.replace(/\n$/, '')));
    box.append(holder);
    if (!lang || !code || source.length > 300000) return;
    const h = await highlighter(lang).catch(() => null);
    if (h) {
      box.classList.add('highlight-' + h.scope.replace(/\./g, '-'));
      pre.replaceChildren(...h.sn.highlight(source.replace(/\n$/, ''), h.scope).children.map(hast));
    }
  }));
  return article;
}
