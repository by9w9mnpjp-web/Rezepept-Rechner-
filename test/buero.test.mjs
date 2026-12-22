// node --test : prüft Rechnen, Nummern, Sperre und Storno mit erfundenen Daten
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { rechne, ibanOk, posBrutto } from "../public/rechnen.js";

test("Summen gehen auf den Cent genau auf", () => {
  for (let i = 0; i < 3000; i++) {
    const pos = Array.from({ length: 1 + (i % 9) }, () => ({ menge: 1 + Math.floor(Math.random() * 40), preis: Math.floor(Math.random() * 3500), mwst: Math.random() < 0.8 ? 7 : 19 }));
    const s = rechne(pos);
    assert.equal(s.brutto, pos.reduce((a, p) => a + posBrutto(p), 0));
    assert.equal(s.netto + s.steuer, s.brutto);
    assert.equal(s.zeilenNetto.reduce((a, b) => a + b, 0), s.netto);
    for (const t of s.saetze) assert.ok(Math.abs(t.steuer - t.netto * t.satz / 100) <= 1);
    const storno = rechne(pos.map((p) => ({ ...p, menge: -p.menge })));
    assert.equal(storno.brutto + s.brutto, 0); assert.equal(storno.netto + s.netto, 0);
  }
});
test("IBAN", () => { assert.ok(ibanOk("DE89 3704 0044 0532 0130 00")); assert.ok(!ibanOk("DE88 3704 0044 0532 0130 00")); });

test("Rechnungen über den Server", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rr-")), port = 18000 + Math.floor(Math.random() * 1000), base = `http://127.0.0.1:${port}/api/`;
  let proc;
  const start = async () => {
    proc = spawn(process.execPath, ["server.mjs"], { cwd: path.join(import.meta.dirname, ".."), env: { ...process.env, PORT: port, DATA_DIR: dir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
    for (let i = 0; i < 100; i++) { try { await fetch(`http://127.0.0.1:${port}/healthz`); return; } catch { await new Promise((r) => setTimeout(r, 50)); } }
  };
  const stop = () => new Promise((r) => { proc.on("exit", r); proc.kill(); });
  await start(); t.after(stop);
  let token = "";
  const api = async (m, u, b) => { const r = await fetch(base + u, { method: m, headers: { "x-buero-token": token }, body: b && JSON.stringify(b) }); const ct = r.headers.get("content-type"); return { status: r.status, body: ct.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) }; };

  assert.equal((await api("GET", "buero/daten")).status, 401);
  token = (await api("POST", "buero/einrichten", { pin: "4711" })).body.token;
  assert.equal((await api("POST", "buero/einrichten", { pin: "0000" })).status, 409);
  const heute = (await api("GET", "buero/daten")).body.heute, mmjj = heute.slice(5, 7) + heute.slice(2, 4);
  const entwurf = (id, x = {}) => ({ entwurfId: id, kunde: { name: "Muster & Söhne <GmbH>", strasse: "Weg 1", plz: "12345", ort: "Musterstadt" }, positionen: [{ name: "Brot", menge: 3, einheit: "Stück", preis: 380, mwst: 7 }], eRechnung: true, ...x });
  assert.equal((await api("POST", "buero/rechnungen", entwurf("a"))).body.code, "betrieb");
  assert.equal((await api("PUT", "buero/betrieb", { iban: "DE00" })).status, 400);
  assert.equal((await api("PUT", "buero/betrieb", { strasse: "Testweg 2", plz: "11111", ort: "Teststadt", steuernummer: "11/111/1111/1", iban: "DE89370400440532013000", startNummer: 3 })).status, 200);

  const viele = await Promise.all(["a", "b", "c", "a"].map((id) => api("POST", "buero/rechnungen", entwurf(id))));
  assert.deepEqual([...new Set(viele.map((v) => v.body.nummer))].sort(), ["03", "04", "05"].map((n) => n + mmjj));
  const nr = "03" + mmjj, pdf = path.join(dir, "rechnungen", heute.slice(0, 4), nr + ".pdf");
  assert.equal(fs.statSync(pdf).mode & 0o222, 0);
  assert.equal((await api("DELETE", "buero/rechnungen/" + nr)).status, 404);
  assert.equal((await api("POST", "buero/rechnungen", entwurf("d", { datum: "2020-01-01" }))).status, 400);
  assert.equal((await api("POST", "buero/rechnungen", entwurf("d", { kunde: { name: "X" } }))).status, 400);
  assert.ok((await api("PUT", `buero/rechnungen/${nr}/bezahlt`, { bezahlt: true })).body.bezahlt);
  const st = (await api("POST", `buero/rechnungen/${nr}/stornieren`)).body;
  assert.equal(st.nummer, "06" + mmjj); assert.equal(st.brutto, -1140);
  assert.equal((await api("POST", `buero/rechnungen/${nr}/stornieren`)).body.nummer, st.nummer);
  const { url } = (await api("POST", `buero/rechnungen/${nr}/link`)).body;
  assert.equal((await fetch(base.replace("api/", "") + url)).status, 200);

  await stop(); await start();                          // nach dem Neustart ist alles noch da
  const d = (await api("GET", "buero/daten")).body;
  assert.equal(d.rechnungen.length, 4); assert.equal(d.naechste, "07" + mmjj); assert.equal(d.rechnungen.find((r) => r.nummer === nr).storniertDurch, st.nummer);
  fs.chmodSync(pdf, 0o644); fs.appendFileSync(pdf, " ");
  assert.equal((await api("GET", `buero/rechnungen/${nr}/pdf`)).status, 500);

  assert.equal((await api("PUT", "pricelists/x", { name: "Test", stand: "2026-01-01", gruppen: [{ name: "Brot", artikel: [{ name: "A", preis: 1.5 }] }] })).status, 400);
  assert.equal((await api("PUT", "pricelists/x", { name: "Test", stand: "2026-01-01", gruppen: [{ name: "Brot", artikel: [{ name: "A", preis: 150, einheit: "Stück" }] }] })).status, 200);
  assert.equal((await api("GET", "pricelists/x/pdf")).body.subarray(0, 5).toString(), "%PDF-");
  const codes = []; for (let i = 0; i < 7; i++) codes.push((await api("POST", "buero/anmelden", { pin: "9999" })).status);
  assert.deepEqual(codes, [403, 403, 403, 403, 403, 403, 429]);
});
