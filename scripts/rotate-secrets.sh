#!/usr/bin/env bash
#
# rotate-secrets.sh — Neue, zufällige Datenbank-Passwörter und ein eigener ENCRYPTION_KEY. Auf dem Server ausführen:
#
#   cd ~/pb_translation_hub && bash scripts/rotate-secrets.sh --yes
#
# Was passiert (die neuen Werte werden nirgends ausgegeben):
#   1. Sicherung von Datenbank, docker-compose.yml und server/.env
#   2. gespeicherte Gemini-/DeepL-Schlüssel mit dem neuen ENCRYPTION_KEY neu verschlüsseln
#   3. Datenbank-Passwörter (Benutzer des Hubs und root) ändern
#   4. server/.env ergänzen; die Passwörter in docker-compose.yml durch Verweise auf die Datei .env ersetzen
#   5. Server neu starten und prüfen
# Der Hub ist dabei etwa eine Minute nicht erreichbar. Anmeldungen bleiben bestehen.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."

[[ "${1:-}" == "--yes" ]] || { sed -n '2,15p' "$0"; echo; echo "Zum Ausführen: bash scripts/rotate-secrets.sh --yes"; exit 1; }
[[ -f docker-compose.yml && -f server/.env ]] || { echo "docker-compose.yml oder server/.env fehlt."; exit 1; }
if grep -q '^ENCRYPTION_KEY=' server/.env && grep -q '\${DB_PASSWORD' docker-compose.yml; then
  echo "Die Geheimnisse wurden hier schon umgestellt. Nichts zu tun."; exit 0
fi

COMPOSE=(docker compose)
STAMP="$(date +%Y%m%d_%H%M%S)"
SAFE="$HOME/backups/secrets_$STAMP"
mkdir -p "$SAFE"
echo "→ Sicherung nach $SAFE"
cp docker-compose.yml "$SAFE/docker-compose.yml"
cp server/.env "$SAFE/server.env"
[[ -f .env ]] && cp .env "$SAFE/root.env"
"${COMPOSE[@]}" exec -T db sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mariadb-dump -u root --single-transaction "$MYSQL_DATABASE"' </dev/null | gzip > "$SAFE/db.sql.gz"
gzip -t "$SAFE/db.sql.gz"

NEW_DB="$(openssl rand -hex 24)"
NEW_ROOT="$(openssl rand -hex 24)"
NEW_KEY="$(openssl rand -hex 32)"
grep -q '^ENCRYPTION_KEY=' server/.env && NEW_KEY=""

if [[ -n "$NEW_KEY" ]]; then
  echo "→ Gespeicherte KI-Schlüssel neu verschlüsseln"
  # Ohne Zeilenende am Dateiende hinge der neue Eintrag an der letzten Zeile.
  [[ -z "$(tail -c1 server/.env)" ]] || echo >> server/.env
  NEW_ENCRYPTION_KEY="$NEW_KEY" "${COMPOSE[@]}" exec -T -e NEW_ENCRYPTION_KEY server node scripts/reencrypt-keys.js </dev/null
  # Sofort eintragen: Ab jetzt sind die gespeicherten Schlüssel nur noch damit lesbar.
  printf 'ENCRYPTION_KEY=%s\n' "$NEW_KEY" >> server/.env
fi

echo "→ Datenbank-Passwörter ändern"
# Die Anweisungen gehen über die Standardeingabe, nicht über die Befehlszeile.
"${COMPOSE[@]}" exec -T db sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mariadb -u root' <<SQL
ALTER USER 'pb_hub'@'%' IDENTIFIED BY '$NEW_DB';
ALTER USER IF EXISTS 'root'@'%' IDENTIFIED BY '$NEW_ROOT';
ALTER USER IF EXISTS 'root'@'localhost' IDENTIFIED BY '$NEW_ROOT';
FLUSH PRIVILEGES;
SQL

echo "→ Dateien schreiben"
set_value() { # Datei Name Wert
  local file="$1" name="$2" value="$3"
  touch "$file"
  if grep -q "^$name=" "$file"; then sed -i "s|^$name=.*|$name=$value|" "$file"; else printf '%s=%s\n' "$name" "$value" >> "$file"; fi
}
[[ -z "$(tail -c1 server/.env)" ]] || echo >> server/.env
set_value server/.env DB_PASSWORD "$NEW_DB"
set_value .env DB_PASSWORD "$NEW_DB"
set_value .env DB_ROOT_PASSWORD "$NEW_ROOT"
chmod 600 .env server/.env
sed -i -E 's|^([[:space:]]*MYSQL_ROOT_PASSWORD:).*|\1 ${DB_ROOT_PASSWORD:?in .env setzen}|; s|^([[:space:]]*MYSQL_PASSWORD:).*|\1 ${DB_PASSWORD:?in .env setzen}|' docker-compose.yml
"${COMPOSE[@]}" config -q

echo "→ Neu starten"
"${COMPOSE[@]}" up -d db server
# Der Webserver merkt sich die Adresse des Servers beim Start.
"${COMPOSE[@]}" restart client
for _ in $(seq 1 60); do
  if "${COMPOSE[@]}" exec -T server node -e 'fetch("http://localhost:9901/api/stats").then(r=>process.exit(r.ok?0:1),()=>process.exit(1))' </dev/null 2>/dev/null; then
    echo "✓ Fertig. Der Hub antwortet und erreicht die Datenbank mit dem neuen Passwort."
    echo "  Sicherung (enthält die ALTEN Werte): $SAFE — nach einigen Tagen löschen."
    exit 0
  fi
  sleep 2
done
echo "✗ Der Hub antwortet nicht. Zurück auf den alten Stand: siehe $SAFE (Dateien zurückkopieren, Datenbank-Passwörter mit den alten Werten setzen)."
exit 1
