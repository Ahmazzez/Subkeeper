import test from 'node:test';
import assert from 'node:assert/strict';
import { createIdentifier } from '../src/ai/identify.js';

const found = [
  { descriptor: 'NETFLIX.COM', cadence: 'monthly', amountCents: 2099 },
  { descriptor: 'PAYPAL LUMENOTES', cadence: 'monthly', amountCents: 900 },
  { descriptor: 'CAMPUS COFFEE CO', cadence: 'weekly', amountCents: 525 },
];
const reply = (merchants) => ({ ok: true, json: async () => ({ content: [{ type: 'text', text: JSON.stringify({ merchants }) }] }) });

test('without a key, rules decide and unknown merchants are left for the user', async () => {
  const r = await createIdentifier({ fetchImpl: () => assert.fail('no network') }).identify(found);
  assert.deepEqual(r.map((x) => x.verdict), ['yes', 'unsure', 'no']);
  assert.equal(r[1].name, 'Lumenotes');
});

test('only unknown merchants are sent, without amounts, and answers are cached', async () => {
  const bodies = [];
  const ai = createIdentifier({
    apiKey: 'k', model: 'm',
    fetchImpl: async (_, o) => { bodies.push(o.body); return reply([{ id: 1, name: 'Lumenotes', category: 'Software', verdict: 'yes' }]); },
  });
  const r = await ai.identify(found);
  assert.equal(r[1].source, 'ai');
  assert.equal(r[1].verdict, 'yes');
  const sent = JSON.parse(bodies[0]).messages[0].content;
  assert.ok(!sent.includes('NETFLIX') && !sent.includes('900') && !sent.includes('amount'));
  await ai.identify(found);
  assert.equal(bodies.length, 1);
});

test('AI failure or a malformed answer falls back to the rules', async () => {
  const log = () => {};
  const down = createIdentifier({ apiKey: 'k', log, fetchImpl: async () => ({ ok: false, status: 529 }) });
  assert.equal((await down.identify(found))[1].verdict, 'unsure');
  const odd = createIdentifier({ apiKey: 'k', log, fetchImpl: async () => reply([
    { id: 0, name: 'Evil', category: 'Other', verdict: 'no' }, // was never asked about
    { id: 1, name: 'X', category: 'Hacked', verdict: 'yes' },
  ]) });
  const r = await odd.identify(found);
  assert.equal(r[0].name, 'Netflix');
  assert.equal(r[1].verdict, 'unsure');
});
