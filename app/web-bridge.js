/* Nerot Study Bible - phone/tablet/web bridge.
 * Provides the same `window.lamp` API the desktop app gets from Electron, using
 * fetch() for the built-in library, IndexedDB for imported translations and
 * localStorage for notes/highlights/settings. */
(function () {
  if (window.lamp) return; // running inside the desktop app
  const NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  const USER_KEY = 'nerot-user';
  const td = new TextDecoder();

  // ---------- IndexedDB (imported modules) ----------
  let dbp = null;
  function db() {
    if (!dbp) dbp = new Promise((res, rej) => {
      const r = indexedDB.open('nerot', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('modules');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function idb(mode, fn) {
    const d = await db();
    return new Promise((res, rej) => {
      const tx = d.transaction('modules', mode); const st = tx.objectStore('modules');
      const req = fn(st);
      tx.oncomplete = () => res(req && req.result);
      tx.onerror = () => rej(tx.error);
    });
  }
  const idbGet = (k) => idb('readonly', (s) => s.get(k));
  const idbPut = (k, v) => idb('readwrite', (s) => s.put(v, k));
  const idbDel = (k) => idb('readwrite', (s) => s.delete(k));
  const idbAll = () => idb('readonly', (s) => s.getAll());

  // ---------- built-in library ----------
  async function fetchBytes(url) {
    const r = await fetch(url);
    if (!r.ok) { const e = new Error(`Could not load ${url} (${r.status})`); e.status = r.status; throw e; }
    return new Uint8Array(await r.arrayBuffer());
  }
  /** Fetch a .json.gz file and return its text (handles servers that already un-gzipped it). */
  async function fetchGzText(url) {
    const b = await fetchBytes(url);
    if (b[0] === 0x1f && b[1] === 0x8b) return td.decode(window.fflate.gunzipSync(b));
    return td.decode(b);
  }
  let indexP = null;
  const libraryIndex = () => (indexP = indexP || fetch('data/index.json').then((r) => r.json()));

  // ---------- menu commands (from the "More" sheet) ----------
  let menuFn = null;

  // ---------- files ----------
  function pickFile(accept) {
    return new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file'; if (accept) inp.accept = accept;
      inp.style.display = 'none';
      inp.onchange = () => { const f = inp.files[0]; inp.remove(); resolve(f || null); };
      inp.addEventListener('cancel', () => { inp.remove(); resolve(null); });
      document.body.appendChild(inp);
      inp.click();
    });
  }
  async function shareOrDownload(name, content) {
    const P = NATIVE && window.Capacitor.Plugins;
    if (P && P.Filesystem && P.Share) {
      const w = await P.Filesystem.writeFile({ path: name, data: content, directory: 'CACHE', encoding: 'utf8' });
      await P.Share.share({ title: name, url: w.uri, dialogTitle: 'Save or send ' + name });
      return name;
    }
    const type = name.endsWith('.html') ? 'text/html' : name.endsWith('.json') ? 'application/json' : 'text/plain';
    const file = new File([content], name, { type });
    if (navigator.canShare && navigator.canShare({ files: [file] }) && /iPhone|iPad|Android/.test(navigator.userAgent)) {
      try { await navigator.share({ files: [file], title: name }); return name; } catch (e) { if (e.name === 'AbortError') return null; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return name;
  }

  window.lamp = {
    mobile: true,
    native: NATIVE,
    async listModules() {
      const idx = await libraryIndex();
      const bibles = idx.bibles.map((m) => ({ ...m, builtin: true }));
      const commentaries = idx.commentaries.map((m) => ({ ...m, builtin: true }));
      try {
        for (const rec of await idbAll()) (rec.kind === 'bibles' ? bibles : commentaries).push({ ...rec.meta, builtin: false });
      } catch (e) { /* storage unavailable */ }
      return { bibles, commentaries, version: idx.version, userDir: NATIVE ? 'this device' : 'this browser' };
    },
    async loadModule(kind, id) {
      const safe = String(id).replace(/[^A-Za-z0-9_-]/g, '');
      try { const rec = await idbGet(kind + '/' + safe); if (rec) return rec.json; } catch (e) { /* fall through */ }
      return fetchGzText(`data/${kind}/${safe}.json.gz`);
    },
    async loadCommentaryBook(id, book) {
      const safe = String(id).replace(/[^A-Za-z0-9_-]/g, '');
      try { return await fetchGzText(`data/commentaries/${safe}/${parseInt(book, 10)}.json.gz`); } catch (e) { if (e.status === 404) return null; throw e; }
    },
    loadResource(name) {
      if (!['strongs', 'crossrefs', 'dictionary', 'devotional'].includes(name)) throw new Error('bad resource');
      return fetchGzText(`data/${name}.json.gz`);
    },
    sqlWasm: () => fetchBytes('vendor/sql-wasm.wasm'),
    async loadUser() {
      for (const k of [USER_KEY, USER_KEY + '.bak']) {
        try { const s = localStorage.getItem(k); if (s) return JSON.parse(s); } catch (e) { /* try next */ }
      }
      return null;
    },
    async saveUser(json) {
      const old = localStorage.getItem(USER_KEY);
      if (old) try { localStorage.setItem(USER_KEY + '.bak', old); } catch (e) { /* full */ }
      localStorage.setItem(USER_KEY, json);
      return true;
    },
    saveUserSync(json) { try { localStorage.setItem(USER_KEY, json); return true; } catch (e) { return false; } },
    async pickImport() {
      const f = await pickFile();
      if (!f) return null;
      if (f.size > 300 * 1024 * 1024) throw new Error('File is too large (over 300 MB).');
      return { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) };
    },
    async saveModule(kind, json) {
      if (!['bibles', 'commentaries'].includes(kind)) throw new Error('bad kind');
      const obj = JSON.parse(json);
      const id = String(obj.id).replace(/[^A-Za-z0-9_-]/g, '');
      if (!id) throw new Error('Missing module id');
      const meta = { ...obj };
      delete meta.books;
      meta.bookList = Object.keys(obj.books).map(Number).sort((a, b) => a - b);
      if (kind === 'bibles') meta.vc = Object.fromEntries(Object.entries(obj.books).map(([b, chs]) => [b, chs.map((c) => c.length)]));
      await idbPut(kind + '/' + id, { kind, meta, json });
      return id;
    },
    async deleteModule(kind, id) { await idbDel(kind + '/' + String(id).replace(/[^A-Za-z0-9_-]/g, '')); return true; },
    saveFile: (name, content) => shareOrDownload(name, content),
    async openTextFile() { const f = await pickFile('.json,application/json'); return f ? f.text() : null; },
    async print() { window.print(); return true; },
    openExternal(url) { if (/^https?:\/\//.test(url)) window.open(url, '_blank', 'noopener'); },
    setTheme(t) {
      const m = document.querySelector('meta[name=theme-color]');
      if (m) m.content = t === 'dark' ? '#16130f' : '#3b2a17';
    },
    onMenu(fn) { menuFn = fn; },
    menu(cmd) { if (menuFn) menuFn(cmd); },
  };

  // keep data from being cleared by the browser when space runs low
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  // offline support for the web version
  if (!NATIVE && 'serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
