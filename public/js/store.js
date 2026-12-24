// Where cars and entries live. Two back ends with the same shape:
// claude.ai's per-page database, or this browser's localStorage elsewhere.

export function openStore({ onData, onState }) {
  return window.claude?.use ? remote({ onData, onState }) : local({ onData, onState });
}

function local({ onData, onState }) {
  const KEY = 'fueltracker';
  let data = { cars: {}, entries: {} };
  const emit = () => onData(
    Object.entries(data.cars).map(([id, v]) => ({ ...v, id })),
    Object.entries(data.entries).map(([id, v]) => ({ ...v, id })));
  const load = () => { try { data = JSON.parse(localStorage.getItem(KEY)) || data; } catch { /* unreadable: start empty */ } };
  const save = () => { localStorage.setItem(KEY, JSON.stringify(data)); emit(); };
  load();
  addEventListener('storage', e => { if (e.key === KEY) { load(); emit(); } });
  queueMicrotask(() => { onState('local'); emit(); });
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
