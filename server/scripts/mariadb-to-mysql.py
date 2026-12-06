#!/usr/bin/env python3
"""Wandelt einen MariaDB-Abzug (backup.sh, db.sql.gz) für MySQL 8 um (Kapitel 11 der Doku).

Aufruf:  python3 mariadb-to-mysql.py db.sql.gz | mysql --max-allowed-packet=256M -h HOST -u USER -p DB

- ersetzt die Kollationen utf8mb4_uca1400_* durch utf8mb4_0900_*;
- die erzeugten Spalten von `projects` (semver_min, semver_max, ...) werden erst ohne Ausdruck angelegt, damit der Import
  Werte hineinschreiben kann, und am Ende wieder als GENERATED ALWAYS ... STORED gesetzt.
"""
import gzip, re, sys
gen = re.compile(r"^\s*`(\w+)` (.+?) (GENERATED ALWAYS AS .+? STORED),?\s*$")
defs = []
in_projects = False
out = sys.stdout.buffer
for raw in gzip.open(sys.argv[1], 'rb'):
    line = raw.decode('utf-8', 'surrogateescape')
    if line.startswith('CREATE TABLE `projects`'):
        in_projects = True
    elif in_projects and line.startswith(') ENGINE'):
        in_projects = False
    if in_projects:
        m = gen.match(line)
        if m:
            defs.append((m.group(1), m.group(2), m.group(3)))
            line = "  `%s` %s NULL,\n" % (m.group(1), m.group(2))
    line = line.replace('utf8mb4_uca1400_ai_ci', 'utf8mb4_0900_ai_ci').replace('utf8mb4_uca1400_as_ci', 'utf8mb4_0900_as_ci')
    out.write(line.encode('utf-8', 'surrogateescape'))
for name, typ, expr in defs:
    out.write(("ALTER TABLE `projects` MODIFY COLUMN `%s` %s %s, ALGORITHM=COPY;\n" % (name, typ, expr)).encode())
