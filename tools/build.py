"""Erzeugt public/index.html aus der claude.ai-Version der App (rezeptrechner/index.html).
Aufruf: python3 tools/build.py <quelle/index.html> <ziel/public/index.html>"""
import sys

src, dst = sys.argv[1], sys.argv[2]
html = open(src, encoding="utf-8").read()

def rep(old, new):
    global html
    n = html.count(old)
    if n != 1:
        sys.exit(f"Stelle nicht eindeutig gefunden ({n}x): {old[:60]}")
    html = html.replace(old, new)

rep("</head>",
    '<link rel="manifest" href="manifest.webmanifest">\n'
    '<link rel="apple-touch-icon" href="icon-180.png">\n'
    '<link rel="icon" href="icon-192.png">\n'
    '<meta name="apple-mobile-web-app-title" content="Rezeptrechner">\n'
    '<link rel="stylesheet" href="buero.css">\n'
    '<script src="nas.js"></script>\n'
    '<script type="module" src="buero.js"></script>\n</head>')
rep("Deine Rezepte werden in deinem Konto gespeichert", "Deine Rezepte werden auf deiner NAS gespeichert")
rep('<button type="button" class="btn pri" id="copyBk">Sicherung kopieren</button>',
    '<button type="button" class="btn pri" id="copyBk">Sicherung kopieren</button>'
    "${mode==='db'?'<a class=\"btn\" style=\"display:inline-flex;align-items:center;justify-content:center;text-decoration:none\" href=\"api/backup\" download>Sicherung als Datei</a>':''}")
rep("catch(e){ return 'p:'+pin; }",
    "catch(e){ return window.nasSha256Hex ? window.nasSha256Hex('rr-gath:'+pin) : 'p:'+pin; }")
rep("App-Version ${APP_VERSION}</p>", "App-Version ${APP_VERSION}</p><p id=\"nasUpd\"></p>")
# Rezepte nicht in die (öffentliche) App-Datei einbauen: sie liegen nur auf der NAS
import re
html, n = re.subn(r'(<script type="application/json" id="seed">).*?(</script>)', r'\1[]\2', html, count=1, flags=re.S)
if n != 1: sys.exit("Seed-Block nicht gefunden")
open(dst, "w", encoding="utf-8").write(html)
print("OK:", dst)
