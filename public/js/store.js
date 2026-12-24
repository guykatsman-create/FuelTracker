// Where cars and entries live. Three back ends with the same shape:
// claude.ai's per-page database, this site's own /api/data (Netlify),
// or this browser's localStorage when there is neither.

export function openStore({ onData, onState }) {
  return window.claude?.use ? remote({ onData, onState }) : hosted({ onData, onState });
}

const KEY = 'fueltracker';
const rows = o => Object.entries(o).map(([id, v]) => ({ ...v, id }));

function hosted({ onData, onState }) {
  let back = null;      // set to the local back end when the site has no server part
  let live = false;     // signed in and loaded
  let seq = 0, shown = 0, last = '';

  async function call(path, method = 'GET', body) {
    let r;
    try {
      r = await fetch(path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
    } catch { throw { code: 'offline' }; }
    const out = await r.json().catch(() => null);
    if (r.ok && out) return out;
    throw { code: out?.error || (r.status === 429 ? 'rate_limited' : r.status === 404 ? 'none' : 'failed') };
  }
  // Answers can overtake each other: never show one that was asked for before the one on screen.
  function show(data, n) {
    if (n < shown) return;
    shown = n;
    const text = JSON.stringify(data);
    if (live && text === last) return;
    last = text; live = true;
    onState('ok', { photos: data.photos });
    onData(rows(data.cars), rows(data.entries));
  }
  async function change(body) {
    const n = ++seq;
    try { show(await call('/api/data', 'PUT', body), n); } catch (e) { if (e.code === 'login') { live = false; onState('login'); } throw e; }
  }
  /** Entries typed before this site had a server part move over once. */
  async function moveLocal() {
    let old = null;
    try { old = JSON.parse(localStorage.getItem(KEY)); } catch { /* nothing readable to move */ }
    if (!old || !Object.keys(old.cars || {}).length) return;
    await change({ merge: old });
    localStorage.setItem(KEY + '-moved', JSON.stringify(old));
    localStorage.removeItem(KEY);
  }
  async function load() {
    const n = ++seq;
    try {
      const data = await call('/api/data');
      show(data, n);
      await moveLocal().catch(() => { /* still in this browser: tried again at the next load */ });
    } catch (e) {
      if (e.code === 'none' || e.code === 'setup') back = local({ onData, onState }, e.code);
      else if (e.code === 'login') { live = false; onState('login'); }
      else onState(live ? 'slow' : 'failed');
    }
  }
  load();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !back) load(); });
  return {
    put: (coll, id, doc) => (back ? back.put(coll, id, doc) : change({ coll, id, doc })),
    del: (coll, id) => (back ? back.del(coll, id) : change({ coll, id, doc: null })),
    async login(password) { await call('/api/login', 'POST', { password }); await load(); },
    async logout() { await call('/api/login', 'DELETE'); live = false; onState('login'); },
    signedIn: () => live && !back,
  };
}

function local({ onData, onState }, why) {
  let data = { cars: {}, entries: {} };
  const emit = () => onData(rows(data.cars), rows(data.entries));
  const load = () => { try { data = JSON.parse(localStorage.getItem(KEY)) || data; } catch { /* unreadable: start empty */ } };
  const save = () => { localStorage.setItem(KEY, JSON.stringify(data)); emit(); };
  load();
  addEventListener('storage', e => { if (e.key === KEY) { load(); emit(); } });
  queueMicrotask(() => { onState(why === 'setup' ? 'setup' : 'local'); emit(); });
  return {
    async put(coll, id, doc) { load(); data[coll][id] = doc; save(); },
    async del(coll, id) { load(); delete data[coll][id]; save(); },
  };
}

function remote({ onData, onState }) {
  let cars = null, entries = null, db = null;
  const slow = setTimeout(() => onState('slow'), 10000);
  const fail = () => { clearTimeout(slow); onState('failed'); };
  const ready = claude.use('db').then(d => {
    if (!d) return fail();
    db = d;
    const fresh = {};
    const listen = (coll, set) => db.collection(coll).onSnapshot(snap => {
      set(snap.docs.map(s => ({ ...s.data(), id: s.id })));
      if (!snap.metadata.fromCache) fresh[coll] = true;
      if (fresh.cars && fresh.entries) { clearTimeout(slow); onState('ok'); }
      // An empty copy from the cache does not mean that nothing is stored.
      if (cars && entries && (cars.length || fresh.cars)) onData(cars, entries);
    }, fail);
    listen('cars', v => { cars = v; });
    listen('entries', v => { entries = v; });
  }, fail);
  const col = async c => { await ready; if (!db) throw { code: 'unavailable' }; return db.collection(c); };
  return {
    async put(coll, id, doc) { await (await col(coll)).doc(id).set(doc); },
    async del(coll, id) { await (await col(coll)).doc(id).delete(); },
  };
}
