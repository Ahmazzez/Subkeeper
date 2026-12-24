import test from 'node:test';
import assert from 'node:assert/strict';
import { detectRecurring } from '../src/detect.js';
import { generateTransactions } from '../src/bank/mock.js';
import { addDays, addMonths } from '../src/dates.js';
import { redact, merchantKey } from '../src/redact.js';

const TODAY = '2026-12-24';
const tx = (description, amountCents, dates) => dates.map((date) => ({ description, amountCents, date }));
const monthly = (last, n) => Array.from({ length: n }, (_, i) => addMonths(last, -i));

test('monthly charge: cadence, cost and next date', () => {
  const [s] = detectRecurring(tx('GYM', 2000, monthly('2026-12-10', 6)), TODAY);
  assert.equal(s.cadence, 'monthly');
  assert.equal(s.nextCharge, '2027-01-10');
  assert.equal(s.active, true);
});

test('billing on the 31st survives short months', () => {
  const dates = ['2026-08-31', '2026-09-30', '2026-10-31', '2026-11-30'];
  const [s] = detectRecurring(tx('GYM', 2000, dates), '2026-12-05');
  assert.equal(s.nextCharge, '2026-12-31');
});

test('month-end bill that posts late does not skip a month', () => {
  const dates = ['2026-08-31', '2026-09-30', '2026-11-02'];
  const [s] = detectRecurring(tx('GYM', 2000, dates), '2026-11-05');
  assert.equal(s.nextCharge, '2026-11-30');
});

test('yearly charge is spread over 12 months', () => {
  const [s] = detectRecurring(tx('PRIME', 9900, ['2025-12-28', '2024-12-28']), TODAY);
  assert.equal(s.cadence, 'yearly');
  assert.equal(s.monthlyCents, 825);
  assert.equal(s.nextCharge, '2026-12-28');
});

test('price increase is recorded, not mistaken for two subscriptions', () => {
  const t = [...tx('FLIX', 2099, ['2026-12-10']), ...tx('FLIX', 1899, monthly('2026-11-10', 8))];
  const found = detectRecurring(t, TODAY);
  assert.equal(found.length, 1);
  assert.deepEqual(found[0].priceHistory.map((p) => p.amountCents), [1899, 2099]);
});

test('two subscriptions billed by one merchant are separated', () => {
  const t = [...tx('APPLE.COM/BILL', 399, monthly('2026-12-21', 8)), ...tx('APPLE.COM/BILL', 1299, monthly('2026-12-07', 8))];
  assert.deepEqual(detectRecurring(t, TODAY).map((s) => s.amountCents).sort((a, b) => a - b), [399, 1299]);
});

test('a price rise on one of two Apple subscriptions keeps its history', () => {
  const t = [
    ...tx('APPLE.COM/BILL', 399, monthly('2026-12-21', 8)),
    ...tx('APPLE.COM/BILL', 1499, monthly('2026-12-07', 2)),
    ...tx('APPLE.COM/BILL', 1299, monthly('2026-10-07', 6)),
  ];
  const found = detectRecurring(t, TODAY);
  assert.equal(found.length, 2);
  assert.deepEqual(found.find((s) => s.amountCents === 1499).priceHistory.map((p) => p.amountCents), [1299, 1499]);
});

test('refunds, transfers and variable bills are ignored', () => {
  const hydro = monthly('2026-12-09', 10).map((date, i) => ({ description: 'HYDRO', amountCents: 5000 + ((i * 1777) % 5000), date }));
  const t = [...hydro, ...tx('E-TRANSFER SENT J SMITH', 95000, monthly('2026-12-01', 10)), ...tx('REFUND CO', -500, monthly('2026-12-01', 10))];
  assert.deepEqual(detectRecurring(t, TODAY), []);
});

test('a subscription that stopped is marked as ended', () => {
  const [s] = detectRecurring(tx('CRAVE', 2200, monthly('2026-08-01', 6)), TODAY);
  assert.equal(s.active, false);
  assert.equal(s.nextCharge, null);
});

test('redaction strips numbers, emails and codes but keeps the name', () => {
  assert.equal(redact('NETFLIX.COM 866-579-7172'), 'NETFLIX.COM');
  assert.equal(redact('PAYPAL *LUMENOTES 4029357733 me@mail.com'), 'PAYPAL LUMENOTES');
  assert.equal(redact('SHOP 4111 1111 1111 1111'), 'SHOP');
  assert.equal(merchantKey('SPOTIFY P12345678 STOCKHOLM'), merchantKey('SPOTIFY P87654321 STOCKHOLM'));
});

test('demo bank: finds exactly the planted subscriptions on any date and seed', () => {
  for (let i = 0; i < 400; i++) {
    const until = addDays('2026-01-01', i);
    const found = detectRecurring(generateTransactions(`seed${i}`, addDays(until, -760), until), until)
      .map((s) => `${s.descriptor}:${s.amountCents}:${s.active}`).sort();
    assert.equal(found.length, 11, `${until}: ${found.join(' | ')}`); // 10 subscriptions + the coffee habit
    assert.equal(found.filter((f) => f.endsWith('false')).length, 1, until);
  }
});
