'use strict';
// Braucht die installierten Pakete (npm ci), siehe README der Tests.
const test = require('node:test');
const assert = require('node:assert');
const { cleanHtml, cleanText, cleanAlts, hasUnsafeHtml } = require('../lib/sanitizeContent');

test('scripts, handlers, frames and dangerous addresses are removed', () => {
  const dirty = '<p onclick="x()">a<script>alert(1)</script><iframe src="https://e.test"></iframe>'
    + '<a href="jav&#x09;ascript:alert(1)">l</a><a href=" JAVASCRIPT:alert(1)">m</a><img src="x" onerror="y()">'
    + '<form action="https://e.test"><input name="p"></form><style>p{}</style><svg onload="z()"></svg><span style="position:fixed">s</span></p>';
  const out = cleanHtml(dirty);
  // Was als Text stehen bleibt, ist harmlos; geprüft wird, dass kein Element und kein Ereignis wirksam ist.
  assert.ok(!hasUnsafeHtml(out), out);
  assert.ok(!/<script|<iframe|<form|<input|<style|<svg|<[a-z][^>]*\s(on[a-z]+|style)=|href="\s*javascript/i.test(out), out);
  assert.ok(out.includes('>l</a>') && out.includes('s</span>'));
});

test('normal descriptions survive', () => {
  const html = '<h3 id="x">Titel</h3><p class="a">Text mit <a href="/project/token">Token</a>, <a href="https://example.org/?a=1&amp;b=2">Adresse</a> und <code>[node:title]</code>.</p>'
    + '<ul><li>eins</li></ul><table><tbody><tr><td colspan="2">z</td></tr></tbody></table><img src="https://www.drupal.org/files/a.png" alt="Bild"><pre><code>if (a &lt; b) {}</code></pre>';
  assert.equal(cleanHtml(html).replace(/ \/>/g, '>'), html);
});

test('raw PHP code is kept as a code block', () => {
  const out = cleanHtml('<p>Beispiel:</p>\n<?php echo 1; ?>');
  assert.ok(out.includes('<pre><code>&lt;?php echo 1; ?&gt;</code></pre>'), out);
});

test('nothing readable disappears: unknown elements stay visible as text', () => {
  const out = cleanHtml('<p>Use <script> tags in modules/<your_theme>/js and <iframe> filters.</p><p>Danach geht es weiter.</p>');
  assert.equal(out, '<p>Use &lt;script&gt; tags in modules/&lt;your_theme&gt;/js and &lt;iframe&gt; filters.</p><p>Danach geht es weiter.</p>');
  assert.ok(!hasUnsafeHtml(out));
  assert.equal(cleanHtml('<iframe width="1" src="https://video.test/e/1" allow="x"></iframe>'), '<a href="https://video.test/e/1">https://video.test/e/1</a>');
  assert.ok(!/<iframe|<a href="javascript/i.test(cleanHtml('<iframe src="javascript:alert(1)"></iframe>')));
});

test('plain text fields lose markup but keep characters', () => {
  assert.equal(cleanText('Views & Rules <b>2</b>'), 'Views & Rules 2');
  assert.equal(cleanText('<<script>script>alert(1)'), 'alert(1)');
  assert.deepEqual(cleanAlts({ a: 'Bild <img src=x onerror=1>', b: 5 }), { a: 'Bild' });
});

test('stored text is only touched when it is unsafe', () => {
  assert.ok(!hasUnsafeHtml('<p style="color:red"><a href="https://a.test">a</a><custom-tag></custom-tag></p>'));
  for (const bad of ['<script>1</script>', '<a href="java&#10;script:1">x</a>', '<img src=x onerror=1>', '<iframe></iframe>']) assert.ok(hasUnsafeHtml(bad), bad);
});
