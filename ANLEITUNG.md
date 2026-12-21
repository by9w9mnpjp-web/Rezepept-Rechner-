# Rezeptrechner Bäckerei Gath – Bedienung und Betrieb

Der Rezeptrechner läuft auf der NAS **Gath** im Container Manager (Projekt `rezeptrechner`, Ordner `Medien/docker/rezeptrechner`). Der Wartungsplaner läuft unverändert daneben.

## App öffnen

- Im WLAN: **http://192.168.178.130:8085**
- iPhone/iPad: Adresse in Safari öffnen → Teilen → **„Zum Home-Bildschirm“**. Dann erscheint das Rezeptrechner-Icon wie eine normale App.
- Benutzer: Zahnrad → „Benutzer verwalten“. Zuerst dich als **Chef** anlegen (mit PIN), danach die Mitarbeiter.

## Offline

Jedes iPhone/iPad speichert alle Rezepte auch auf dem Gerät. Ohne WLAN rechnest du mit dem gespeicherten Stand weiter (unten steht „Offline“). Änderungen werden automatisch an die NAS übertragen, sobald das Gerät wieder im WLAN ist.

Hinweis: Über die http-Adresse muss die App beim Öffnen einmal die NAS erreichen. Soll sie auch nach einem Neustart des iPhones komplett ohne WLAN starten, braucht sie eine https-Adresse (wie beim Wartungsplaner, z. B. `rezepte.haustechnik-gath.de`). Das kann jederzeit nachgerüstet werden.

## Updates

Neue Versionen entwickeln wir gemeinsam hier im Chat. Ich lade sie in das GitHub-Projekt **Rezepept-Rechner-** hoch, dort wird automatisch ein neues Paket gebaut.

Auf der NAS kommt das Update dann so an:
- **Per Knopf:** In der App Zahnrad → „Daten & Sicherung“. Steht dort „Update auf … verfügbar“, tippt ein Chef auf **„Jetzt aktualisieren“**. Nach etwa einer Minute lädt die App neu.
- **Automatisch:** Jede Nacht um 3 Uhr prüft die NAS selbst auf eine neue Version.

Rezepte, Benutzer und Einstellungen bleiben bei Updates erhalten. Der Update-Dienst (`rezeptrechner-updater`) kümmert sich nur um den Rezeptrechner, nie um den Wartungsplaner.

## Foto-Erkennung einschalten

1. Auf **https://platform.claude.com** ein Konto anlegen, etwas Guthaben aufladen, unter **API Keys** einen Schlüssel erstellen.
2. File Station → `Medien/docker/rezeptrechner/.env` öffnen (versteckte Datei, ggf. unter Einstellungen „Versteckte Dateien anzeigen“) und eintragen: `ANTHROPIC_API_KEY=sk-ant-…`
3. Container Manager → Projekt `rezeptrechner` → **Aktion → Stoppen**, danach **Aktion → Starten**.

Kosten: etwa 2–6 Cent pro Foto. Ohne Schlüssel funktioniert alles andere, nur der Foto-Knopf fehlt.

## Sicherung

- Die NAS legt täglich eine Kopie unter `Medien/docker/rezeptrechner/data/backups` an (30 Tage).
- In der App: Zahnrad → **„Sicherung als Datei“**.
- Den Ordner `Medien/docker/rezeptrechner/data` am besten in Hyper Backup aufnehmen.

## Wenn etwas nicht geht

- **Seite lädt nicht:** Container Manager → Projekt `rezeptrechner` muss grün sein. Unter Container → `rezeptrechner` → Protokoll stehen Meldungen.
- **Unten steht „Offline“:** Das Gerät erreicht die NAS gerade nicht (WLAN?). Weiterarbeiten geht, Änderungen werden nachgereicht.
