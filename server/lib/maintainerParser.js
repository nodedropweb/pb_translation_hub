'use strict';

/**
 * Liest den Block "Maintainers" einer drupal.org-Projektseite (Ports von MaintainerBlockParser in pb_store).
 *
 * FRAGIL: Es gibt dafür keine Schnittstelle. Der Parser gibt eine leere Liste zurück, wenn sich das Markup ändert.
 * Es werden nur Verweise gelesen (Benutzername, Name, Profil-Adresse, Bild-Adresse), keine Bilder kopiert.
 * Reine Funktionen ohne Netz und Datenbank, damit sie mit `node --test` geprüft werden können.
 */

// Benutzernamen auf drupal.org dürfen Buchstaben aller Sprachen enthalten (z. B. "gábor-hojtsy"), nicht nur a bis z.
const USERNAME = /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,98}$/u;
const PICTURE_PREFIX = 'https://www.drupal.org/files/';

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#039;': "'", '&#39;': "'", '&apos;': "'", '&nbsp;': ' ' };
const decodeOnce = (s) => s.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#0?39);/g, (m) => ENTITIES[m] ?? m);
// Manche Namen sind auf drupal.org doppelt kodiert (Sant&amp;#39;Ana): so lange dekodieren, bis nichts mehr ändert.
const decode = (s) => { let t = s; for (let i = 0; i < 3; i += 1) { const d = decodeOnce(t); if (d === t) break; t = d; } return t; };
const stripTags = (s) => s.replace(/<[^>]*>/g, '');

/**
 * @param {string} html  Quelltext der Projektseite
 * @returns {{username: string, display_name: string, account_name: string, profile_url: string, picture_url: string|null}[]}
 */
function parseMaintainers(html) {
  if (typeof html !== 'string') return [];
  const start = html.indexOf('block-drupalorg-project-maintainers');
  if (start === -1) return [];
  let block = html.slice(start);
  const end = block.indexOf('block-drupalorg-project-resources');
  if (end !== -1) block = block.slice(0, end);

  const people = [];
  const seen = new Set();
  for (const chunk of block.split('<div class="maintainer">').slice(1)) {
    const href = /href="\/u\/([^"]+)"/.exec(chunk);
    if (!href) continue;
    let slug;
    try {
      slug = decodeURIComponent(href[1]).trim().toLowerCase();
    } catch (e) {
      continue;
    }
    if (!USERNAME.test(slug) || seen.has(slug)) continue;
    seen.add(slug);
    const label = /<small><a[^>]*>([\s\S]*?)<\/a>/.exec(chunk);
    // Auf der Seite steht der Kontoname (z. B. "dave reid"). Den echten Namen gibt es nur im Profil.
    const account = label ? decode(stripTags(label[1])).trim() : slug;
    const img = /<img src="([^"]+)"/.exec(chunk);
    const picture = img ? decode(img[1]) : null;
    people.push({
      username: slug,
      display_name: account || slug,
      account_name: account || slug,
      profile_url: `https://www.drupal.org/u/${encodeURIComponent(slug)}`,
      picture_url: picture && picture.startsWith(PICTURE_PREFIX) && picture.length <= 500 ? picture : null,
    });
  }
  return people;
}

/**
 * Der Name aus dem Profil (api-d7/user): "Vorname Nachname", wenn beide öffentlich sind, sonst der Rückfall.
 * @param {object|null} json  Antwort von /api-d7/user.json?name=…
 * @param {string} fallback
 */
function displayNameFrom(json, fallback) {
  const user = json && Array.isArray(json.list) ? json.list[0] : null;
  if (!user) return fallback;
  const first = typeof user.field_first_name === 'string' ? user.field_first_name.trim() : '';
  const last = typeof user.field_last_name === 'string' ? user.field_last_name.trim() : '';
  const full = `${first} ${last}`.trim();
  return first && last && full.length <= 190 ? full : fallback;
}

/** Benutzername wie in der Profil-Adresse /u/<name>: klein, Leerzeichen zu Bindestrichen (z. B. "dave reid" → dave-reid). */
const slugifyUsername = (name) => String(name || '').trim().toLowerCase().replace(/\s+/g, '-');

/** Die Kennung aus der Profil-Adresse einer Antwort von api-d7/user.json (die genaue Schreibweise von drupal.org). */
function slugFromUser(json) {
  const user = json && Array.isArray(json.list) ? json.list[0] : null;
  const m = user && typeof user.url === 'string' ? /\/u\/([^/?#]+)$/.exec(user.url) : null;
  if (!m) return null;
  try { const slug = decodeURIComponent(m[1]).trim().toLowerCase(); return USERNAME.test(slug) ? slug : null; } catch (e) { return null; }
}

/** Bild-Adresse aus dem Profil, nur wenn sie von drupal.org selbst stammt. */
function pictureFromUser(json) {
  const user = json && Array.isArray(json.list) ? json.list[0] : null;
  const pic = user && user.picture;
  const url = typeof pic === 'string' ? pic : pic && typeof pic.url === 'string' ? pic.url : null;
  return url && url.startsWith(PICTURE_PREFIX) && url.length <= 500 ? url : null;
}

/**
 * Antwort von https://www.drupal.org/drupalorg-api/project-maintainers?nid=… (die Schnittstelle von drupal.org,
 * kein Seiten-Scraping). Die Antwort ist ein Objekt mit der Benutzernummer als Schlüssel, die Reihenfolge ist deshalb
 * nicht aussagekräftig: Wer Maintainer verwalten darf, steht vorn, dann nach Schreibrecht, dann nach Nummer.
 * @returns {{uid: number, username: string, account_name: string, profile_url: string, picture_url: null}[]}
 */
function parseMaintainersJson(json) {
  if (!json || json.success !== true || !json.maintainers || typeof json.maintainers !== 'object') return [];
  const rank = (m) => (Number(m.permissions && m.permissions.administer_maintainers) ? 1000 : 0) + (Number(m.permissions && m.permissions.write_to_vcs) || 0);
  const out = [];
  const seen = new Set();
  const rows = Object.entries(json.maintainers)
    .map(([uid, m]) => ({ uid: Number(uid), m }))
    .filter(({ uid, m }) => Number.isInteger(uid) && uid > 0 && m && typeof m.name === 'string' && m.name.trim())
    .sort((a, b) => rank(b.m) - rank(a.m) || a.uid - b.uid);
  for (const { uid, m } of rows) {
    const account = m.name.trim();
    const slug = slugifyUsername(account);
    if (!USERNAME.test(slug) || seen.has(slug)) continue;
    seen.add(slug);
    out.push({ uid, username: slug, account_name: account, profile_url: `https://www.drupal.org/u/${encodeURIComponent(slug)}`, picture_url: null });
  }
  return out;
}

/**
 * Die öffentliche Profilseite https://www.drupal.org/u/<name> einer Person: Anzeigename (Überschrift "Vorname Nachname (kontoname)")
 * und Bild-Adresse. Die Maintainer-Schnittstelle und api-d7/user.json liefern kein Bild, nur diese Seite (und der alte Projektseiten-Block).
 * @param {string} html
 * @param {{uid?: number, account_name: string}} person  uid, damit nur das eigene Bild der Person gilt
 * @returns {{name: string|null, picture_url: string|null}}
 */
function parseProfilePage(html, person) {
  if (typeof html !== 'string') return { name: null, picture_url: null };
  let name = null;
  const h1 = /<h1[^>]*id="page-title"[^>]*>([\s\S]*?)<\/h1>/.exec(html);
  if (h1) {
    const text = decode(stripTags(h1[1])).trim();
    const m = /^(.*?)\s*\(([^()]+)\)$/.exec(text);
    const candidate = (m ? m[1] : text).trim();
    if (candidate && candidate.length <= 190 && candidate !== String(person.account_name || '')) name = candidate;
  }
  const own = person.uid ? `user-pictures/picture-${person.uid}-` : 'user-pictures/picture-';
  const re = /https:\/\/www\.drupal\.org\/files\/styles\/grid-2-2x-square\/public\/user-pictures\/[^"'\s<>]+/g;
  let picture = null;
  for (const m of html.matchAll(re)) {
    const url = decode(m[0]);
    if (url.includes(own) && url.length <= 500) { picture = url; break; }
  }
  return { name, picture_url: picture };
}

module.exports = { parseMaintainers, parseMaintainersJson, parseProfilePage, displayNameFrom, slugifyUsername, slugFromUser, pictureFromUser };
