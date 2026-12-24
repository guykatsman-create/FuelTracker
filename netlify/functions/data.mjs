// The whole log is one JSON document in Netlify Blobs: {cars: {id: doc}, entries: {id: doc}}.
import { getStore } from '@netlify/blobs';
import { json, refuse } from '../lib/auth.mjs';

const KEY = 'log';
const COLLS = ['cars', 'entries'];
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const okId = id => typeof id === 'string' && /^[a-z0-9]{1,40}$/i.test(id);
const okDoc = doc => isObj(doc) && JSON.stringify(doc).length < 4000;

/** Returns a function that applies the change, or null when the request is malformed. */
function change(body) {
  if (isObj(body?.merge)) {
    const rows = COLLS.flatMap(c => Object.entries(isObj(body.merge[c]) ? body.merge[c] : {}).map(([id, doc]) => [c, id, doc]));
    if (!rows.every(([, id, doc]) => okId(id) && okDoc(doc))) return null;
    return log => { for (const [c, id, doc] of rows) if (!Object.hasOwn(log[c], id)) log[c][id] = doc; };
  }
  if (!COLLS.includes(body?.coll) || !okId(body.id)) return null;
  if (body.doc === null) return log => { delete log[body.coll][body.id]; };
  return okDoc(body.doc) ? log => { log[body.coll][body.id] = body.doc; } : null;
}

export default async req => {
  const no = refuse(req);
  if (no) return no;
  const store = getStore({ name: 'fueltracker', consistency: 'strong' });
  const read = async () => {
    const got = await store.getWithMetadata(KEY, { type: 'json' });
    return { log: got?.data ?? { cars: {}, entries: {} }, etag: got?.etag };
  };
  const reply = log => json({ ...log, photos: !!process.env.ANTHROPIC_API_KEY });
  if (req.method === 'GET') return reply((await read()).log);

  const apply = change(await req.json().catch(() => null));
  if (!apply) return json({ error: 'invalid' }, 400);
  // Two devices may save at once: write only over the version that was read, else read again.
  for (let i = 0; i < 6; i++) {
    const { log, etag } = await read();
    apply(log);
    const { modified } = await store.setJSON(KEY, log, etag ? { onlyIfMatch: etag } : { onlyIfNew: true });
    if (modified) return reply(log);
  }
  return json({ error: 'busy' }, 409);
};

export const config = { path: '/api/data', method: ['GET', 'PUT'] };
