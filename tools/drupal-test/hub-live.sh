# Drupal spricht mit dem ECHTEN Live-Hub (Alias fällt weg)
cd ~/drupal-test && HUB_ALIAS=nicht-benutzt docker compose up -d tls 2>&1 | tail -2; sleep 3
docker compose exec -T drupal sh -c 'getent hosts pb.drupaltutorials.de'
