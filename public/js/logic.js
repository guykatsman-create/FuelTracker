// Pure calculations: no DOM, no storage. Covered by test/logic.test.js.

const num = v => typeof v === 'number' && Number.isFinite(v);
export const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;

/**
 * Parse what a person types: "41,37", "1.879", "1.234,56", "45 230".
 * whole=true is for the odometer, where "45.230" means 45230.
 * Returns null for an empty field and NaN for something unreadable.
 */
export function parseNum(text, whole = false) {
  let s = String(text ?? '').trim().replace(/[\s'’\u00a0\u202f]/g, '');
  if (!s) return null;
  if (!/^\d*(?:[.,]\d+)*[.,]?$/.test(s) || !/\d/.test(s)) return NaN;
  if (whole && /^\d{1,3}([.,]\d{3})+$/.test(s)) return Number(s.replace(/[.,]/g, ''));
  const last = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  if (last < 0) return Number(s);
  const seps = s.replace(/\d/g, '');
  // The same separator repeated can only be grouping: 1.234.567
  if (seps.length > 1 && new Set(seps).size === 1) return Number(s.replace(/[.,]/g, ''));
  return Number(s.slice(0, last).replace(/[.,]/g, '') + '.' + s.slice(last + 1));
}

/** Any two of litres, price per litre and total give the third. */
export function completePetrol({ liters = null, price = null, total = null }) {
  if (total === null && num(liters) && num(price)) total = round(liters * price, 2);
  else if (price === null && num(total) && liters > 0) price = round(total / liters, 3);
  else if (liters === null && num(total) && price > 0) liters = round(total / price, 2);
  return { liters, price, total };
}

/** True when litres x price is clearly not the total: usually a misread digit. */
export function petrolMismatch({ liters, price, total }) {
  if (!num(liters) || !num(price) || !num(total) || !total) return false;
  return Math.abs(liters * price - total) > Math.max(0.05, total * 0.02);
}

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
export const byOdo = (a, b) => a.odo - b.odo || cmp(a.date, b.date) || cmp(a.created, b.created);
const meterKey = car => (car?.meter || 'home').trim().toLowerCase();

/**
 * Energy of every charge: Map(entry id -> {kwh, from}).
 * from: 'typed'    kWh entered or read from the charger's session display
 *       'pair'     reading after minus reading before
 *       'previous' reading minus the previous reading of the same meter
 *       'first'    first reading of this meter, energy unknown (kwh null)
 * Cars that share a meter share its readings, so each car only gets its own part.
 */
export function chargeEnergy(cars, entries) {
  const carById = new Map(cars.map(c => [c.id, c]));
  const out = new Map();
  const meters = new Map();
  for (const e of entries) {
    if (e.type !== 'charge') continue;
    if (num(e.meter)) {
      const k = meterKey(carById.get(e.car));
      if (!meters.has(k)) meters.set(k, []);
      meters.get(k).push(e);
    }
    if (num(e.kwh)) out.set(e.id, { kwh: e.kwh, from: 'typed' });
    else if (num(e.meter) && num(e.meterStart) && e.meter >= e.meterStart)
      out.set(e.id, { kwh: round(e.meter - e.meterStart, 3), from: 'pair' });
    else out.set(e.id, { kwh: null, from: 'first' });
  }
  for (const list of meters.values()) {
    // A meter only counts up, so its own value is the safest order.
    list.sort((a, b) => a.meter - b.meter || cmp(a.date, b.date) || cmp(a.created, b.created));
    list.forEach((e, i) => {
      if (i && out.get(e.id).kwh === null)
        out.set(e.id, { kwh: round(e.meter - list[i - 1].meter, 3), from: 'previous', prev: list[i - 1] });
    });
  }
  return out;
}

export function entryCost(e, energy) {
  if (e.type === 'petrol') return num(e.total) ? e.total : null;
  const kwh = energy.get(e.id)?.kwh;
  return num(kwh) && num(e.kwhPrice) ? round(kwh * e.kwhPrice, 2) : null;
}

/**
 * Averages at each petrol fill, full tank to full tank.
 * The litres that refill the tank are what was burnt since the last full tank;
 * charges logged in between are the electricity used over the same distance.
 * A part fill is carried into the next full one. `missed` restarts the count.
 */
export function intervals(carId, entries, energy) {
  const list = entries.filter(e => e.car === carId && num(e.odo)).sort(byOdo);
  const out = [];
  let start = null, acc;
  const reset = e => { start = e; acc = { liters: 0, kwh: 0, cost: 0, unknown: 0, charges: 0 }; };
  for (const e of list) {
    // A starting mileage only matters when the tank was full: it is the first full tank.
    if (e.type === 'start') { if (!start && e.full) reset(e); continue; }
    if (e.type === 'petrol' && e.missed) { if (e.full !== false) reset(e); else start = null; continue; }
    if (!start) { if (e.type === 'petrol' && e.full !== false) reset(e); continue; }
    const cost = entryCost(e, energy);
    acc.cost = cost === null || acc.cost === null ? null : acc.cost + cost;
    if (e.type === 'charge') {
      acc.charges++;
      const k = energy.get(e.id)?.kwh;
      if (num(k)) acc.kwh += k; else acc.unknown++;
      continue;
    }
    acc.liters += e.liters;
    const km = e.odo - start.odo;
    if (e.full === false || km <= 0) continue;
    const per = v => (v / km) * 100;
    out.push({
      id: e.id, date: e.date, odo: e.odo, km, ...acc,
      l100: per(acc.liters),
      // With a charge of unknown size the electricity would read too low, so show none.
      kwh100: acc.unknown ? null : per(acc.kwh),
      cost100: acc.cost === null ? null : per(acc.cost),
    });
    reset(e);
  }
  return out;
}

/** Overall averages, weighted by distance. */
export function summary(list) {
  const avg = (field, ok) => {
    const use = list.filter(ok);
    const km = use.reduce((s, i) => s + i.km, 0);
    return km ? (use.reduce((s, i) => s + i[field], 0) / km) * 100 : null;
  };
  return {
    km: list.reduce((s, i) => s + i.km, 0),
    l100: avg('liters', () => true),
    kwh100: avg('kwh', i => i.kwh100 !== null),
    cost100: avg('cost', i => i.cost !== null),
  };
}

/** The mileage must rise with time. Returns the entry that contradicts, or null. */
export function odoConflict(entry, entries) {
  return entries.find(o => o.id !== entry.id && o.car === entry.car && num(o.odo) &&
    ((o.date < entry.date && o.odo > entry.odo) || (o.date > entry.date && o.odo < entry.odo))) || null;
}

export function toCsv(cars, entries, energy) {
  const name = new Map(cars.map(c => [c.id, c]));
  const cell = v => {
    let s = v === null || v === undefined ? '' : String(v);
    if (typeof v === 'string' && /^[=+\-@]/.test(s)) s = "'" + s;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const avg = new Map(cars.flatMap(c => intervals(c.id, entries, energy)).map(i => [i.id, i]));
  const r = v => (num(v) ? round(v, 2) : null);
  const rows = [...entries].sort((a, b) => cmp(a.date, b.date)).map(e => {
    const i = avg.get(e.id);
    return [name.get(e.car)?.name, e.type, e.date.replace('T', ' '), e.odo, e.liters, e.price, e.total,
      e.type !== 'charge' ? (e.full === false ? 'no' : 'yes') : null,
      e.meterStart, e.meter, energy.get(e.id)?.kwh, e.kwhPrice, entryCost(e, energy),
      name.get(e.car)?.currency, r(i?.l100), r(i?.kwh100), r(i?.cost100), e.note];
  });
  const head = ['Car', 'Type', 'Date', 'Odometer km', 'Litres', 'Price per litre', 'Petrol total', 'Full tank',
    'Meter before', 'Meter after', 'kWh', 'Price per kWh', 'Cost', 'Currency', 'L/100 km', 'kWh/100 km', 'Cost/100 km', 'Note'];
  return [head, ...rows].map(x => x.map(cell).join(',')).join('\r\n');
}
