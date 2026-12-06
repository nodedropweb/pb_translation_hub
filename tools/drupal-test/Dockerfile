# Lokale Drupal-CMS-Testinstanz für pb_localizer (nur zum Testen, nie produktiv).
FROM drupal:11-apache

RUN apt-get update && apt-get install -y --no-install-recommends git unzip sqlite3 ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Drupal CMS als Projekt-Template (enthält Project Browser, Recipes)
RUN rm -rf /var/www/html \
    && COMPOSER_MEMORY_LIMIT=-1 composer create-project drupal/cms /opt/cms --no-interaction --no-progress \
    && ln -s /opt/cms/web /var/www/html \
    && chown -R www-data:www-data /opt/cms

WORKDIR /opt/cms
