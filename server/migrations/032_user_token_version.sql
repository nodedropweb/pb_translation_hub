-- Migration 032: Token-Version je Konto, damit Anmeldungen sofort ungültig werden können (neues Passwort).
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 0;
