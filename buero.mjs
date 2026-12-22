// Rechnungen: Kunden, fortlaufende Nummern und das gesperrte Archiv auf der NAS.
// Fertige Rechnungen liegen als Dateien in DATA_DIR/rechnungen/<Jahr>/ und werden nie geändert oder gelöscht.
// Der Bereich hat eine eigene PIN, die nur hier auf der NAS geprüft wird.
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { rechne, ibanOk, STEUERSAETZE, EINHEITEN } from "./public/rechnen.js";
import { rechnungPdf } from "./pdf.mjs";

const fehler = (status, message, code) => Object.assign(new Error(message), { status, code });
const heute = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
const str = (v, max = 200) => String(v ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, "").trim().slice(0, max);
const istTag = (d) => typeof d === "string" && /^20\d\d-\d\d-\d\d$/.test(d) && !isNaN(new Date(d + "T12:00:00Z")) && new Date(d + "T12:00:00Z").toISOString().slice(0, 10) === d;
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const TAG_MS = 864e5;

const FELDER = ["name", "inhaber", "strasse", "plz", "ort", "telefon", "email", "steuernummer", "ustid", "bank", "iban", "bic", "zahlung", "einleitung", "schluss"];
const VORGABE = { name: "Bäckerei Gath", zahlung: "Zahlbar nach Erhalt der Rechnung ohne Abzug", einleitung: "Wir berechnen Ihnen gemäß unserer Verkaufs- und Lieferbedingungen wie folgt:" };

export function erstelleBuero({ dataDir, backupKeep = 30, broadcast = () => {} }) {
  const DIR = path.join(dataDir, "rechnungen");
  const STATE = path.join(DIR, "verwaltung.json");
  const ZUGANG = path.join(DIR, "zugang.json");
  const SICHER = path.join(DIR, "sicherungen");
  fs.mkdirSync(SICHER, { recursive: true });
  const lies = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : d);
  const state = { betrieb: { ...VORGABE }, logo: null, startNummer: {}, kunden: {}, bezahlt: {}, ...lies(STATE, {}) };
  let zugang = lies(ZUGANG, null);
  const rechnungen = new Map();
  for (const jahr of fs.readdirSync(DIR).filter((d) => /^20\d\d$/.test(d)))
    for (const f of fs.readdirSync(path.join(DIR, jahr)).filter((n) => /^\d{6,}\.json$/.test(n))) {
      const r = JSON.parse(fs.readFileSync(path.join(DIR, jahr, f), "utf8")); rechnungen.set(r.nummer, r);
    }
  console.log(`Rechnungsarchiv: ${rechnungen.size} Rechnungen`);

  async function schreibe(file, daten, mode) {
    const tmp = `${file}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    const h = await fsp.open(tmp, "w", mode);
    try { await h.writeFile(daten); await h.sync(); } finally { await h.close(); }
    await fsp.rename(tmp, file);
  }
  // Alles, was schreibt, läuft streng nacheinander: so kann keine Nummer doppelt vergeben werden
  let kette = Promise.resolve();
  const nacheinander = (fn) => { const p = kette.then(fn); kette = p.catch(() => {}); return p; };
  async function sichereState() {
    await schreibe(STATE, JSON.stringify(state, null, 1), 0o600);
    const kopie = path.join(SICHER, `verwaltung-${heute()}.json`);
    if (!fs.existsSync(kopie)) {
      await fsp.copyFile(STATE, kopie);
      const alt = (await fsp.readdir(SICHER)).filter((f) => /^verwaltung-.*\.json$/.test(f)).sort();
      for (const f of alt.slice(0, Math.max(0, alt.length - backupKeep))) await fsp.unlink(path.join(SICHER, f));
    }
    broadcast("rechnungen");
  }

  /* ---- PIN und Anmeldung ---- */
  const pinHash = (pin, salz) => new Promise((ok, no) => crypto.scrypt(pin, salz, 32, (e, k) => (e ? no(e) : ok(k.toString("hex")))));
  const versuche = { n: 0, bis: 0 };
  const pinOk = (pin) => typeof pin === "string" && /^\d{4,8}$/.test(pin);
  async function pruefePin(pin) {
    if (Date.now() < versuche.bis) throw fehler(429, "Zu viele falsche Versuche. Bitte in 15 Minuten nochmal.");
    versuche.n++;                                      // vor der Prüfung zählen, damit gleichzeitige Versuche nicht durchrutschen
    if (versuche.n >= 6) { versuche.n = 0; versuche.bis = Date.now() + 15 * 60e3; }
    const ok = pinOk(pin) && crypto.timingSafeEqual(Buffer.from(await pinHash(pin, zugang.salz)), Buffer.from(zugang.hash));
    if (!ok) throw fehler(403, "Falsche PIN", "pin");
    versuche.n = 0; versuche.bis = 0;
  }
  async function setzePin(pin) {
    if (!pinOk(pin)) throw fehler(400, "Die PIN braucht 4 bis 8 Ziffern.");
    const salz = crypto.randomBytes(16).toString("hex");
    zugang = { salz, hash: await pinHash(pin, salz), geraete: [] };
  }
  async function neuesGeraet() {
    const token = crypto.randomBytes(32).toString("hex");
    zugang.geraete = [...zugang.geraete.filter((g) => g.bis > Date.now()), { t: sha(token), bis: Date.now() + 180 * TAG_MS }].slice(-30);
    await schreibe(ZUGANG, JSON.stringify(zugang), 0o600);
    return { token };
  }
  const angemeldet = (req) => { const t = req.headers["x-buero-token"]; if (!zugang || typeof t !== "string") return false; const h = sha(t); return zugang.geraete.some((g) => g.t === h && g.bis > Date.now()); };
  const tickets = new Map();                           // kurzlebige Links zum Öffnen eines PDF in einem neuen Fenster

  /* ---- Rechnungen ---- */
  const storniertDurch = (nr) => [...rechnungen.values()].find((r) => r.storno?.nummer === nr)?.nummer || null;
  const kurz = (r) => ({ nummer: r.nummer, datum: r.datum, kundeId: r.kundeId, kunde: r.kunde.name, email: state.kunden[r.kundeId]?.email || "", brutto: r.summen.brutto, eRechnung: !!r.eRechnung, storno: r.storno?.nummer || null, storniertDurch: storniertDurch(r.nummer), bezahlt: state.bezahlt[r.nummer] || null });
  // Nummer = laufende Nummer im Monat + Monat + Jahr, z. B. 011226 = erste Rechnung im Dezember 2026
  const letzte = (monat) => Math.max(0, ...[...rechnungen.values()].filter((r) => r.datum.startsWith(monat)).map((r) => Number(r.nummer.slice(0, -4))));
  const laufend = (monat) => Math.max(letzte(monat) + 1, state.startNummer[monat] || 1);
  const naechste = (datum) => String(laufend(datum.slice(0, 7))).padStart(2, "0") + datum.slice(5, 7) + datum.slice(2, 4);

  function pruefe(d, entwurf) {
    const b = { ...VORGABE, ...state.betrieb };
    const kunde = {}; for (const f of ["name", "zusatz", "strasse", "plz", "ort", "ustid"]) kunde[f] = str(d.kunde?.[f]);
    const positionen = (Array.isArray(d.positionen) ? d.positionen : []).slice(0, 300).map((p) => ({ name: str(p.name), menge: Number(p.menge), einheit: EINHEITEN.includes(p.einheit) ? p.einheit : "Stück", preis: Number(p.preis), mwst: Number(p.mwst), ...(p.quelle ? { quelle: str(p.quelle, 120) } : {}) }));
    if (!positionen.length) throw fehler(400, "Bitte mindestens eine Position eintragen.");
    positionen.forEach((p, i) => {
      if (!p.name) throw fehler(400, `Position ${i + 1}: Die Bezeichnung fehlt.`);
      if (!(p.menge > 0 && p.menge <= 100000) || Math.abs(p.menge * 1000 - Math.round(p.menge * 1000)) > 1e-6) throw fehler(400, `${p.name}: Bitte eine gültige Menge eintragen.`);
      if (!Number.isInteger(p.preis) || p.preis < 0 || p.preis > 1e8) throw fehler(400, `${p.name}: Bitte einen gültigen Preis eintragen.`);
      if (!STEUERSAETZE.includes(p.mwst)) throw fehler(400, `${p.name}: Unbekannter Steuersatz.`);
    });
    const summen = rechne(positionen);
    if (!(summen.brutto > 0)) throw fehler(400, "Die Rechnungssumme ist 0 €.");
    const datum = d.datum || heute(), lieferdatum = d.lieferdatum || datum, lieferBis = d.lieferBis || null;
    if (!istTag(datum) || !istTag(lieferdatum) || (lieferBis && !istTag(lieferBis))) throw fehler(400, "Bitte die Datumsangaben prüfen.");
    if (lieferBis && lieferBis < lieferdatum) throw fehler(400, "Das Ende des Lieferzeitraums liegt vor dem Anfang.");
    if (!entwurf) {
      if (datum > heute()) throw fehler(400, "Das Rechnungsdatum liegt in der Zukunft.");
      const neueste = [...rechnungen.values()].reduce((m, r) => (r.datum > m ? r.datum : m), "");
      if (datum < neueste) throw fehler(400, `Das Rechnungsdatum darf nicht vor der letzten Rechnung (${neueste.split("-").reverse().join(".")}) liegen, sonst stimmt die Reihenfolge der Nummern nicht.`);
      if (!kunde.name) throw fehler(400, "Bitte einen Kunden auswählen.");
      if ((summen.brutto > 25000 || d.eRechnung) && !(kunde.strasse && kunde.plz && kunde.ort)) throw fehler(400, "Beim Kunden fehlt die vollständige Anschrift. Sie ist über 250 € und bei E-Rechnungen nötig.");
      if (!(b.name && b.strasse && b.plz && b.ort)) throw fehler(400, "In den Betriebsdaten fehlt deine Anschrift.", "betrieb");
      if (!b.steuernummer && !b.ustid) throw fehler(400, "In den Betriebsdaten fehlt die Steuernummer oder USt-IdNr.", "betrieb");
    }
    const { schluss, ...betrieb } = b;
    return { datum, lieferdatum, lieferBis, kundeId: str(d.kundeId, 60), kunde, positionen, summen, eRechnung: !!d.eRechnung, betrieb, schluss: schluss || "" };
  }
  const logoBuffer = () => (state.logo ? Buffer.from(state.logo.split(",")[1], "base64") : null);

  async function ablegen(r) {
    const jahr = r.datum.slice(0, 4), dir = path.join(DIR, jahr);
    const pdf = await rechnungPdf(r, { logo: logoBuffer() });
    r.pdfSha256 = sha(pdf); r.erstellt = new Date().toISOString();
    await fsp.mkdir(dir, { recursive: true });
    const basis = path.join(dir, r.nummer);
    if (fs.existsSync(basis + ".json")) throw fehler(409, "Diese Rechnungsnummer gibt es schon.");
    // Erst das PDF, dann die Daten: erst mit der zweiten Datei gilt die Rechnung als ausgestellt. Danach nur noch lesbar.
    await schreibe(basis + ".pdf", pdf, 0o444);
    await schreibe(basis + ".json", JSON.stringify(r, null, 1), 0o444);
    rechnungen.set(r.nummer, r);
    broadcast("rechnungen");
    return r;
  }
  const fertigstellen = (d) => nacheinander(async () => {
    const id = str(d.entwurfId, 60);
    if (!id) throw fehler(400, "Ungültiger Entwurf");
    const schon = [...rechnungen.values()].find((r) => r.entwurfId === id);
    if (schon) return kurz(schon);                     // doppelt gesendet, z. B. nach schlechtem WLAN
    const r = pruefe(d, false);
    return kurz(await ablegen({ nummer: naechste(r.datum), entwurfId: id, ...r }));
  });
  const stornieren = (nr) => nacheinander(async () => {
    const alt = rechnungen.get(nr);
    if (!alt) throw fehler(404, "Rechnung nicht gefunden");
    if (alt.storno) throw fehler(400, "Eine Stornorechnung kann nicht storniert werden.");
    const schon = storniertDurch(nr); if (schon) return kurz(rechnungen.get(schon));
    const positionen = alt.positionen.map((p) => ({ ...p, menge: -p.menge }));
    const datum = [heute(), ...[...rechnungen.values()].map((r) => r.datum)].sort().at(-1);
    const { pdfSha256, erstellt, entwurfId, ...rest } = alt;
    return kurz(await ablegen({ ...rest, nummer: naechste(datum), datum, positionen, summen: rechne(positionen), schluss: "", storno: { nummer: alt.nummer, datum: alt.datum } }));
  });
  async function pdfDatei(nr) {
    const r = rechnungen.get(nr); if (!r) throw fehler(404, "Rechnung nicht gefunden");
    const pdf = await fsp.readFile(path.join(DIR, r.datum.slice(0, 4), r.nummer + ".pdf"));
    if (sha(pdf) !== r.pdfSha256) throw fehler(500, `Achtung: Das PDF zu ${nr} wurde außerhalb der App verändert. Bitte die Datei aus der NAS-Sicherung zurückholen.`);
    return { pdf, name: `${r.storno ? "Stornorechnung" : "Rechnung"} ${r.nummer}.pdf` };
  }

  /* ---- Adressen unter /api/buero/ ---- */
  return async function route(req, res, url, { send, readBody }) {
    const teil = url.pathname.slice("/api/buero/".length).split("/").map(decodeURIComponent), m = req.method;
    const sendPdf = ({ pdf, name }) => send(res, 200, pdf, { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}"` });
    if (teil[0] === "status" && m === "GET") return send(res, 200, { pinGesetzt: !!zugang, angemeldet: angemeldet(req) });
    if (teil[0] === "einrichten" && m === "POST") {
      const { pin } = await readBody(req);
      return send(res, 200, await nacheinander(async () => { if (zugang) throw fehler(409, "Es ist schon eine PIN gesetzt."); await setzePin(pin); return neuesGeraet(); }));
    }
    if (teil[0] === "anmelden" && m === "POST") {
      const { pin } = await readBody(req);
      if (!zugang) throw fehler(409, "Es ist noch keine PIN gesetzt.");
      await pruefePin(pin);
      return send(res, 200, await nacheinander(neuesGeraet));
    }
    if (teil[0] === "ansehen" && m === "GET") {
      const t = tickets.get(teil[1]);
      if (!t || t.bis < Date.now()) return send(res, 403, "Der Link ist abgelaufen. Bitte in der App neu öffnen.");
      return sendPdf(await pdfDatei(t.nr));
    }
    if (!angemeldet(req)) return send(res, 401, { code: "anmelden", message: "Bitte die PIN für Rechnungen eingeben." });

    if (teil[0] === "daten" && m === "GET") {
      const monat = heute().slice(0, 7);
      return send(res, 200, { betrieb: { ...VORGABE, ...state.betrieb }, logo: state.logo, kunden: Object.values(state.kunden), rechnungen: [...rechnungen.values()].map(kurz), heute: heute(), naechste: naechste(heute()), laufend: laufend(monat), nummerFest: letzte(monat) > 0 });
    }
    if (teil[0] === "betrieb" && m === "PUT") {
      const d = await readBody(req), neu = {};
      for (const f of FELDER) if (f in d) neu[f] = str(d[f], 400);
      if (neu.iban && !ibanOk(neu.iban)) throw fehler(400, "Die IBAN stimmt nicht. Bitte nochmal prüfen.");
      if (d.logo && !(typeof d.logo === "string" && d.logo.length < 1.5e6 && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(d.logo))) throw fehler(400, "Das Logo muss ein Bild (JPG oder PNG) unter 1 MB sein.");
      await nacheinander(async () => {
        Object.assign(state.betrieb, neu);
        if ("logo" in d) state.logo = d.logo || null;
        const monat = heute().slice(0, 7), n = Number(d.startNummer);
        if (d.startNummer != null && letzte(monat) === 0 && Number.isInteger(n) && n > 0 && n < 1000) state.startNummer[monat] = n;
        await sichereState();
      });
      return send(res, 200, { ok: true });
    }
    if (teil[0] === "kunden" && teil[1] && /^[\w-]{1,60}$/.test(teil[1])) {
      if (m === "PUT") {
        const d = await readBody(req), k = { id: teil[1], firma: !!d.firma };
        for (const f of ["name", "zusatz", "strasse", "plz", "ort", "ustid", "email"]) k[f] = str(d[f]);
        if (!k.name) throw fehler(400, "Bitte einen Namen eingeben.");
        if (k.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(k.email)) throw fehler(400, "Die E-Mail-Adresse stimmt nicht. Bitte nochmal prüfen.");
        await nacheinander(async () => { state.kunden[k.id] = k; await sichereState(); });
        return send(res, 200, k);
      }
      if (m === "DELETE") { await nacheinander(async () => { delete state.kunden[teil[1]]; await sichereState(); }); return send(res, 200, { ok: true }); }
    }
    if (teil[0] === "vorschau" && m === "POST") return sendPdf({ pdf: await rechnungPdf({ nummer: "", ...pruefe(await readBody(req), true) }, { logo: logoBuffer(), entwurf: true }), name: "Entwurf.pdf" });
    if (teil[0] === "rechnungen") {
      const nr = teil[1];
      if (!nr && m === "POST") return send(res, 200, await fertigstellen(await readBody(req)));
      if (nr && !rechnungen.has(nr)) throw fehler(404, "Rechnung nicht gefunden");
      if (nr && !teil[2] && m === "GET") { const { entwurfId, ...r } = rechnungen.get(nr); return send(res, 200, { ...r, ...{ status: kurz(r) } }); }
      if (teil[2] === "pdf" && m === "GET") return sendPdf(await pdfDatei(nr));
      if (teil[2] === "link" && m === "POST") {
        for (const [k, t] of tickets) if (t.bis < Date.now()) tickets.delete(k);
        const t = crypto.randomBytes(24).toString("hex"); tickets.set(t, { nr, bis: Date.now() + 10 * 60e3 });
        return send(res, 200, { url: "api/buero/ansehen/" + t });
      }
      if (teil[2] === "bezahlt" && m === "PUT") {
        const { bezahlt } = await readBody(req);
        await nacheinander(async () => { if (bezahlt) state.bezahlt[nr] ||= heute(); else delete state.bezahlt[nr]; await sichereState(); });
        return send(res, 200, kurz(rechnungen.get(nr)));
      }
      if (teil[2] === "stornieren" && m === "POST") return send(res, 200, await stornieren(nr));
    }
    send(res, 404, { message: "Unbekannte Adresse" });
  };
}
