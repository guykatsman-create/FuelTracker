import { cookie, json, refuse, rightPassword } from '../lib/auth.mjs';

export default async req => {
  if (req.method === 'DELETE') return json({ ok: true }, 200, { 'set-cookie': cookie(false) });
  const no = refuse(req, { login: true });
  if (no) return no;
  const body = await req.json().catch(() => null);
  if (!rightPassword(body?.password)) return json({ error: 'password' }, 401);
  return json({ ok: true }, 200, { 'set-cookie': cookie(true) });
};

export const config = {
  path: '/api/login',
  method: ['POST', 'DELETE'],
  rateLimit: { windowSize: 60, windowLimit: 10, aggregateBy: ['ip', 'domain'] },
};
