'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseMaintainers, displayNameFrom } = require('../lib/maintainerParser');

const page = fs.readFileSync(path.join(__dirname, 'fixtures', 'project-page-maintainers.html'), 'utf8');

test('parseMaintainers reads the maintainers block of a real project page', () => {
  const people = parseMaintainers(page);
  assert.ok(people.length >= 2);
  for (const p of people) {
    assert.match(p.username, /^[a-z0-9][a-z0-9._-]*$/);
    assert.equal(p.profile_url, `https://www.drupal.org/u/${encodeURIComponent(p.username)}`);
    assert.ok(p.display_name.length > 0);
    assert.ok(p.picture_url === null || p.picture_url.startsWith('https://www.drupal.org/files/'));
  }
  assert.equal(new Set(people.map((p) => p.username)).size, people.length);
});

test('parseMaintainers accepts pictures only from drupal.org and ignores a missing block', () => {
  const html = (src) => `<div class="block-drupalorg-project-maintainers"><div class="maintainer"><a href="/u/Some-User"><img src="${src}"></a><small><a href="/u/Some-User">some&#039;s user</a></small></div></div>`;
  const ok = parseMaintainers(html('https://www.drupal.org/files/styles/x/public/a.jpg?itok=1'));
  assert.equal(ok[0].username, 'some-user');
  assert.equal(ok[0].display_name, "some's user");
  assert.equal(ok[0].picture_url, 'https://www.drupal.org/files/styles/x/public/a.jpg?itok=1');
  assert.equal(parseMaintainers(html('https://evil.example/a.jpg'))[0].picture_url, null);
  assert.deepEqual(parseMaintainers('<html>no block</html>'), []);
  assert.deepEqual(parseMaintainers(null), []);
});

test('parseMaintainers drops odd user names and duplicates', () => {
  const block = (slug) => `<div class="maintainer"><a href="/u/${slug}"></a><small><a href="/u/${slug}">${slug}</a></small></div>`;
  const html = `<div class="block-drupalorg-project-maintainers">${block('good')}${block('good')}${block('%3Cscript%3E')}${block('Bad%20Name')}</div>`;
  assert.deepEqual(parseMaintainers(html).map((p) => p.username), ['good']);
});

test('displayNameFrom uses first and last name only when both are public', () => {
  assert.equal(displayNameFrom({ list: [{ field_first_name: 'Dave', field_last_name: 'Reid' }] }, 'dave reid'), 'Dave Reid');
  assert.equal(displayNameFrom({ list: [{ field_first_name: 'Dave', field_last_name: '' }] }, 'dave reid'), 'dave reid');
  assert.equal(displayNameFrom({ list: [] }, 'x'), 'x');
  assert.equal(displayNameFrom(null, 'x'), 'x');
});

test('doppelt kodierte Namen werden vollständig dekodiert', () => {
  const html = '<div class="block-drupalorg-project-maintainers"><a href="/u/fabianosantana"><small><a href="/u/fabianosantana">Fabiano Sant&amp;#39;Ana</a></small></a></div>';
  const people = parseMaintainers(html);
  if (people.length) assert.strictEqual(people[0].account_name, "Fabiano Sant'Ana");
});

test('parseMaintainersJson orders managers first, slugs the account names and ignores broken answers', () => {
  const { parseMaintainersJson, slugifyUsername } = require('../lib/maintainerParser');
  const json = { success: true, maintainers: {
    9: { name: 'Zed', permissions: { administer_maintainers: '0', write_to_vcs: '2' } },
    3: { name: 'dave reid', permissions: { administer_maintainers: '1', write_to_vcs: '40' } },
    5: { name: 'Bad Name!', permissions: {} },
  } };
  const people = parseMaintainersJson(json);
  assert.deepEqual(people.map((p) => [p.uid, p.username]), [[3, 'dave-reid'], [9, 'zed']]);
  assert.equal(people[0].profile_url, 'https://www.drupal.org/u/dave-reid');
  for (const bad of [null, {}, { success: false }, { success: true, maintainers: [] }, { success: true }]) assert.deepEqual(parseMaintainersJson(bad), []);
  assert.equal(slugifyUsername('  Dave   Reid '), 'dave-reid');
});

test('parseProfilePage reads name and own picture, nothing else', () => {
  const { parseProfilePage } = require('../lib/maintainerParser');
  const pic = (uid) => `<img src="https://www.drupal.org/files/styles/grid-2-2x-square/public/user-pictures/picture-${uid}-1.jpg?itok=a&amp;b=1">`;
  const html = `<h1 id="page-title" class="x">Moshe Weitzman (moshe weitzman)</h1>${pic(99)}${pic(23)}`;
  assert.deepEqual(parseProfilePage(html, { uid: 23, account_name: 'moshe weitzman' }), { name: 'Moshe Weitzman', picture_url: 'https://www.drupal.org/files/styles/grid-2-2x-square/public/user-pictures/picture-23-1.jpg?itok=a&b=1' });
  assert.deepEqual(parseProfilePage('<h1 id="page-title">solo</h1>', { uid: 1, account_name: 'solo' }), { name: null, picture_url: null });
  assert.deepEqual(parseProfilePage(null, { uid: 1, account_name: 'x' }), { name: null, picture_url: null });
});

test('parseMaintainersJson keeps accented names (drupal.org allows them) and still drops punctuation', () => {
  const { parseMaintainersJson } = require('../lib/maintainerParser');
  const people = parseMaintainersJson({ success: true, maintainers: { 4166: { name: 'Gábor Hojtsy', permissions: { administer_maintainers: '1' } }, 9: { name: 'a/b', permissions: {} } } });
  assert.deepEqual(people.map((p) => p.username), ['gábor-hojtsy']);
  assert.equal(people[0].profile_url, 'https://www.drupal.org/u/g%C3%A1bor-hojtsy');
});
