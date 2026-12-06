'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeCodeBlocks, normalizeBody } = require('../lib/codeBlocks');
const { protectPre, restorePre, wrapRawCode } = require('../lib/completeness');

// Ausschnitt aus der Beschreibung von jdrupal, wie drupal.org ihn als "value" liefert.
const JDRUPAL = "Just include it in the <code><head></code> of your <code>index.html</code> file:\r\n\r\n<code><html>\r\n  <head>\r\n    <!-- ... -->\r\n    <script src=\"jdrupal.min.js\"></script>\r\n  </head>\r\n</html></code>\r\n\r\n<h3>Render</h3>\r\n<code>$element = array(\r\n  '#markup' => '<div id=\"msg\">Loading...</div>',\r\n);\r\n</code>";

test('raw HTML inside code is shown as text, multi-line code becomes a block, nothing is lost', () => {
  const out = normalizeCodeBlocks(JDRUPAL);
  assert.match(out, /<code>&lt;head&gt;<\/code> of your <code>index\.html<\/code>/);
  assert.match(out, /<pre><code>&lt;html&gt;\n {2}&lt;head&gt;\n {4}&lt;!-- \.\.\. --&gt;\n {4}&lt;script src="jdrupal\.min\.js"&gt;&lt;\/script&gt;/);
  assert.match(out, /<pre><code>\$element = array\(\n {2}'#markup' =&gt; '&lt;div id="msg"&gt;Loading\.\.\.&lt;\/div&gt;',\n\);<\/code><\/pre>/);
  assert.doesNotMatch(out, /<script|<div|<html/);
  assert.equal((out.match(/<pre>/g) || []).length, 2);
});

test('running it twice changes nothing, already escaped code is not escaped again', () => {
  const once = normalizeCodeBlocks(JDRUPAL);
  assert.equal(normalizeCodeBlocks(once), once);
  const escaped = '<pre><code class="language-php">$a = &lt;b&gt; &amp; 1;\n$c = 2;</code></pre> and <code>&lt;head&gt;</code>';
  assert.equal(normalizeCodeBlocks(escaped), escaped);
});

test('simple formatting and ordinary text stay untouched', () => {
  const html = '<p>Use <code><em>name</em></code>, <code>a &lt; b</code>, <code>a < b</code> and <code><a href="/x">x</a></code>.</p>';
  assert.equal(normalizeCodeBlocks(html), html);
  assert.equal(normalizeCodeBlocks('<p>No code here</p>'), '<p>No code here</p>');
  assert.equal(normalizeCodeBlocks(null), null);
});

test('multi-line code without markup becomes a block, br next to a line break is counted once', () => {
  assert.equal(normalizeCodeBlocks('<code>a();<br>\nb();</code>'), '<pre><code>a();\nb();</code></pre>');
  assert.equal(normalizeCodeBlocks('<code class="language-js">\nx = 1;\ny = 2;\n</code>'), '<pre><code class="language-js">x = 1;\ny = 2;</code></pre>');
});

test('raw markup in an existing pre block is escaped, PHP open tags too', () => {
  assert.equal(normalizeCodeBlocks('<pre><code><?php echo 1;</code></pre>'), '<pre><code>&lt;?php echo 1;</code></pre>');
});

test('the AI never sees the code blocks and they come back unchanged', () => {
  const src = wrapRawCode(normalizeCodeBlocks(JDRUPAL));
  const hidden = protectPre(src);
  assert.doesNotMatch(hidden.html, /jdrupal\.min\.js|#markup/);
  assert.equal(restorePre(hidden.html, hidden.blocks).html, src);
});

test('normalizeBody handles both shapes of a translation', () => {
  assert.deepEqual(normalizeBody({ value: '<code><p></code>', summary: 's' }), { value: '<code>&lt;p&gt;</code>', summary: 's' });
  assert.equal(normalizeBody('<code><p></code>'), '<code>&lt;p&gt;</code>');
  assert.equal(normalizeBody(null), null);
});
