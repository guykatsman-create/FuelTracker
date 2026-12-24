import { parseNum, completePetrol, petrolMismatch, chargeEnergy, entryCost, intervals, summary, odoConflict, byOdo, toCsv } from './logic.js';
import { openStore } from './store.js';
import { visionReady, readPhoto, failText } from './vision.js';
import { scatter } from './chart.js';

const $ = id => document.getElementById(id);
/** Build an element. Children are always text or nodes, never markup. */
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) n[k] = v;
    else if (k === 'class') n.className = v;
    else if (k === 'value') n.value = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return n;
}
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const localNow = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const remember = (k, v) => { try { v === null ? localStorage.removeItem('ft-' + k) : localStorage.setItem('ft-' + k, JSON.stringify(v)); } catch { /* private mode */ } };
const recall = k => { try { return JSON.parse(localStorage.getItem('ft-' + k)); } catch { return null; } };

const has = v => v !== null && v !== undefined;
const fmt = (v, d = 0, min = d) => v.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: min });
const money = (v, cur) => { try { return v.toLocaleString(undefined, { style: 'currency', currency: cur }); } catch { return `${fmt(v, 2)} ${cur}`; } };
const day = d => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const shortDay = t => new Date(t).toLocaleDateString(undefined, { month: 'short', year: '2-digit' });
const CURRENCIES = ['EUR', 'USD', 'GBP', 'ILS', 'CHF', 'PLN', 'CZK', 'SEK', 'NOK', 'DKK', 'HUF', 'RON', 'TRY', 'CAD', 'AUD', 'NZD', 'INR', 'JPY'];

const S = { cars: [], entries: [], loaded: false, car: recall('car'), axis: recall('axis') || 'date', filter: 'all', sel: null, draft: null, vision: null };
let calc = { energy: new Map(), list: [], sum: null };
const carOf = id => S.cars.find(c => c.id === id);
const car = () => carOf(S.car);
const store = openStore({ onData, onState });

function onData(cars, entries) {
  S.cars = [...cars].sort((a, b) => a.created - b.created);
  S.entries = entries.filter(e => S.cars.some(c => c.id === e.car));
  if (!car()) S.car = S.cars[0]?.id ?? null;
  S.loaded = true;
  render();
  if (S.draft && !$('entry').open && carOf(S.draft.car)) openEntry();
}
function onState(state, info) {
  if (state === 'login') return signIn();
  if (state === 'ok' && info) S.vision = !!info.photos;
  const text = {
    local: 'Your log is kept in this browser only, and photo reading is off.',
    setup: 'Almost ready: set APP_PASSWORD (10 characters or more) in Netlify and deploy again. Until then your log stays in this browser and photo reading is off.',
    ok: info && !info.photos ? 'Photo reading is off: this site has no access to Claude yet. You can type the values.' : '',
    slow: S.loaded ? 'No connection to your saved data. What you see may be out of date.' : 'Your saved data is taking long to load. Still trying.',
    failed: 'Your saved data cannot be reached. Close the app and open it again.',
  }[state];
  $('notice').hidden = !text;
  $('notice').textContent = text || '';
}

function signIn() {
  S.loaded = false;
  // The typed values stay in S.draft and the form comes back after signing in.
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  $('notice').hidden = $('dock').hidden = $('odometer').hidden = $('figures').hidden = true;
  $('car-name').textContent = 'Fuel tracker';
  $('view').removeAttribute('aria-busy');
  if ($('password')) return;
  const input = el('input', { id: 'password', type: 'password', autocomplete: 'current-password' });
  const btn = el('button', { class: 'btn main' }, 'Sign in');
  $('view').replaceChildren(el('form', { onsubmit: async ev => {
    ev.preventDefault();
    btn.disabled = true;
    try { await store.login(input.value); } catch (e) {
      input.setAttribute('aria-invalid', 'true');
      input.select();
      toast(e.code === 'password' ? 'Wrong password.' : e.code === 'rate_limited' ? 'Too many tries. Wait a minute.' : 'No connection. Try again.');
    }
    btn.disabled = false;
  } }, el('h2', {}, 'Sign in'), el('label', { class: 'fld' }, 'Password', input), btn));
}

/* ---------- toast ---------- */
const toastBox = $('toast');   // kept here: a dialog that redraws can detach it
let toastTimer;
function toast(text, action, run) {
  const t = toastBox;
  t.replaceChildren(el('span', {}, text), action ? el('button', { type: 'button', onclick: () => { t.hidden = true; run(); } }, action) : '');
  // A modal dialog covers the page, so show the message inside it.
  (document.querySelector('dialog[open]') || document.body).append(t);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, action ? 8000 : 4500);
}
async function write(fn, ok) {
  try { await fn(); if (ok) ok(); return true; } catch (e) {
    toast(e?.code === 'quota_exceeded' ? 'Storage is full. Export and delete old entries.' : e?.code === 'login' ? 'Not saved yet. Sign in again and save.' : e?.code === 'invalid_argument' ? 'You can view this log but not change it.' : 'Not saved. Check your connection and try again.');
    return false;
  }
}

/* ---------- main views ---------- */
const view = () => (location.hash === '#log' ? 'log' : 'trends');
addEventListener('hashchange', () => { scrollTo(0, 0); render(); });

function render() {
  if (!S.loaded) return;
  const c = car();
  $('view').removeAttribute('aria-busy');
  $('car-name').textContent = c ? c.name : 'Fuel tracker';
  $('dock').hidden = !c;
  document.querySelectorAll('#dock a').forEach(a => (a.hash === '#' + view() ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  if (!c) {
    $('odometer').hidden = $('figures').hidden = true;
    if (!$('car-form-start')) $('view').replaceChildren(el('div', { class: 'start' }, el('h2', {}, 'Add your first car'),
      el('p', { class: 'empty' }, 'Then photograph the odometer with each petrol receipt or meter reading. The numbers are saved, the photos are not.'), carForm(null, 'start')));
    return;
  }
  const energy = chargeEnergy(S.cars, S.entries);
  const list = intervals(c.id, S.entries, energy);
  calc = { energy, list, sum: summary(list) };
  head(c);
  view() === 'log' ? logView(c) : trendsView(c);
}

function head(c) {
  const km = Math.max(0, ...S.entries.filter(e => e.car === c.id).map(e => e.odo));
  const digits = String(Math.round(km)).padStart(6, '0');
  const lead = km ? digits.length - String(Math.round(km)).length : 6;
  $('odometer').hidden = false;
  $('odometer').setAttribute('aria-label', `Total mileage ${fmt(km)} km`);
  $('odometer').replaceChildren(...[...digits].map((d, i) => el('b', { class: i < lead ? 'zero' : '' }, d)), el('span', {}, 'km'));
  const { sum } = calc;
  $('figures').hidden = !calc.list.length;
  const fig = (name, v, unit) => el('div', {}, el('dt', {}, name), el('dd', {}, v, el('small', {}, unit)));
  $('figures').replaceChildren(
    fig('Petrol', has(sum.l100) ? fmt(sum.l100, 1) : '–', 'L/100 km'),
    fig('Electricity', has(sum.kwh100) ? fmt(sum.kwh100, 1) : '–', 'kWh/100 km'),
    fig('Cost', has(sum.cost100) ? fmt(sum.cost100, 2) : '–', `${c.currency}/100 km`));
}

const seg = (label, options, value, pick) => el('div', { class: 'seg', role: 'group', 'aria-label': label },
  options.map(([v, t]) => el('button', { type: 'button', 'aria-pressed': String(v === value), onclick: () => pick(v) }, t)));

let resize;
function trendsView(c) {
  resize?.disconnect();
  const { list, sum } = calc;
  if (!list.length) {
    const fills = S.entries.some(e => e.car === c.id && (e.type === 'petrol' || (e.type === 'start' && e.full)));
    $('view').replaceChildren(el('div', { class: 'start' }, el('h2', {}, fills ? 'One more fill to go' : 'Start with a petrol fill'),
      el('p', { class: 'empty' }, fills
        ? 'Averages are worked out between two full tanks. Log every charge until then, and your first point appears here at the next full tank.'
        : 'Next time you fill the tank, tap Petrol below. Averages appear here from the second full tank on, and charges in between count towards electricity.')));
    return;
  }
  if (!list.some(i => i.id === S.sel)) S.sel = list.at(-1).id;
  const elec = list.filter(i => i.kwh100 !== null);
  const plots = [];
  const readout = el('div', { id: 'readout', 'aria-live': 'polite' });
  const add = (title, color, opts) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    plots.push({ svg, opts, node: el('section', { class: 'plot', style: `--c:var(--${color})` }, el('h2', {}, el('i'), title, has(opts.avg) && el('span', {}, `Average ${fmt(opts.avg, 1)}`)), svg) });
  };
  if (S.axis === 'mix') {
    if (elec.length) add('Petrol L/100 km against electricity', 'ink', {
      points: elec.map(i => ({ x: i.kwh100, y: i.l100, id: i.id })), zeroX: true, domain: [0, Math.max(...elec.map(i => i.kwh100))],
      xFmt: v => fmt(v, 1, 0), xTitle: 'Electricity, kWh/100 km', label: 'Scatter plot of petrol in litres per 100 km against electricity in kWh per 100 km, one point per fill',
    });
  } else {
    const xOf = i => (S.axis === 'km' ? i.odo : +new Date(i.date));
    const xs = list.map(xOf);
    const shared = { domain: [Math.min(...xs), Math.max(...xs)], xFmt: S.axis === 'km' ? v => `${fmt(v)} km` : shortDay };
    add('Petrol, L/100 km', 'petrol', { ...shared, points: list.map(i => ({ x: xOf(i), y: i.l100, id: i.id })), avg: sum.l100, label: 'Scatter plot of petrol use in litres per 100 km at each fill' });
    if (elec.length) add('Electricity, kWh/100 km', 'charge', { ...shared, points: elec.map(i => ({ x: xOf(i), y: i.kwh100, id: i.id })), avg: sum.kwh100, label: 'Scatter plot of electricity use in kWh per 100 km at each fill' });
  }
  const draw = () => {
    for (const p of plots) scatter(p.svg, { ...p.opts, yFmt: v => fmt(v, 1, 0), selected: S.sel, onSelect: id => { if (id !== S.sel) { S.sel = id; draw(); } } });
    const i = list.find(x => x.id === S.sel);
    readout.replaceChildren(el('b', {}, `${day(i.date)}, ${fmt(i.km)} km since the last full tank`), el('div', {},
      el('span', {}, `${fmt(i.liters, 1)} L petrol`),
      el('span', {}, i.kwh100 === null ? 'electricity unknown' : `${fmt(i.kwh, 1)} kWh electricity`),
      has(i.cost) && el('span', {}, money(i.cost, c.currency))));
  };
  const hidden = list.length - elec.length;
  $('view').replaceChildren(
    seg('Horizontal axis', [['date', 'By date'], ['km', 'By mileage'], ['mix', 'Compared']], S.axis, v => { S.axis = v; remember('axis', v); render(); }),
    ...plots.map(p => p.node), readout,
    hidden ? el('p', { class: 'empty', style: 'margin-bottom:24px' }, `Electricity is left out for ${hidden} ${hidden === 1 ? 'fill' : 'fills'}: a charge before it has no known kWh. It is marked in the log, where you can type it in.`) : '',
    el('h2', {}, 'Average at each fill'),
    el('table', {}, el('thead', {}, el('tr', {}, ['Date', 'km', 'L/100', 'kWh/100', `${c.currency}/100`].map(t => el('th', { scope: 'col' }, t)))),
      el('tbody', {}, [...list].reverse().map(i => el('tr', {},
        el('td', {}, new Date(i.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: '2-digit' })), el('td', {}, fmt(i.km)), el('td', {}, fmt(i.l100, 1)),
        el('td', {}, i.kwh100 === null ? '–' : fmt(i.kwh100, 1)), el('td', {}, i.cost100 === null ? '–' : fmt(i.cost100, 2)))))));
  resize = new ResizeObserver(draw);
  resize.observe($('view'));
  draw();
}

const icon = type => {
  if (type !== 'start') return document.querySelector(`#dock .${type} svg`).cloneNode(true);
  const flag = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  flag.setAttribute('viewBox', '0 0 24 24');
  flag.innerHTML = '<path d="M6 21V4h12l-3 4 3 4H6"/>';
  return flag;
};

function logView(c) {
  resize?.disconnect();
  const all = S.entries.filter(e => e.car === c.id);
  const shown = all.filter(e => S.filter === 'all' || e.type === S.filter).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : byOdo(b, a)));
  const avg = new Map(calc.list.map(i => [i.id, i]));
  const months = new Map();
  for (const e of shown) { const m = e.date.slice(0, 7); months.set(m, [...(months.get(m) || []), e]); }
  const kids = [];
  if (!all.length) kids.push(el('div', { class: 'start' }, el('h2', {}, 'Nothing logged yet'), el('p', { class: 'empty' }, 'Tap Petrol or Charge below to add the first entry.')));
  else kids.push(seg('Show', [['all', 'All'], ['petrol', 'Petrol'], ['charge', 'Charges']], S.filter, v => { S.filter = v; render(); }));
  if (all.length && !shown.length) kids.push(el('p', { class: 'empty' }, S.filter === 'petrol' ? 'No petrol fills yet.' : 'No charges yet.'));
  for (const [m, es] of months) {
    const costs = es.map(e => entryCost(e, calc.energy)).filter(has);
    kids.push(el('div', { class: 'month' }, el('h3', {}, new Date(m + '-01T00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' })),
      costs.length ? el('span', {}, money(costs.reduce((a, b) => a + b), c.currency)) : ''));
    kids.push(...es.map(e => row(e, c, avg.get(e.id))));
  }
  if (S.entries.length) kids.push(el('div', { class: 'btns foot' }, el('button', { type: 'button', class: 'btn', onclick: exportCsv }, 'Export all cars as CSV')));
  $('view').replaceChildren(...kids);
}

function row(e, c, i) {
  const cost = entryCost(e, calc.energy), en = calc.energy.get(e.id);
  const amount = e.type === 'start' ? 'Starting mileage' : e.type === 'petrol' ? `${fmt(e.liters, 2)} L` : has(en.kwh) ? `${fmt(en.kwh, 1)} kWh` : fmt(e.meter, 1) + ' on meter';
  const detail = e.type === 'start' ? [e.full && 'full tank'] : e.type === 'petrol'
    ? [has(e.price) && `${money(e.price, c.currency).replace(fmt(e.price, 2), fmt(e.price, 3, 2))}/L`, e.full === false && 'part fill', e.missed && 'after a missed fill']
    : [has(e.meter) && `Meter ${fmt(e.meter, 1)}`];
  const notes = [...detail, e.note].filter(Boolean).join(', ');
  const bad = odoConflict(e, S.entries);
  return el('button', { type: 'button', class: 'row ' + e.type, onclick: () => edit(e) }, icon(e.type),
    el('b', {}, amount), el('b', { class: 'end' }, has(cost) ? money(cost, c.currency) : ''),
    el('span', {}, `${new Date(e.date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}, ${fmt(e.odo)} km`),
    el('span', { class: 'end' }, i ? `${fmt(i.l100, 1)} L/100 km` : ''),
    notes ? el('span', { class: 'wide' }, notes) : '',
    bad ? el('span', { class: 'wide flag' }, `Mileage does not fit ${fmt(bad.odo)} km on ${day(bad.date)}`) : '',
    e.type === 'charge' && !has(en.kwh) ? el('span', { class: 'wide flag' }, 'First meter reading: add the kWh if you know it') : '');
}

async function exportCsv() {
  const data = new Blob(['\ufeff' + toCsv(S.cars, S.entries, calc.energy)], { type: 'text/csv' });
  const filename = `fuel-log-${localNow().slice(0, 10)}.csv`;
  if (window.claude?.use) {
    try {
      const d = await claude.use('downloads');
      if (!d) return toast('Downloads are not available here.');
      await d.save({ filename, data });
    } catch { toast('The file was not saved.'); }
    return;
  }
  const url = URL.createObjectURL(data);
  el('a', { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- petrol / charge form ----------
   S.draft holds the typed text of every field, so the form survives a reload:
   phones often drop a page while the camera is open. Photos are never in it. */
const NUMS = { start: ['odo'], petrol: ['odo', 'liters', 'price', 'total'], charge: ['odo', 'meterStart', 'meter', 'kwh', 'kwhPrice'] };
const asText = v => (has(v) ? String(v) : '');
let shots = {};   // slot -> {url, status, ctl}; in memory while the form is open

function newEntry(type) {
  S.draft = { id: uid(), type, car: S.car, date: null, full: true, missed: false, note: '', f: { kwhPrice: asText(car().kwhPrice) } };
  openEntry();
}
/** The mileage a car starts with. For a car with entries it goes just before the first one. */
function newStart() {
  const first = S.entries.filter(e => e.car === S.car).map(e => e.date).sort()[0];
  let date = null;
  if (first) { const t = new Date(first); date = new Date(t - t.getTimezoneOffset() * 60000 - 60000).toISOString().slice(0, 16); }
  S.draft = { id: uid(), type: 'start', car: S.car, date, dateSet: !!date, full: false, missed: false, note: '', f: {} };
  openEntry();
}
function edit(e) {
  S.draft = { id: e.id, type: e.type, car: e.car, date: e.date, full: e.full !== false, missed: !!e.missed, note: e.note || '', created: e.created, old: true,
    f: Object.fromEntries(NUMS[e.type].map(k => [k, asText(e[k])])) };
  openEntry();
}
const keep = () => remember('draft', S.draft);
function closeEntry() {
  for (const s of Object.values(shots)) { s.ctl?.abort(); URL.revokeObjectURL(s.url); }
  shots = {}; S.draft = null; keep();
  if ($('entry').open) $('entry').close();
}
$('entry').addEventListener('cancel', closeEntry);

const lastOdo = d => S.entries.filter(e => e.car === d.car && e.id !== d.id).reduce((m, e) => Math.max(m, e.odo), 0);

function field(k, label, small) {
  const d = S.draft;
  return el('label', { class: 'fld' }, label, el('input', { id: 'f-' + k, inputmode: 'decimal', autocomplete: 'off', value: d.f[k] || '',
    oninput: e => { d.f[k] = e.target.value; e.target.removeAttribute('aria-invalid'); keep(); hints(); } }), small ? el('small', {}, small) : '');
}
const setField = (k, v) => { S.draft.f[k] = asText(v); const i = $('f-' + k); if (i) { i.value = asText(v); i.removeAttribute('aria-invalid'); } };

function shot(slot, title, sub, small) {
  const n = el('label', { class: 'shot' + (small ? ' small' : ''), id: 'shot-' + slot },
    el('input', { type: 'file', accept: 'image/*', 'aria-label': `Photo: ${title}`, onchange: e => { const f = e.target.files[0]; e.target.value = ''; if (f) take(slot, f); } }),
    el('strong', {}, title), el('em', { role: 'status' }, sub));
  if (!small) {
    const cam = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    cam.setAttribute('viewBox', '0 0 24 24');
    cam.innerHTML = '<path d="M3 8h4l2-3h6l2 3h4v11H3z"/><circle cx="12" cy="13" r="3.500"/>';
    n.querySelector('strong').before(cam);
  }
  return n;
}
function paintShot(slot, status, busy) {
  const n = $('shot-' + slot);
  if (!n) return;
  n.classList.add('has');
  n.classList.toggle('busy', !!busy);
  n.style.backgroundImage = `url(${shots[slot].url})`;
  n.querySelector('em').textContent = status;
}

async function take(slot, file) {
  const d = S.draft;
  if (shots[slot]) { shots[slot].ctl.abort(); URL.revokeObjectURL(shots[slot].url); }
  const me = shots[slot] = { url: URL.createObjectURL(file), ctl: new AbortController() };
  paintShot(slot, 'Reading…', true);
  hints();
  const mine = () => S.draft === d && shots[slot] === me;
  const done = text => { me.done = true; paintShot(slot, text); };
  try {
    const kind = slot === 'odo' || slot === 'receipt' ? slot : 'meter';
    const r = await readPhoto(kind, file, { last: d.old ? 0 : lastOdo(d), signal: me.ctl.signal });
    if (!mine()) return;
    let got = null;
    if (kind === 'odo' && has(r.odo)) { setField('odo', r.odo); got = `${fmt(r.odo)} km${r.miles ? ' (from miles)' : ''}`; }
    if (kind === 'receipt') {
      const found = completePetrol(r);
      // A photo without some of the numbers (a pump, a cropped receipt) must not blank typed ones.
      for (const k of ['liters', 'price', 'total']) if (has(found[k])) setField(k, found[k]);
      if (has(found.liters)) got = `${fmt(found.liters, 2)} L`; else if (has(found.total)) got = fmt(found.total, 2);
      if (r.date && !d.dateSet) { d.date = r.date; paintWhen(); }
      me.currency = r.currency;
    }
    if (kind === 'meter' && has(r.kwh)) {
      if (r.session && slot === 'meter') { setField('kwh', r.kwh); setField('meter', null); }
      else setField(slot, r.kwh);
      got = `${fmt(r.kwh, 2, 0)} kWh${r.session && slot === 'meter' ? ' this session' : ''}`;
    }
    done(got ? got : r.problem || 'No number found. Try a closer photo, or type it.');
    keep();
  } catch (e) {
    if (!mine() || e?.code === 'cancelled') return;
    done(failText(e?.code));
  }
  hints();
}

/** Turn the draft into numbers. bad = names of unreadable fields. */
function parsed(d) {
  const v = {}, bad = [];
  for (const k of NUMS[d.type]) { const n = parseNum(d.f[k], k === 'odo'); if (Number.isNaN(n)) { bad.push(k); v[k] = null; } else v[k] = n; }
  if (d.type === 'petrol') Object.assign(v, completePetrol(v));
  return { v, bad };
}
function toEntry(d, v) {
  const base = { type: d.type, car: d.car, date: d.date || localNow(), created: d.created || Date.now(), note: d.note.trim() };
  if (d.type === 'start') return { ...base, odo: v.odo, full: d.full };
  return d.type === 'petrol' ? { ...base, odo: v.odo, liters: v.liters, price: v.price, total: v.total, full: d.full, missed: d.missed }
    : { ...base, odo: v.odo, meterStart: v.meterStart, meter: v.meter, kwh: v.kwh, kwhPrice: v.kwhPrice };
}

function hints() {
  const d = S.draft, box = $('hints');
  if (!d || !box) return;
  const { v } = parsed(d), c = carOf(d.car), e = { ...toEntry(d, v), id: d.id }, out = [];
  const warn = t => out.push(el('p', { class: 'warn' }, t));
  if (has(v.odo)) {
    const bad = odoConflict(e, S.entries), last = lastOdo(d);
    if (bad) warn(`${fmt(v.odo)} km does not fit ${fmt(bad.odo)} km logged on ${day(bad.date)}. Check the mileage and the date.`);
    else if (last && v.odo - last > 3000) warn(`That is ${fmt(v.odo - last)} km more than the last entry. Check for a wrong digit.`);
    if (!d.old && S.entries.some(o => o.car === d.car && o.type === d.type && o.odo === v.odo)) warn('An entry with this mileage already exists.');
  }
  if (d.type === 'petrol') {
    if (petrolMismatch(v)) warn(`${fmt(v.liters, 2)} L × ${fmt(v.price, 3)} is ${fmt(v.liters * v.price, 2)}, not ${fmt(v.total, 2)}. One of these is off.`);
    else if (!d.f.total?.trim() && has(v.total)) out.push(el('p', {}, `Total will be saved as ${money(v.total, c.currency)}.`));
    else if (!d.f.price?.trim() && has(v.price)) out.push(el('p', {}, `Price will be saved as ${fmt(v.price, 3)} per litre.`));
    else if (!d.f.liters?.trim() && has(v.liters)) out.push(el('p', {}, `Amount will be saved as ${fmt(v.liters, 2)} L.`));
    const cur = shots.receipt?.currency;
    if (cur && cur !== c.currency) warn(`The receipt is in ${cur}, but ${c.name} is kept in ${c.currency}. Convert the amounts before saving.`);
  } else if (d.type === 'charge' && (has(v.meter) || has(v.kwh))) {
    if (has(v.meterStart) && has(v.meter) && v.meterStart > v.meter) warn('The reading before charging is higher than the one after.');
    const en = chargeEnergy(S.cars, [...S.entries.filter(o => o.id !== d.id), e]).get(d.id);
    if (!has(en.kwh)) out.push(el('p', {}, 'This is the first reading of this meter, so the next charge is counted from here. If you know how much went in this time, fill in the reading before or the kWh.'));
    else {
      if (en.kwh > 100) warn(`${fmt(en.kwh, 1)} kWh is a lot for one charge. If this meter also counts the rest of the house, fill in the reading before charging.`);
      out.push(el('p', {}, `Charged ${fmt(en.kwh, 2, 0)} kWh${en.from === 'previous' ? `, counted from ${fmt(en.prev.meter, 1)} on ${day(en.prev.date)}` : ''}${has(v.kwhPrice) ? `, ${money(en.kwh * v.kwhPrice, c.currency)}` : ''}.`));
    }
  }
  box.replaceChildren(...out);
  $('save').disabled = Object.values(shots).some(s => !s.done);
}

function paintWhen() {
  const d = S.draft, box = $('when');
  if (!box) return;
  const input = el('input', { id: 'f-date', type: 'datetime-local', value: d.date || localNow(), onchange: e => { if (e.target.value) { d.date = e.target.value.slice(0, 16); d.dateSet = true; keep(); hints(); } } });
  box.replaceChildren(d.date || d.dateSet ? el('label', { class: 'fld' }, 'Date and time', input)
    : el('div', { class: 'when' }, el('span', {}, 'Date: now'), el('button', { type: 'button', class: 'btn', onclick: () => { d.dateSet = true; paintWhen(); $('f-date').focus(); } }, 'Change')));
}

function openEntry() {
  const d = S.draft, petrol = d.type === 'petrol', start = d.type === 'start';
  shots = {};
  keep();
  const chk = (k, text) => el('label', { class: 'chk' }, el('input', { type: 'checkbox', id: 'f-' + k, checked: d[k], onchange: e => { d[k] = e.target.checked; keep(); } }), text);
  const photos = S.vision === false ? '' : el('div', { class: 'shots', id: 'shots', hidden: !S.vision },
    shot('odo', 'Odometer', 'Total mileage'),
    start ? '' : petrol ? shot('receipt', 'Receipt or pump', 'Litres and price') : shot('meter', 'Meter or charger', 'After charging'),
    petrol || start ? '' : shot('meterStart', 'Meter before charging', 'Only if it also counts the rest of the house', true));
  const title = start ? 'Starting mileage' : d.old ? (petrol ? 'Edit petrol fill' : 'Edit charge') : petrol ? 'Petrol fill' : 'Charge';
  $('entry').replaceChildren(el('form', { novalidate: true, onsubmit: saveEntry },
    el('div', { class: 'dhead' }, el('h2', { id: 'entry-title' }, title), el('button', { type: 'button', class: 'btn', onclick: closeEntry }, start && !d.old ? 'Skip' : 'Cancel')),
    start ? el('p', { class: 'empty' }, 'What the odometer shows when you start this log.') : '',
    photos,
    S.cars.length > 1 && !start ? el('label', { class: 'fld' }, 'Car', el('select', { id: 'f-car', onchange: e => { d.car = e.target.value; if (!petrol && !d.old) setField('kwhPrice', carOf(d.car).kwhPrice); keep(); hints(); } },
      S.cars.map(c => el('option', { value: c.id, selected: c.id === d.car }, c.name)))) : '',
    field('odo', 'Total mileage, km'),
    start ? '' : petrol ? el('div', { class: 'two' }, field('liters', 'Litres'), field('price', 'Price per litre'), field('total', 'Total price'))
      : el('div', { class: 'two' }, field('meterStart', 'Meter before, optional'), field('meter', 'Meter now, kWh'), field('kwh', 'Or kWh charged'), field('kwhPrice', 'Price per kWh')),
    el('div', { class: 'hints', id: 'hints', 'aria-live': 'polite' }),
    start ? el('div', {}, chk('full', 'The tank is full right now'), el('p', { class: 'empty' }, 'Then the first average comes at your next petrol fill.')) : petrol ? el('div', {}, chk('full', 'Filled to the top'), chk('missed', 'I forgot to log a fill before this one')) : '',
    el('div', { id: 'when' }),
    el('label', { class: 'fld' }, 'Note, optional', el('input', { id: 'f-note', maxlength: 200, value: d.note, oninput: e => { d.note = e.target.value; keep(); } })),
    el('div', { class: 'btns' }, d.old ? el('button', { type: 'button', class: 'btn bad', onclick: removeEntry }, 'Delete') : '',
      el('button', { id: 'save', class: `btn grow ${d.type}` }, 'Save'))));
  paintWhen();
  hints();
  if (!$('entry').open) $('entry').showModal();
  $('entry').scrollTop = 0;
}

async function saveEntry(ev) {
  ev.preventDefault();
  const d = S.draft, { v, bad } = parsed(d);
  const need = d.type === 'start' ? ['odo'] : d.type === 'petrol' ? ['odo', 'liters'] : has(v.meter) || has(v.kwh) ? ['odo'] : ['odo', 'meter'];
  const wrong = [...new Set([...bad, ...need.filter(k => !has(v[k]) || (k !== 'meter' && !v[k]))])];
  if (wrong.length) {
    wrong.forEach(k => $('f-' + k).setAttribute('aria-invalid', 'true'));
    $('f-' + wrong[0]).focus();
    return toast(bad.length ? 'The marked field is not a number.' : d.type === 'start' ? 'Photograph the odometer or type the mileage.' : d.type === 'petrol' ? 'Mileage and litres are needed.' : 'Mileage and a meter reading or kWh are needed.');
  }
  $('save').disabled = true;
  if (await write(() => store.put('entries', d.id, toEntry(d, v)))) {
    if (S.draft === d) closeEntry();
    if (S.car !== d.car) pickCar(d.car);
    const i = calc.list.find(x => x.id === d.id);
    if (i) S.sel = d.id;
    render();
    toast(i ? `Saved. ${fmt(i.l100, 1)} L${i.kwh100 === null ? '' : ` and ${fmt(i.kwh100, 1)} kWh`} per 100 km.` : 'Saved.');
  } else if (S.draft === d) $('save').disabled = false;
}
async function removeEntry() {
  const { id: _, ...old } = S.entries.find(e => e.id === S.draft.id) || {}, id = S.draft.id;
  if (!old.type) return closeEntry();
  if (await write(() => store.del('entries', id))) { closeEntry(); toast('Entry deleted.', 'Undo', () => write(() => store.put('entries', id, old))); }
}

/* ---------- cars ---------- */
function pickCar(id) { S.car = id; S.sel = null; remember('car', id); render(); }

function carForm(c, key, done) {
  const guess = S.cars[0]?.currency || 'EUR';
  const f = (id, label, value, small, extra = {}) => el('label', { class: 'fld' }, label, el('input', { id: `car-${id}-${key}`, autocomplete: 'off', value: value ?? '', ...extra }), small ? el('small', {}, small) : '');
  const cur = c?.currency || guess;
  const form = el('form', { id: 'car-form-' + key, novalidate: true, style: 'padding:0' },
    f('name', 'Name', c?.name, '', { maxlength: 40 }),
    el('div', { class: 'two' },
      el('label', { class: 'fld' }, 'Currency', el('select', { id: 'car-cur-' + key }, [...new Set([cur, ...CURRENCIES])].map(x => el('option', { value: x, selected: x === cur }, x)))),
      f('kwh', 'Price per kWh at home', c?.kwhPrice, '', { inputmode: 'decimal' })),
    f('meter', 'Charging meter', c?.meter || 'Home', 'Cars charged on the same meter need the same name here, so each one gets only its own kWh.', { maxlength: 40 }),
    el('button', { class: 'btn main' }, c ? 'Save car' : 'Add car'));
  form.onsubmit = async ev => {
    ev.preventDefault();
    const val = id => $(`car-${id}-${key}`), name = val('name').value.trim(), kwhPrice = parseNum(val('kwh').value);
    const bad = !name ? val('name') : Number.isNaN(kwhPrice) ? val('kwh') : null;
    if (bad) { bad.setAttribute('aria-invalid', 'true'); bad.focus(); return toast(name ? 'The price is not a number.' : 'Give the car a name.'); }
    const id = c?.id || uid();
    if (!c) S.car = id;
    if (await write(() => store.put('cars', id, { name, currency: $('car-cur-' + key).value, kwhPrice, meter: val('meter').value.trim() || 'Home', created: c?.created || Date.now() }))) {
      pickCar(id);
      done?.();
      if (!c) newStart();
    }
  };
  return form;
}

function openCars(editing) {
  const close = () => $('cars').close();
  const head = (t, back) => el('div', { class: 'dhead' }, el('h2', { id: 'cars-title' }, t), el('button', { type: 'button', class: 'btn', onclick: back }, back === close ? 'Close' : 'Back'));
  const count = id => S.entries.filter(e => e.car === id).length;
  let body;
  if (editing) {
    const c = editing === 'new' ? null : editing, n = c ? count(c.id) : 0;
    const del = el('div', { class: 'btns' }, el('button', { type: 'button', class: 'btn bad', onclick: () => del.replaceChildren(
      el('p', { style: 'flex-basis:100%' }, `Delete ${c.name}${n ? ` and its ${n} ${n === 1 ? 'entry' : 'entries'}` : ''}? This cannot be undone.`),
      el('button', { type: 'button', class: 'btn', onclick: () => openCars(c) }, 'Keep'),
      el('button', { type: 'button', class: 'btn bad', onclick: ev => { ev.target.disabled = true; removeCar(c).then(() => openCars()); } }, 'Delete car')) }, 'Delete car'));
    body = [head(c ? 'Edit car' : 'Add a car', () => openCars()), carForm(c, 'edit', close),
      c && !S.entries.some(e => e.car === c.id && e.type === 'start') ? el('button', { type: 'button', class: 'btn', onclick: () => { pickCar(c.id); close(); newStart(); } }, 'Add starting mileage') : '', c ? del : ''];
  } else {
    body = [head('Your cars', close), ...S.cars.map(c => el('div', { class: 'carrow' },
      el('button', { type: 'button', class: 'pick', 'aria-current': String(c.id === S.car), onclick: () => { pickCar(c.id); close(); } }, el('b', {}, c.name), el('span', {}, `${count(c.id)} ${count(c.id) === 1 ? 'entry' : 'entries'}`)),
      el('button', { type: 'button', class: 'btn', 'aria-label': `Edit ${c.name}`, onclick: () => openCars(c) }, 'Edit'))),
      el('button', { type: 'button', class: 'btn main', onclick: () => openCars('new') }, 'Add a car'),
      store.signedIn?.() ? el('button', { type: 'button', class: 'btn', onclick: () => write(() => store.logout()) }, 'Sign out') : ''];
  }
  $('cars').replaceChildren(el('div', { class: 'pad' }, body));
  if (!$('cars').open) $('cars').showModal();
}
async function removeCar(c) {
  // The car goes last, so a failure half way leaves something that can be deleted again.
  await write(async () => {
    for (const e of S.entries.filter(x => x.car === c.id)) await store.del('entries', e.id);
    await store.del('cars', c.id);
  }, () => toast(`${c.name} deleted.`));
}

$('car-open').onclick = () => { if (S.loaded && S.cars.length) openCars(); };
document.querySelectorAll('[data-add]').forEach(b => { b.onclick = () => newEntry(b.dataset.add); });

if (!window.claude?.use) S.vision ??= false;
else visionReady().then(ok => {
  S.vision = ok;
  const s = $('shots');
  if (s) s.hidden = !ok;
});

/* A new version of the page reloads it: bring back the open form. */
const start = data => { S.draft ??= data?.draft ?? recall('draft'); if (S.loaded && S.draft && !$('entry').open && carOf(S.draft.car)) openEntry(); };
window.claude?.hot?.snapshot(() => ({ draft: S.draft }));
window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data);
