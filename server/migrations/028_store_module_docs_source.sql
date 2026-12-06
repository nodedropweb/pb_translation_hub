-- Migration 028: Herkunft der übersetzten Anwendungsfälle (KI oder von Hand)
--
-- store_module_docs_i18n.source sagt, wer den Text geschrieben hat: 'ai' (scripts/translate-agent-docs.js, Gemini mit dem
-- Schlüssel eines Benutzers) oder 'human' (Reviewer über PUT /api/admin/store/docs/:name/:lang). Von Hand gesetzte Texte
-- überschreibt die KI nie.

ALTER TABLE store_module_docs_i18n ADD COLUMN IF NOT EXISTS source ENUM('ai','human') NOT NULL DEFAULT 'ai' AFTER use_cases;
ALTER TABLE store_module_docs_i18n ADD COLUMN IF NOT EXISTS translated_by INT NULL AFTER source;
