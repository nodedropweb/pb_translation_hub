cd ~/drupal-test
D="docker compose exec -T -u www-data drupal sh -c"
$D 'cd /opt/cms && vendor/bin/drush en language locale project_browser pb_localizer --yes 2>&1 | tail -6'
$D 'cd /opt/cms && vendor/bin/drush language:add de 2>&1 | tail -3'
$D 'cd /opt/cms && vendor/bin/drush config:get pb_localizer.settings 2>&1'
# Hub-Typ: default_server = https://pb.drupaltutorials.de:443 (hier per Alias lokal oder live)
$D 'cd /opt/cms && vendor/bin/drush config:set pb_localizer.settings server_type default_server --yes 2>&1 | tail -2'
# Test aus dem Drupal-Container: erreicht er den Hub (TLS, Zertifikat)?
docker compose exec -T drupal sh -c 'curl -s -o /dev/null -w "health via drupal container: %{http_code}\n" -I https://pb.drupaltutorials.de/api/health; getent hosts pb.drupaltutorials.de'
