#!/usr/bin/env bash
#
# server-backup.sh — Tägliche Sicherung AUF dem Server (per cron).
#
# Sichert Datenbank, Übersetzungsdateien (samt Kategorienamen, die es nur als Dateien gibt) und Profilbilder nach
# ~/backups/daily/<Zeitstempel>/ und behält die letzten KEEP Stände. Die .env wird bewusst NICHT mitgesichert.
#
# Einrichten:   crontab -e  →  45 3 * * * /home/<benutzer>/pb_translation_hub/scripts/server-backup.sh >> /home/<benutzer>/backups/daily/backup.log 2>&1
#
# WICHTIG: Diese Sicherung liegt auf demselben Server. Eine Kopie an einem zweiten Ort bleibt nötig.
set -euo pipefail
umask 077

HUB_DIR="${HUB_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
TARGET="${BACKUP_TARGET:-$HOME/backups/daily}"
KEEP="${KEEP:-14}"

STAMP="$(date +%Y%m%d_%H%M%S)"
mkdir -p "$TARGET"
chmod 700 "$TARGET"
exec 9>"$TARGET/.lock"
flock -n 9 || { echo "$(date -Is) Sicherung läuft bereits."; exit 1; }

WORK="$TARGET/.tmp_$STAMP"
mkdir -p "$WORK"
trap 'rm -rf "$WORK"' EXIT
cd "$HUB_DIR"

# Zugangsdaten stehen im Datenbank-Container; sie erscheinen weder in der Befehlszeile noch im Protokoll.
docker compose exec -T db sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mariadb-dump -u root --single-transaction --quick "$MYSQL_DATABASE"' </dev/null | gzip > "$WORK/db.sql.gz"
gzip -t "$WORK/db.sql.gz"
for table in projects translations translation_suggestions users glossary_terms; do
  [[ "$(zcat "$WORK/db.sql.gz" | grep -c "CREATE TABLE \`$table\`")" -ge 1 ]] || { echo "$(date -Is) FEHLER: Tabelle $table fehlt im Abzug."; exit 1; }
done
zcat "$WORK/db.sql.gz" | tail -n 3 | grep -q 'Dump completed' || { echo "$(date -Is) FEHLER: Abzug unvollständig."; exit 1; }

# Die Compose-Datei hilft beim Wiederaufbau; mitgesichert nur, wenn sie keine Passwörter im Klartext enthält.
if [[ -f docker-compose.yml ]] && ! grep -E '^[[:space:]]*MYSQL_(ROOT_)?PASSWORD:' docker-compose.yml | grep -qv '\${'; then
  cp docker-compose.yml "$WORK/docker-compose.yml"
fi
tar czf "$WORK/translations.tar.gz" -C server/data translations
[[ -d server/uploads ]] && tar czf "$WORK/uploads.tar.gz" -C server uploads
tar tzf "$WORK/translations.tar.gz" >/dev/null

mv "$WORK" "$TARGET/$STAMP"
trap - EXIT
echo "$(date -Is) Sicherung fertig: $TARGET/$STAMP ($(du -sh "$TARGET/$STAMP" | cut -f1))"

# Alte Stände entfernen: nur Ordner mit Zeitstempel-Namen in diesem Zielordner.
mapfile -t old < <(find "$TARGET" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*_[0-9]*' | sort -r | tail -n +"$((KEEP + 1))")
for dir in "${old[@]}"; do
  rm -rf -- "$dir"
  echo "$(date -Is) Alter Stand entfernt: $dir"
done
