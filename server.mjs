// Rezeptrechner Bäckerei Gath – eigener Server für die NAS.
// Liefert die App aus, speichert Rezepte und Benutzer in DATA_DIR/db.json
// und leitet die Foto-Erkennung an die Claude API weiter (wenn ein API-Schlüssel gesetzt ist).
import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { erstelleBuero } from "./buero.mjs";
import { preislistePdf } from "./pdf.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = process.env.DATA_DIR || path.join(here, "data");
const PUBLIC_DIR = path.join(here, "public");
const DB_FILE = path.join(DATA_DIR, "db.json");
const BACKUP_DIR = path.join(DATA_DIR, "backups");
const BACKUP_KEEP = Number(process.env.BACKUP_KEEP || 30);
const APP_PASSWORD = process.env.APP_PASSWORD || "";
const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
const API_KEY = (process.env.ANTHROPIC_API_KEY || "").trim();
const VERSION = JSON.parse(fs.readFileSync(path.join(here, "package.json"), "utf8")).version;
const COLLECTIONS = new Set(["recipes", "users", "pricelists"]);
const MAX_BODY = 30 * 1024 * 1024;
// Updates über Watchtower (siehe docker-compose.yml)
const UPDATE_IMAGE = process.env.UPDATE_IMAGE || "";               // z. B. ghcr.io/name/rezeptrechner
const WATCHTOWER_URL = process.env.WATCHTOWER_URL || "";           // z. B. http://rezeptrechner-updater:8080
const WATCHTOWER_TOKEN = process.env.WATCHTOWER_TOKEN || "";

/* ---------- storage ---------- */
let db = { recipes: {}, users: {}, pricelists: {} };

function loadDb() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  if (fs.existsSync(DB_FILE)) {
    db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    for (const c of COLLECTIONS) db[c] ||= {};
    console.log(`Daten geladen: ${Object.keys(db.recipes).length} Rezepte, ${Object.keys(db.users).length} Benutzer`);
    return;
  }
  const seedFile = path.join(here, "seed-recipes.json");
  const seed = fs.existsSync(seedFile) ? JSON.parse(fs.readFileSync(seedFile, "utf8")) : [];
  for (const r of seed) db.recipes[r.id] = r;
  writeDbSync();
  console.log(`Neue Datenbank mit ${seed.length} Start-Rezepten angelegt: ${DB_FILE}`);
}

function writeDbSync() {
  const tmp = DB_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 1));
  fs.renameSync(tmp, DB_FILE);
}

let writing = Promise.resolve();
function persist() {
  writing = writing.then(async () => {
    const tmp = DB_FILE + ".tmp";
    await fsp.writeFile(tmp, JSON.stringify(db, null, 1));
    await fsp.rename(tmp, DB_FILE);
    await dailyBackup();
  }).catch((e) => console.error("Speichern fehlgeschlagen:", e));
  return writing;
}

async function dailyBackup() {
  const day = new Date().toISOString().slice(0, 10);
  const file = path.join(BACKUP_DIR, `db-${day}.json`);
  if (fs.existsSync(file)) return;
  await fsp.copyFile(DB_FILE, file);
  const old = (await fsp.readdir(BACKUP_DIR)).filter((f) => /^db-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  for (const f of old.slice(0, Math.max(0, old.length - BACKUP_KEEP))) await fsp.unlink(path.join(BACKUP_DIR, f));
}

/* ---------- live updates (Server-Sent Events) ---------- */
const listeners = new Set();
function broadcast(col) {
  const msg = `event: change\ndata: ${JSON.stringify({ col })}\n\n`;
  for (const res of listeners) res.write(msg);
}
setInterval(() => { for (const res of listeners) res.write(": ping\n\n"); }, 25000).unref();

/* ---------- photo → recipe ---------- */
const anthropic = API_KEY ? new Anthropic({ apiKey: API_KEY }) : null;

async function recognize(prompt, images) {
  const content = [
    ...images.map((im) => ({ type: "image", source: { type: "base64", media_type: im.media_type, data: im.data } })),
    { type: "text", text: prompt },
  ];
  const response = await anthropic.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: "medium" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    messages: [{ role: "user", content }],
  });
  if (response.stop_reason === "refusal") throw Object.assign(new Error("Die Anfrage wurde abgelehnt."), { status: 422 });
  if (response.stop_reason === "max_tokens") throw Object.assign(new Error("Das Rezept war zu lang für eine Antwort."), { status: 422 });
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw Object.assign(new Error("Keine verwertbare Antwort erhalten."), { status: 422 });
  return JSON.parse(text.slice(start, end + 1));
}

function apiErrorInfo(e) {
  if (e instanceof Anthropic.AuthenticationError) return [502, "bad_key", "Der API-Schlüssel ist ungültig. Bitte in der NAS-Einstellung prüfen."];
  if (e instanceof Anthropic.PermissionDeniedError) return [502, "bad_key", "Der API-Schlüssel hat keine Berechtigung."];
  if (e instanceof Anthropic.RateLimitError) return [429, "rate_limited", "Gerade zu viele Anfragen. Bitte in ein paar Minuten nochmal."];
  if (e instanceof Anthropic.BadRequestError) return [502, "bad_request", "Anfrage abgelehnt: " + e.message];
  if (e instanceof Anthropic.APIConnectionError) return [502, "offline", "Die NAS erreicht den Claude-Dienst nicht (Internet?)."];
  if (e instanceof Anthropic.APIError) return [502, "api_error", `Fehler vom Claude-Dienst (${e.status ?? "?"}).`];
  if (e instanceof SyntaxError) return [422, "bad_json", "Die Antwort war kein gültiges Rezept."];
  return [e.status || 500, "error", e.message || "Unbekannter Fehler"];
}

/* ---------- updates ---------- */
const semver = (v) => String(v).split(".").map((n) => parseInt(n, 10) || 0);
const newer = (a, b) => { const x = semver(a), y = semver(b); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
let latestCache = { at: 0, version: null };

async function latestVersion(fresh) {
  if (!UPDATE_IMAGE.startsWith("ghcr.io/")) return null;
  // "Nach Updates suchen" fragt sofort nach, sonst höchstens alle 10 Minuten (1 Minute bei fresh)
  if (Date.now() - latestCache.at < (fresh ? 60 * 1000 : 10 * 60 * 1000)) return latestCache.version;
  const repo = UPDATE_IMAGE.slice("ghcr.io/".length).replace(/:.*$/, "");
  const tok = await (await fetch(`https://ghcr.io/token?scope=repository:${repo}:pull`, { signal: AbortSignal.timeout(8000) })).json();
  const res = await fetch(`https://ghcr.io/v2/${repo}/tags/list?n=1000`, { headers: { Authorization: `Bearer ${tok.token}` }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error("Registry " + res.status);
  const tags = ((await res.json()).tags || []).filter((t) => /^\d+\.\d+\.\d+$/.test(t));
  const best = tags.reduce((m, t) => (!m || newer(t, m) ? t : m), null);
  latestCache = { at: Date.now(), version: best };
  return best;
}

async function triggerUpdate() {
  const url = `${WATCHTOWER_URL.replace(/\/$/, "")}/v1/update?image=${encodeURIComponent(UPDATE_IMAGE.replace(/:.*$/, ""))}`;
  // Watchtower ersetzt diesen Container; die Antwort kommt daher evtl. nie an.
  const headers = { Authorization: `Bearer ${WATCHTOWER_TOKEN}` };
  fetch(url, { method: "POST", headers })
    .then((r) => { if (r.status === 405) return fetch(url, { headers }); return r; })
    .then((r) => { if (r && !r.ok) console.error("Watchtower antwortet mit", r.status); })
    .catch(() => {});
}

/* ---------- http helpers ---------- */
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".css": "text/css; charset=utf-8" };

function send(res, status, body, headers = {}) {
  const isObj = typeof body === "object" && !Buffer.isBuffer(body);
  res.writeHead(status, { "Content-Type": isObj ? "application/json; charset=utf-8" : "text/plain; charset=utf-8", "Cache-Control": "no-store", ...headers });
  res.end(isObj ? JSON.stringify(body) : body);
}

function readBody(req) {
  return new Promise((ok, no) => {
    const chunks = []; let size = 0;
    req.on("data", (c) => { size += c.length; if (size > MAX_BODY) { no(Object.assign(new Error("Zu groß"), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { ok(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch (e) { no(Object.assign(new Error("Ungültige Daten"), { status: 400 })); } });
    req.on("error", no);
  });
}

function checkAuth(req) {
  if (!APP_PASSWORD) return true;
  const h = req.headers.authorization || "";
  if (!h.startsWith("Basic ")) return false;
  const pass = Buffer.from(h.slice(6), "base64").toString("utf8").split(":").slice(1).join(":");
  const a = Buffer.from(pass), b = Buffer.from(APP_PASSWORD);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const validId = (id) => typeof id === "string" && /^[\w.-]{1,120}$/.test(id);

const preislisteOk = (l) => typeof l.name === "string" && /^\d{4}-\d\d-\d\d$/.test(l.stand) && Array.isArray(l.gruppen) &&
  l.gruppen.every((g) => g && typeof g.name === "string" && Array.isArray(g.artikel) && g.artikel.every((a) => a && typeof a.name === "string" && Number.isInteger(a.preis)));

async function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath);
  if (rel === "/") rel = "/index.html";
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, "Verboten");
  try {
    const data = await fsp.readFile(file);
    const ext = path.extname(file);
    res.writeHead(200, { "Content-Type": TYPES[ext] || "application/octet-stream", "Cache-Control": ext === ".html" || ext === ".js" ? "no-cache" : "max-age=86400" });
    res.end(data);
  } catch {
    send(res, 404, "Nicht gefunden");
  }
}

/* ---------- routes ---------- */
async function handle(req, res) {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;

  if (p === "/healthz") return send(res, 200, "ok");
  if (!checkAuth(req)) return send(res, 401, "Anmeldung erforderlich", { "WWW-Authenticate": 'Basic realm="Rezeptrechner", charset="UTF-8"' });
  if (!p.startsWith("/api/")) return serveStatic(req, res, p);

  if (p === "/api/info" && req.method === "GET") return send(res, 200, { version: VERSION, photo: !!anthropic, model: anthropic ? MODEL : null, updates: !!(UPDATE_IMAGE && WATCHTOWER_URL) });

  if (p === "/api/update" && req.method === "GET") {
    if (!UPDATE_IMAGE) return send(res, 200, { current: VERSION, latest: null, available: false, canUpdate: false });
    try {
      const latest = await latestVersion(url.searchParams.get("fresh") === "1");
      return send(res, 200, { current: VERSION, latest, available: !!latest && newer(latest, VERSION), canUpdate: !!WATCHTOWER_URL });
    } catch (e) {
      return send(res, 200, { current: VERSION, latest: null, available: false, canUpdate: !!WATCHTOWER_URL, error: "Update-Server nicht erreichbar" });
    }
  }
  if (p === "/api/update" && req.method === "POST") {
    if (!WATCHTOWER_URL || !UPDATE_IMAGE) return send(res, 400, { message: "Automatische Updates sind nicht eingerichtet." });
    await writing;                                     // alle Daten sicher gespeichert
    await triggerUpdate();
    console.log("Update angestoßen.");
    return send(res, 202, { message: "Update gestartet" });
  }

  if (p === "/api/events" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    res.write("retry: 3000\n\n");
    listeners.add(res);
    req.on("close", () => listeners.delete(res));
    return;
  }

  if (p === "/api/backup" && req.method === "GET") {
    const day = new Date().toISOString().slice(0, 10);
    return send(res, 200, { app: "rezeptrechner", version: VERSION, exported: new Date().toISOString(),
      recipes: Object.values(db.recipes), users: Object.values(db.users), pricelists: Object.values(db.pricelists) },
      { "Content-Disposition": `attachment; filename="rezeptrechner-sicherung-${day}.json"` });
  }

  if (p === "/api/restore" && req.method === "POST") {
    const body = await readBody(req);
    const recipes = Array.isArray(body) ? body : body.recipes;
    if (!Array.isArray(recipes)) return send(res, 400, { message: "Keine Rezepte in der Datei gefunden." });
    db.recipes = {};
    for (const r of recipes) if (r && validId(r.id)) db.recipes[r.id] = r;
    if (Array.isArray(body.users)) { db.users = {}; for (const u of body.users) if (u && validId(u.id)) db.users[u.id] = u; }
    if (Array.isArray(body.pricelists)) { db.pricelists = {}; for (const l of body.pricelists) if (l && validId(l.id)) db.pricelists[l.id] = l; }
    await persist(); for (const c of COLLECTIONS) broadcast(c);
    return send(res, 200, { recipes: Object.keys(db.recipes).length, users: Object.keys(db.users).length });
  }

  if (p === "/api/recognize" && req.method === "POST") {
    if (!anthropic) return send(res, 503, { code: "no_key", message: "Foto-Erkennung ist auf der NAS nicht eingerichtet (kein API-Schlüssel)." });
    const { prompt, images } = await readBody(req);
    if (typeof prompt !== "string" || !prompt || prompt.length > 20000 || !Array.isArray(images) || !images.length || images.length > 4)
      return send(res, 400, { message: "Ungültige Anfrage" });
    const okTypes = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    if (!images.every((im) => okTypes.includes(im?.media_type) && typeof im.data === "string"))
      return send(res, 400, { message: "Ungültiges Bildformat" });
    try {
      return send(res, 200, await recognize(prompt, images));
    } catch (e) {
      const [status, code, message] = apiErrorInfo(e);
      console.error("Foto-Erkennung:", code, e.message);
      return send(res, status, { code, message });
    }
  }

  if (p.startsWith("/api/buero/")) return buero(req, res, url, { send, readBody });

  const pl = p.match(/^\/api\/pricelists\/([^/]+)\/pdf$/);
  if (pl && req.method === "GET") {
    const l = db.pricelists[decodeURIComponent(pl[1])];
    if (!l) return send(res, 404, { message: "Preisliste nicht gefunden" });
    const name = `Preisliste ${l.name} ${l.stand}.pdf`.replace(/[^\wäöüÄÖÜß .-]/g, "");
    return send(res, 200, await preislistePdf(l), { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(name)}` });
  }

  const m = p.match(/^\/api\/(recipes|users|pricelists)(?:\/([^/]+))?$/);
  if (m) {
    const col = m[1], id = m[2] && decodeURIComponent(m[2]);
    if (!id && req.method === "GET") return send(res, 200, Object.values(db[col]));
    if (id && !validId(id)) return send(res, 400, { message: "Ungültige ID" });
    if (id && req.method === "PUT") {
      const doc = await readBody(req);
      if (!doc || typeof doc !== "object" || Array.isArray(doc)) return send(res, 400, { message: "Ungültige Daten" });
      if (col === "pricelists" && !preislisteOk(doc)) return send(res, 400, { message: "Ungültige Preisliste" });
      db[col][id] = { ...doc, id };
      await persist(); broadcast(col);
      return send(res, 200, db[col][id]);
    }
    if (id && req.method === "DELETE") {
      delete db[col][id];
      await persist(); broadcast(col);
      return send(res, 200, { ok: true });
    }
  }
  send(res, 404, { message: "Unbekannte Adresse" });
}

loadDb();
const buero = erstelleBuero({ dataDir: DATA_DIR, backupKeep: BACKUP_KEEP, broadcast });
http.createServer((req, res) => {
  handle(req, res).catch((e) => { if (!e.status || e.status >= 500) console.error(e); if (!res.headersSent) send(res, e.status || 500, { code: e.code, message: e.status ? e.message : "Fehler auf der NAS. Details stehen im Protokoll." }); });
}).listen(PORT, () => {
  console.log(`Rezeptrechner ${VERSION} läuft auf Port ${PORT}. Daten: ${DATA_DIR}`);
  console.log(anthropic ? `Foto-Erkennung aktiv (Modell ${MODEL}).` : "Foto-Erkennung aus: kein ANTHROPIC_API_KEY gesetzt.");
  if (APP_PASSWORD) console.log("Zugriff mit Passwort geschützt.");
});
