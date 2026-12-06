set -e
cd ~/drupal-test
docker compose up -d 2>&1 | tail -4
sleep 5
D="docker compose exec -T -u www-data drupal"
echo "== composer require"
$D sh -c 'cd /opt/cms && COMPOSER_MEMORY_LIMIT=-1 composer require drupal/pb_localizer drush/drush --no-interaction --no-progress 2>&1 | tail -12'
echo "== site install"
$D sh -c 'cd /opt/cms && mkdir -p web/sites/default/files && vendor/bin/drush site:install standard --db-url=sqlite://sites/default/files/.ht.sqlite --account-name=admin --account-pass=admin --site-name="PB Localizer Test" --yes 2>&1 | tail -5'
