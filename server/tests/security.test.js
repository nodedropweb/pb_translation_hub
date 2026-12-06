'use strict';
const test = require('node:test');
const assert = require('node:assert');
const s = require('../lib/security');
const { addedLinks, unwrapLinks, auditOne } = require('../lib/audit');

test('names that become file paths are checked', () => {
  for (const ok of ['de', 'pt-br', 'zh-hans', 'fil']) assert.ok(s.isLangcode(ok), ok);
  for (const bad of ['..', '../x', 'de/..', '', 'd', 'de ', null, 5]) assert.ok(!s.isLangcode(bad), String(bad));
  for (const ok of ['token', 'admin_toolbar', '1281266', 'a.b-c']) assert.ok(s.isMachineName(ok), ok);
  for (const bad of ['..', 'a/b', '../a', '.env', 'a..b', 'a\\b', '', null]) assert.ok(!s.isMachineName(bad), String(bad));
});

test('languages and roles', () => {
  const t = { role: 'user', user_type: 'translator', target_languages: ['de', 'pt-BR'] };
  assert.ok(s.canEditLanguage(t, 'de') && s.canEditLanguage(t, 'pt-br'));
  assert.ok(!s.canEditLanguage(t, 'fr') && !s.canEditLanguage(null, 'de'));
  assert.ok(s.canEditLanguage({ role: 'admin' }, 'fr'));
  assert.ok(!s.isReviewer(t) && s.isReviewer({ user_type: 'reviewer' }) && s.isReviewer({ role: 'admin' }));
});

test('translators cannot overwrite approved, current translations', async () => {
  const db = (row) => ({ execute: async () => [row ? [row] : []] });
  const t = { role: 'user', user_type: 'translator' };
  assert.ok(await s.overwriteProblem(db({ is_reviewed: 1, source_hash: 'a', src_hash: 'a' }), t, 'de', 'x'));
  assert.equal(await s.overwriteProblem(db({ is_reviewed: 1, source_hash: 'a', src_hash: 'b' }), t, 'de', 'x'), null);
  assert.equal(await s.overwriteProblem(db({ is_reviewed: 0 }), t, 'de', 'x'), null);
  assert.equal(await s.overwriteProblem(db(null), t, 'de', 'x'), null);
  assert.equal(await s.overwriteProblem(db({ is_reviewed: 1, source_hash: 'a', src_hash: 'a' }), { role: 'admin' }, 'de', 'x'), null);
});

test('only real images pass', () => {
  const pad = (head) => Buffer.concat([Buffer.from(head), Buffer.alloc(16)]);
  assert.equal(s.sniffImage(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'png');
  assert.equal(s.sniffImage(pad([0xff, 0xd8, 0xff, 0xe0])), 'jpg');
  assert.equal(s.sniffImage(pad(Buffer.from('GIF89a'))), 'gif');
  assert.equal(s.sniffImage(Buffer.from('<html><script>alert(1)</script></html>')), null);
  assert.equal(s.sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(s.sniffImage('PNG'), null);
});

test('passwords and key hints', () => {
  assert.ok(s.passwordProblem('1234567') && s.passwordProblem(undefined) && s.passwordProblem('x'.repeat(201)));
  assert.equal(s.passwordProblem('12345678'), null);
  assert.equal(s.keyHint('AIzaSyD-abcdefghij1234'), '…1234');
  assert.equal(s.keyHint(''), null);
  assert.equal(s.keyHint('short'), '…');
});

test('links to hosts the source never names are reported and can be removed', () => {
  const src = '<p>See <a href="/project/token">Token</a>, <a href="https://example.org/docs">docs</a> and www.vendor.test.</p><img src="https://img.example.net/a.png">';
  const ok = '<p><a href="https://www.drupal.org/project/token">Token</a> <a href="https://example.org/other">x</a> <a href="https://vendor.test/">v</a> <a href="https://groups.drupal.org/x">g</a> <a href="#a">a</a></p><img src="https://img.example.net/b.png">';
  assert.deepEqual(addedLinks(src, ok), []);
  const bad = ok + '<p><a href="https://evil.test/login">Klick</a><img src="https://track.test/p.gif"><a href=mailto:x@evil.test>m</a></p>';
  const added = addedLinks(src, bad);
  assert.deepEqual(added.sort(), ['https://evil.test/login', 'https://track.test/p.gif', 'mailto:x@evil.test'].sort());
  const clean = unwrapLinks(bad, added);
  assert.ok(!/evil\.test|track\.test/.test(clean));
  assert.ok(clean.includes('Klick'));
  const findings = auditOne({ machine_name: 'm', srcTitle: 'M', trTitle: 'M', srcSummary: '', srcBody: src, trSummary: '', trBody: bad }, { checks: new Set(['links']) });
  assert.ok(findings.some((f) => f.check === 'links' && f.kind === 'added'));
});
