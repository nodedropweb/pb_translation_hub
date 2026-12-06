-- Migration 026: Automatische Empfehlungen (Store-Slider, siehe lib/autoPicks.js)
--
-- Jeden Tag wählt der Hub 5 bis 10 Module zufällig aus den vorhandenen aus. Die Auswahl ist für den ganzen Tag gleich (Zufall aus Datum
-- und Zähler) und wird nicht gespeichert, nur berechnet. Von Hand gesetzte Empfehlungen (store_picks) kommen immer zuerst; die
-- automatischen füllen bis zur gewünschten Zahl auf. Eine Zeile (id = 1).
--  - auto_enabled: an/aus. pick_count: wie viele Empfehlungen insgesamt im Slider stehen (1 bis 10).
--  - min_installs: nur Module mit mindestens so vielen Installs (schließt Unfertiges aus).
--  - reroll: Zähler; "Neu würfeln" erhöht ihn und ergibt für heute eine andere Auswahl.
CREATE TABLE IF NOT EXISTS store_pick_settings (
  id            TINYINT     NOT NULL PRIMARY KEY,
  auto_enabled  TINYINT(1)  NOT NULL DEFAULT 1,
  pick_count    INT         NOT NULL DEFAULT 7,
  min_installs  INT         NOT NULL DEFAULT 300,
  reroll        INT         NOT NULL DEFAULT 0,
  updated_by    INT         NULL,
  updated_at    TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
