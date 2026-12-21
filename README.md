# Rezeptrechner Bäckerei Gath

Web-App für iPad und iPhone zum Umrechnen von Backrezepten. Läuft selbst gehostet auf einer Synology NAS (Container Manager).

- `server.mjs` – Server (Node 22): Rezepte/Benutzer in `/data/db.json`, Live-Abgleich, Foto-Erkennung über die Claude API, Update-Knopf
- `public/` – die App (`index.html` wird mit `tools/build.py` aus der Design-Vorlage erzeugt, `nas.js` verbindet sie mit dem Server, `sw.js` für den Offline-Start)
- Jeder Push auf `main` baut automatisch das Image `ghcr.io/by9w9mnpjp-web/rezeptrechner` (amd64 + arm64). Die NAS holt es nachts oder per Knopf „Jetzt aktualisieren“ in der App.

Neue Version: `version` in `package.json` erhöhen, committen, pushen.

Rezepte und Zugangsdaten liegen nur auf der NAS, nie in diesem Repository.
