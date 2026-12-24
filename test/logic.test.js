import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNum, completePetrol, petrolMismatch, chargeEnergy, intervals, summary, odoConflict, toCsv } from '../public/js/logic.js';

const cars = [{ id: 'a', name: 'A', currency: 'EUR' }, { id: 'b', name: 'B', currency: 'EUR' }];
let n = 0;
const day = d => `2026-01-${String(d).padStart(2, '0')}T10:00`;
const fill = (d, odo, liters, x = {}) => ({ id: 'e' + ++n, car: 'a', type: 'petrol', date: day(d), odo, liters, total: liters * 2, full: true, ...x });
const chg = (d, odo, x = {}) => ({ id: 'e' + ++n, car: 'a', type: 'charge', date: day(d), odo, kwhPrice: 0.5, ...x });
const run = es => intervals('a', es, chargeEnergy(cars, es));

test('numbers as people type them', () => {
  assert.equal(parseNum('41,37'), 41.37);
  assert.equal(parseNum('1.879'), 1.879);
  assert.equal(parseNum('1.234,56'), 1234.56);
  assert.equal(parseNum('1,234.56'), 1234.56);
  assert.equal(parseNum('45.230', true), 45230);
  assert.equal(parseNum('45 230', true), 45230);
  assert.equal(parseNum('1.234.567'), 1234567);
  assert.equal(parseNum(''), null);
  assert.ok(Number.isNaN(parseNum('abc')));
  assert.ok(Number.isNaN(parseNum('-5')));
});

test('third petrol value is derived, a misread digit is noticed', () => {
  assert.equal(completePetrol({ liters: 40, price: 1.8 }).total, 72);
  assert.equal(completePetrol({ liters: 40, total: 72 }).price, 1.8);
  assert.equal(completePetrol({ price: 1.8, total: 72 }).liters, 40);
  assert.equal(petrolMismatch({ liters: 41.37, price: 1.879, total: 77.73 }), false);
  assert.equal(petrolMismatch({ liters: 47.37, price: 1.879, total: 77.73 }), true);
});

test('average at each fill covers petrol and electricity since the last one', () => {
  const r = run([fill(1, 1000, 30), chg(2, 1100, { kwh: 10 }), chg(3, 1300, { kwh: 8 }), fill(5, 1500, 20), fill(9, 1900, 24)]);
  assert.equal(r.length, 2);
  assert.equal(r[0].l100, 4);
  assert.ok(Math.abs(r[0].kwh100 - 3.6) < 1e-9);
  assert.equal(r[0].cost, 49);
  assert.equal(r[1].l100, 6);
  assert.equal(r[1].kwh100, 0);
  const s = summary(r);
  assert.ok(Math.abs(s.l100 - 44 / 9) < 1e-9);
  assert.ok(Math.abs(s.kwh100 - 2) < 1e-9);
});

test('part fills carry into the next full tank', () => {
  const r = run([fill(1, 1000, 30), fill(2, 1200, 10, { full: false }), fill(3, 1500, 15)]);
  assert.equal(r.length, 1);
  assert.equal(r[0].l100, 5);
});

test('a missed fill restarts the count', () => {
  const r = run([fill(1, 1000, 30), fill(3, 2500, 30, { missed: true }), fill(5, 3000, 25)]);
  assert.deepEqual(r.map(i => i.l100), [5]);
});

test('counter readings become kWh, also when two cars share a meter', () => {
  const es = [chg(1, 100, { meter: 500 }), chg(2, 200, { meter: 512.5 }), chg(3, 50, { car: 'b', meter: 520 }), chg(4, 300, { meter: 526 })];
  const m = chargeEnergy(cars, es);
  assert.deepEqual(es.map(e => m.get(e.id).kwh), [null, 12.5, 7.5, 6]);
  const own = chargeEnergy([cars[0], { ...cars[1], meter: 'Garage' }], es);
  assert.deepEqual(es.map(e => own.get(e.id).kwh), [null, 12.5, null, 13.5]);
});

test('before/after readings win over the previous reading', () => {
  const es = [chg(1, 100, { meter: 500 }), chg(2, 200, { meterStart: 540, meter: 550 })];
  assert.equal(chargeEnergy(cars, es).get(es[1].id).kwh, 10);
});

test('an unknown charge hides electricity instead of understating it', () => {
  const r = run([fill(1, 1000, 30), chg(2, 1100, { meter: 500 }), fill(3, 1500, 20)]);
  assert.equal(r[0].kwh100, null);
  assert.equal(r[0].cost100, null);
  assert.equal(r[0].l100, 4);
});

test('mileage that runs backwards is found', () => {
  const es = [fill(1, 1000, 30), fill(5, 1500, 20)];
  assert.equal(odoConflict({ id: 'x', car: 'a', date: day(6), odo: 1400 }, es), es[1]);
  assert.equal(odoConflict({ id: 'x', car: 'a', date: day(6), odo: 1600 }, es), null);
});

test('csv quotes and neutralises formulas', () => {
  const es = [fill(1, 1000, 30, { note: '=1+1, "x"' })];
  assert.match(toCsv(cars, es, chargeEnergy(cars, es)), /"'=1\+1, ""x"""$/);
});

test('a starting mileage counts as the first full tank only when the tank was full', () => {
  const start = full => ({ id: 's' + full, car: 'a', type: 'start', date: day(1), odo: 1000, full });
  assert.deepEqual(run([start(true), fill(5, 1500, 20)]).map(i => i.l100), [4]);
  assert.deepEqual(run([start(false), fill(5, 1500, 20)]), []);
});
