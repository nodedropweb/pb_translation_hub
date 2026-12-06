-- Migration 025: Anlagedatum im Suchindex, damit der Store Listen nach "neu" ohne drupal.org sortieren kann (siehe lib/storeSearch.js, browse()).
-- Wird beim nächsten Neuaufbau des Index gefüllt (Store → Suche → "Index jetzt neu bauen" oder nachts automatisch).
ALTER TABLE store_search_meta ADD COLUMN IF NOT EXISTS created DATETIME NULL AFTER revoked;
ALTER TABLE store_search_meta ADD KEY IF NOT EXISTS idx_search_created (created);
