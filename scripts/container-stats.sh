#!/bin/sh
# Legt die Werte der Container von Datenbank, LanguageTool und Webserver für den Ressourcenmonitor des Hubs ab.
# Läuft auf dem Host (nicht im Container), einmal je Minute, zum Beispiel mit cron:
#   * * * * * /pfad/zu/pb_translation_hub/scripts/container-stats.sh
# Der Hub braucht so keinen Zugriff auf Docker.
set -eu
DIR="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$DIR/server/data/host-stats"
mkdir -p "$OUT"
PROJECT="${COMPOSE_PROJECT_NAME:-$(basename "$DIR")}"

docker stats --no-stream --format '{{.Name}};{{.MemUsage}};{{.CPUPerc}}' | awk -F';' -v prefix="$PROJECT-" -v at="$(date +%s)" '
  function mb(text,   n) {
    n = text + 0
    if (text ~ /GiB/) return n * 1024
    if (text ~ /KiB/) return n / 1024
    if (text ~ /MiB/) return n
    return n / 1048576
  }
  index($1, prefix) == 1 {
    name = substr($1, length(prefix) + 1); sub(/-[0-9]+$/, "", name)
    if (name != "db" && name != "languagetool" && name != "client") next
    split($2, mem, " / ")
    out = out sep sprintf("\"%s\":{\"mem_mb\":%.1f,\"cpu_pct\":%.2f}", name, mb(mem[1]), $3 + 0)
    sep = ","
  }
  END { printf "{\"at\":%d,\"containers\":{%s}}\n", at, out }
' > "$OUT/containers.json.tmp"
mv "$OUT/containers.json.tmp" "$OUT/containers.json"
chmod 644 "$OUT/containers.json"
