#!/usr/bin/env python3
"""Richtet die Protokolle des Hubs auf dem Webserver mit TLS ein (Beschreibung: README.md).

Auf dem Server, aus diesem Ordner:

    sudo python3 einrichten.py               zeigt, was sich ändern würde, und ändert nichts
    sudo python3 einrichten.py --anwenden    richtet ein, prüft und lädt nginx neu
    sudo python3 einrichten.py --zurueck     stellt den Stand vor dem letzten Einrichten wieder her

Geändert werden nur die "server"-Blöcke des Hubs: die, die an den Port des Hubs weiterleiten, und alle
mit demselben Namen (etwa die Umleitung auf Port 80). Schlägt eine Prüfung fehl, wird der alte Stand
wiederhergestellt.
"""

import argparse
import difflib
import json
import os
import re
import secrets
import shlex
import shutil
import socket
import ssl
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

HIER = Path(__file__).resolve().parent
# Die Umgebungsvariablen sind nur zum Testen da.
ETC = Path(os.environ.get('PB_ETC', '/etc'))
LOGS = Path(os.environ.get('PB_LOGS', '/var/log/nginx/pb-hub'))
SICHERUNG = Path(os.environ.get('PB_SICHERUNG', '/var/backups/pb-hub-nginx'))
NGINX_TEST = shlex.split(os.environ.get('PB_NGINX_TEST', 'nginx -t'))
NGINX_NEU = shlex.split(os.environ.get('PB_NGINX_NEU', 'systemctl reload nginx'))
LOGROTATE = shlex.split(os.environ.get('PB_LOGROTATE', 'logrotate -d'))
HTTPS = int(os.environ.get('PB_HTTPS', '443'))
OHNE_ROOT = os.environ.get('PB_OHNE_ROOT') == '1'

MARKE = '# pb-hub-log'
ZEILEN = [
    MARKE + ': Protokolle des Hubs ohne Suchbegriffe, sieben Tage (tools/front-webserver/).',
    'access_log /var/log/nginx/pb-hub/access.log pb_hub_no_query;',
    'error_log  /var/log/nginx/pb-hub/error.log;',
]


class Abbruch(Exception):
    pass


# --- nginx-Konfiguration lesen -------------------------------------------------

def woerter(text):
    """Zerlegt die Konfiguration in (Wort oder Zeichen, Anfang, Ende); Kommentare fallen weg."""
    i, n = 0, len(text)
    while i < n:
        c = text[i]
        if c.isspace():
            i += 1
        elif c == '#':
            while i < n and text[i] != '\n':
                i += 1
        elif c in '{};':
            yield c, i, i + 1
            i += 1
        elif c in '"\'':
            j = i + 1
            while j < n and text[j] != c:
                j += 2 if text[j] == '\\' else 1
            yield text[i + 1:j], i, j + 1
            i = j + 1
        else:
            j = i
            while j < n and not text[j].isspace() and text[j] not in '{};':
                # "${name}" gehört zum Wort.
                if text.startswith('${', j):
                    j = text.index('}', j) + 1
                    continue
                j += 2 if text[j] == '\\' else 1
            yield text[i:j], i, j
            i = j


def lesen(text):
    """Baum der Anweisungen: name, werte, anfang, ende, innen (Stelle nach "{"), kinder."""
    wurzel = {'kinder': []}
    stapel, teile = [wurzel], []
    for wort, a, e in woerter(text):
        if wort == '{' and e - a == 1:
            if not teile:
                raise Abbruch('Block ohne Namen')
            knoten = {'name': teile[0][0], 'werte': [t[0] for t in teile[1:]], 'anfang': teile[0][1], 'innen': e, 'kinder': []}
            stapel[-1]['kinder'].append(knoten)
            stapel.append(knoten)
            teile = []
        elif wort == '}' and e - a == 1:
            if len(stapel) == 1:
                raise Abbruch('eine "}" zu viel')
            stapel.pop()['ende'] = e
            teile = []
        elif wort == ';' and e - a == 1:
            if teile:
                stapel[-1]['kinder'].append({'name': teile[0][0], 'werte': [t[0] for t in teile[1:]], 'anfang': teile[0][1], 'ende': e, 'kinder': []})
            teile = []
        else:
            teile.append((wort, a, e))
    if len(stapel) != 1:
        raise Abbruch('eine "}" fehlt')
    return wurzel['kinder']


def alle(knoten):
    for k in knoten:
        yield k
        yield from alle(k['kinder'])


# --- Änderungen bestimmen ------------------------------------------------------

def konfigurationsdateien(angegeben):
    if angegeben:
        pfade = [Path(p) for p in angegeben]
    else:
        pfade = sorted((ETC / 'nginx' / 'sites-enabled').glob('*')) + sorted((ETC / 'nginx' / 'conf.d').glob('*.conf'))
    dateien = []
    for p in pfade:
        if not p.is_file():
            if angegeben:
                raise Abbruch(f'{p} gibt es nicht.')
            continue
        echt = p.resolve()
        if echt.name != 'hub-log.conf' and echt not in dateien:
            dateien.append(echt)
    return dateien


def server_des_hubs(dateien, port):
    """Die "server"-Blöcke des Hubs je Datei und seine Namen."""
    ziel = re.compile(rf'^https?://(localhost|127\.0\.0\.1|\[::1\]):{port}(/|$)')
    gelesen, namen, direkt = {}, set(), []
    for datei in dateien:
        text = datei.read_text()
        try:
            baum = lesen(text)
        except (Abbruch, ValueError) as fehler:
            print(f'Hinweis: {datei} nicht verstanden ({fehler}), übersprungen.')
            continue
        server = [k for k in alle(baum) if k['name'] == 'server' and 'innen' in k]
        gelesen[datei] = (text, server)
        for s in server:
            if any(k['name'] == 'proxy_pass' and k['werte'] and ziel.match(k['werte'][0]) for k in alle(s['kinder'])):
                direkt.append(s)
                namen.update(w for k in s['kinder'] if k['name'] == 'server_name' for w in k['werte'] if w != '_')
    treffer = {}
    for datei, (text, server) in gelesen.items():
        eigene = [s for s in server if s in direkt or any(k['name'] == 'server_name' and namen & set(k['werte']) for k in s['kinder'])]
        if eigene:
            treffer[datei] = (text, eigene)
    if not direkt:
        raise Abbruch(f'Kein "server"-Block leitet an Port {port} weiter. Datei mit --site angeben oder --port prüfen.')
    return treffer, sorted(namen)


def neuer_text(text, server):
    """Der Text mit den Protokollzeilen in jedem Block und ohne die bisherigen."""
    aenderungen = []  # (Anfang, Ende, Ersatz)
    for s in server:
        if MARKE in text[s['anfang']:s['ende']]:
            continue
        for k in alle(s['kinder']):
            if k['name'] == 'include':
                print(f'Hinweis: Ein Block bindet "{" ".join(k["werte"])}" ein. Dort dürfen keine Protokoll-Zeilen stehen.')
            # "access_log off;" schreibt nichts und darf bleiben.
            if k['name'] not in ('access_log', 'error_log') or (k['name'] == 'access_log' and k['werte'] == ['off']):
                continue
            a, e = k['anfang'], k['ende']
            davor = text[text.rfind('\n', 0, a) + 1:a]
            rest = text[e:text.find('\n', e) if '\n' in text[e:] else len(text)]
            allein = not davor.strip() and (not rest.strip() or rest.strip().startswith('#')) and '\n' not in text[a:e]
            aenderungen.append((a, e, '# pb-hub, ersetzt: ' + text[a:e] if allein else ''))
        erstes = s['kinder'][0]['anfang'] if s['kinder'] else None
        einzug = '    '
        if erstes is not None:
            davor = text[text.rfind('\n', 0, erstes) + 1:erstes]
            if davor and not davor.strip():
                einzug = davor
        block = ''.join(f'\n{einzug}{z}' for z in ZEILEN)
        # Steht nach der "{" noch etwas in derselben Zeile, beginnt es danach in einer neuen.
        folgt = text[s['innen']:].split('\n', 1)[0].strip()
        aenderungen.append((s['innen'], s['innen'], block + ('\n' + einzug if folgt else '')))
    for a, e, ersatz in sorted(aenderungen, reverse=True):
        text = text[:a] + ersatz + text[e:]
    return text


def planen(args):
    treffer, namen = server_des_hubs(konfigurationsdateien(args.site), args.port)
    plan = {}
    for datei, (alt, server) in treffer.items():
        neu = neuer_text(alt, server)
        if neu != alt:
            plan[datei] = (alt, neu)
    for quelle, ziel in ((HIER / 'hub-log.conf', ETC / 'nginx' / 'conf.d' / 'hub-log.conf'),
                         (HIER / 'logrotate-pb-hub', ETC / 'logrotate.d' / 'pb-hub')):
        if not quelle.is_file():
            raise Abbruch(f'{quelle} fehlt. Das Skript braucht die Dateien neben sich.')
        neu = quelle.read_text()
        alt = ziel.read_text() if ziel.is_file() else None
        if neu != alt:
            plan[ziel] = (alt, neu)
    anzahl = sum(len(s) for _, s in treffer.values())
    print(f'Hub gefunden: {", ".join(namen) or "ohne Namen"}; {anzahl} "server"-Block/Blöcke in '
          + ', '.join(str(d) for d in treffer))
    return plan, namen


# --- Anwenden, prüfen, zurücknehmen --------------------------------------------

def befehl(teile, was):
    try:
        lauf = subprocess.run(teile, capture_output=True, text=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired) as fehler:
        raise Abbruch(f'{was}: {fehler}') from None
    ausgabe = (lauf.stdout + lauf.stderr).strip()
    if lauf.returncode != 0:
        raise Abbruch(f'{was} ist fehlgeschlagen:\n{ausgabe}')
    return ausgabe


def zuruecksetzen(ordner):
    eintraege = json.loads((ordner / 'liste.json').read_text())
    for e in eintraege:
        ziel = Path(e['ziel'])
        if e['kopie']:
            shutil.copy2(ordner / e['kopie'], ziel)
        elif ziel.exists():
            ziel.unlink()


def pruefen_aufruf(namen):
    """Ruft eine Suche auf und sieht nach, was im Protokoll steht. True, False oder None (nicht prüfbar)."""
    name = next((n for n in namen if '*' not in n and not n.startswith('~')), None)
    if name is None:
        return None
    wort = 'pbpruefung' + secrets.token_hex(6)
    try:
        kontext = ssl.create_default_context()
        # Geprüft wird das Protokoll, nicht das Zertifikat; die Verbindung bleibt auf diesem Rechner.
        kontext.check_hostname = False
        kontext.verify_mode = ssl.CERT_NONE
        with socket.create_connection(('127.0.0.1', HTTPS), timeout=10) as roh, kontext.wrap_socket(roh, server_hostname=name) as s:
            s.sendall(f'GET /api/store/search?q={wort} HTTP/1.1\r\nHost: {name}\r\nUser-Agent: pb-hub-pruefung\r\nConnection: close\r\n\r\n'.encode())
            while s.recv(65536):
                pass
    except (OSError, ssl.SSLError) as fehler:
        print(f'Hinweis: Der Probeaufruf gelang nicht ({fehler}).')
        return None
    protokoll = LOGS / 'access.log'
    for _ in range(20):
        zeilen = protokoll.read_text(errors='replace').splitlines() if protokoll.is_file() else []
        if any(wort in z for z in zeilen):
            return False
        if any('pb-hub-pruefung' in z and '/api/store/search' in z for z in zeilen):
            return True
        time.sleep(0.25)
    return None


def anwenden(plan, namen):
    # Mit Mikrosekunden: Jeder Lauf bekommt seinen eigenen Ordner, die Namen bleiben zeitlich sortiert.
    ordner = SICHERUNG / datetime.now().strftime('%Y%m%d-%H%M%S-%f')
    ordner.mkdir(parents=True, mode=0o700)
    liste = []
    for nr, (ziel, (alt, _)) in enumerate(plan.items()):
        kopie = None
        if alt is not None:
            kopie = f'{nr}-{ziel.name}'
            shutil.copy2(ziel, ordner / kopie)
        liste.append({'ziel': str(ziel), 'kopie': kopie})
    (ordner / 'liste.json').write_text(json.dumps(liste, indent=1))
    print(f'Gesichert in {ordner}')
    geladen = False
    try:
        LOGS.mkdir(parents=True, exist_ok=True)
        os.chmod(LOGS, 0o750)
        if not OHNE_ROOT:
            shutil.chown(LOGS, 'root', 'adm')
        for ziel, (alt, neu) in plan.items():
            ziel.parent.mkdir(parents=True, exist_ok=True)
            ziel.write_text(neu)
            if alt is None:
                os.chmod(ziel, 0o644)
        befehl(NGINX_TEST, 'Die Prüfung der Konfiguration (nginx -t)')
        # Eigene Statusdatei: Die Prüfung soll nichts vom System brauchen.
        regel = befehl(LOGROTATE + ['-s', str(ordner / 'logrotate-status'), str(ETC / 'logrotate.d' / 'pb-hub')],
                       'Die Prüfung der Löschregel (logrotate -d)')
        if re.search(r'(?m)^error:', regel):
            raise Abbruch('Die Löschregel hat Fehler:\n' + regel)
        geladen = True
        befehl(NGINX_NEU, 'Das Neuladen von nginx')
        # nginx braucht nach dem Neuladen einen Augenblick.
        time.sleep(1)
        ergebnis = pruefen_aufruf(namen)
        if ergebnis is False:
            raise Abbruch('Im Zugriffsprotokoll steht der Suchbegriff des Probeaufrufs.')
    except BaseException:
        print('Fehler: Der alte Stand wird wiederhergestellt.')
        zuruecksetzen(ordner)
        ordner.rename(ordner.with_name(ordner.name + '.verworfen'))
        if geladen:
            befehl(NGINX_NEU, 'Das Neuladen von nginx mit dem alten Stand')
        raise
    print('Eingerichtet.')
    if ergebnis:
        print('Probeaufruf: steht im neuen Protokoll, ohne Suchbegriff.')
    else:
        print(f'Probeaufruf nicht prüfbar. Bitte selbst suchen und {LOGS / "access.log"} ansehen.')


def zurueck():
    ordner = sorted(p for p in SICHERUNG.glob('*') if (p / 'liste.json').is_file() and '.' not in p.name)
    if not ordner:
        raise Abbruch(f'In {SICHERUNG} liegt keine Sicherung.')
    letzter = ordner[-1]
    zuruecksetzen(letzter)
    befehl(NGINX_TEST, 'Die Prüfung der Konfiguration (nginx -t)')
    befehl(NGINX_NEU, 'Das Neuladen von nginx')
    letzter.rename(letzter.with_name(letzter.name + '.zurueckgenommen'))
    print(f'Stand von {letzter.name} wiederhergestellt. Die Protokolle in {LOGS} bleiben liegen.')


def main():
    p = argparse.ArgumentParser(description='Protokolle des Hubs auf dem Webserver einrichten.')
    art = p.add_mutually_exclusive_group()
    art.add_argument('--anwenden', action='store_true', help='wirklich ändern')
    art.add_argument('--zurueck', action='store_true', help='letztes Einrichten zurücknehmen')
    p.add_argument('--site', action='append', help='Konfigurationsdatei des Hubs (mehrfach möglich)')
    p.add_argument('--port', type=int, default=5173, help='Port des Hubs (Standard: 5173)')
    args = p.parse_args()
    try:
        if (args.anwenden or args.zurueck) and os.geteuid() != 0 and not OHNE_ROOT:
            raise Abbruch('Bitte mit sudo aufrufen.')
        if args.zurueck:
            zurueck()
            return 0
        plan, namen = planen(args)
        if not plan:
            print('Alles ist schon eingerichtet. Nichts zu tun.')
            return 0
        for ziel, (alt, neu) in plan.items():
            if alt is None:
                print(f'\nNeue Datei: {ziel}')
            else:
                print()
                sys.stdout.writelines(difflib.unified_diff(alt.splitlines(True), neu.splitlines(True), str(ziel), f'{ziel} (neu)'))
        if not args.anwenden:
            print('\nNichts geändert. Zum Einrichten: sudo python3 einrichten.py --anwenden')
            return 0
        print()
        anwenden(plan, namen)
    except Abbruch as fehler:
        print(f'\nAbgebrochen: {fehler}', file=sys.stderr)
        return 1
    print('\nNoch zu beachten:')
    print(' - Alte Protokolle des Hubs verschwinden erst mit der allgemeinen Regel (14 Tage).')
    print(' - Sicherungen, die /var/log enthalten, verlängern die Speicherung.')
    if shutil.which('fail2ban-client'):
        print(' - fail2ban ist installiert: Liest es den Hub, muss es auf die neuen Dateien zeigen.')
    print(' - Der Teil im Container kommt getrennt: ./deploy.sh --client-only (vom Entwicklungsrechner).')
    return 0


if __name__ == '__main__':
    sys.exit(main())
