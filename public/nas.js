// Verbindet die Rezeptrechner-Oberfläche mit dem eigenen NAS-Server.
// Stellt dieselbe Schnittstelle bereit, die die App auf claude.ai nutzt (window.claude.use('db' | 'sample')),
// damit die App-Datei selbst fast unverändert bleibt und künftige Versionen einfach eingespielt werden können.
(function () {
  'use strict';

  /* ---- SHA-256 ohne crypto.subtle (fehlt bei http:// im Heimnetz) ---- */
  function sha256Hex(str) {
    const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    const bytes = new TextEncoder().encode(str);
    const len = bytes.length, bitLen = len * 8;
    const total = ((len + 9 + 63) >> 6) << 6;
    const m = new Uint8Array(total); m.set(bytes); m[len] = 0x80;
    const dv = new DataView(m.buffer);
    dv.setUint32(total - 8, Math.floor(bitLen / 0x100000000)); dv.setUint32(total - 4, bitLen >>> 0);
    const H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    const w = new Uint32Array(64), r = (x, n) => (x >>> n) | (x << (32 - n));
    for (let o = 0; o < total; o += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
      for (let i = 16; i < 64; i++) {
        const s0 = r(w[i-15], 7) ^ r(w[i-15], 18) ^ (w[i-15] >>> 3), s1 = r(w[i-2], 17) ^ r(w[i-2], 19) ^ (w[i-2] >>> 10);
        w[i] = (w[i-16] + s0 + w[i-7] + s1) >>> 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
        const t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    return H.map((x) => x.toString(16).padStart(8, '0')).join('');
  }
  window.nasSha256Hex = sha256Hex;

  /* ---- Server-Zugriff ---- */
  async function api(method, url, body) {
    const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
    let data = null; try { data = await res.json(); } catch (e) {}
    if (!res.ok) throw Object.assign(new Error((data && data.message) || ('Serverfehler ' + res.status)), { code: data && data.code, status: res.status });
    return data;
  }

  /* ---- Offline-Speicher auf dem Gerät ---- */
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  };
  const cache = {};                                   // letzte bekannte Serverdaten je Sammlung
  const loadCache = (c) => cache[c] || (cache[c] = LS.get('nas.cache.' + c, null));
  let queue = LS.get('nas.queue', []);                // Änderungen, die noch nicht auf der NAS sind
  let online = true;
  window.nasPending = () => queue.length;

  function merged(col) {                              // Serverstand + noch nicht übertragene Änderungen
    const map = new Map((loadCache(col) || []).map((o) => [o.id, o]));
    for (const op of queue) if (op.col === col) { if (op.del) map.delete(op.id); else map.set(op.id, { ...op.data, id: op.id }); }
    return [...map.values()];
  }
  function makeSnap(list, fromCache) {
    return { docs: list.map((o) => ({ id: o.id, data: () => { const c = { ...o }; delete c.id; return c; } })), metadata: { fromCache } };
  }

  /* ---- Abonnenten und Live-Aktualisierung ---- */
  const subs = {};                                    // col -> Set of {emit, load}
  const forEachSub = (fn, col) => Object.entries(subs).forEach(([c, s]) => { if (!col || c === col) s.forEach(fn); });
  const emitAll = (col) => forEachSub((s) => s.emit(), col);
  const reloadAll = () => forEachSub((s) => s.load());

  let es = null;
  function ensureEvents() {
    if (es || typeof EventSource === 'undefined') return;
    es = new EventSource('api/events');
    es.addEventListener('change', (ev) => { try { const { col } = JSON.parse(ev.data); window.dispatchEvent(new CustomEvent('nas-change', { detail: col })); forEachSub((s) => s.load(), col); } catch (e) {} });
    es.addEventListener('open', () => { online = true; flush().then(reloadAll); });
    es.addEventListener('error', () => { if (online) { online = false; emitAll(); } });
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) flush().then(reloadAll); });
  window.addEventListener('online', () => flush().then(reloadAll));
  setInterval(() => { if (queue.length) flush().then(() => { if (!queue.length) reloadAll(); }); }, 20000);

  let flushing = null;
  function flush() {
    if (flushing) return flushing;
    flushing = (async () => {
      while (queue.length) {
        const op = queue[0];
        const url = 'api/' + op.col + '/' + encodeURIComponent(op.id);
        try {
          if (op.del) await api('DELETE', url); else await api('PUT', url, op.data);
        } catch (e) {
          // Nur verwerfen, wenn die App selbst die Änderung ablehnt (400/404). Alles andere, z. B. 403 außerhalb
          // des Heimnetzes oder kein Netz, heißt: NAS gerade nicht erreichbar, später nochmal versuchen.
          if (e.status === 400 || e.status === 404) { console.warn('Änderung verworfen', op, e); }
          else { online = false; break; }            // NAS nicht erreichbar: später nochmal
        }
        queue.shift(); LS.set('nas.queue', queue);
      }
    })().finally(() => { flushing = null; });
    return flushing;
  }

  async function write(col, id, data, del) {
    queue = queue.filter((op) => !(op.col === col && op.id === id));
    queue.push(del ? { col, id, del: true } : { col, id, data });
    LS.set('nas.queue', queue);
    emitAll(col);
    await flush();                                    // klappt es nicht, bleibt die Änderung gespeichert und wird später übertragen
    emitAll(col);
  }

  const db = {
    collection(name) {
      return {
        onSnapshot(next, onErr) {
          let alive = true;
          const sub = {
            emit: () => { if (alive && loadCache(name)) next(makeSnap(merged(name), !online || queue.length > 0)); },
            load: async () => {
              try {
                const list = await api('GET', 'api/' + name);
                online = true; cache[name] = list; LS.set('nas.cache.' + name, list);
              } catch (e) {
                online = false;
                if (!loadCache(name) && alive && onErr) { onErr(e); return; }
              }
              sub.emit();
            },
          };
          (subs[name] || (subs[name] = new Set())).add(sub);
          sub.emit();                                 // sofort mit gespeicherten Daten starten
          ensureEvents(); flush().then(sub.load);
          return () => { alive = false; subs[name].delete(sub); };
        },
      };
    },
    doc(p) {
      const [col, id] = p.split('/');
      return { set: (data) => write(col, id, JSON.parse(JSON.stringify(data)), false), delete: () => write(col, id, null, true) };
    },
  };

  /* ---- Foto-Erkennung über die NAS ---- */
  const toB64 = (blob) => new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.onerror = no; fr.readAsDataURL(blob); });
  const sample = {
    limits: async () => ({ images: true }),
    async json(prompt, opts) {
      opts = opts || {};
      const images = await Promise.all((opts.images || []).map(async (b) => ({ media_type: b.type && /^image\/(jpeg|png|webp|gif)$/.test(b.type) ? b.type : 'image/jpeg', data: await toB64(b) })));
      const res = await fetch('api/recognize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, images }), signal: opts.signal });
      let data = null; try { data = await res.json(); } catch (e) {}
      if (!res.ok) throw Object.assign(new Error((data && data.message) || 'Fehler ' + res.status), { code: data && data.code });
      return data;
    },
  };

  let infoP = null;
  const info = () => infoP || (infoP = api('GET', 'api/info').catch(() => null));
  window.nasInfo = info;

  /* ---- Updates: Hinweis oben in der App und im Dialog „Daten & Sicherung“ ---- */
  const escH = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const isChef = () => !document.body.classList.contains('ro');
  let lastUpd = null;
  async function checkUpdate(fresh) {
    try { lastUpd = await api('GET', 'api/update' + (fresh ? '?fresh=1' : '')); } catch (e) { lastUpd = null; }
    renderBanner(); return lastUpd;
  }
  function renderBanner() {
    const side = document.querySelector('.side'); if (!side) return;
    let el = document.getElementById('nasBanner');
    const u = lastUpd;
    if (!u || !u.available) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement('div'); el.id = 'nasBanner'; el.className = 'updbanner';
      const anchor = side.querySelector('.brand') || side.querySelector('.big');
      if (anchor) anchor.after(el); else side.prepend(el);
    }
    if (el.dataset.busy) return;
    el.innerHTML = '<div><b>Neue Version ' + escH(u.latest) + '</b><small>Du hast ' + escH(u.current) + '</small></div>' +
      (u.canUpdate && isChef() ? '<button type="button" class="nasUpdBtn">Jetzt aktualisieren</button>' : '<small>Update durch den Chef</small>');
  }
  async function fillUpdate(el) {
    el.dataset.done = '1';
    const u = await checkUpdate(false);
    if (!u) { el.textContent = 'NAS nicht erreichbar.'; return; }
    if (u.available) {
      el.innerHTML = 'NAS-Version ' + escH(u.current) + ' · <b>Update auf ' + escH(u.latest) + ' verfügbar</b>' +
        (u.canUpdate && isChef() ? '<br><button type="button" class="btn pri nasUpdBtn" style="margin-top:10px;width:100%">Jetzt aktualisieren</button>' : '');
    } else {
      el.innerHTML = 'NAS-Version ' + escH(u.current) + (u.latest ? ' · aktuell' : '') + (u.error ? ' · ' + escH(u.error) : '') +
        '<br><button type="button" class="btn" id="nasUpdCheck" style="margin-top:10px;width:100%">Nach Updates suchen</button>';
    }
  }
  new MutationObserver(() => {
    const el = document.getElementById('nasUpd'); if (el && !el.dataset.done) fillUpdate(el);
    if (lastUpd && lastUpd.available && !document.getElementById('nasBanner')) renderBanner();
  }).observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(() => checkUpdate(false), 1500);
  setInterval(() => checkUpdate(false), 30 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(false); });
  document.addEventListener('click', async (e) => {
    const c = e.target.closest && e.target.closest('#nasUpdCheck');
    if (c) { c.disabled = true; c.textContent = 'Suche …'; const box = document.getElementById('nasUpd'); await checkUpdate(true); if (box) fillUpdate(box); return; }
    const b = e.target.closest && e.target.closest('.nasUpdBtn'); if (!b) return;
    const banner = document.getElementById('nasBanner'); if (banner) banner.dataset.busy = '1';
    const btns = [...document.querySelectorAll('.nasUpdBtn')];
    const say = (t) => btns.forEach((x) => { x.disabled = true; x.textContent = t; });
    say('Update läuft … bitte warten');
    let before = null; try { before = (await api('GET', 'api/info')).version; await api('POST', 'api/update'); } catch (err) {}
    const t0 = Date.now();
    const poll = async () => {
      try { const i = await api('GET', 'api/info'); if (i.version !== before) { say('Fertig – App wird neu geladen'); setTimeout(() => location.reload(), 800); return; } } catch (err) {}
      if (Date.now() - t0 > 5 * 60 * 1000) { say('Dauert ungewöhnlich lange – später neu laden'); return; }
      setTimeout(poll, 3000);
    };
    setTimeout(poll, 5000);
  });

  /* ---- App-Dateien für den Offline-Start (nur über https möglich) ---- */
  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }

  window.claude = {
    async use(name) {
      if (name === 'db') { const i = await info(); return i || loadCache('recipes') ? db : null; }
      if (name === 'sample') { const i = await info(); return i && i.photo ? sample : null; }
      return null;
    },
  };
})();
