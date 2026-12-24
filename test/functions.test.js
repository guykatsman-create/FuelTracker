import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setEnvironmentContext } from '@netlify/blobs';
import { BlobsServer } from '@netlify/blobs/server';
import login from '../netlify/functions/login.mjs';
import data from '../netlify/functions/data.mjs';
import photo from '../netlify/functions/photo.mjs';

let dir, blobs, gate, api, answer, conflicts = 0;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ft-'));
  blobs = new BlobsServer({ directory: dir, token: 't' });
  const { port } = await blobs.start();
  // The emulator checks the version and writes in two steps; the real store does it in one.
  // Passing requests on one at a time gives the same guarantee, so conflicts are real ones.
  let queue = Promise.resolve();
  gate = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c)).on('end', () => {
      queue = queue.then(async () => {
        const { host, connection, 'content-length': _, ...headers } = req.headers;
        const r = await fetch(`http://localhost:${port}${req.url}`, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
        if (r.status === 412) conflicts++;
        res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
      });
    });
  });
  await new Promise(r => gate.listen(0, r));
  const url = `http://localhost:${gate.address().port}`;
  setEnvironmentContext({ edgeURL: url, uncachedEdgeURL: url, siteID: 's', token: 't' });
  api = http.createServer(async (req, res) => {
    let s = ''; for await (const c of req) s += c;
    const body = JSON.parse(s);
    const [status, out] = answer(body);
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(out));
  });
  await new Promise(r => api.listen(0, r));
  process.env.ANTHROPIC_BASE_URL = `http://localhost:${api.address().port}`;
});
after(async () => { api.close(); gate.close(); await blobs.stop(); await rm(dir, { recursive: true, force: true }); });

let jar = '';
const send = (fn, method, body, cookie = jar) => fn(new Request('https://x.test/', { method, headers: { cookie }, body: body && JSON.stringify(body) }));

test('without a password set nothing is served', async () => {
  for (const pw of [undefined, 'short']) {
    if (pw) process.env.APP_PASSWORD = pw; else delete process.env.APP_PASSWORD;
    assert.equal((await send(data, 'GET')).status, 503);
    assert.equal((await send(login, 'POST', { password: pw ?? '' })).status, 503);
  }
});

test('login guards data and photos', async () => {
  process.env.APP_PASSWORD = 'correct horse';
  assert.equal((await send(data, 'GET')).status, 401);
  assert.equal((await send(photo, 'POST', {})).status, 401);
  assert.equal((await send(login, 'POST', { password: 'wrong' })).status, 401);
  const r = await send(login, 'POST', { password: 'correct horse' });
  assert.match(r.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Strict/);
  jar = r.headers.get('set-cookie').split(';')[0];
  assert.equal((await send(data, 'GET')).status, 200);
  assert.equal((await send(data, 'GET', undefined, jar.replace(/=\d/, '=9'))).status, 401);
});

test('saves, merges without overwriting, deletes, and keeps parallel writes', async () => {
  assert.equal((await send(data, 'PUT', { coll: 'users', id: 'a', doc: {} })).status, 400);
  assert.equal((await send(data, 'PUT', { coll: 'cars', id: '__proto__', doc: {} })).status, 400);
  await send(data, 'PUT', { coll: 'cars', id: 'a', doc: { name: 'A' } });
  await send(data, 'PUT', { merge: { cars: { a: { name: 'old' }, b: { name: 'B' } }, entries: {} } });
  await Promise.all([1, 2, 3].map(i => send(data, 'PUT', { coll: 'entries', id: 'e' + i, doc: { odo: i } })));
  await send(data, 'PUT', { coll: 'cars', id: 'b', doc: null });
  const got = await (await send(data, 'GET')).json();
  assert.deepEqual(got.cars, { a: { name: 'A' } });
  assert.deepEqual(Object.keys(got.entries).sort(), ['e1', 'e2', 'e3']);
  assert.ok(conflicts > 0);
});

test('photo reading: values, model fallback, bad key', async () => {
  const shot = { kind: 'odo', type: 'image/jpeg', image: 'AAAA', last: 100 };
  delete process.env.ANTHROPIC_API_KEY;
  assert.equal((await send(photo, 'POST', shot)).status, 503);
  process.env.ANTHROPIC_API_KEY = 'test';
  const ok = { type: 'message', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '', signature: '' }, { type: 'text', text: '{"odometer":123,"unit":"km","problem":null}' }] };
  answer = () => [200, ok];
  assert.equal((await (await send(photo, 'POST', shot)).json()).odometer, 123);
  answer = b => (b.model === 'claude-sonnet-5-5' ? [200, ok] : [404, { type: 'error', error: { type: 'not_found_error', message: 'model' } }]);
  assert.equal((await send(photo, 'POST', shot)).status, 200);
  answer = () => [401, { type: 'error', error: { type: 'authentication_error', message: 'no' } }];
  assert.equal((await (await send(photo, 'POST', shot)).json()).error, 'bad_key');
  assert.equal((await send(photo, 'POST', { ...shot, type: 'image/heic' })).status, 400);
});
