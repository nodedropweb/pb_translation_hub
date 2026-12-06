cd ~/drupal-test
docker compose exec -T -u www-data drupal sh -c 'cd /opt/cms && vendor/bin/drush config:set project_browser.admin_settings enabled_sources.pb_localizer 1 --yes >/dev/null 2>&1; vendor/bin/drush config:get project_browser.admin_settings 2>&1 | head -12; vendor/bin/drush uli --uri=http://localhost:8088 --no-browser /de/admin/modules/browse 2>&1 | tail -1'
