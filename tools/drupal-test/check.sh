# Aufruf: check.sh <outfile> [sprache modul…]   (Ergebnis wird in outfile gespeichert)
cd ~/drupal-test
OUT=${1:-/tmp/pb_check.txt}; shift
docker cp check_pb.php drupal-test-drupal-1:/opt/cms/check_pb.php
docker compose exec -T -u www-data drupal sh -c "cd /opt/cms && vendor/bin/drush cr >/dev/null 2>&1; vendor/bin/drush php:script check_pb.php -- $*" > "$OUT" 2>&1
cat "$OUT"
