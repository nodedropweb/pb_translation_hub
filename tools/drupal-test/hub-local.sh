# Drupal spricht mit dem LOKALEN Hub (Alias aktiv)
cd ~/drupal-test && docker compose up -d tls 2>&1 | tail -2; sleep 3
docker compose exec -T drupal sh -c 'getent hosts pb.drupaltutorials.de'
