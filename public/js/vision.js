// Reads numbers off a photo with Claude, through claude.ai or this site's own
// /api/photo. The photo exists only in memory: it is shrunk, sent for reading
// and dropped. Nothing here stores an image.
import { PROMPTS } from './prompts.js';

let sample = null;

/** Resolves true when this claude.ai view can read photos. */
export async function visionReady() {
  try {
    sample = await window.claude?.use?.('sample') ?? null;
    return !!(sample && (await sample.limits()).images);
  } catch { return false; }
}

async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    return await new Promise(r => c.toBlob(b => r(b || file), 'image/jpeg', 0.9));
  } catch { return file; }
}

const base64 = blob => new Promise((done, fail) => {
  const r = new FileReader();
  r.onload = () => done(r.result.slice(r.result.indexOf(',') + 1));
  r.onerror = fail;
  r.readAsDataURL(blob);
});

async function askServer(kind, blob, last, signal) {
  if (!/^image\/(jpeg|png|webp|gif)$/.test(blob.type) || blob.size > 4e6) throw { code: 'image_rejected' };
  const image = await base64(blob);
  let r;
  try {
    r = await fetch('/api/photo', { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind, last, type: blob.type, image }) });
  } catch { throw { code: signal?.aborted ? 'cancelled' : 'offline' }; }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw { code: body.error || (r.status === 429 ? 'rate_limited' : 'failed') };
  return body;
}

const pos = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/** kind: odo | receipt | meter. Returns checked values; throws {code} on failure. */
export async function readPhoto(kind, file, { last, signal } = {}) {
  const blob = await shrink(file);
  const raw = sample ? await sample.json(PROMPTS[kind](last), { images: blob, signal }) : await askServer(kind, blob, last, signal);
  const r = raw && typeof raw === 'object' ? raw : {};
  const problem = typeof r.problem === 'string' ? r.problem.slice(0, 200) : null;
  if (kind === 'odo') {
    const v = pos(r.odometer);
    return { problem, odo: v === null ? null : Math.round(r.unit === 'mi' ? v * 1.609344 : v), miles: r.unit === 'mi' };
  }
  if (kind === 'meter') return { problem, kwh: pos(r.kwh), session: r.kind === 'session' };
  const date = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(r.date) && !Number.isNaN(Date.parse(r.date)) && new Date(r.date) <= new Date() ? r.date : null;
  return {
    problem, date, liters: pos(r.liters), price: pos(r.price_per_liter), total: pos(r.total),
    currency: /^[A-Z]{3}$/.test(r.currency) ? r.currency : null,
  };
}

export const failText = code => ({
  not_granted: 'Claude was not allowed to read photos. Type the value below.',
  sampling_disabled: 'Claude is not available for this account. Type the value below.',
  rate_limited: 'Claude is busy or your usage limit is reached. Try later, or type the value.',
  session_expired: 'Sign in to Claude again to read photos.',
  login: 'Your sign-in has ended. Save this entry, then sign in again.',
  bad_key: 'The Claude API key of this site is not accepted. Check it in Netlify.',
  no_key: 'This site has no Claude API key yet. Type the value below.',
  offline: 'No connection. Pick the photo again later, or type the value.',
  image_rejected: 'This file could not be opened. Take another photo.',
}[code] || 'Reading failed. Pick the photo again, or type the value.');
