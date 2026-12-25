// Markdown -> sanitized HTML, following GitHub's rendering rules.
// Kept free of DOM access except for sanitize(), so the parser can be tested in Node.
import MarkdownIt from 'markdown-it';
import footnote from 'markdown-it-footnote';
import { full as emoji } from 'markdown-it-emoji';
import GithubSlugger from 'github-slugger';
import { load as yamlLoad, CORE_SCHEMA } from 'js-yaml';
import icons from './icons.gen.js';

const ALERTS = {
  note: ['Note', 'info'], tip: ['Tip', 'light-bulb'], important: ['Important', 'report'], warning: ['Warning', 'alert'], caution: ['Caution', 'stop'],
};

export const md = new MarkdownIt({ html: true, linkify: true });
const esc = md.utils.escapeHtml;

/* Autolinks: GFM links http(s)://, www. and e-mail addresses, but not bare "example.com". */
md.linkify.set({ fuzzyLink: false, fuzzyEmail: true, fuzzyIP: false });
md.linkify.add('www.', {
  validate(text, pos) { const m = /^[a-z0-9][^\s<]*\.[^\s<]*/i.exec(text.slice(pos)); return m ? m[0].replace(/[?!.,:*_~'")\]]+$/, '').length : 0; },
  normalize(m) { m.url = 'http://' + m.url; },
});
// GitHub leaves unsafe schemes to its sanitizer, which drops only the href; data: images are dropped too.
md.validateLink = (u) => !/^\s*(javascript|vbscript|data|file):/i.test(u);

/* emoji: shortcodes only, no ":)" conversion */
md.use(emoji, { shortcuts: {} });

/* footnotes */
md.use(footnote);
md.inline.ruler.disable('footnote_inline');
const fnName = (t, env) => encodeURIComponent(env.footnotes.list[t.meta.id].label ?? t.meta.id + 1);
Object.assign(md.renderer.rules, {
  footnote_ref(ts, i, _o, env) {
    const t = ts[i];
    const n = fnName(t, env);
    const suffix = t.meta.subId ? `-${t.meta.subId + 1}` : '';
    return `<sup><a href="#fn-${n}" id="fnref-${n}${suffix}" data-footnote-ref aria-describedby="footnote-label">${t.meta.id + 1}</a></sup>`;
  },
  footnote_block_open: () => '<section class="footnotes" data-footnotes><h2 id="footnote-label" class="sr-only">Footnotes</h2>\n<ol>\n',
  footnote_block_close: () => '</ol>\n</section>\n',
  footnote_open: (ts, i, _o, env) => `<li id="fn-${fnName(ts[i], env)}">\n`,
  footnote_close: () => '</li>\n',
  footnote_anchor(ts, i, _o, env) {
    const sub = ts[i].meta.subId;
    return ` <a href="#fnref-${fnName(ts[i], env)}${sub ? `-${sub + 1}` : ''}" data-footnote-backref class="data-footnote-backref" aria-label="Back to reference">↩︎${sub ? `<sup>${sub + 1}</sup>` : ''}</a>`;
  },
});

/* ~single tilde~ strikethrough (GFM allows one or two) */
const TILDE = 0x7e;
const ONE = 0x1007e; // private marker so it never pairs with "~~"
md.inline.ruler.before('strikethrough', 'strike_single', (state, silent) => {
  if (silent || state.src.charCodeAt(state.pos) !== TILDE) return false;
  const s = state.scanDelims(state.pos, true);
  if (s.length !== 1) return false;
  const t = state.push('text', '', 0);
  t.content = '~';
  state.delimiters.push({ marker: ONE, length: 0, token: state.tokens.length - 1, end: -1, open: s.can_open, close: s.can_close });
  state.pos++;
  return true;
});
md.inline.ruler2.after('strikethrough', 'strike_single', (state) => {
  const run = (list) => {
    for (const d of list) {
      if (d.marker !== ONE || d.end === -1) continue;
      Object.assign(state.tokens[d.token], { type: 's_open', tag: 'del', nesting: 1, content: '', markup: '~' });
      Object.assign(state.tokens[list[d.end].token], { type: 's_close', tag: 'del', nesting: -1, content: '', markup: '~' });
    }
  };
  run(state.delimiters);
  for (const m of state.tokens_meta) if (m?.delimiters) run(m.delimiters);
});
md.renderer.rules.s_open = () => '<del>';
md.renderer.rules.s_close = () => '</del>';

/* math: $x$, $`x`$, $$x$$ and ```math */
const mathSpan = (tex, display) => `<span class="js-math${display ? ' js-math-display' : ''}">${esc(tex)}</span>`;
md.inline.ruler.before('escape', 'math_inline', (state, silent) => {
  const { src, pos } = state;
  if (src[pos] !== '$') return false;
  if (pos > 0 && /[\w$\\]/.test(src[pos - 1])) return false;
  const rest = src.slice(pos, state.posMax);
  const m = /^\$\$(?!\s*\$)((?:\\[\s\S]|[^$\\])+)\$\$/.exec(rest) || /^\$`([^`]+)`\$/.exec(rest)
    || /^\$(?![\s$`])((?:\\[\s\S]|[^$\\])*(?:\\[\s\S]|[^$\\\s]))\$(?![\d\w])/.exec(rest);
  if (!m) return false;
  if (!silent) {
    const t = state.push('math', '', 0);
    t.content = m[1];
    t.meta = { display: m[0].startsWith('$$') };
  }
  state.pos += m[0].length;
  return true;
});
md.block.ruler.before('fence', 'math_block', (state, start, end, silent) => {
  const line = (n) => state.src.slice(state.bMarks[n] + state.tShift[n], state.eMarks[n]);
  if (state.sCount[start] - state.blkIndent >= 4 || !line(start).startsWith('$$')) return false;
  const first = line(start).slice(2);
  const body = [];
  let next = start;
  if (/\$\$\s*$/.test(first)) body.push(first.replace(/\$\$\s*$/, ''));
  else {
    if (first.includes('$$')) return false;
    body.push(first);
    for (;;) {
      if (++next >= end || state.sCount[next] < state.blkIndent) return false;
      const l = line(next);
      if (/\$\$\s*$/.test(l)) { body.push(l.replace(/\$\$\s*$/, '')); break; }
      body.push(l);
    }
  }
  if (silent) return true;
  const t = state.push('math_block', '', 0);
  t.content = body.join('\n').trim();
  t.map = [start, next + 1];
  state.line = next + 1;
  return true;
}, { alt: ['paragraph', 'blockquote', 'list'] });
md.renderer.rules.math = (ts, i) => mathSpan(ts[i].content, ts[i].meta.display);
md.renderer.rules.math_block = (ts, i) => `<p>${mathSpan(ts[i].content, true)}</p>\n`;

/* code */
md.renderer.rules.fence = (ts, i) => {
  const lang = md.utils.unescapeAll(ts[i].info).trim().split(/[\s,{]+/)[0];
  if (lang === 'math') return `<p>${mathSpan(ts[i].content, true)}</p>\n`;
  return `<pre${lang ? ` lang="${esc(lang)}"` : ''}><code>${esc(ts[i].content)}</code></pre>\n`;
};

/* > [!NOTE] alerts: top level only, and the marker must be alone on its line */
md.core.ruler.after('block', 'alerts', (state) => {
  const ts = state.tokens;
  for (let i = 0; i < ts.length; i++) {
    if (ts[i].type !== 'blockquote_open' || ts[i].level !== 0 || ts[i + 1]?.type !== 'paragraph_open') continue;
    const inline = ts[i + 2];
    const m = /^\[!(note|tip|important|warning|caution)\][ \t]*(?:\n|$)/i.exec(inline.content);
    if (!m) continue;
    let end = i;
    while (!(ts[end].type === 'blockquote_close' && ts[end].level === 0)) end++;
    const rest = inline.content.slice(m[0].length);
    if (!rest && end === i + 4) continue;
    const kind = m[1].toLowerCase();
    Object.assign(ts[i], { type: 'alert_open', tag: 'div' });
    ts[i].attrSet('class', `markdown-alert markdown-alert-${kind}`);
    Object.assign(ts[end], { type: 'alert_close', tag: 'div' });
    const title = new state.Token('alert_title', '', 0);
    title.meta = kind;
    inline.content = rest;
    if (rest) ts.splice(i + 1, 0, title); else ts.splice(i + 1, 3, title);
  }
});
md.renderer.rules.alert_title = (ts, i) => `<p class="markdown-alert-title"><i data-icon="${ALERTS[ts[i].meta][1]}"></i>${ALERTS[ts[i].meta][0]}</p>\n`;

/* - [ ] task lists */
md.core.ruler.after('inline', 'tasks', (state) => {
  const ts = state.tokens;
  const lists = [];
  for (let i = 0; i < ts.length; i++) {
    if (/_list_open$/.test(ts[i].type)) lists.push(ts[i]);
    else if (/_list_close$/.test(ts[i].type)) lists.pop();
    if (ts[i].type !== 'list_item_open' || ts[i + 1]?.type !== 'paragraph_open') continue;
    const first = ts[i + 2].children[0];
    const m = first?.type === 'text' && /^\[([ xX])\]\s+/.exec(first.content + (ts[i + 2].children.length > 1 ? ' ' : ''));
    if (!m) continue;
    first.content = first.content.slice(m[0].length);
    const box = new state.Token('html_inline', '', 0);
    box.content = `<input type="checkbox" class="task-list-item-checkbox" disabled${m[1] === ' ' ? '' : ' checked'}> `;
    ts[i + 2].children.unshift(box);
    ts[i].attrSet('class', 'task-list-item');
    lists.at(-1).attrSet('class', 'contains-task-list');
  }
});

/* column alignment as align="" because style attributes are sanitized away */
md.core.ruler.push('table_align', (state) => {
  for (const t of state.tokens) {
    const m = (t.type === 'th_open' || t.type === 'td_open') && /text-align:(\w+)/.exec(t.attrGet('style') || '');
    if (m) t.attrs = [['align', m[1]]];
  }
});

/* heading ids */
md.core.ruler.push('heading_ids', (state) => {
  const slugger = new GithubSlugger();
  state.tokens.forEach((t, i) => {
    if (t.type !== 'heading_open') return;
    const text = state.tokens[i + 1].children.map((c) => (['text', 'code_inline', 'math'].includes(c.type) ? c.content : c.type === 'emoji' ? c.markup : c.type === 'softbreak' ? ' ' : '')).join('');
    t.attrSet('id', slugger.slug(text.trim()));
  });
});

/* YAML front matter is shown as a table */
function yamlTable(v) {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) {
    return `<table><tbody><tr>${v.map((x) => `<td>${yamlTable(x)}</td>`).join('')}</tr></tbody></table>`;
  }
  if (typeof v === 'object' && !(v instanceof Date)) {
    const k = Object.keys(v);
    return `<table><thead><tr>${k.map((x) => `<th>${esc(x)}</th>`).join('')}</tr></thead><tbody><tr>${k.map((x) => `<td>${yamlTable(v[x])}</td>`).join('')}</tr></tbody></table>`;
  }
  return `<div>${esc(String(v))}</div>`;
}
export function toHtml(src) {
  src = src.replace(/^\uFEFF/, '');
  let head = '';
  const fm = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(src);
  if (fm) {
    try {
      const data = yamlLoad(fm[1], { schema: CORE_SCHEMA });
      if (data && typeof data === 'object') { head = yamlTable(data); src = src.slice(fm[0].length); }
    } catch { /* not front matter */ }
  }
  return head + md.render(src, {});
}

/* ---------- sanitizing (GitHub's allowlist) ---------- */
const TAGS = ('h1 h2 h3 h4 h5 h6 br b i strong em a pre code img tt div ins del sup sub p picture ol ul table thead tbody tfoot blockquote dl dt dd kbd q samp var hr '
  + 'ruby rt rp li tr td th s strike summary details caption figure figcaption abbr bdo cite dfn mark small source span time wbr video section input').split(' ');
const ATTRS = ('abbr align alt axis border cellpadding cellspacing char charoff checked cite class clear color cols colspan compact controls coords datetime dir disabled height href hreflang '
  + 'hspace id ismap itemprop label lang loading maxlength media muted name nohref noshade nowrap open progress readonly rel rev rows rowspan rules scope selected shape size sizes span src srcset start '
  + 'summary tabindex title type valign value vspace width aria-label aria-describedby aria-hidden data-icon data-footnotes data-footnote-ref data-footnote-backref').split(' ');
const CLASSES = /^(markdown-alert(-title|-note|-tip|-important|-warning|-caution)?|contains-task-list|task-list-item(-checkbox)?|footnotes|data-footnote-backref|sr-only|js-math(-display)?)$/;

export function createSanitizer(DOMPurify) {
  DOMPurify.addHook('uponSanitizeAttribute', (_n, d) => {
    if (d.attrName === 'class') {
      d.attrValue = d.attrValue.split(/\s+/).filter((c) => CLASSES.test(c)).join(' ');
      if (!d.attrValue) d.keepAttr = false;
    }
  });
  DOMPurify.addHook('afterSanitizeElements', (n) => {
    if (n.nodeName === 'INPUT' && n.getAttribute('type') !== 'checkbox') n.remove();
  });
  return (html) => DOMPurify.sanitize(html, {
    ALLOWED_TAGS: TAGS, ALLOWED_ATTR: ATTRS, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
    SANITIZE_NAMED_PROPS: true, // prefixes ids with "user-content-", like GitHub
    RETURN_DOM_FRAGMENT: true,
  });
}
export { icons };
