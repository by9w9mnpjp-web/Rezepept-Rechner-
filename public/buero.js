// Bereiche „Rechnungen“ und „Preislisten“ der App (nur in der NAS-Version).
// Preislisten liegen wie die Rezepte in der gemeinsamen Datenbank und gehen auch offline.
// Rechnungen brauchen immer die NAS, weil dort Nummer, PDF und Archiv entstehen.
import { rechne, posBrutto, kiloPreis, STEUERSAETZE, EINHEITEN } from './rechnen.js';

const { esc, toast, dialog, closeDlg, isChef, ls, parseNum, nf, navBar, BACK, CHEV } = window.rr;
const $ = (i) => document.getElementById(i);
const eur = (c) => (c / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const tag = (iso) => (iso ? iso.split('-').reverse().join('.') : '');
const heute = () => new Date().toLocaleDateString('sv-SE');
const zufall = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
const kopie = (o) => JSON.parse(JSON.stringify(o));
function cent(s) {                                     // „3,80“ → 380, „1.234,50“ → 123450
  s = String(s).replace(/[\s€]/g, ''); if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  return /^\d+(\.\d*)?$|^\.\d+$/.test(s) ? Math.round(parseFloat(s) * 100 + 1e-7) : NaN;
}
const PLUS = '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>';
const ICONS = {
  rezepte: '<path d="M4 11c0-3.3 3.6-6 8-6s8 2.7 8 6c0 1.3-.8 2.2-2 2.4V18a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 18v-4.6C4.8 13.2 4 12.3 4 11z"/><path d="M9.5 8.5 11 10.5M13.5 8l1.5 2"/>',
  preislisten: '<path d="M12.5 4H19a1 1 0 0 1 1 1v6.5l-8.3 8.3a1.5 1.5 0 0 1-2.1 0l-5.4-5.4a1.5 1.5 0 0 1 0-2.1z"/><circle cx="15.8" cy="8.2" r="1.3"/>',
  rechnungen: '<path d="M6 3.5h9l4 4V20a.8.8 0 0 1-.8.8H6a.8.8 0 0 1-.8-.8V4.3a.8.8 0 0 1 .8-.8z"/><path d="M14.5 3.8V8H19M8.5 12h7M8.5 15.5h7"/>',
};
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

let bereich = 'rezepte';
const P = { listen: [], geladen: false, id: null, q: '', gruppe: '', artikel: null, form: null };
const R = { status: null, daten: null, fehler: '', q: '', filter: 'Alle', nr: null, voll: {}, ansicht: null, form: null, betrieb: null, kunde: null, kundenWahl: false };

/* ---------- Server ---------- */
async function api(m, u, body, roh) {
  let res;
  try { res = await fetch('api/' + u, { method: m, cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Buero-Token': ls.get('rr.buero', '') || '' }, body: body ? JSON.stringify(body) : undefined }); }
  catch { throw Object.assign(new Error('Die NAS ist gerade nicht erreichbar.'), { code: 'offline' }); }
  if (!res.ok) {
    let d = null; try { d = await res.json(); } catch {}
    if (res.status === 401 && d?.code === 'anmelden') { R.daten = null; R.status = { pinGesetzt: true, angemeldet: false }; render(); }
    throw Object.assign(new Error(d?.message || (res.status === 403 ? 'Die NAS ist nur im Heimnetz erreichbar.' : 'Serverfehler ' + res.status)), { code: d?.code });
  }
  return roh ? res.blob() : res.json();
}
const melde = (e) => toast(e.message || 'Das hat nicht geklappt');

/* ---------- Rahmen: Leiste unten, linke Spalte, Hauptbereich ---------- */
function reiter() {
  let seg = $('bSeg');
  if (!seg) {
    seg = document.createElement('nav'); seg.id = 'bSeg'; seg.setAttribute('aria-label', 'Bereiche');
    $('app').after(seg);
    const box = document.createElement('div'); box.id = 'bSide'; document.querySelector('.side .brand').after(box);
    const neu = document.createElement('button'); neu.type = 'button'; neu.className = 'nb'; neu.id = 'bNeu'; neu.innerHTML = PLUS; $('newBtn').after(neu);
  }
  const alle = [['rezepte', 'Rezepte'], ['preislisten', 'Preislisten'], ...(isChef() ? [['rechnungen', 'Rechnungen']] : [])];
  seg.innerHTML = alle.map(([k, l]) => `<button type="button" data-b="bereich" data-v="${k}" ${bereich === k ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[k]}</svg>${l}</button>`).join('');
  const neu = $('bNeu'); neu.hidden = bereich === 'rezepte' || !isChef() || (bereich === 'rechnungen' && !R.daten);
  neu.dataset.b = bereich === 'rechnungen' ? 'r-neu' : 'p-neu'; neu.setAttribute('aria-label', bereich === 'rechnungen' ? 'Neue Rechnung' : 'Neue Preisliste');
  if (bereich === 'rezepte') delete document.body.dataset.bereich; else document.body.dataset.bereich = bereich;
}
function render() {
  if (!isChef()) { if (bereich === 'rechnungen') return wechsel('rezepte'); P.form = null; P.artikel = null; }
  reiter();
  if (bereich === 'rezepte') { $('bSide').innerHTML = ''; return; }
  const fokus = document.activeElement?.id, seite = bereich === 'rechnungen' ? rechnungenSeite() : preislistenSeite();
  $('bSide').innerHTML = seite;
  if (fokus === 'bq') { const e = $('bq'); if (e) { e.focus(); e.setSelectionRange(e.value.length, e.value.length); } }
  haupt();
}
function haupt() {
  const h = bereich === 'rechnungen' ? rechnungenHaupt() : preislistenHaupt();
  $('app').classList.toggle('detail', !!h);
  $('main').innerHTML = h || `<p class="empty">${bereich === 'rechnungen' ? 'Wähle eine Rechnung aus oder schreibe mit + eine neue.' : 'Wähle eine Preisliste aus.'}</p>`;
}
function wechsel(b) { bereich = b; window.rr.render(); if (b === 'rechnungen') ladeRechnungen(); window.scrollTo(0, 0); }
const oben = () => window.scrollTo(0, 0);
const zurueck = (cmd, t) => `<button type="button" class="nb back" data-b="${cmd}">${BACK}${t}</button>`;
const knopf = (cmd, t, v = '', cls = '') => `<button type="button" class="cell btnrow ${cls}" data-b="${cmd}" data-v="${esc(v)}">${t}</button>`;
const chips = (cmd, werte, an) => `<div class="chips">${werte.map((w) => `<button type="button" class="chip" data-b="${cmd}" data-v="${esc(w)}" aria-pressed="${w === an}">${esc(w)}</button>`).join('')}</div>`;
const feld = (l, f, v, attr = '') => `<label class="cell"><span class="lab">${l}</span><input class="r" data-bf="${f}" value="${esc(v ?? '')}" ${attr}></label>`;
const auswahl = (l, f, werte, v) => `<label class="cell"><span class="lab">${l}</span><select class="r" data-bf="${f}">${werte.map(([k, t]) => `<option value="${esc(k)}" ${String(k) === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;

/* ---------- PDF teilen, mailen, öffnen ---------- */
let pdf = null;
const KREUZ = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const blattKopf = (t) => `<div class="b-kopf"><h3>${esc(t)}</h3><button type="button" class="b-x" id="dlgClose" aria-label="Schließen">${KREUZ}</button></div>`;
async function pdfBlatt(titel, name, holen, mail) {
  pdf = null;
  dialog(`${blattKopf(titel)}<div class="spin"></div><p>PDF wird erstellt …</p>`);
  try {
    const datei = new File([await holen()], name, { type: 'application/pdf' });
    pdf = { datei, mail, titel }; const teilen = !!navigator.canShare?.({ files: [datei] });
    if (!$('dlg').classList.contains('on')) return;
    dialog(`${blattKopf(titel)}
      ${teilen ? `${mail ? `<button type="button" class="b-cta" data-b="pdf-mail">Per E-Mail senden</button><p>Die Adresse ${esc(mail)} wird kopiert. Wähle „Mail“ und füge sie im Feld „An“ ein.</p>` : ''}
      <button type="button" class="b-cta ${mail ? 'l' : ''}" data-b="pdf-teilen">Teilen (WhatsApp, Mail, Drucken …)</button>` : `${mail ? `<button type="button" class="b-cta" data-b="pdf-mailto">E-Mail schreiben</button><p>Das PDF wird heruntergeladen. Hänge es in der E-Mail an.</p>` : ''}`}
      <button type="button" class="b-cta l" data-b="pdf-ansicht">${pdfEingebaut() ? 'Ansehen oder drucken' : 'Ansehen'}</button>
      ${teilen ? '' : '<button type="button" class="b-cta l" data-b="pdf-laden">Herunterladen</button>'}
      ${teilen || window.isSecureContext ? '' : '<p>Zum Teilen die App über die https-Adresse öffnen.</p>'}`);
  } catch (e) { dialog(`${blattKopf('Das hat nicht geklappt')}<p>${esc(e.message)}</p>`); }
}
// Das PDF bleibt in der App, damit man mit dem X immer zurückkommt. Am Computer zeigt es der Browser selbst und kann es drucken.
// iPhone und iPad zeigen eingebettet nur die erste Seite, dort zeichnet pdf.js alle Seiten.
const pdfEingebaut = () => navigator.pdfViewerEnabled !== false && !(navigator.maxTouchPoints > 1 && /Mac|iP|Android|Linux arm/.test(navigator.platform));
let ansicht = null;
async function pdfAnsicht() {
  closeDlg(); ansichtZu();
  const { datei, titel } = pdf, eingebaut = pdfEingebaut(), teilen = !!navigator.canShare?.({ files: [datei] }), vorher = document.activeElement;
  const el = document.createElement('div'); el.id = 'bPdf'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', titel);
  el.innerHTML = `<header><b>${esc(titel)}</b>${eingebaut ? '<button type="button" data-b="pdf-drucken">Drucken</button>' : ''}${teilen ? '<button type="button" data-b="pdf-teilen">Teilen</button>' : '<button type="button" data-b="pdf-laden">Herunterladen</button>'}<button type="button" class="b-x" data-b="pdf-zu" aria-label="Schließen">${KREUZ}</button></header><div class="b-seiten"></div>`;
  document.body.append(el); document.documentElement.classList.add('b-pdf-auf');
  const diese = ansicht = { el, vorher, url: null, doc: null }, flaeche = el.querySelector('.b-seiten');
  el.querySelector('.b-x').focus();
  if (eingebaut) {
    diese.url = URL.createObjectURL(datei);
    flaeche.innerHTML = `<iframe title="${esc(titel)}" src="${diese.url}"></iframe>`; return;
  }
  flaeche.innerHTML = '<div class="spin"></div>';
  try {
    const js = await import('./pdfjs/pdf.js');
    js.GlobalWorkerOptions.workerSrc = new URL('pdfjs/pdf.worker.js', document.baseURI).href;
    const doc = await js.getDocument({ data: new Uint8Array(await datei.arrayBuffer()) }).promise;
    if (ansicht !== diese) return doc.loadingTask.destroy();
    diese.doc = doc; flaeche.innerHTML = '';
    for (let i = 1; i <= doc.numPages && ansicht === diese; i++) {
      const seite = await doc.getPage(i), eins = seite.getViewport({ scale: 1 }), c = document.createElement('canvas');
      const v = seite.getViewport({ scale: 2000 / Math.max(eins.width, eins.height) });       // scharf genug zum Vergrößern mit zwei Fingern
      c.width = v.width; c.height = v.height; c.setAttribute('role', 'img'); c.setAttribute('aria-label', `Seite ${i} von ${doc.numPages}`);
      flaeche.append(c); await seite.render({ canvas: c, viewport: v }).promise;
    }
  } catch (e) { console.error(e); if (ansicht === diese) flaeche.innerHTML = '<p>Die Ansicht hat nicht geklappt. Teilen oder Herunterladen geht trotzdem.</p>'; }
}
function ansichtZu() {
  if (!ansicht) return;
  const { el, url, doc, vorher } = ansicht; ansicht = null;
  el.remove(); document.documentElement.classList.remove('b-pdf-auf'); if (url) URL.revokeObjectURL(url); doc?.loadingTask.destroy(); vorher?.focus?.();
}
function pdfDrucken() { const f = ansicht?.el.querySelector('iframe'); if (!f) return; try { f.contentWindow.focus(); f.contentWindow.print(); } catch { toast('Bitte über das Druckersymbol im PDF drucken'); } }
function pdfTeilen() { navigator.share({ files: [pdf.datei], title: pdf.titel }).then(closeDlg, (e) => { if (e.name !== 'AbortError') toast('Teilen hat nicht geklappt'); }); }
function pdfLaden() { const a = document.createElement('a'), u = URL.createObjectURL(pdf.datei); a.href = u; a.download = pdf.datei.name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 60000); }

/* ================= Preislisten ================= */
let db = null;
const liste = () => P.listen.find((l) => l.id === P.id) || null;
const anzahl = (l) => l.gruppen.reduce((a, g) => a + g.artikel.length, 0);
const gName = (g) => g.name || 'Ohne Überschrift';
async function startePreislisten() {
  db = await window.claude.use('db'); if (!db) return;
  db.collection('pricelists').onSnapshot((s) => {
    P.listen = s.docs.map((d) => ({ ...d.data(), id: d.id })).sort((a, b) => a.name.localeCompare(b.name, 'de')); P.geladen = true;
    if (bereich === 'preislisten' && !P.form && !P.artikel) render();
  }, () => {});
}
async function speichereListe(l, stand = heute()) {
  l.stand = stand;
  const i = P.listen.findIndex((x) => x.id === l.id); if (i < 0) P.listen.push(l); else P.listen[i] = l;
  await db.doc('pricelists/' + l.id).set(l);
  toast(window.nasPending?.() ? 'Gespeichert, wird später übertragen' : 'Gespeichert');
}
const preisUnter = (a) => [a.gewicht > 0 ? `${nf(a.gewicht, 3)} kg · ${eur(kiloPreis(a.preis, a.gewicht))} € je kg` : a.einheit !== 'Stück' ? `je ${a.einheit}` : '', a.hinweis].filter(Boolean).map(esc).join(' · ');

function preislistenSeite() {
  return `<h1 class="big">Preislisten</h1>
    ${P.listen.length ? `<div class="gh">Deine Listen</div><div class="group">${P.listen.map((l) => `<button type="button" class="cell ${l.id === P.id ? 'sel' : ''}" data-b="p-liste" data-v="${esc(l.id)}"><span class="t">${esc(l.name)}<small>${anzahl(l)} Artikel · Stand ${tag(l.stand)}</small></span>${CHEV}</button>`).join('')}</div>` : `<p class="empty">${P.geladen ? 'Noch keine Preisliste' : 'Preislisten werden geladen …'}</p>`}
    ${isChef() ? `<div class="group" style="margin-top:16px">${knopf('p-neu', '+ Neue Preisliste')}${knopf('datei', 'Aus Datei einlesen')}</div>` : ''}`;
}
function preislistenHaupt() {
  if (P.artikel) return artikelForm();
  if (P.form) return listenForm();
  const l = liste(); if (!l) return '';
  return navBar(zurueck('p-zu', 'Preislisten'), '', isChef() ? '<button type="button" class="nb" data-b="p-bearbeiten">Bearbeiten</button>' : '') + `<div class="wrap">
    <h2 class="big">${esc(l.name)}</h2><p class="sub">${anzahl(l)} Artikel · Stand ${tag(l.stand)}</p>
    <button type="button" class="b-cta" style="margin-top:0" data-b="p-pdf">Als PDF teilen oder drucken</button>
    <input class="search" id="bpq" type="search" placeholder="Artikel suchen" aria-label="Artikel suchen" autocomplete="off" style="margin-top:14px" value="${esc(P.q)}">
    ${chips('p-gruppe', ['Alle', ...new Set(l.gruppen.map(gName))], P.gruppe || 'Alle')}
    <div id="bArtikel">${artikelListe(l)}</div></div>`;
}
function artikelListe(l) {
  const q = P.q.trim().toLowerCase();
  const h = l.gruppen.map((g, gi) => {
    if (P.gruppe && gName(g) !== P.gruppe) return '';
    const treffer = g.artikel.filter((a) => !q || a.name.toLowerCase().includes(q));
    if (q && !treffer.length) return '';
    return `<div class="gh">${esc(gName(g))}</div><div class="group">${treffer.map((a) => { const s = preisUnter(a), inn = `<span class="t">${esc(a.name)}${s ? `<small>${s}</small>` : ''}</span><span class="v">${eur(a.preis)} €</span>`; return isChef() ? `<button type="button" class="cell" data-b="p-artikel" data-v="${esc(a.id)}">${inn}${CHEV}</button>` : `<div class="cell">${inn}</div>`; }).join('')}${isChef() && !q ? knopf('p-artikel-neu', '+ Artikel hinzufügen', gi) : ''}</div>`;
  }).join('');
  return (h || '<p class="empty">Keine Treffer</p>') + (isChef() && !q && !P.gruppe ? `<div class="group" style="margin-top:16px">${knopf('p-gruppe-neu', '+ Neue Gruppe')}</div>` : '');
}
function artikelForm() {
  const a = P.artikel.a, l = liste(), neu = P.artikel.neu;
  return navBar('<button type="button" class="nb" data-b="p-artikel-ab">Abbrechen</button>', neu ? 'Neuer Artikel' : esc(a.name), '<button type="button" class="nb" data-b="p-artikel-ok"><b>Sichern</b></button>') + `<div class="wrap b-f" style="padding-top:16px">
    <div class="hero"><label for="baPreis">Preis in €</label><div class="cnt3"><button type="button" data-b="p-ct" data-v="-10" aria-label="10 Cent weniger">−</button><input class="numin" id="baPreis" inputmode="decimal" data-bf="a.preis" value="${esc(P.artikel.preis)}" placeholder="0,00"><button type="button" data-b="p-ct" data-v="10" aria-label="10 Cent mehr">+</button></div>
    <div class="total" id="baKilo" ${a.gewicht > 0 ? '' : 'hidden'}><span>Kilopreis, wird ausgerechnet</span><b>${kiloText()}</b></div></div>
    <div class="gh">Artikel</div><div class="group">${feld('Name', 'a.name', a.name, 'placeholder="Pflichtfeld"')}
    ${auswahl('Gruppe', 'a.gruppe', l.gruppen.map((g, i) => [i, gName(g)]), P.artikel.gruppe)}
    ${auswahl('Einheit', 'a.einheit', EINHEITEN.map((e) => [e, e]), a.einheit)}
    ${feld('Gewicht in kg', 'a.gewicht', a.gewicht > 0 ? nf(a.gewicht, 3) : '', 'inputmode="decimal" placeholder="für den Kilopreis"')}
    ${auswahl('MwSt.', 'a.mwst', STEUERSAETZE.map((s) => [s, s + ' %']), a.mwst)}
    ${feld('Hinweis', 'a.hinweis', a.hinweis, 'placeholder="z. B. mit Fettglasur"')}</div>
    <p class="gf">Der Hinweis steht klein unter dem Namen auf der Preisliste.</p>
    ${neu ? '' : `<div class="group" style="margin-top:16px">${knopf('p-artikel-hoch', 'In der Liste nach oben')}${knopf('p-artikel-weg', 'Artikel löschen', '', 'red')}</div>`}</div>`;
}
function kiloText() { const c = cent(P.artikel.preis), g = P.artikel.a.gewicht; return g > 0 && c >= 0 ? eur(kiloPreis(c, g)) + ' €' : '–'; }
function listenForm() {
  const f = P.form;
  return navBar('<button type="button" class="nb" data-b="p-form-ab">Abbrechen</button>', f.neu ? 'Neue Preisliste' : 'Preise ändern', '<button type="button" class="nb" data-b="p-form-ok"><b>Sichern</b></button>') + `<div class="wrap b-f">
    <div class="gh" style="margin-top:20px">Preisliste</div><div class="group">${feld('Name', 'l.name', f.l.name, 'placeholder="z. B. Gastronomie"')}${feld('Titel auf dem PDF', 'l.titel', f.l.titel, 'placeholder="Preisliste"')}</div>
    ${f.neu && P.listen.length ? `<div class="group" style="margin-top:12px">${auswahl('Artikel übernehmen aus', 'l.vorlage', [['', 'leer beginnen'], ...P.listen.map((l) => [l.id, l.name])], f.vorlage || '')}</div>` : ''}
    ${f.l.gruppen.map((g, gi) => `<div class="gh"><span>Gruppe ${gi + 1}</span>${gi ? `<button type="button" class="nb" style="min-height:28px;font-size:13px" data-b="p-g-hoch" data-v="${gi}">Nach oben</button>` : ''}</div>
      <div class="group"><div class="b-row"><input class="b-in" style="font-weight:700" data-bf="g.${gi}.name" value="${esc(g.name)}" placeholder="Ohne Überschrift" aria-label="Name der Gruppe"></div>
      ${g.artikel.map((a, ai) => `<div class="b-row"><button type="button" class="minus" data-b="p-f-weg" data-v="${gi}.${ai}" aria-label="${esc(a.name)} löschen"></button><input class="b-in" data-bf="i.${gi}.${ai}.name" value="${esc(a.name)}" placeholder="Artikel" aria-label="Artikel"><input class="b-pr" inputmode="decimal" data-bf="i.${gi}.${ai}.preis" value="${esc(a._p ?? eur(a.preis))}" aria-label="Preis ${esc(a.name)}"></div>`).join('')}
      ${knopf('p-f-neu', '+ Artikel hinzufügen', gi)}${knopf('p-g-weg', 'Gruppe löschen', gi, 'red')}</div>`).join('')}
    <div class="group" style="margin-top:16px">${knopf('p-f-gruppe', '+ Neue Gruppe')}</div>
    ${f.neu ? '' : `<div class="group" style="margin-top:30px">${knopf('p-weg', 'Preisliste löschen', '', 'red')}</div>`}</div>`;
}
const leererArtikel = () => ({ id: zufall(), name: '', einheit: 'Stück', preis: 0, gewicht: 0, hinweis: '', mwst: 7 });
function ordneListe(l) {                               // fehlende Angaben ergänzen, z. B. nach dem Einlesen einer Datei
  return { id: l.id, name: String(l.name).trim(), titel: String(l.titel || 'Preisliste').trim(), stand: l.stand || heute(),
    gruppen: (l.gruppen || []).map((g) => ({ name: String(g.name || '').trim(), artikel: (g.artikel || []).map((a) => ({ id: String(a.id || zufall()), name: String(a.name).trim(), einheit: EINHEITEN.includes(a.einheit) ? a.einheit : 'Stück', preis: Math.round(Number(a.preis)) || 0, gewicht: Number(a.gewicht) || 0, hinweis: String(a.hinweis || '').trim(), mwst: STEUERSAETZE.includes(Number(a.mwst)) ? Number(a.mwst) : 7 })) })) };
}
const listenId = (n) => { const b = n.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'liste'; let id = b, k = 2; while (P.listen.some((l) => l.id === id)) id = b + '-' + k++; return id; };

const pAktion = {
  'p-liste': (v) => { if ((P.form || P.artikel) && v !== P.id && !confirmWeg(() => { P.form = P.artikel = null; pAktion['p-liste'](v); })) return; P.id = v; P.q = ''; P.gruppe = ''; render(); oben(); },
  'p-zu': () => { P.id = null; render(); },
  'p-gruppe': (v) => { P.gruppe = v === 'Alle' ? '' : v; haupt(); },
  'p-pdf': async () => {
    const l = liste(); if (window.nasPending?.()) { toast('Letzte Änderungen sind noch nicht auf der NAS'); return; }
    pdfBlatt(`${l.titel} ${l.name}`, `${l.titel} ${l.name} Stand ${tag(l.stand)}.pdf`.replace(/[/\\:]/g, '-'), () => api('GET', `pricelists/${encodeURIComponent(l.id)}/pdf`, null, true));
  },
  'p-neu': () => { P.artikel = null; P.form = { neu: true, vorlage: '', l: { id: '', name: '', titel: 'Preisliste', gruppen: [{ name: '', artikel: [leererArtikel()] }] } }; P.form.l.gruppen[0].artikel[0]._p = ''; haupt(); oben(); },
  'p-bearbeiten': () => { P.form = { l: kopie(liste()) }; haupt(); oben(); },
  'p-form-ab': () => { P.form = null; render(); },
  'p-form-ok': async () => {
    const l = P.form.l;
    if (!l.name.trim()) return toast('Bitte einen Namen eingeben');
    for (const g of l.gruppen) {
      g.artikel = g.artikel.filter((a) => a.name.trim() || (a._p ?? '') !== '');
      for (const a of g.artikel) { const c = a._p === undefined ? a.preis : cent(a._p); if (!a.name.trim()) return toast('Bei einem Artikel fehlt der Name'); if (!(c >= 0)) return toast(`${a.name}: Bitte den Preis prüfen`); a.preis = c; delete a._p; }
    }
    if (!l.id) l.id = listenId(l.name);
    const fertig = ordneListe(l); P.form = null; P.id = fertig.id; const p = speichereListe(fertig); render(); oben(); await p;
  },
  'p-f-neu': (v) => { const a = leererArtikel(); a._p = ''; P.form.l.gruppen[+v].artikel.push(a); haupt(); document.querySelector(`[data-bf="i.${v}.${P.form.l.gruppen[+v].artikel.length - 1}.name"]`)?.focus(); },
  'p-f-weg': (v) => { const [g, i] = v.split('.').map(Number); P.form.l.gruppen[g].artikel.splice(i, 1); haupt(); },
  'p-f-gruppe': () => { P.form.l.gruppen.push({ name: '', artikel: [] }); haupt(); document.querySelector(`[data-bf="g.${P.form.l.gruppen.length - 1}.name"]`)?.focus(); },
  'p-g-hoch': (v) => { const g = P.form.l.gruppen; [g[+v - 1], g[+v]] = [g[+v], g[+v - 1]]; haupt(); },
  'p-g-weg': (v) => { const g = P.form.l.gruppen[+v]; const weg = () => { P.form.l.gruppen.splice(+v, 1); haupt(); }; if (!g.artikel.length) return weg(); frage(`„${gName(g)}“ löschen?`, `Die Gruppe hat ${g.artikel.length} Artikel. Gespeichert wird das erst mit „Sichern“.`, 'Gruppe löschen', weg); },
  'p-weg': () => { const l = P.form.l; frage(`„${l.name}“ löschen?`, 'Die Preisliste wird auf allen Geräten entfernt.', 'Endgültig löschen', async () => { P.form = null; P.id = null; P.listen = P.listen.filter((x) => x.id !== l.id); render(); await db.doc('pricelists/' + l.id).delete(); toast('Gelöscht'); }); },
  'p-gruppe-neu': () => { pAktion['p-bearbeiten'](); pAktion['p-f-gruppe'](); },
  'p-artikel': (v) => { const l = liste(); l.gruppen.forEach((g, gi) => g.artikel.forEach((a) => { if (a.id === v) P.artikel = { a: kopie(a), gruppe: gi, preis: eur(a.preis) }; })); P.y = scrollY; haupt(); oben(); },
  'p-artikel-neu': (v) => { P.artikel = { a: leererArtikel(), gruppe: +v, preis: '', neu: true }; P.y = scrollY; haupt(); oben(); document.querySelector('[data-bf="a.name"]')?.focus(); },
  'p-artikel-ab': () => { P.artikel = null; render(); scrollTo(0, P.y || 0); },
  'p-ct': (v) => { const c = cent(P.artikel.preis || '0'); if (!(c >= 0)) return; P.artikel.preis = eur(Math.max(0, c + Number(v))); $('baPreis').value = P.artikel.preis; $('baKilo').querySelector('b').textContent = kiloText(); },
  'p-artikel-ok': () => {
    const { a, gruppe, preis } = P.artikel, c = cent(preis);
    if (!a.name.trim()) return toast('Bitte einen Namen eingeben'); if (!(c >= 0)) return toast('Bitte einen Preis eingeben');
    const l = kopie(liste()); a.preis = c;
    const gi = l.gruppen.findIndex((g) => g.artikel.some((x) => x.id === a.id));
    if (gi === gruppe) l.gruppen[gi].artikel = l.gruppen[gi].artikel.map((x) => (x.id === a.id ? a : x));
    else { if (gi >= 0) l.gruppen[gi].artikel = l.gruppen[gi].artikel.filter((x) => x.id !== a.id); (l.gruppen[gruppe] || l.gruppen.at(-1)).artikel.push(a); }
    P.artikel = null; speichereListe(ordneListe(l)); render(); scrollTo(0, P.y || 0);
  },
  'p-artikel-hoch': () => { const l = kopie(liste()), id = P.artikel.a.id; for (const g of l.gruppen) { const i = g.artikel.findIndex((x) => x.id === id); if (i > 0) { [g.artikel[i - 1], g.artikel[i]] = [g.artikel[i], g.artikel[i - 1]]; speichereListe(l); toast('Eins nach oben gerückt'); return; } } toast('Steht schon ganz oben'); },
  'p-artikel-weg': () => frage(`„${P.artikel.a.name}“ löschen?`, 'Der Artikel wird aus dieser Preisliste entfernt.', 'Artikel löschen', () => { const l = kopie(liste()), id = P.artikel.a.id; l.gruppen.forEach((g) => { g.artikel = g.artikel.filter((x) => x.id !== id); }); P.artikel = null; speichereListe(l); render(); scrollTo(0, P.y || 0); }),
};
let frageOk = null;
function frage(titel, text, ok, fn, klasse = 'danger') { frageOk = fn; dialog(`<h3>${esc(titel)}</h3><p>${esc(text)}</p><div class="row"><button type="button" class="btn ${klasse}" data-b="frage-ok">${esc(ok)}</button><button type="button" class="btn" id="dlgClose">Abbrechen</button></div>`); }
function confirmWeg(weiter) { frage('Änderungen verwerfen?', 'Du hast noch nicht gesichert.', 'Verwerfen', weiter); return false; }

/* ================= Rechnungen ================= */
const ENTWURF = 'rr.rechnung.entwurf';
async function ladeRechnungen() {
  R.fehler = '';
  try {
    R.status = await api('GET', 'buero/status');
    R.daten = R.status.angemeldet ? await api('GET', 'buero/daten') : null;
    if (R.daten) R.daten.kunden.sort((a, b) => a.name.localeCompare(b.name, 'de'));
  } catch (e) { if (e.code !== 'anmelden') R.fehler = e.message; }
  if (bereich !== 'rechnungen') return;
  if (R.ansicht) { reiter(); $('bSide').innerHTML = rechnungenSeite(); } else render();   // offenes Formular nicht neu zeichnen
}
const status = (r) => (r.storno ? ['Storno', 'storno'] : r.storniertDurch ? ['Storniert', 'storno'] : r.bezahlt ? ['Bezahlt', 'bezahlt'] : ['Offen', 'offen']);
const marke = (r) => { const [t, c] = status(r); return `<span class="b-st b-${c}">${t}</span>`; };
function rechnungenSeite() {
  const kopf = '<h1 class="big">Rechnungen</h1>', d = R.daten;
  if (R.fehler && !d) return `${kopf}<div class="b-err">${esc(R.fehler)}</div><div class="group" style="margin-top:14px">${knopf('r-laden', 'Nochmal versuchen')}</div>`;
  if (!R.status) return kopf + '<p class="empty">Wird geladen …</p>';
  if (!d) return `${kopf}<p class="sub">${R.status.pinGesetzt ? 'Gib die PIN für Rechnungen ein.' : 'Lege zuerst eine PIN für Rechnungen fest (4 bis 8 Ziffern). Damit sind Kunden, Bankdaten und Rechnungen vor anderen Benutzern geschützt.'}</p>
    <input class="b-pin" id="brPin" type="password" inputmode="numeric" maxlength="8" autocomplete="off" aria-label="PIN">${R.status.pinGesetzt ? '' : '<input class="b-pin" id="brPin2" type="password" inputmode="numeric" maxlength="8" autocomplete="off" aria-label="PIN wiederholen" placeholder="Nochmal">'}
    <button type="button" class="b-cta" data-b="r-pin">${R.status.pinGesetzt ? 'Öffnen' : 'PIN festlegen'}</button>`;
  const gueltig = d.rechnungen.filter((r) => !r.storno && !r.storniertDurch), jahr = d.heute.slice(0, 4);
  const sum = (l) => eur(l.reduce((a, r) => a + r.brutto, 0));
  const unvollstaendig = !(d.betrieb.strasse && d.betrieb.ort && (d.betrieb.steuernummer || d.betrieb.ustid));
  return `${kopf}${R.fehler ? `<div class="b-err">${esc(R.fehler)}</div>` : ''}
    ${unvollstaendig ? '<button type="button" class="b-err" style="width:100%;text-align:left" data-b="r-betrieb">Trage zuerst deine Betriebsdaten ein, z. B. Anschrift und Steuernummer. Hier antippen.</button>' : ''}
    <div class="b-sum"><div><small>Offen</small><b>${sum(gueltig.filter((r) => !r.bezahlt))} €</b></div><div><small>Bezahlt ${jahr}</small><b>${sum(gueltig.filter((r) => r.bezahlt && r.datum.startsWith(jahr)))} €</b></div></div>
    ${ls.get(ENTWURF, null) && R.ansicht !== 'form' ? `<div class="group" style="margin-bottom:14px">${knopf('r-weiter', 'Entwurf weiterschreiben')}</div>` : ''}
    <input class="search" id="bq" type="search" placeholder="Kunde, Nummer oder Betrag" aria-label="Rechnung suchen" autocomplete="off" value="${esc(R.q)}">
    ${chips('r-filter', ['Alle', 'Offen', 'Bezahlt', 'Storniert'], R.filter)}<div id="bRListe">${rechnungsListe()}</div>
    <div class="group" style="margin-top:22px"><button type="button" class="cell" data-b="r-kunden"><span class="t">Kunden</span><span class="d">${d.kunden.length}</span>${CHEV}</button><button type="button" class="cell" data-b="r-betrieb"><span class="t">Betriebsdaten und Vorgaben</span>${CHEV}</button></div>`;
}
function rechnungsListe() {
  const q = R.q.trim().toLowerCase();
  const l = R.daten.rechnungen.filter((r) => (R.filter === 'Alle' || status(r)[0] === R.filter || (R.filter === 'Storniert' && r.storno)) && (!q || `${r.nummer} ${r.kunde} ${eur(r.brutto)} ${eur(r.brutto).replace(/\./g, '')} ${tag(r.datum)}`.toLowerCase().includes(q)))
    .sort((a, b) => b.datum.localeCompare(a.datum) || Number(b.nummer.slice(0, -4)) - Number(a.nummer.slice(0, -4)));
  if (!l.length) return `<p class="empty">${R.daten.rechnungen.length ? 'Keine Treffer' : 'Noch keine Rechnungen. Mit + schreibst du die erste.'}</p>`;
  const monate = new Map(); for (const r of l) { const k = r.datum.slice(0, 7); monate.set(k, [...(monate.get(k) || []), r]); }
  return [...monate].map(([m, rs]) => `<div class="gh">${MONATE[+m.slice(5) - 1]} ${m.slice(0, 4)}</div><div class="group">${rs.map((r) => `<button type="button" class="cell ${r.nummer === R.nr && !R.ansicht ? 'sel' : ''}" data-b="r-auf" data-v="${r.nummer}"><span class="t">${esc(r.kunde)}<small>${r.nummer} · ${tag(r.datum).slice(0, 6)}</small></span><span class="b-am"><b>${eur(r.brutto)} €</b>${marke(r)}</span>${CHEV}</button>`).join('')}</div>`).join('');
}
function rechnungenHaupt() {
  if (!R.daten) return '';
  if (R.ansicht === 'form') return rechnungForm();
  if (R.ansicht === 'betrieb') return betriebForm();
  if (R.ansicht === 'kunden') return kundenSeite();
  if (R.ansicht === 'kunde') return kundeForm();
  const r = R.daten.rechnungen.find((x) => x.nummer === R.nr); if (!r) return '';
  const v = R.voll[r.nummer], b = R.daten.betrieb;
  return navBar(zurueck('r-zu', 'Rechnungen'), '', '') + `<div class="wrap"><h2 class="big">${r.nummer}</h2><p class="sub">${esc(r.kunde)} · ${tag(r.datum)}</p>
    <div class="hero b-hero"><span class="lbl">${r.storno ? `Storno zu Rechnung ${r.storno}` : r.storniertDurch ? `Storniert mit ${r.storniertDurch}` : r.bezahlt ? `Bezahlt am ${tag(r.bezahlt)}` : esc(b.zahlung || 'Offen')}</span><b class="big1">${eur(r.brutto)} €</b><div>${marke(r)} ${r.eRechnung ? '<span class="b-st b-storno">E-Rechnung</span>' : ''}</div></div>
    <button type="button" class="b-cta" data-b="r-pdf">PDF senden, teilen oder drucken</button>
    ${r.storno || r.storniertDurch ? '' : `<button type="button" class="b-cta l" data-b="r-bezahlt">${r.bezahlt ? 'Doch noch offen' : 'Als bezahlt markieren'}</button>`}
    ${v ? `<div class="gh">Positionen</div><div class="group">${v.positionen.map((p) => `<div class="cell"><span class="t">${esc(p.name)}<small>${nf(p.menge, 3)} ${esc(p.einheit)} × ${eur(p.preis)} €</small></span><span class="v">${eur(posBrutto(p))} €</span></div>`).join('')}</div>` : ''}
    <div class="b-lock"><b>Diese Rechnung ist gesperrt</b>Fertige Rechnungen lassen sich nicht mehr ändern oder löschen. ${r.storno || r.storniertDurch ? '' : 'Bei einem Fehler stornierst du sie und schreibst eine neue.'}</div>
    <div class="group" style="margin-top:16px">${r.storno ? '' : knopf('r-kopie', 'Rechnung wiederholen')}${r.storno || r.storniertDurch ? '' : knopf('r-storno', 'Stornieren', '', 'red')}</div></div>`;
}

/* ---- Rechnung schreiben ---- */
function rechnungForm() {
  const f = R.form, k = f.kunde, fest = f.positionen, letzte = letzteVon(f.kundeId), anders = neuePreise();
  return navBar('<button type="button" class="nb" data-b="r-form-zu">Schließen</button>', 'Neue Rechnung', '<button type="button" class="nb" data-b="r-vorschau"><b>Vorschau</b></button>') + `<div class="wrap b-f">
    <div class="gh" style="margin-top:20px">Kunde</div><div class="group"><button type="button" class="cell" data-b="r-kunde-wahl"><span class="t">${k?.name ? `${esc(k.name)}<small>${esc([k.strasse, [k.plz, k.ort].filter(Boolean).join(' ')].filter(Boolean).join(', '))}</small>` : 'Kunde auswählen'}</span>${CHEV}</button>${letzte && !fest.length ? `<button type="button" class="cell" data-b="r-letzte" data-v="${letzte.nummer}"><span class="t" style="color:var(--tint);font-weight:600">Letzte Rechnung wiederholen<small>${letzte.nummer} vom ${tag(letzte.datum)}, danach nur Stückzahlen ändern</small></span><span class="v">${eur(letzte.brutto)} €</span></button>` : ''}</div>
    <div class="gh">Rechnung</div><div class="group"><div class="cell"><span class="t">Nummer<small>wird automatisch vergeben</small></span><span class="v">${f.datum.slice(0, 7) === R.daten.heute.slice(0, 7) ? esc(R.daten.naechste) : 'beim Fertigstellen'}</span></div>
    ${feld('Rechnungsdatum', 'r.datum', f.datum, `type="date" max="${R.daten.heute}"`)}${feld('Lieferdatum', 'r.lieferdatum', f.lieferdatum, 'type="date"')}
    ${f.bis ? feld('Lieferung bis', 'r.lieferBis', f.lieferBis, 'type="date"') : knopf('r-bis', 'Mehrere Liefertage (Zeitraum)')}</div>
    <div class="gh">Positionen</div>${f.von ? `<p class="gf" style="margin:0 16px 8px">Übernommen aus Rechnung ${esc(f.von)}. Bitte Stückzahlen und Lieferdatum prüfen.</p>` : ''}${anders.length ? `<div class="group" style="margin-bottom:10px">${knopf('r-neue-preise', `${anders.length === 1 ? 'Ein Preis hat' : anders.length + ' Preise haben'} sich geändert: aktuelle übernehmen`)}</div>` : ''}<div class="group">${fest.map((p, i) => `<div class="b-pos"><div class="z1"><button type="button" class="minus" data-b="r-pos-weg" data-v="${i}" aria-label="Position löschen"></button><input class="b-in" data-bf="o.${i}.name" value="${esc(p.name)}" placeholder="Bezeichnung" aria-label="Bezeichnung"></div>
      <div class="z2"><input class="b-in m" inputmode="decimal" data-bf="o.${i}.menge" value="${esc(p._m ?? nf(p.menge, 3))}" aria-label="Menge"><select data-bf="o.${i}.einheit" aria-label="Einheit">${EINHEITEN.map((e) => `<option ${e === p.einheit ? 'selected' : ''}>${e}</option>`).join('')}</select><span>×</span><input class="b-in p" inputmode="decimal" data-bf="o.${i}.preis" value="${esc(p._p ?? eur(p.preis))}" placeholder="0,00" aria-label="Einzelpreis"><select data-bf="o.${i}.mwst" aria-label="Mehrwertsteuer">${STEUERSAETZE.map((s) => `<option value="${s}" ${s === p.mwst ? 'selected' : ''}>${s} %</option>`).join('')}</select><span class="ges" id="boG${i}">${eur(posBrutto(p))} €</span></div></div>`).join('')}
    ${P.listen.length ? knopf('r-aus-liste', '+ Aus Preisliste') : ''}${knopf('r-frei', '+ Freie Position')}</div>
    <p class="gf">Preise sind Endpreise inklusive Mehrwertsteuer.</p>
    <div class="gh">Summe</div><div class="group" id="boSum">${summenZeilen()}</div>
    <div class="gh">Ausgabe</div><div class="group"><label class="cell"><span class="t">Als E-Rechnung<small>PDF mit eingebetteten Daten (ZUGFeRD), für Firmenkunden</small></span><input type="checkbox" class="tog" data-bf="r.eRechnung" ${f.eRechnung ? 'checked' : ''}></label></div>
    <div id="boErr"></div><button type="button" class="b-cta" data-b="r-fertig">Rechnung fertigstellen</button>
    <div class="group" style="margin-top:16px">${knopf('r-verwerfen', 'Entwurf verwerfen', '', 'red')}</div></div>`;
}
function summenZeilen() {
  const s = rechne(R.form.positionen);
  return `<div class="cell sum"><span class="t">Gesamt</span><span class="v">${eur(s.brutto)} €</span></div>${s.saetze.filter((t) => t.brutto).map((t) => `<div class="cell"><span class="t">Darin ${t.satz} % MwSt.</span><span class="v">${eur(t.steuer)} €</span></div>`).join('')}<div class="cell"><span class="t">Netto</span><span class="v">${eur(s.netto)} €</span></div>`;
}
const holeRechnung = async (nr) => R.voll[nr] || (R.voll[nr] = await api('GET', 'buero/rechnungen/' + nr));
const kundeKurz = (k) => ({ name: k.name, zusatz: k.zusatz, strasse: k.strasse, plz: k.plz, ort: k.ort, ustid: k.ustid });
const letzteVon = (id) => (id ? R.daten.rechnungen.filter((r) => r.kundeId === id && !r.storno && !r.storniertDurch).sort((a, b) => b.datum.localeCompare(a.datum) || Number(b.nummer.slice(0, -4)) - Number(a.nummer.slice(0, -4)))[0] : null);
// Positionen aus der Preisliste, deren Preis dort inzwischen anders ist
const neuePreise = () => R.form.positionen.map((p) => { const [l, a] = (p.quelle || '').split('|'); return [p, P.listen.find((x) => x.id === l)?.gruppen.flatMap((g) => g.artikel).find((x) => x.id === a)]; }).filter(([p, a]) => a && p.preis !== a.preis);
const merkeEntwurf = () => ls.set(ENTWURF, R.form);
function neuerEntwurf(x = {}) { const h = R.daten.heute; R.form = { entwurfId: zufall() + zufall(), kundeId: '', kunde: null, datum: h, lieferdatum: h, lieferBis: '', bis: false, positionen: [], eRechnung: false, ...x }; R.ansicht = 'form'; merkeEntwurf(); render(); oben(); }
function sendeDaten() {
  const f = R.form;
  for (const p of f.positionen) { if (p._m !== undefined && !(parseNum(p._m) > 0)) throw new Error(`${p.name || 'Position'}: Bitte die Menge prüfen.`); if (p._p !== undefined && !(cent(p._p) >= 0)) throw new Error(`${p.name || 'Position'}: Bitte den Preis prüfen.`); }
  return { ...f, lieferBis: f.bis ? f.lieferBis || null : null, positionen: f.positionen.map(({ _m, _p, ...p }) => p) };
}
const formFehler = (e) => { const x = $('boErr'); if (x) { x.innerHTML = `<div class="b-err">${esc(e.message)}</div>`; x.scrollIntoView({ block: 'center' }); } else melde(e); };
function nimmKunde(k) { R.form.kundeId = k.id; R.form.kunde = kundeKurz(k); R.form.eRechnung = !!k.firma; merkeEntwurf(); R.ansicht = 'form'; R.kundenWahl = false; render(); oben(); }

function artikelWahl(q = '') {
  const s = q.trim().toLowerCase();
  return P.listen.map((l) => { const z = l.gruppen.flatMap((g) => g.artikel).filter((a) => !s || a.name.toLowerCase().includes(s)); return z.length ? `<div class="gh">${esc(l.name)}</div><div class="group">${z.map((a) => { const u = preisUnter(a), n = R.form.positionen.filter((p) => p.name === a.name && p.preis === a.preis && p.einheit === a.einheit).reduce((x, p) => x + p.menge, 0); return `<button type="button" class="cell" data-b="r-nimm" data-v="${esc(l.id + '|' + a.id)}"><span class="t">${esc(a.name)}${u ? `<small>${u}</small>` : ''}</span>${n ? `<span class="b-st b-offen">${nf(n, 3)}×</span>` : ''}<span class="v">${eur(a.preis)} €</span></button>`; }).join('')}</div>` : ''; }).join('') || '<p class="empty">Keine Treffer</p>';
}

/* ---- Kunden und Betriebsdaten ---- */
function kundenSeite() {
  const wahl = R.kundenWahl;
  return navBar(zurueck('r-kunden-zu', wahl ? 'Rechnung' : 'Rechnungen'), wahl ? 'Kunde auswählen' : 'Kunden', '') + `<div class="wrap" style="padding-top:16px"><div class="group">${R.daten.kunden.map((k) => `<div class="cell" style="padding:0"><button type="button" style="flex:1;text-align:left;padding:12px 0 12px 18px;min-height:52px" data-b="${wahl ? 'r-kunde-nimm' : 'r-kunde'}" data-v="${esc(k.id)}"><span class="t">${esc(k.name)}<small>${esc([k.ort, k.email].filter(Boolean).join(' · ') || (k.firma ? 'Firma' : 'Privat'))}</small></span></button><button type="button" class="nb" style="padding-right:16px" data-b="r-kunde" data-v="${esc(k.id)}">${wahl ? 'Ändern' : CHEV}</button></div>`).join('')}${knopf('r-kunde', '+ Neuer Kunde')}</div></div>`;
}
function kundeForm() {
  const k = R.kunde;
  return navBar('<button type="button" class="nb" data-b="r-kunde-ab">Abbrechen</button>', k.id ? 'Kunde' : 'Neuer Kunde', '<button type="button" class="nb" data-b="r-kunde-ok"><b>Sichern</b></button>') + `<div class="wrap b-f"><div class="gh" style="margin-top:20px">Anschrift</div><div class="group">${feld('Name', 'k.name', k.name, 'placeholder="Pflichtfeld" autocomplete="off"')}${feld('Zusatz', 'k.zusatz', k.zusatz, 'placeholder="z. B. Ansprechpartner"')}${feld('Straße und Nr.', 'k.strasse', k.strasse)}${feld('PLZ', 'k.plz', k.plz, 'inputmode="numeric"')}${feld('Ort', 'k.ort', k.ort)}</div>
    <div class="gh">Versand</div><div class="group">${feld('E-Mail', 'k.email', k.email, 'type="email" autocapitalize="none" placeholder="für den Rechnungsversand"')}</div>
    <div class="gh">Firma</div><div class="group"><label class="cell"><span class="t">Firmenkunde<small>schaltet die E-Rechnung ein</small></span><input type="checkbox" class="tog" data-bf="k.firma" ${k.firma ? 'checked' : ''}></label>${feld('USt-IdNr.', 'k.ustid', k.ustid, 'placeholder="freiwillig"')}</div>
    <div id="boErr"></div>${k.id ? `<div class="group" style="margin-top:30px">${knopf('r-kunde-weg', 'Kunde löschen', '', 'red')}</div>` : ''}</div>`;
}
function betriebForm() {
  const b = R.betrieb, d = R.daten;
  const f = (l, n, x) => feld(l, 'b.' + n, b[n], x);
  return navBar('<button type="button" class="nb" data-b="r-zu">Abbrechen</button>', 'Betriebsdaten', '<button type="button" class="nb" data-b="r-betrieb-ok"><b>Sichern</b></button>') + `<div class="wrap b-f"><div class="gh" style="margin-top:20px">Auf jeder Rechnung</div><div class="group">${f('Name', 'name')}${f('Inhaber', 'inhaber')}${f('Straße und Nr.', 'strasse')}${f('PLZ', 'plz')}${f('Ort', 'ort')}${f('Telefon', 'telefon')}${f('E-Mail', 'email', 'type="email" autocapitalize="none"')}${f('Steuernummer', 'steuernummer')}${f('USt-IdNr.', 'ustid')}</div>
    <div class="gh">Bankverbindung</div><div class="group">${f('Bank', 'bank')}${f('IBAN', 'iban')}${f('BIC', 'bic')}</div>
    <div class="gh">Texte</div><div class="group"><div class="cell"><textarea data-bf="b.einleitung" aria-label="Einleitung" placeholder="Einleitung">${esc(b.einleitung || '')}</textarea></div><div class="cell"><textarea data-bf="b.zahlung" aria-label="Zahlungsbedingung" placeholder="Zahlungsbedingung">${esc(b.zahlung || '')}</textarea></div><div class="cell"><textarea data-bf="b.schluss" aria-label="Schlusstext" placeholder="Schlusstext (freiwillig)">${esc(b.schluss || '')}</textarea></div></div>
    <div class="gh">Logo</div><div class="group">${b.logo ? `<div class="cell"><img class="b-logo" src="${esc(b.logo)}" alt="Logo"><span class="t"></span><button type="button" class="nb" data-b="r-logo-weg">Entfernen</button></div>` : ''}${knopf('r-logo', b.logo ? 'Anderes Bild wählen' : 'Bild wählen')}</div>
    <div class="gh">Rechnungsnummer</div><div class="group">${d.nummerFest ? `<div class="cell"><span class="t">Nächste Nummer</span><span class="v">${esc(d.naechste)}</span></div>` : feld('Diesen Monat beginnen mit', 'b.startNummer', b.startNummer, 'inputmode="numeric"')}</div>
    <p class="gf">Laufende Nummer im Monat, dann Monat und Jahr, zum Beispiel ${esc(d.naechste)}.</p>
    <div id="boErr"></div><div class="group" style="margin-top:22px">${knopf('datei', 'Betriebsdaten aus Datei einlesen')}${knopf('r-abmelden', 'Rechnungen auf diesem Gerät sperren')}</div></div>`;
}

const rAktion = {
  'r-laden': ladeRechnungen,
  'r-pin': async () => {
    const pin = $('brPin').value.trim(), neu = !R.status.pinGesetzt;
    if (!/^\d{4,8}$/.test(pin)) return toast('Die PIN hat 4 bis 8 Ziffern');
    if (neu && $('brPin2').value.trim() !== pin) return toast('Die beiden PINs sind verschieden');
    try { const { token } = await api('POST', neu ? 'buero/einrichten' : 'buero/anmelden', { pin }); ls.set('rr.buero', token); await ladeRechnungen(); } catch (e) { melde(e); if ($('brPin')) $('brPin').value = ''; }
  },
  'r-abmelden': () => { ls.set('rr.buero', ''); R.daten = null; R.ansicht = null; R.nr = null; R.voll = {}; ladeRechnungen(); },
  'r-filter': (v) => { R.filter = v; $('bSide').innerHTML = rechnungenSeite(); },
  'r-auf': async (v) => { R.ansicht = null; R.nr = v; render(); oben(); if (!R.voll[v]) try { R.voll[v] = await api('GET', 'buero/rechnungen/' + v); if (R.nr === v && !R.ansicht && bereich === 'rechnungen') haupt(); } catch (e) { melde(e); } },
  'r-zu': () => { R.ansicht = null; R.nr = null; render(); },
  'r-neu': () => { if (R.ansicht === 'form') return; if (ls.get(ENTWURF, null)?.positionen?.length) { dialog(`<h3>Es gibt noch einen Entwurf</h3><div class="row"><button type="button" class="btn pri" data-b="r-weiter">Entwurf weiterschreiben</button><button type="button" class="btn" data-b="r-neu-ja">Neue Rechnung beginnen</button><button type="button" class="btn" id="dlgClose">Abbrechen</button></div>`); return; } neuerEntwurf(); },
  'r-neu-ja': () => { closeDlg(); neuerEntwurf(); },
  'r-weiter': () => { closeDlg(); R.form = ls.get(ENTWURF, null); if (!R.form) return neuerEntwurf(); R.ansicht = 'form'; render(); oben(); },
  'r-form-zu': () => { if (!R.form.positionen.length && !R.form.kunde) ls.set(ENTWURF, null); R.ansicht = null; render(); },
  'r-verwerfen': () => frage('Entwurf verwerfen?', 'Die angefangene Rechnung wird gelöscht. Es wurde noch keine Nummer vergeben.', 'Verwerfen', () => { ls.set(ENTWURF, null); R.form = null; R.ansicht = null; render(); }),
  'r-bis': () => { R.form.bis = true; merkeEntwurf(); haupt(); },
  'r-frei': () => { R.form.positionen.push({ name: '', menge: 1, einheit: 'Stück', preis: 0, mwst: 7, _p: '' }); merkeEntwurf(); haupt(); document.querySelector(`[data-bf="o.${R.form.positionen.length - 1}.name"]`)?.focus(); },
  'r-pos-weg': (v) => { R.form.positionen.splice(+v, 1); merkeEntwurf(); haupt(); },
  'r-aus-liste': () => { dialog('<h3>Aus Preisliste</h3><input class="search" id="bwq" type="search" placeholder="Artikel suchen" autocomplete="off" aria-label="Artikel suchen"><div class="b-pick" id="bWahl"></div><button type="button" class="b-cta" data-b="r-wahl-fertig">Fertig</button>'); $('bWahl').innerHTML = artikelWahl(); },
  'r-nimm': (v) => {
    const [lid, aid] = v.split('|'), a = P.listen.find((l) => l.id === lid)?.gruppen.flatMap((g) => g.artikel).find((x) => x.id === aid); if (!a) return;
    const da = R.form.positionen.find((p) => p.name === a.name && p.preis === a.preis && p.einheit === a.einheit && p.mwst === a.mwst);
    if (da) { da.menge = Math.round((da.menge + 1) * 1000) / 1000; delete da._m; } else R.form.positionen.push({ name: a.name, menge: 1, einheit: a.einheit, preis: a.preis, mwst: a.mwst, quelle: v });
    merkeEntwurf(); const y = $('bWahl').scrollTop; $('bWahl').innerHTML = artikelWahl($('bwq').value); $('bWahl').scrollTop = y; haupt();
  },
  'r-wahl-fertig': () => { closeDlg(); haupt(); },
  'r-vorschau': () => { let d; try { d = sendeDaten(); } catch (e) { return formFehler(e); } pdfBlatt('Vorschau', 'Entwurf.pdf', () => api('POST', 'buero/vorschau', d, true)); },
  'r-fertig': () => {
    let d; try { d = sendeDaten(); if (!d.positionen.length) throw new Error('Bitte mindestens eine Position eintragen.'); if (!d.kunde?.name) throw new Error('Bitte einen Kunden auswählen.'); } catch (e) { return formFehler(e); }
    frage('Rechnung fertigstellen?', `${d.kunde.name}, ${eur(rechne(d.positionen).brutto)} €. Danach ist die Rechnung gesperrt und kann nur noch storniert werden.`, 'Fertigstellen', async () => {
      const b = document.querySelector('[data-b="r-fertig"]'); if (b) { b.disabled = true; b.textContent = 'Wird erstellt …'; }
      try { const r = await api('POST', 'buero/rechnungen', d); ls.set(ENTWURF, null); R.form = null; R.ansicht = null; await ladeRechnungen(); rAktion['r-auf'](r.nummer); toast(`Rechnung ${r.nummer} ist fertig`); }
      catch (e) { if (b) { b.disabled = false; b.textContent = 'Rechnung fertigstellen'; } formFehler(e); }
    }, 'pri');
  },
  'r-pdf': () => { const r = R.daten.rechnungen.find((x) => x.nummer === R.nr), t = `${r.storno ? 'Stornorechnung' : 'Rechnung'} ${r.nummer}`; pdfBlatt(t, t + '.pdf', () => api('GET', `buero/rechnungen/${r.nummer}/pdf`, null, true), r.email); },
  'r-bezahlt': async () => { const r = R.daten.rechnungen.find((x) => x.nummer === R.nr); try { Object.assign(r, await api('PUT', `buero/rechnungen/${r.nummer}/bezahlt`, { bezahlt: !r.bezahlt })); render(); } catch (e) { melde(e); } },
  'r-storno': () => { const nr = R.nr; frage(`Rechnung ${nr} stornieren?`, 'Es entsteht eine Stornorechnung mit eigener Nummer. Das lässt sich nicht rückgängig machen.', 'Stornieren', async () => { try { const s = await api('POST', `buero/rechnungen/${nr}/stornieren`); await ladeRechnungen(); rAktion['r-auf'](s.nummer); toast('Storniert'); } catch (e) { melde(e); } }); },
  'r-kopie': async () => {
    try {
      const v = await holeRechnung(R.nr), k = R.daten.kunden.find((x) => x.id === v.kundeId), los = () => neuerEntwurf({ kundeId: v.kundeId, kunde: k ? kundeKurz(k) : v.kunde, positionen: kopie(v.positionen), eRechnung: v.eRechnung, von: v.nummer });
      if (ls.get(ENTWURF, null)?.positionen?.length) frage('Angefangenen Entwurf ersetzen?', 'Es gibt noch eine Rechnung, die nicht fertig ist.', 'Ersetzen', los); else los();
    } catch (e) { melde(e); }
  },
  'r-letzte': async (nr) => { try { const v = await holeRechnung(nr); R.form.positionen = kopie(v.positionen); R.form.eRechnung = v.eRechnung; R.form.von = nr; merkeEntwurf(); haupt(); } catch (e) { melde(e); } },
  'r-neue-preise': () => { for (const [p, a] of neuePreise()) { p.preis = a.preis; p.mwst = a.mwst; delete p._p; } merkeEntwurf(); haupt(); toast('Preise übernommen'); },
  'r-kunden': () => { R.kundenWahl = false; R.ansicht = 'kunden'; render(); oben(); },
  'r-kunde-wahl': () => { R.kundenWahl = true; R.ansicht = R.daten.kunden.length ? 'kunden' : 'kunde'; R.kunde = { firma: false }; haupt(); oben(); },
  'r-kunden-zu': () => { R.ansicht = R.kundenWahl ? 'form' : null; R.kundenWahl = false; render(); oben(); },
  'r-kunde-nimm': (v) => nimmKunde(R.daten.kunden.find((k) => k.id === v)),
  'r-kunde': (v) => { R.kunde = kopie(R.daten.kunden.find((k) => k.id === v) || { firma: false }); R.ansicht = 'kunde'; haupt(); oben(); },
  'r-kunde-ab': () => { R.ansicht = R.kundenWahl && !R.daten.kunden.length ? 'form' : 'kunden'; haupt(); oben(); },
  'r-kunde-ok': async () => { const id = R.kunde.id || 'k-' + zufall(); try { const k = await api('PUT', 'buero/kunden/' + id, R.kunde); R.daten.kunden = [...R.daten.kunden.filter((x) => x.id !== id), k].sort((a, b) => a.name.localeCompare(b.name, 'de')); if (R.kundenWahl) return nimmKunde(k); R.ansicht = 'kunden'; render(); toast('Kunde gespeichert'); ladeRechnungen(); } catch (e) { formFehler(e); } },
  'r-kunde-weg': () => frage(`„${R.kunde.name}“ löschen?`, 'Fertige Rechnungen bleiben erhalten.', 'Kunde löschen', async () => { try { await api('DELETE', 'buero/kunden/' + R.kunde.id); R.daten.kunden = R.daten.kunden.filter((k) => k.id !== R.kunde.id); R.ansicht = 'kunden'; render(); } catch (e) { melde(e); } }),
  'r-betrieb': () => { R.betrieb = { ...R.daten.betrieb, logo: R.daten.logo, startNummer: String(R.daten.laufend) }; R.ansicht = 'betrieb'; render(); oben(); },
  'r-betrieb-ok': async () => { try { await api('PUT', 'buero/betrieb', R.betrieb); R.ansicht = null; await ladeRechnungen(); toast('Gespeichert'); } catch (e) { formFehler(e); } },
  'r-logo': () => $('bLogo').click(),
  'r-logo-weg': () => { R.betrieb.logo = null; haupt(); },
};

/* ---- Dateien einlesen ---- */
function dateiFeld(id, accept, fn) { const i = document.createElement('input'); i.type = 'file'; i.id = id; i.accept = accept; i.hidden = true; i.addEventListener('change', async () => { const f = i.files[0]; i.value = ''; if (f) try { await fn(f); } catch (e) { melde(e); } }); document.body.append(i); }
dateiFeld('bDatei', '.json,application/json', async (f) => {
  let d; try { d = JSON.parse(await f.text()); } catch { throw new Error('Diese Datei passt nicht.'); }
  if (bereich === 'preislisten' && Array.isArray(d.pricelists)) {
    for (const l of d.pricelists) { if (!l?.name || !Array.isArray(l.gruppen)) throw new Error('Diese Datei passt nicht.'); const x = ordneListe(l); x.id = listenId(x.name); P.id = x.id; await speichereListe(x, /^\d{4}-\d\d-\d\d$/.test(x.stand) ? x.stand : heute()); }
    render(); toast(`${d.pricelists.length === 1 ? 'Preisliste' : d.pricelists.length + ' Preislisten'} eingelesen`); return;
  }
  if (bereich === 'rechnungen' && d.betrieb) { Object.assign(R.betrieb, d.betrieb, d.logo ? { logo: d.logo } : {}); haupt(); toast('Eingelesen. Bitte prüfen und sichern'); return; }
  throw new Error('Diese Datei passt nicht hierher.');
});
dateiFeld('bLogo', 'image/png,image/jpeg', async (f) => {
  const u = URL.createObjectURL(f);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Das Bild lässt sich nicht öffnen.')); i.src = u; });
    const k = Math.min(1, 900 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height); R.betrieb.logo = c.toDataURL('image/jpeg', 0.92); haupt();
  } finally { URL.revokeObjectURL(u); }
});

/* ---------- Eingaben ---------- */
const aktion = { ...pAktion, ...rAktion, bereich: (v) => { if (v !== bereich) wechsel(v); }, datei: () => $('bDatei').click(), 'frage-ok': () => { const f = frageOk; frageOk = null; closeDlg(); f?.(); }, 'pdf-teilen': pdfTeilen, 'pdf-laden': pdfLaden, 'pdf-ansicht': pdfAnsicht, 'pdf-zu': ansichtZu, 'pdf-drucken': pdfDrucken,
  'pdf-mail': () => { navigator.clipboard?.writeText(pdf.mail).then(() => toast('E-Mail-Adresse kopiert'), () => {}); pdfTeilen(); },
  'pdf-mailto': () => { pdfLaden(); location.href = `mailto:${encodeURIComponent(pdf.mail).replace(/%40/g, '@')}?subject=${encodeURIComponent(pdf.titel)}`; } };
document.addEventListener('click', (e) => { const b = e.target.closest('[data-b]'); if (!b || b.disabled) return; e.preventDefault(); aktion[b.dataset.b]?.(b.dataset.v ?? ''); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ansicht) ansichtZu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && /^brPin/.test(e.target.id)) aktion['r-pin'](); });
document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'bq') { R.q = t.value; $('bRListe').innerHTML = rechnungsListe(); return; }
  if (t.id === 'bpq') { P.q = t.value; $('bArtikel').innerHTML = artikelListe(liste()); return; }
  if (t.id === 'bwq') { $('bWahl').innerHTML = artikelWahl(t.value); return; }
  const f = t.dataset?.bf; if (!f) return;
  const [art, a, b, c] = f.split('.'), v = t.type === 'checkbox' ? t.checked : t.value;
  if (art === 'a') {
    if (a === 'preis') P.artikel.preis = v; else if (a === 'gruppe') P.artikel.gruppe = +v; else P.artikel.a[a] = a === 'gewicht' ? parseNum(v) || 0 : a === 'mwst' ? +v : v;
    if (a === 'preis' || a === 'gewicht') { $('baKilo').hidden = !(P.artikel.a.gewicht > 0); $('baKilo').querySelector('b').textContent = kiloText(); }
  } else if (art === 'l') {
    if (a === 'vorlage') { const l = P.form.l; P.form.vorlage = v; l.gruppen = v ? kopie(P.listen.find((x) => x.id === v).gruppen) : [{ name: '', artikel: [] }]; haupt(); } else P.form.l[a] = v;
  } else if (art === 'g') P.form.l.gruppen[+a].name = v;
  else if (art === 'i') { const x = P.form.l.gruppen[+a].artikel[+b]; if (c === 'preis') x._p = v; else x[c] = v; }
  else if (art === 'k') R.kunde[a] = v;
  else if (art === 'b') R.betrieb[a] = v;
  else if (art === 'r') { R.form[a] = v; merkeEntwurf(); }
  else if (art === 'o') {
    const p = R.form.positionen[+a];
    if (b === 'menge') { p._m = v; p.menge = Math.round((parseNum(v) || 0) * 1000) / 1000; } else if (b === 'preis') { p._p = v; p.preis = cent(v) || 0; } else p[b] = b === 'mwst' ? +v : v;
    $('boG' + a).textContent = eur(posBrutto(p)) + ' €'; $('boSum').innerHTML = summenZeilen(); merkeEntwurf();
  }
});
document.addEventListener('focusin', (e) => { if (e.target.matches?.('.b-pr,.b-pos .m,.b-pos .p')) setTimeout(() => e.target.select(), 0); });
window.addEventListener('nas-change', (e) => { if (e.detail === 'rechnungen' && bereich === 'rechnungen' && R.daten) ladeRechnungen(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && bereich === 'rechnungen' && R.daten) ladeRechnungen(); });

// Wird von der Rezept-App bei jedem Neuzeichnen gefragt. Offene Formulare bleiben dabei stehen, damit keine Eingabe verloren geht.
const formularOffen = () => isChef() && (bereich === 'preislisten' ? !!(P.form || P.artikel) : ['form', 'betrieb', 'kunde'].includes(R.ansicht) && !!R.daten);
window.rrBuero = {
  aktiv: () => { reiter(); if (bereich === 'rezepte') $('bSide').innerHTML = ''; return bereich !== 'rezepte'; },
  render: () => { if (!formularOffen()) render(); },
};
startePreislisten();
window.rr.render();
