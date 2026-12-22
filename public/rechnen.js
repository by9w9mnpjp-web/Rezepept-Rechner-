// Rechenregeln für Rechnungen. Wird vom Server und von der App benutzt, damit beide immer dasselbe Ergebnis haben.
// Alle Geldbeträge sind ganze Cent. Preise sind Bruttopreise (inklusive Mehrwertsteuer).
export const STEUERSAETZE = [7, 19];
export const EINHEITEN = ['Stück', 'Platte', 'Blech', 'kg'];

// kaufmännisch runden, auch wenn 1.005 im Rechner etwas zu klein gespeichert ist
export const rund = (x) => Math.sign(x) * Math.round(Math.abs(x) + 1e-7);
export const posBrutto = (p) => rund((Number(p.menge) || 0) * (Number(p.preis) || 0));
export const kiloPreis = (preis, gewicht) => (gewicht > 0 ? rund(preis / gewicht) : null);

// Ergebnis: { brutto, netto, steuer, saetze: [{ satz, brutto, netto, steuer }], zeilenNetto: [...] }
export function rechne(positionen) {
  const saetze = [];
  const zeilenNetto = positionen.map(() => 0);
  for (const satz of [...new Set(positionen.map((p) => p.mwst))].sort((a, b) => a - b)) {
    const idx = positionen.map((p, i) => i).filter((i) => positionen[i].mwst === satz);
    const brutto = idx.reduce((s, i) => s + posBrutto(positionen[i]), 0);
    const netto = rund(brutto / (1 + satz / 100));
    // Netto je Zeile centgenau verteilen, sodass die Zeilen zusammen genau die Nettosumme ergeben (Pflicht bei E-Rechnungen)
    const roh = idx.map((i) => posBrutto(positionen[i]) / (1 + satz / 100));
    const ganz = roh.map(rund);
    let rest = netto - ganz.reduce((a, b) => a + b, 0);
    while (rest !== 0) {
      const s = Math.sign(rest);
      let best = 0;
      for (let k = 1; k < roh.length; k++) if (s * (roh[k] - ganz[k]) > s * (roh[best] - ganz[best])) best = k;
      ganz[best] += s; rest -= s;
    }
    idx.forEach((i, k) => { zeilenNetto[i] = ganz[k]; });
    saetze.push({ satz, brutto, netto, steuer: brutto - netto });
  }
  const sum = (f) => saetze.reduce((a, s) => a + s[f], 0);
  return { brutto: sum('brutto'), netto: sum('netto'), steuer: sum('steuer'), saetze, zeilenNetto };
}

export function ibanOk(iban) {
  const s = String(iban || '').replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  if (s.startsWith('DE') && s.length !== 22) return false;
  let r = 0;
  for (const c of s.slice(4) + s.slice(0, 4)) r = Number(String(r) + parseInt(c, 36)) % 97;
  return r === 1;
}
