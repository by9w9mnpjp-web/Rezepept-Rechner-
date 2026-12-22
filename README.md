# Rezeptrechner Bäckerei Gath

Web-App für iPad und iPhone zum Umrechnen von Backrezepten. Läuft selbst gehostet auf einer Synology NAS (Container Manager).

- `server.mjs` – Server (Node 22): Rezepte/Benutzer in `/data/db.json`, Live-Abgleich, Foto-Erkennung über die Claude API, Update-Knopf
- `public/` – die App (`index.html` wird mit `tools/build.py` aus der Design-Vorlage erzeugt, `nas.js` verbindet sie mit dem Server, `sw.js` für den Offline-Start)
- `buero.mjs` – Rechnungen: Kunden, Nummern, eigene PIN und das gesperrte Archiv unter `/data/rechnungen/<Jahr>/` (PDF + Daten, nur lesbar)
- `public/pdfjs/` – PDF-Anzeige für iPhone und iPad: pdf.js 6.5.438 (Mozilla, Apache-2.0), unverändert aus `pdfjs-dist/legacy/build`
- `pdf.mjs`, `zugferd.mjs` – PDF für Rechnungen (PDF/A-3 mit ZUGFeRD-Daten, Profil EN 16931) und Preislisten; Schriften in `fonts/` (Liberation Sans, OFL)
- `public/buero.js`, `public/rechnen.js` – die Bereiche „Rechnungen“ und „Preislisten“ in der App
- `npm test` – prüft Summen, Nummern, Sperre und Storno
- Jeder Push auf `main` baut automatisch das Image `ghcr.io/by9w9mnpjp-web/rezeptrechner` (amd64 + arm64). Die NAS holt es nachts oder per Knopf „Jetzt aktualisieren“ in der App.

Neue Version: `version` in `package.json` erhöhen, committen, pushen.

Rezepte, Preise, Kunden, Rechnungen, Betriebs- und Zugangsdaten liegen nur auf der NAS, nie in diesem Repository.
