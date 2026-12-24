// One shared password (APP_PASSWORD) guards the log and the photo reading.
import { createHmac, timingSafeEqual, createHash } from 'node:crypto';

const DAYS = 180;
export const json = (body, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });

const password = () => process.env.APP_PASSWORD || '';
const configured = () => password().length >= 10;
const sign = exp => createHmac('sha256', password()).update(`fueltracker:${exp}`).digest('hex');
const same = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

export const rightPassword = given => typeof given === 'string' && same(given, password());

export function cookie(on) {
  const exp = Date.now() + DAYS * 864e5;
  return `ft=${on ? `${exp}.${sign(exp)}` : ''}; Path=/api; Max-Age=${on ? DAYS * 86400 : 0}; HttpOnly; Secure; SameSite=Strict`;
}

/** null when the request may go on, otherwise the response that refuses it. */
export function refuse(req, { login = false } = {}) {
  if (!configured()) return json({ error: 'setup' }, 503);
  if (login) return null;
  const [exp, sig] = (/(?:^|;\s*)ft=([^;]*)/.exec(req.headers.get('cookie') || '')?.[1] || '').split('.');
  return sig && Number(exp) > Date.now() && same(sig, sign(exp)) ? null : json({ error: 'login' }, 401);
}
