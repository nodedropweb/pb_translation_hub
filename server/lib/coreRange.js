/**
 * Drupal-Core-Version als Zahlenbereich für die Spalten projects.semver_min / semver_max.
 *
 * Drupal.org speichert die Core-Kompatibilität eines Moduls als Zahlen im Format XXYYYZZZ
 * (12.0.0 → 12000000, 10.4.12 → 10004012). Das Project Browser-Modul filtert genauso:
 *   core_semver_minimum <= Drupal-Version  UND  core_semver_maximum >= Drupal-Version
 * (siehe addCoreVersionCheck in project_browser/src/Plugin/DrupalDotOrgSourceBase.php).
 *
 * Erlaubt: "11" (alles, was mit Drupal 11.x läuft) oder ein Bereich "10-12"
 * (läuft mit mindestens einer Version von 10.x bis 12.x). Alles andere → null (kein Filter).
 *
 * @returns {{vMin:number, vMax:number}|{none:true}|null}
 */
function parseCoreRange(value) {
  if (value === undefined || value === null || value === '') return null;
  // "none" = Module OHNE Kompatibilitätsangabe (Project Browser zeigt sie nie an)
  if (String(value).trim().toLowerCase() === 'none') return { none: true };
  const m = /^(\d{1,2})(?:\s*-\s*(\d{1,2}))?$/.exec(String(value).trim());
  if (!m) return null;
  const a = parseInt(m[1], 10);
  const b = m[2] !== undefined ? parseInt(m[2], 10) : a;
  if (a > b) return null;
  return { vMin: a * 1000000, vMax: b * 1000000 + 999999 };
}

/** SQL-Bedingung für projects (alias z. B. 'p.' oder ''). Nur Zahlen aus parseCoreRange, kein Nutzertext. */
function coreSql(range, alias = '') {
  if (!range) return '';
  if (range.none) return ` AND ${alias}semver_max = 0 `;
  return ` AND ${alias}semver_min <= ${range.vMax} AND ${alias}semver_max >= ${range.vMin} `;
}

/** "module" oder "theme" aus der Adresse; alles andere heißt: beides. */
function parseType(value) {
  return value === 'module' || value === 'theme' ? value : null;
}

/** SQL-Bedingung für projects wie coreSql. Ohne Auswahl zählt alles, auch Distributionen und Ähnliches. */
function typeSql(type, alias = '') {
  const kind = parseType(type);
  return kind ? ` AND ${alias}project_type = 'node--project_${kind}' ` : '';
}

module.exports = { parseCoreRange, coreSql, parseType, typeSql };
