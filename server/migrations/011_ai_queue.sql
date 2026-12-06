-- Migration 011: Hintergrund-Warteschlange für KI-Übersetzungen.
--
-- Ein „Job“ ist ein Auftrag („übersetze diese N Module nach de“), jeder Eintrag (item) ein Modul.
-- Der Server arbeitet die Einträge nacheinander ab, auch wenn der Browser geschlossen ist, und setzt
-- nach einem Neustart fort. Der Google-AI-Schlüssel wird NICHT hier gespeichert, sondern bei Bedarf aus
-- dem Profil des Auftraggebers gelesen.
--
-- Job-Status: running | paused (manuell oder wegen Gemini-Limit/Schlüsselproblem) | done | cancelled
-- Item-Status: pending | working | ok | failed

CREATE TABLE IF NOT EXISTS ai_queue_jobs (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  user_id     INT NOT NULL,
  langcode    VARCHAR(10) NOT NULL,
  status      ENUM('running','paused','done','cancelled') NOT NULL DEFAULT 'running',
  total       INT NOT NULL DEFAULT 0,
  note        VARCHAR(255) DEFAULT NULL,   -- z. B. „Fehlend · Drupal 10–12“
  last_error  VARCHAR(500) DEFAULT NULL,
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_ai_queue_jobs_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ai_queue_items (
  job_id        INT NOT NULL,
  machine_name  VARCHAR(255) NOT NULL,
  status        ENUM('pending','working','ok','failed') NOT NULL DEFAULT 'pending',
  error         VARCHAR(500) DEFAULT NULL,
  PRIMARY KEY (job_id, machine_name),
  KEY idx_ai_queue_items_status (job_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
