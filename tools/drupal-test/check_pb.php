<?php

/**
 * Prüft aus Sicht von Drupal, was pb_localizer vom Hub bekommt und anzeigt.
 *
 * Aufruf (im Drupal-Container):  drush php:script check_pb.php -- de pathauto token webform
 * Ausgabe ist bewusst maschinenlesbar-einfach, damit Vorher/Nachher per diff vergleichbar ist.
 */

$args = $extra ?? [];
$lang = array_shift($args) ?: 'de';
$modules = $args ?: ['pathauto', 'token', 'webform', 'admin_toolbar', 'metatag'];

/** @var \Drupal\pb_localizer\Service\ProxyManager $pm */
$pm = \Drupal::service('pb_localizer.proxy_manager');

// 1) Kategorien vom Hub in den lokalen Drupal-Cache holen (so wie beim Speichern der Moduleinstellungen).
$sync = $pm->syncCategoryTranslations();
echo "== Kategorien-Sync\n";
foreach ($sync as $l => $r) {
  echo "$l: " . json_encode($r) . "\n";
}
$file = "public://pb_localizer/$lang/categories.json";
$map = file_exists($file) ? json_decode(file_get_contents($file), TRUE) : [];
echo "Kategorien in Drupal ($lang): " . count($map) . "\n";
ksort($map);
foreach (array_slice($map, 0, 5, TRUE) as $k => $v) {
  echo "  $k => $v\n";
}

// 2) Echte Projekt-Daten von drupal.org holen und durch pb_localizer übersetzen lassen.
$query = ['filter[m][condition][path]' => 'field_project_machine_name',
  'filter[m][condition][operator]' => 'IN',
  'include' => 'field_module_categories'];
foreach ($modules as $i => $m) {
  $query["filter[m][condition][value][$i]"] = $m;
}
$data = $pm->getTranslatedData('https://new.drupal.org/jsonapi/node/project_module', $query, $lang);

echo "\n== Module ($lang)\n";
$rows = [];
foreach ($data['data'] ?? [] as $item) {
  $name = $item['attributes']['field_project_machine_name'] ?? '?';
  $title = $item['attributes']['title'] ?? '';
  $sum = trim(strip_tags($item['attributes']['body']['summary'] ?? ''));
  $rows[$name] = sprintf("%s | %s | %s", $name, $title, mb_substr($sum, 0, 90));
}
ksort($rows);
echo implode("\n", $rows) . "\n";

echo "\n== Kategorien an den Modulen\n";
$cats = [];
foreach ($data['included'] ?? [] as $inc) {
  if (($inc['type'] ?? '') === 'taxonomy_term--module_categories') {
    $cats[$inc['id']] = $inc['attributes']['name'] ?? '';
  }
}
ksort($cats);
foreach ($cats as $id => $n) {
  echo "$id => $n\n";
}
