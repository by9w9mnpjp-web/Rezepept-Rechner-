// Druckt Rechnungen und Preislisten als PDF, im Aufbau der bisherigen Vorlagen der Bäckerei.
import path from "node:path";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import { rechne, posBrutto, kiloPreis } from "./public/rechnen.js";
import { zugferdXml } from "./zugferd.mjs";

const FONTS = path.join(path.dirname(fileURLToPath(import.meta.url)), "fonts");
const eur = (c) => (c / 100).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const zahl = (n) => n.toLocaleString("de-DE", { maximumFractionDigits: 3 });
const tag = (iso) => iso.split("-").reverse().join(".");
const GRAU = "#a0a0a0";

function neu(opts, info) {
  const doc = new PDFDocument({ margin: 0, bufferPages: true, font: path.join(FONTS, "LiberationSans-Regular.ttf"), lang: "de-DE", info: { Creator: "Rezeptrechner Bäckerei Gath", Producer: "PDFKit", ...info }, ...opts });
  doc.registerFont("n", path.join(FONTS, "LiberationSans-Regular.ttf"));
  doc.registerFont("b", path.join(FONTS, "LiberationSans-Bold.ttf"));
  doc.registerFont("bi", path.join(FONTS, "LiberationSans-BoldItalic.ttf"));
  return doc;
}
const fertig = (doc) => new Promise((ok, no) => {
  const teile = [];
  doc.on("data", (c) => teile.push(c)); doc.on("end", () => ok(Buffer.concat(teile))); doc.on("error", no);
  doc.end();
});
// Eine Zeile Text; wird kleiner gesetzt oder gekürzt, wenn sie nicht in die Breite passt
function text(doc, s, px, y, { font = "n", size = 10, align = "left", max = 0, min = 6.5 } = {}) {
  s = String(s ?? ""); doc.font(font);
  let g = size; doc.fontSize(g);
  if (max) {
    while (g > min && doc.widthOfString(s) > max) doc.fontSize((g -= 0.25));
    if (doc.widthOfString(s) > max) { while (s.length > 1 && doc.widthOfString(s + "…") > max) s = s.slice(0, -1); s += "…"; }
  }
  const w = doc.widthOfString(s);
  doc.fillColor("#000").text(s, align === "center" ? px - w / 2 : align === "right" ? px - w : px, y, { lineBreak: false, baseline: "alphabetic" });
}
function umbruch(doc, s, breite, font, size) {
  doc.font(font).fontSize(size);
  const zeilen = [];
  for (const absatz of String(s || "").split("\n")) {
    let z = "";
    for (const wort of absatz.split(/\s+/)) { const t = z ? z + " " + wort : wort; if (z && doc.widthOfString(t) > breite) { zeilen.push(z); z = wort; } else z = t; }
    zeilen.push(z);
  }
  return zeilen;
}

/* ---------- Rechnung (A4 hoch) ---------- */
export async function rechnungPdf(r, { logo = null, entwurf = false } = {}) {
  const b = r.betrieb, s = rechne(r.positionen);
  const titel = r.storno ? "Stornorechnung" : "Rechnung";
  const doc = neu({ size: "A4", pdfVersion: "1.7", subset: "PDF/A-3b" }, { Title: entwurf ? "Entwurf einer Rechnung" : `${titel} ${r.nummer}`, Author: b.name });
  const X = [67, 246, 345, 444, 543], H = 18.5, UNTEN = 770;
  const wasserzeichen = () => {
    if (!entwurf) return;
    doc.save().rotate(-35, { origin: [297, 560] }).font("b").fontSize(100).fillColor("#ececec").text("ENTWURF", 0, 590, { width: 595, align: "center", lineBreak: false, baseline: "alphabetic" }).restore();
  };
  wasserzeichen();
  text(doc, b.name, 290, 96, { font: "bi", size: 38, align: "center", max: logo ? 300 : 460 });
  let y = 113;
  for (const z of [b.inhaber && "Inh. " + b.inhaber, [b.strasse, [b.plz, b.ort].filter(Boolean).join(" ")].filter(Boolean).join("   "), b.telefon && "Tel: " + b.telefon, b.email]) if (z) { text(doc, z, 290, y, { font: "bi", size: 8.5, align: "center" }); y += 10.5; }
  if (logo) doc.image(logo, 445, 57, { fit: [110, 77], align: "center", valign: "center" });
  const k = r.kunde; y = 180;
  for (const z of [k.name, k.zusatz, k.strasse, [k.plz, k.ort].filter(Boolean).join(" ")]) if (z) { text(doc, z, 71, y, { font: "bi", size: 12, max: 330 }); y += 14.5; }
  const nr = "Rechnungsnummer: " + (entwurf ? "wird vergeben" : r.nummer);
  doc.font("b").fontSize(9.5); const nw = Math.max(150, doc.widthOfString(nr) + 9);
  doc.lineWidth(1).strokeColor("#000").rect(67, 249, nw, 19).stroke();
  text(doc, nr, 71, 262, { font: "b", size: 9.5 });
  const liefer = r.lieferBis && r.lieferBis !== r.lieferdatum ? `${tag(r.lieferdatum)} – ${tag(r.lieferBis)}` : tag(r.lieferdatum);
  for (const [px, h, t] of [[71, b.steuernummer ? "Steuernummer:" : "USt-IdNr.:", b.steuernummer || b.ustid], [286, r.lieferBis && r.lieferBis !== r.lieferdatum ? "Lieferungszeitraum:" : "Lieferungsdatum:", liefer], [450, "Rechnungsdatum:", tag(r.datum)]]) {
    text(doc, h, px, 281, { font: "b", size: 9 }); text(doc, t, px, 297, { size: 9 });
  }
  text(doc, titel, 71, 331, { font: "b", size: 16 });
  text(doc, r.storno ? `Hiermit stornieren wir unsere Rechnung ${r.storno.nummer} vom ${tag(r.storno.datum)} vollständig:` : b.einleitung, 71, 349, { font: "b", size: 9.5, max: 470 });

  const gemischt = s.saetze.length > 1;
  const zelle = (i, yy, h, t, font, fill) => {
    if (fill) doc.rect(X[i], yy, X[i + 1] - X[i], h).fill(fill);
    doc.lineWidth(0.6).strokeColor(GRAU).rect(X[i], yy, X[i + 1] - X[i], h).stroke();
    const zeilen = Array.isArray(t) ? t : [t];
    zeilen.forEach((z, n) => text(doc, z, (X[i] + X[i + 1]) / 2, yy + h / 2 + 3.5 + (n - (zeilen.length - 1) / 2) * 12, { font, align: "center", max: X[i + 1] - X[i] - 8 }));
  };
  const kopf = () => { ["Bezeichnung", "Stück", "Einzelpreis", "Gesamtpreis"].forEach((t, i) => zelle(i, y, H, i === 1 && r.positionen.some((p) => p.einheit !== "Stück") ? "Menge" : t, "bi", "#bfc2c1")); y += H; };
  const neueSeite = () => { doc.addPage(); wasserzeichen(); y = 60; };
  y = 366; kopf();
  for (const p of r.positionen) {
    const name = umbruch(doc, p.name + (gemischt ? ` (${p.mwst} %)` : ""), X[1] - X[0] - 10, "b", 10);
    const h = H + (name.length - 1) * 12;
    if (y + h > UNTEN) { neueSeite(); kopf(); }
    zelle(0, y, h, name, "b", "#dcdcdc");
    zelle(1, y, h, zahl(p.menge) + (p.einheit === "Stück" ? "" : " " + p.einheit), "n");
    zelle(2, y, h, eur(p.preis) + " €", "n"); zelle(3, y, h, eur(posBrutto(p)) + " €", "n");
    y += h;
  }
  const summen = [["Netto Betrag", s.netto, "n"], ...s.saetze.map((t) => [`MwSt. ${t.satz} %`, t.steuer, "n"]), ["Brutto Betrag", s.brutto, "b"]];
  const hinweise = [];
  if (!r.storno && b.zahlung) hinweise.push(...umbruch(doc, b.zahlung, 280, "n", 9.5));
  hinweise.push(...(gemischt ? s.saetze.map((t) => `Darin ${t.satz} % MwSt. auf ${eur(t.netto)} € netto = ${eur(t.steuer)} €`) : [`Im Preis enthaltene Mehrwertsteuer ${s.saetze[0].satz} % = ${eur(s.steuer)} €`]));
  const fuss = umbruch(doc, r.schluss || "", 472, "n", 9.5).filter(Boolean);
  const blockH = Math.max(summen.length * H, hinweise.length * 16 + 10) + 40 + fuss.length * 13;
  if (y + blockH > UNTEN) neueSeite();
  const y0 = y;
  for (const [l, v, f] of summen) { text(doc, l, 367, y + 12.8, { font: "b", size: 9.5 }); zelle(3, y, H, eur(v) + " €", f); y += H; }
  let yh = y0 + Math.max(0, summen.length * H - hinweise.length * 16) / 2 + 12;
  for (const z of hinweise) { text(doc, z, 71, yh, { size: 9.5, max: 285 }); yh += 16; }
  y = Math.max(y, yh) + 20;
  for (const z of fuss) { text(doc, z, 71, y, { size: 9.5 }); y += 13; }
  if (fuss.length) y += 6;
  if (b.iban) text(doc, ["Bankverbindung", b.bank, b.bic && "BIC: " + b.bic, "IBAN: " + b.iban.replace(/\s/g, "").replace(/(.{4})(?=.)/g, "$1 ")].filter(Boolean).join("    "), 71, y, { font: "bi", size: 9, max: 472 });
  const { count } = doc.bufferedPageRange();
  for (let i = 0; i < count; i++) { doc.switchToPage(i); text(doc, count > 1 ? `Seite ${i + 1} von ${count}` : "1", 297.6, 810, { align: "center" }); }

  if (r.eRechnung && !entwurf) {
    doc.file(Buffer.from(zugferdXml(r), "utf8"), { name: "factur-x.xml", type: "text/xml", relationship: "Alternative", description: "Rechnungsdaten (ZUGFeRD / Factur-X)", creationDate: new Date(), modifiedDate: new Date() });
    doc.appendXML(FX_XMP);
  }
  return fertig(doc);
}
const FX = "urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#";
const eig = (n, d) => `<rdf:li rdf:parseType="Resource"><pdfaProperty:name>${n}</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>${d}</pdfaProperty:description></rdf:li>`;
const FX_XMP = `<rdf:Description rdf:about="" xmlns:fx="${FX}"><fx:DocumentType>INVOICE</fx:DocumentType><fx:DocumentFileName>factur-x.xml</fx:DocumentFileName><fx:Version>1.0</fx:Version><fx:ConformanceLevel>EN 16931</fx:ConformanceLevel></rdf:Description>
<rdf:Description rdf:about="" xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/" xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#"><pdfaExtension:schemas><rdf:Bag><rdf:li rdf:parseType="Resource"><pdfaSchema:schema>Factur-X PDFA Extension Schema</pdfaSchema:schema><pdfaSchema:namespaceURI>${FX}</pdfaSchema:namespaceURI><pdfaSchema:prefix>fx</pdfaSchema:prefix><pdfaSchema:property><rdf:Seq>${eig("DocumentFileName", "name of the embedded XML invoice file")}${eig("DocumentType", "INVOICE")}${eig("Version", "The actual version of the Factur-X XML schema")}${eig("ConformanceLevel", "The conformance level of the embedded Factur-X data")}</rdf:Seq></pdfaSchema:property></rdf:li></rdf:Bag></pdfaExtension:schemas></rdf:Description>`;

/* ---------- Preisliste (A4 quer, zwei Spalten, Maße wie in der gedruckten Vorlage) ---------- */
export async function preislistePdf(l) {
  // Nur wenn dadurch eine Seite wegfällt, wird enger gesetzt als in der Vorlage
  const stufen = [1, 0.95, 0.9, 0.85].map((k) => preislisteDoc(l, k));
  const wenigste = Math.min(...stufen.map((s) => s.seiten));
  return fertig(stufen.find((s) => s.seiten === wenigste).doc);
}
function preislisteDoc(l, k) {
  const W = 841.89, OBEN = 62, UNTEN = 572, SP = [50, 442], B = 350;
  const H = 23 * k, H_HINWEIS = 38.6 * k, H_KG = 19.5 * k, TITEL = 32 * k, LUFT = 6 * k, SCHRIFT = 12 * k;
  const doc = neu({ size: "A4", layout: "landscape" }, { Title: `${l.titel || "Preisliste"} ${l.name}`, Author: "Bäckerei Gath" });
  let spalte = 0, y = OBEN, seiten = 1;
  const kopf = () => {
    text(doc, l.titel || "Preisliste", W / 2, 49, { font: "b", size: 20, align: "center", max: 430 });
    text(doc, "Stand: " + tag(l.stand), W - 50, 49, { size: 10, align: "right" });
  };
  const weiter = () => { if (spalte === 0) spalte = 1; else { doc.addPage(); seiten++; kopf(); spalte = 0; } y = OBEN; };
  const hoehe = (a) => (a.hinweis ? H_HINWEIS : H);
  kopf();
  for (const g of l.gruppen) {
    const artikel = g.artikel || []; if (!artikel.length) continue;
    const kg = artikel.some((a) => a.gewicht > 0), andereEinheit = artikel.some((a) => a.einheit !== "Stück");
    const ws = kg || andereEinheit ? [B * 0.5, B * 0.25, B * 0.25] : [B * 0.63, B * 0.37];
    const zeile = (h, zellen) => {
      let px = SP[spalte];
      ws.forEach((w, i) => { doc.lineWidth(0.6).strokeColor(GRAU).rect(px, y, w, h).stroke(); zellen[i]?.(px + w / 2, w - 8); px += w; });
      y += h;
    };
    const mittig = (s, size, font, h) => (m, max) => text(doc, s, m, y + h / 2 + size * 0.36, { font, size, align: "center", max });
    const kopfH = (t) => (t ? TITEL : 0) + (kg ? H_KG : 0);
    const beginn = (t) => {
      if (t) { text(doc, t, SP[spalte] + B / 2, y + 20 * k, { size: 17.6 * k, align: "center", max: B }); y += TITEL; }
      if (kg) zeile(H_KG, [null, mittig("Kg", 8 * k, "n", H_KG)]);
    };
    const ganz = kopfH(g.name) + artikel.reduce((s, a) => s + hoehe(a), 0);
    // Gruppe möglichst nicht zerreißen: passt sie in eine leere Spalte, dort beginnen
    if (y > OBEN && y + ganz > UNTEN && (ganz <= UNTEN - OBEN || y + kopfH(g.name) + 3 * H > UNTEN)) weiter();
    beginn(g.name);
    for (const a of artikel) {
      const h = hoehe(a);
      if (y + h > UNTEN) { weiter(); beginn(g.name ? g.name + " (Fortsetzung)" : ""); }
      const name = a.hinweis
        ? (m, max) => { text(doc, a.name, m, y + 16 * k, { font: "b", size: SCHRIFT, align: "center", max }); text(doc, a.hinweis, m, y + 31 * k, { size: 8 * k, align: "center", max, min: 5 }); }
        : mittig(a.name, SCHRIFT, "b", h);
      const mitte = a.gewicht > 0 ? mittig(eur(kiloPreis(a.preis, a.gewicht)) + " €", 9 * k, "n", h) : a.einheit !== "Stück" ? mittig(a.einheit, SCHRIFT, "b", h) : andereEinheit ? mittig("Stk.", SCHRIFT, "b", h) : null;
      const preis = mittig(eur(a.preis) + " €", SCHRIFT, "b", h);
      zeile(h, ws.length === 3 ? [name, mitte, preis] : [name, preis]);
    }
    y += LUFT;
  }
  return { doc, seiten };
}
