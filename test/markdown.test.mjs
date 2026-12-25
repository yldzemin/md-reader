import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { toHtml } from '../src/renderer/markdown.js';
const F = createRequire(import.meta.url)('../src/main/files.js');
const has = (md, ...parts) => { const out = toHtml(md); for (const p of parts) assert.ok(out.includes(p), `${p}\nnot in\n${out}`); };
const hasNot = (md, p) => assert.ok(!toHtml(md).includes(p), toHtml(md));

test('alerts', () => {
  has('> [!NOTE]\n> hi', 'markdown-alert-note', '<p>hi</p>');
  has('> [!tip]\n>\n> - a', 'markdown-alert-tip', '<li>a</li>');
  hasNot('> [!NOTE] same line', 'markdown-alert');
  hasNot('> [!NOTE]', 'markdown-alert');
  hasNot('- > [!NOTE]\n  > nested', 'markdown-alert');
});
test('strikethrough', () => { has('~a~ ~~b~~', '<del>a</del>', '<del>b</del>'); hasNot('~a~~', '<del>'); hasNot('~~~a~~~ x', '<del>'); });
test('math', () => {
  has('$x_1$ and $`a*b*c`$', 'js-math">x_1<', 'js-math">a*b*c<');
  has('$$\na\n$$', 'js-math-display">a<');
  has('```math\nx<y\n```', 'js-math-display">x&lt;y');
  hasNot('costs $5 and $10', 'js-math');
  hasNot('`$x$`', 'js-math');
});
test('tasks, tables, autolinks, emoji', () => {
  has('- [x] a\n- [ ] b', 'contains-task-list', 'disabled checked', 'disabled>');
  has('|a|\n|-:|\n|1|', '<td align="right">');
  has('www.a.com, http://b.com.', 'href="http://www.a.com"', 'href="http://b.com"');
  hasNot('see README.md', '<a');
  has(':rocket: :)', '🚀 :)');
});
test('headings', () => has('# İki Kelime\n# İki Kelime\n# a `b` c', '-kelime-1"', 'id="a-b-c"'));
test('footnotes', () => { has('a[^x] b[^x]\n\n[^x]: t', 'id="fnref-x"', 'id="fnref-x-2"', 'href="#fnref-x-2"', 'id="fn-x"'); });
test('front matter', () => { has('---\na: 1\n---\n# h', '<th>a</th>', '<h1'); has('---\n\ntext', '<hr>'); });
test('links resolve like GitHub', () => {
  const root = path.resolve('/r'); const base = path.join(root, 'd', 'x.md');
  assert.equal(F.resolveHref(base, root, 'a%20b.md#s').path, path.join(root, 'd', 'a b.md'));
  assert.equal(F.resolveHref(base, root, '/img.png?raw=true').path, path.join(root, 'img.png'));
  assert.equal(F.resolveHref(base, root, '../y.md').path, path.join(root, 'y.md'));
});
test('decoding', () => { assert.equal(F.decode(Buffer.from([0xfe, 0x69])), 'şi'); assert.equal(F.decode(Buffer.from([0, 1])), null); });
