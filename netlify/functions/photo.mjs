// Reads one photo with Claude and returns the numbers. The photo is never stored.
import Anthropic from '@anthropic-ai/sdk';
import { json, refuse } from '../lib/auth.mjs';
import { PROMPTS } from '../../public/js/prompts.js';

const num = { type: ['number', 'null'] }, str = { type: ['string', 'null'] };
const shape = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const SCHEMAS = {
  odo: shape({ odometer: num, unit: { type: 'string', enum: ['km', 'mi'] }, problem: str }),
  receipt: shape({ liters: num, price_per_liter: num, total: num, currency: str, date: str, problem: str }),
  meter: shape({ kind: { type: 'string', enum: ['counter', 'session'] }, kwh: num, problem: str }),
};

// The second model is for accounts or gateways that do not offer the first.
const models = () => [process.env.PHOTO_MODEL || 'claude-opus-5-6', 'claude-sonnet-5-5'];

export default async req => {
  const no = refuse(req);
  if (no) return no;
  if (!process.env.ANTHROPIC_API_KEY) return json({ error: 'no_key' }, 503);
  const b = await req.json().catch(() => null);
  if (!Object.hasOwn(PROMPTS, b?.kind) || !/^image\/(jpeg|png|webp|gif)$/.test(b.type) || typeof b.image !== 'string') return json({ error: 'image_rejected' }, 400);
  const last = Number.isFinite(b.last) && b.last > 0 ? Math.round(b.last) : 0;

  // Two attempts of at most 25 s stay inside the 60 s a function may run.
  const client = new Anthropic({ timeout: 25_000, maxRetries: 0 });
  const [first, second] = models();
  const ask = model => client.messages.create({
    model,
    max_tokens: 8000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMAS[b.kind] } },
    messages: [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: b.type, data: b.image } },
      { type: 'text', text: PROMPTS[b.kind](last) },
    ] }],
  });
  try {
    const res = await ask(first).catch(e => {
      if (e instanceof Anthropic.NotFoundError || e instanceof Anthropic.PermissionDeniedError || e instanceof Anthropic.BadRequestError) return ask(second);
      throw e;
    });
    if (res.stop_reason !== 'end_turn') return json({ error: 'unreadable' }, 502);
    return json(JSON.parse(res.content.find(c => c.type === 'text').text));
  } catch (e) {
    console.error('photo reading failed:', e?.status, e?.message);
    if (e instanceof Anthropic.AuthenticationError) return json({ error: 'bad_key' }, 502);
    if (e instanceof Anthropic.RateLimitError) return json({ error: 'rate_limited' }, 429);
    return json({ error: 'failed' }, 502);
  }
};

export const config = {
  path: '/api/photo',
  method: 'POST',
  rateLimit: { windowSize: 60, windowLimit: 30, aggregateBy: ['ip', 'domain'] },
};
