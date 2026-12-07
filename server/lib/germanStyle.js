'use strict';

/**
 * Stilregeln der deutschen Übersetzung (localize.drupal.de, Kapitel 04), soweit sie sich maschinell prüfen lassen:
 * keine direkte Anrede, wo es ohne geht, typografische Anführungszeichen, echtes Auslassungszeichen.
 * Code in Backticks bleibt außen vor. Die Oberfläche prüft mit denselben Regeln (web_client/src/lib/germanStyle.ts).
 */

const ADDRESS_WORDS = 'Sie|Ihnen|Ihr|Ihre|Ihrem|Ihren|Ihrer|Ihres|[Dd]u|[Dd]ir|[Dd]ich|[Dd]ein|[Dd]eine|[Dd]einem|[Dd]einen|[Dd]einer|[Dd]eines';
const ADDRESS_RE = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${ADDRESS_WORDS})(?![\\p{L}\\p{N}_])`, 'gu');

/** Dieselbe Suche für die Datenbank (MariaDB und MySQL 8); mit utf8mb4_bin, damit "sie" nicht mitzählt. */
const ADDRESS_SQL_PATTERN = `(^|[^[:alpha:]])(${ADDRESS_WORDS})([^[:alpha:]]|$)`;
const addressSql = (column) => `${column} COLLATE utf8mb4_bin REGEXP '${ADDRESS_SQL_PATTERN}'`;

const codeSpans = (text) => String(text).match(/`[^`]*`/g) || [];
const withoutCode = (text) => String(text).replace(/`[^`]*`/g, ' ');

/** Die Wörter der direkten Anrede in einem Satz, in der Reihenfolge ihres Vorkommens. */
const findAddress = (text) => withoutCode(text).match(ADDRESS_RE) || [];

module.exports = { findAddress, codeSpans, addressSql, ADDRESS_SQL_PATTERN };
