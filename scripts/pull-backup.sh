#!/usr/bin/env bash
#
# pull-backup.sh — Zweite Kopie: holt die täglichen Sicherungen des Servers auf diesen PC (läuft in WSL).
#
# Der PC HOLT die Dateien; der Server hat keinen Zugriff auf den PC. Was auf dem Server gelöscht oder verändert wird,
# ändert hier nichts: Vorhandene Stände werden nie überschrieben. Jeder neue Stand wird geprüft, bevor er zählt.
# Behalten werden die letzten KEEP Stände. Stimmt etwas nicht, liegt im Zielordner die Datei WARNUNG.txt.
#
# Aufruf (täglich durch die Windows-Aufgabenplanung):
#   wsl.exe -d <Distribution> -u <benutzer> --exec /home/<benutzer>/pb_translation_hub/scripts/pull-backup.sh
#
# NICHT dabei sind die .env-Dateien des Servers (Geheimnisse). Ohne ENCRYPTION_KEY aus server/.env lassen sich die
# gespeicherten KI-Schlüssel nach einer Wiederherstellung nicht lesen; sie müssten neu eingetragen werden.
set -euo pipefail

REMOTE="${REMOTE:-sithis}"
REMOTE_DIR="${REMOTE_DIR:-backups/daily}"
TARGET="${TARGET:-/mnt/d/Backups/pb-translation-hub}"
KEEP="${KEEP:-60}"
MAX_AGE_HOURS="${MAX_AGE_HOURS:-48}"
RETRY_PAUSE="${RETRY_PAUSE:-300}"
POPUP_PREFIX="${POPUP_PREFIX:-}"
MSG=/mnt/c/Windows/System32/msg.exe
NAME_RE='^[0-9]{8}_[0-9]{6}$'

# Nie versehentlich in einen leeren Einhängepunkt schreiben, wenn das Windows-Laufwerk fehlt.
if [[ "$TARGET" == /mnt/?/* ]]; then
  drive="${TARGET:0:6}"
  mountpoint -q "$drive" || { echo "FEHLER: Laufwerk $drive ist nicht verfügbar."; exit 1; }
fi
mkdir -p "$TARGET" "$HOME/.cache"
exec 9>"$HOME/.cache/pb-hub-pull-backup.lock"
flock -n 9 || { echo "Läuft bereits."; exit 0; }

log() { echo "$(date '+%F %T') $*" | tee -a "$TARGET/abholen.log"; }
fail() {
  log "FEHLER: $*"
  printf '%s\r\n%s\r\n' "Die zweite Sicherung des PB Translation Hub hat ein Problem ($(date '+%F %T')):" "$*" > "$TARGET/WARNUNG.txt"
  # Die Windows-Aufgabe läuft ohne Fenster und erfährt vom Fehler nichts: deshalb ein Hinweisfenster.
  if [[ -x "$MSG" ]]; then
    (cd /mnt/c && "$MSG" '*' /TIME:86400 "${POPUP_PREFIX}Zweite Sicherung des PB Translation Hub: $* Einzelheiten in $TARGET/WARNUNG.txt" </dev/null) >/dev/null 2>&1 || log "Hinweisfenster ließ sich nicht öffnen."
  fi
  exit 1
}

SSH=(ssh -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=30)
# Direkt nach dem Anmelden ist das Netz manchmal noch nicht da: dreimal versuchen.
list=""
for attempt in 1 2 3; do
  if list="$("${SSH[@]}" "$REMOTE" "cd $REMOTE_DIR && ls -1" 2>/dev/null)"; then break; fi
  (( attempt < 3 )) || fail "Der Server ist nicht erreichbar oder der Ordner $REMOTE_DIR fehlt."
  log "Server nicht erreichbar (Versuch $attempt), neuer Versuch in $RETRY_PAUSE s."
  sleep "$RETRY_PAUSE"
done

new=0
while IFS= read -r name; do
  [[ "$name" =~ $NAME_RE ]] || continue
  [[ -d "$TARGET/$name" ]] && continue
  tmp="$TARGET/.teil_$name"
  rsync -rt --partial --timeout=300 -e "${SSH[*]}" "$REMOTE:$REMOTE_DIR/$name/" "$tmp/" || fail "Übertragung von $name abgebrochen."
  gzip -t "$tmp/db.sql.gz" 2>/dev/null || fail "$name: Datenbankabzug ist beschädigt."
  [[ "$(zcat "$tmp/db.sql.gz" | tail -n 3 | grep -c 'Dump completed')" -ge 1 ]] || fail "$name: Datenbankabzug ist unvollständig."
  tar tzf "$tmp/translations.tar.gz" >/dev/null 2>&1 || fail "$name: Übersetzungsarchiv ist beschädigt."
  mv "$tmp" "$TARGET/$name"
  new=$((new + 1))
  log "geholt und geprüft: $name ($(du -sh "$TARGET/$name" | cut -f1))"
done <<< "$list"

# Alte Stände entfernen: nur Ordner mit Zeitstempel-Namen in diesem Zielordner.
mapfile -t old < <(find "$TARGET" -mindepth 1 -maxdepth 1 -type d -regextype posix-extended -regex '.*/[0-9]{8}_[0-9]{6}' | sort -r | tail -n +"$((KEEP + 1))")
for dir in "${old[@]}"; do
  rm -rf -- "$dir"
  log "alter Stand entfernt: $(basename "$dir")"
done

# Ist die neueste Kopie frisch? Die Namen tragen die Serverzeit (UTC).
newest="$(find "$TARGET" -mindepth 1 -maxdepth 1 -type d -regextype posix-extended -regex '.*/[0-9]{8}_[0-9]{6}' -printf '%f\n' | sort -r | head -n 1)"
[[ -n "$newest" ]] || fail "Es gibt noch keine einzige Sicherung."
stamp="${newest:0:4}-${newest:4:2}-${newest:6:2} ${newest:9:2}:${newest:11:2}:${newest:13:2} UTC"
age=$(( ($(date +%s) - $(date -d "$stamp" +%s)) / 3600 ))
(( age <= MAX_AGE_HOURS )) || fail "Die neueste Sicherung ($newest) ist $age Stunden alt. Läuft die Sicherung auf dem Server noch?"

rm -f "$TARGET/WARNUNG.txt"
log "in Ordnung: $new neu, neueste $newest (${age} h alt)"
