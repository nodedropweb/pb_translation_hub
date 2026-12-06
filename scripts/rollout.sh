#!/usr/bin/env bash
#
# rollout.sh — Kontrollierter Rollout des neuen Clients + Server-Fixes auf den Live-Server.
#
# Alle Schritte sind einzeln aufrufbar, damit man zwischen ihnen prüfen kann:
#
#   REMOTE_HOST=sithis ./scripts/rollout.sh preflight       nur lesend: alles bereit? (+ Snapshot des Live-Hubs)
#   REMOTE_HOST=sithis ./scripts/rollout.sh backup          vollständige Sicherung (lokal + auf dem Server) + Rückfall-Images
#   REMOTE_HOST=sithis ./scripts/rollout.sh deploy --yes    Compose patchen, DB neu starten, Code ausrollen
#   REMOTE_HOST=sithis ./scripts/rollout.sh verify          Vorher/Nachher-Vergleich, Smoke-Tests
#   REMOTE_HOST=sithis ./scripts/rollout.sh rollback-code --yes    Code zurück (Daten bleiben)
#   REMOTE_HOST=sithis ./scripts/rollout.sh rollback-data <archiv> --yes   Daten aus Backup zurückspielen
#
# Details und Hintergründe: ROLLOUT.md. Nichts davon wird automatisch ausgeführt.

set -euo pipefail

REMOTE_USER="${REMOTE_USER:-deploy}"
REMOTE_HOST="${REMOTE_HOST:-drupaltutorials.de}"
REMOTE_DIR="/home/${REMOTE_USER}/pb_translation_hub"
PUBLIC_URL="${PUBLIC_URL:-https://pb.drupaltutorials.de}"
SCRIPT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
STATE_DIR="${SCRIPT_DIR}/backups/rollout"
STATE_FILE="${STATE_DIR}/latest.env"

GREEN='\033[0;32m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; BOLD='\033[1m'; NC='\033[0m'
ok()   { echo -e "  ${GREEN}✓${NC} $*"; }
warn() { echo -e "  ${YELLOW}⚠${NC} $*"; }
die()  { echo -e "  ${RED}✗ $*${NC}"; exit 1; }
step() { echo -e "\n${BOLD}$*${NC}"; }
rsh()  { ssh -o BatchMode=yes -o ConnectTimeout=15 "${REMOTE_USER}@${REMOTE_HOST}" "$@"; }

CMD="${1:-}"; shift || true
YES=false; ARG=""
for a in "$@"; do case "$a" in --yes|-y) YES=true ;; *) ARG="$a" ;; esac; done

need_yes() { $YES || die "Dieser Schritt verändert den Live-Server. Mit --yes bestätigen."; }
load_state() { [[ -f "$STATE_FILE" ]] || die "Kein Backup-Stand gefunden. Zuerst: ./scripts/rollout.sh backup"; source "$STATE_FILE"; }

# ─────────────────────────────────────────────────────────────────────────────
preflight() {
  step "[Preflight] nur lesend — am Live-Server wird nichts verändert"
  rsh "echo ok" >/dev/null 2>&1 || die "SSH zu ${REMOTE_HOST} funktioniert nicht."
  ok "SSH erreichbar"

  local free_gb mem_avail
  free_gb=$(rsh "df -BG --output=avail / | tail -1 | tr -dc 0-9")
  mem_avail=$(rsh "free -m | awk '/^Mem:/{print \$7}'")
  [[ "$free_gb" -ge 10 ]] && ok "Platz auf dem Server: ${free_gb} GB frei" || die "Nur ${free_gb} GB frei (mind. 10 GB nötig für Backup + Docker-Build)"
  [[ "$mem_avail" -ge 2500 ]] && ok "Freier Arbeitsspeicher: ${mem_avail} MB (DB-Cache braucht +1 GB)" || warn "Nur ${mem_avail} MB RAM frei — DB-Cache 1 GB und Build könnten knapp werden"

  local running
  running=$(rsh "cd ${REMOTE_DIR} && docker compose ps --status running --format '{{.Service}}' | sort | tr '\n' ' '")
  for s in client db server; do
    [[ "$running" == *"$s"* ]] || die "Container '$s' läuft nicht (laufend: ${running})"
  done
  ok "Container laufen: ${running}"

  rsh "test -f ${REMOTE_DIR}/server/.env" && ok "server/.env vorhanden (wird nicht angefasst)" || die "server/.env fehlt auf dem Server"
  rsh "mkdir -p ~/backups && test -w ~/backups" && ok "Backup-Ordner ~/backups beschreibbar"

  step "[Preflight] lokaler Stand"
  (cd "${SCRIPT_DIR}/web_client" && npm run check >/dev/null 2>&1) && ok "Client: Typecheck sauber" || die "Client-Typecheck schlägt fehl"
  (cd "${SCRIPT_DIR}/server" && for f in index.js routes/*.js lib/*.js; do node --check "$f"; done) && ok "Server: Syntax aller Dateien ok" || die "Server-Syntaxfehler"
  [[ -f "${SCRIPT_DIR}/web_client/Dockerfile" && -f "${SCRIPT_DIR}/web_client/nginx.conf" ]] && ok "Client-Dockerfile + nginx.conf vorhanden" || die "web_client/Dockerfile oder nginx.conf fehlt"
  grep -q 'location ~ "^/\[a-z\]{2}/' "${SCRIPT_DIR}/web_client/nginx.conf" && ok "nginx: Rohdatei-Spiegel /<lang>/<modul>.json vorhanden" || die "nginx.conf ohne Rohdatei-Spiegel"

  step "[Preflight] Rsync-Vorschau (nichts wird übertragen)"
  local out; out=$("${SCRIPT_DIR}/deploy.sh" --dry-run 2>&1) || { echo "$out" | tail -15; die "rsync-Vorschau fehlgeschlagen"; }
  echo "$out" | grep -q '^deleting' && die "rsync würde Dateien auf dem Server LÖSCHEN — prüfen:\n$(echo "$out" | grep '^deleting')" || ok "rsync löscht nichts"
  echo "$out" | grep -qE 'docker-compose|server/\.env' && die "rsync würde Compose/.env anfassen" || ok "Compose-Dateien und .env bleiben unberührt"

  step "[Preflight] Vertragstest: lokaler neuer Hub ↔ Live-Hub"
  if curl -fsS -m 5 http://localhost:5173/api/health >/dev/null 2>&1; then
    node "${SCRIPT_DIR}/scripts/hub-contract-test.mjs" "${PUBLIC_URL}" http://localhost:5173 --lang de,fr --sample 15 | tail -8
  else
    warn "Lokaler Hub auf :5173 läuft nicht — Vertragstest übersprungen"
  fi
  echo -e "\n${GREEN}Preflight abgeschlossen.${NC} Nächster Schritt: ./scripts/rollout.sh backup"
}

# ─────────────────────────────────────────────────────────────────────────────
backup() {
  local stamp; stamp="$(date +%Y%m%d_%H%M%S)"
  mkdir -p "${STATE_DIR}"
  step "[Backup 1/5] Live-Snapshot der Antworten, auf die pb_localizer sich verlässt"
  node "${SCRIPT_DIR}/scripts/hub-snapshot.mjs" snapshot "${PUBLIC_URL}" "${STATE_DIR}/live_before_${stamp}.json" --lang de,fr --sample 60 || die "Snapshot fehlgeschlagen"

  step "[Backup 2/5] Vollständiges Archiv lokal (DB + alle Übersetzungen + Kategorien)"
  "${SCRIPT_DIR}/backup.sh" | tail -4
  local archive; archive=$(ls -1t "${SCRIPT_DIR}"/backups/pb_hub_backup_*.tar.gz | head -1)
  [[ -n "$archive" ]] || die "Kein Archiv erzeugt"
  tar tzf "$archive" >/dev/null && ok "Archiv lesbar: $(basename "$archive") ($(du -h "$archive" | cut -f1))"
  # Dump wirklich lesbar? (gzip-Integrität + enthält die wichtigen Tabellen)
  local tmp; tmp=$(mktemp -d); tar xzf "$archive" -C "$tmp" db.sql.gz
  gzip -t "$tmp/db.sql.gz" && ok "DB-Dump: gzip ok"
  for t in projects translations users glossary_terms; do
    # grep -c statt grep -q: -q beendet die Pipe früh (SIGPIPE) und löst mit pipefail einen falschen Fehlalarm aus
    [[ "$(zcat "$tmp/db.sql.gz" | grep -c "CREATE TABLE \`$t\`")" -ge 1 ]] && ok "Tabelle $t im Dump" || die "Tabelle $t FEHLT im Dump"
  done
  rm -rf "$tmp"

  step "[Backup 3/5] Sicherung auf dem Server (Compose, .env, Quellcode, DB-Dump)"
  # WICHTIG: `docker compose exec` liest stdin → bei `bash -s` würde es den Rest des Skripts verschlucken.
  # Darum überall `</dev/null`. Das Skript ist in 'EOF' gequotet, die Zeitmarke kommt per Umgebungsvariable.
  rsh "STAMP='${stamp}' bash -s" <<'EOF'
set -euo pipefail
cd ~/pb_translation_hub
B=~/backups/rollout_${STAMP}
mkdir -p "$B" && chmod 700 "$B"
cp docker-compose.yml "$B/docker-compose.yml"
cp server/.env "$B/server.env" && chmod 600 "$B/server.env"
DB_PASS=$(grep DB_PASSWORD server/.env | cut -d= -f2)
docker compose exec -T -e MYSQL_PWD="${DB_PASS:-drupal}" db mariadb -u pb_hub pb_translation_hub -N -e "SELECT 'projects',COUNT(*) FROM projects UNION ALL SELECT 'translations',COUNT(*) FROM translations UNION ALL SELECT 'users',COUNT(*) FROM users UNION ALL SELECT 'glossary_terms',COUNT(*) FROM glossary_terms" </dev/null > "$B/counts_before.txt"
test -s "$B/counts_before.txt" || { echo "FEHLER: counts_before.txt leer"; exit 1; }
docker compose exec -T -e MYSQL_PWD="${DB_PASS:-drupal}" db mariadb-dump -u pb_hub pb_translation_hub </dev/null | gzip > "$B/db.sql.gz"
gzip -t "$B/db.sql.gz"
tar czf "$B/translations.tar.gz" -C ~/pb_translation_hub/server/data translations
tar czf "$B/source.tar.gz" --exclude=node_modules --exclude=server/data --exclude=server/uploads --exclude=backups --exclude=flutter_client/build -C ~ pb_translation_hub
for f in docker-compose.yml server.env counts_before.txt db.sql.gz translations.tar.gz source.tar.gz; do test -s "$B/$f" || { echo "FEHLER: $f fehlt/leer"; exit 1; }; done
du -sh "$B"/* | sed 's/^/    /'
echo "    Zeilen vorher:"; sed 's/^/      /' "$B/counts_before.txt"
EOF
  ok "Server-Sicherung vollständig: ~/backups/rollout_${stamp}/"

  step "[Backup 4/5] Rückfall-Images (Code ohne Neubau zurückrollen)"
  rsh "cd ${REMOTE_DIR} && for s in server client; do docker tag pb_translation_hub-\$s:latest pb_translation_hub-\$s:rollback-${stamp}; done; docker images --format '    {{.Repository}}:{{.Tag}}' | grep rollback-${stamp}"
  ok "Images getaggt"

  step "[Backup 5/5] Stand merken"
  cat > "$STATE_FILE" <<EOF
STAMP=${stamp}
ARCHIVE=${archive}
SNAPSHOT=${STATE_DIR}/live_before_${stamp}.json
REMOTE_BACKUP=/home/${REMOTE_USER}/backups/rollout_${stamp}
EOF
  ok "Gespeichert in ${STATE_FILE}"
  echo -e "\n${GREEN}Backup abgeschlossen.${NC} Zusätzlich empfohlen: Drupal-Referenz vor dem Rollout festhalten (siehe ROLLOUT.md, Abschnitt Drupal-Test)."
  echo "Nächster Schritt: ./scripts/rollout.sh deploy --yes"
}

# ─────────────────────────────────────────────────────────────────────────────
deploy() {
  need_yes; load_state
  # Backup darf nicht älter als 24 h sein
  local age; age=$(( $(date +%s) - $(date -d "${STAMP:0:4}-${STAMP:4:2}-${STAMP:6:2} ${STAMP:9:2}:${STAMP:11:2}:${STAMP:13:2}" +%s) ))
  [[ $age -lt 86400 ]] || die "Letztes Backup ist älter als 24 h (${STAMP}). Bitte neu: ./scripts/rollout.sh backup"
  ok "Backup vom ${STAMP} ist aktuell"

  step "[Deploy 1/4] Live-docker-compose.yml anpassen (Sicherung liegt in ${REMOTE_BACKUP})"
  rsh "bash -s" <<'EOF'
set -e
cd ~/pb_translation_hub
# 1) Client-Build aus dem neuen Ordner
sed -i 's|context: ./flutter_client|context: ./web_client|' docker-compose.yml
# 2) InnoDB-Pufferpool 1 GB (nur einfügen, wenn noch nicht vorhanden)
if ! grep -q 'innodb-buffer-pool-size' docker-compose.yml; then
  sed -i '/^  db:/,/^  server:/ s|^    image: mariadb:11.8$|    image: mariadb:11.8\n    command: ["--innodb-buffer-pool-size=1G"]|' docker-compose.yml
fi
docker compose config -q && echo "compose gültig"
grep -nE 'context:|innodb-buffer' docker-compose.yml
EOF
  ok "Compose angepasst"

  step "[Deploy 2/4] Datenbank-Container mit neuem Pufferpool neu starten (kurze DB-Pause)"
  rsh "cd ${REMOTE_DIR} && docker compose up -d db && for i in \$(seq 1 30); do docker compose ps db --format '{{.Health}}' | grep -q healthy && break; sleep 2; done; docker compose ps db --format '{{.Service}} {{.Health}}'"
  ok "DB gesund"

  step "[Deploy 3/4] Code übertragen, Server + Client bauen (Migration 010 läuft beim Server-Start, 1–2 Min.)"
  "${SCRIPT_DIR}/deploy.sh"

  step "[Deploy 4/4] fertig"
  echo "Jetzt prüfen: ./scripts/rollout.sh verify"
}

# ─────────────────────────────────────────────────────────────────────────────
verify() {
  load_state
  step "[Verify 1/5] Container und Migration"
  rsh "cd ${REMOTE_DIR} && docker compose ps --format '    {{.Service}}  {{.Status}}'; echo; docker compose logs --no-log-prefix --since=15m server | grep -E 'Migration|Startup|AutoSync|KRITISCH|Error' | tail -12 | sed 's/^/    /'"

  step "[Verify 2/5] Hub-Antworten gegen Snapshot VOR dem Rollout"
  node "${SCRIPT_DIR}/scripts/hub-snapshot.mjs" compare "${PUBLIC_URL}" "${SNAPSHOT}" || warn "Status-Abweichungen — bitte prüfen (ggf. Rollback)"

  step "[Verify 3/5] Datenbestand (Zeilenzahlen vor ↔ nach)"
  rsh "BACKUP_DIR='${REMOTE_BACKUP}' bash -s" <<'EOF'
cd ~/pb_translation_hub
DB_PASS=$(grep DB_PASSWORD server/.env | cut -d= -f2)
# </dev/null: docker compose exec würde sonst den Rest dieses Skripts von stdin verschlucken
docker compose exec -T -e MYSQL_PWD="${DB_PASS:-drupal}" db mariadb -u pb_hub pb_translation_hub -N -e "SELECT 'projects',COUNT(*) FROM projects UNION ALL SELECT 'translations',COUNT(*) FROM translations UNION ALL SELECT 'users',COUNT(*) FROM users UNION ALL SELECT 'glossary_terms',COUNT(*) FROM glossary_terms" </dev/null > /tmp/counts_after.txt
echo "    vorher (Sicherung ${BACKUP_DIR/#\~/$HOME}):"; sed 's/^/      /' "${BACKUP_DIR/#\~/$HOME}/counts_before.txt"
echo "    nachher:"; sed 's/^/      /' /tmp/counts_after.txt
EOF

  step "[Verify 4/5] Neuer Client + Weiterleitungen"
  local c
  for p in "/" "/categories" "/api/health" "/api/de/zzz_does_not_exist_1.json" "/flutter_service_worker.js" "/manifest.webmanifest"; do
    c=$(curl -s -o /dev/null -w '%{http_code}' -m 15 "${PUBLIC_URL}${p}"); echo "    ${c}  ${p}"
  done
  curl -s -m 15 "${PUBLIC_URL}/" | grep -q "_app/immutable" && ok "Startseite ist der neue Client (SvelteKit)" || warn "Startseite zeigt nicht den neuen Client?"
  curl -s -m 15 "${PUBLIC_URL}/flutter_service_worker.js" | grep -q "unregister" && ok "Aufräum-Skript für den alten Flutter-Service-Worker wird ausgeliefert" || warn "Flutter-Aufräum-Skript fehlt"

  step "[Verify 5/5] Was du noch von Hand prüfen solltest"
  cat <<'EOT'
    1. Drupal-Test (Hub live):   ~/drupal-test/hub-live.sh && ~/drupal-test/check.sh result_nach.txt de pathauto token webform admin_toolbar metatag
       dann:                     diff result_vor.txt result_nach.txt      (muss leer sein)
    2. Im Browser: Anmelden → Dashboard → ein Modul öffnen → Kategorien-Seite (20 von 20?) → Sync-Seite
    3. Logs eine Weile beobachten:  ssh <server> "cd ~/pb_translation_hub && docker compose logs -f server"
       (der Server holt kurz nach dem Start per Schnell-Sync nach, was seit dem letzten Sync neu ist)
EOT
}

# ─────────────────────────────────────────────────────────────────────────────
rollback_code() {
  need_yes; load_state
  step "[Rollback Code] Compose + Images auf Stand ${STAMP} zurück (Daten bleiben unangetastet)"
  rsh "bash -s" <<EOF
set -e
cd ${REMOTE_DIR}
cp ${REMOTE_BACKUP}/docker-compose.yml docker-compose.yml
for s in server client; do docker tag pb_translation_hub-\$s:rollback-${STAMP} pb_translation_hub-\$s:latest; done
docker compose up -d --no-deps --no-build server client
sleep 6
docker compose ps --format '    {{.Service}}  {{.Status}}'
EOF
  ok "Code zurückgerollt. Die neue DB-Spalte/Indizes (Migration 010) bleiben — der alte Server-Code läuft damit unverändert."
  echo "Prüfen: curl -I ${PUBLIC_URL}/api/health  und im Browser die Seite öffnen."
}

rollback_data() {
  need_yes
  [[ -n "$ARG" && -f "$ARG" ]] || die "Archiv angeben: ./scripts/rollout.sh rollback-data <backups/pb_hub_backup_….tar.gz> --yes"
  step "[Rollback Daten] DB + Übersetzungen aus $(basename "$ARG") auf dem Server wiederherstellen"
  "${SCRIPT_DIR}/restore.sh" "$ARG" --target remote --yes
  rsh "cd ${REMOTE_DIR} && docker compose restart server && sleep 8 && docker compose logs --no-log-prefix --since=1m server | tail -5"
  ok "Daten zurückgespielt, Server neu gestartet"
}

case "$CMD" in
  preflight)      preflight ;;
  backup)         backup ;;
  deploy)         deploy ;;
  verify)         verify ;;
  rollback-code)  rollback_code ;;
  rollback-data)  rollback_data ;;
  *) sed -n '3,16p' "$0"; exit 1 ;;
esac
