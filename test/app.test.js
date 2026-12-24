import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { createApp } from '../src/app.js';
import { createBankProvider } from '../src/bank/index.js';
import { createIdentifier } from '../src/ai/identify.js';
import { createSync } from '../src/sync.js';
import { createVault } from '../src/crypto.js';
import { loadConfig } from '../src/config.js';
import { openStore } from '../src/store.js';

const today = () => '2026-12-24';

async function start(t) {
  const dir = mkdtempSync(join(tmpdir(), 'subkeeper-'));
  const store = openStore(join(dir, 'test.db'), createVault(randomBytes(32)));
  const bank = createBankProvider();
  const sync = createSync({ store, bank, identifier: createIdentifier({}), today });
  const server = createApp({ config: { production: false, origin: null }, store, bank, sync, today });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { server.closeAllConnections(); server.close(); store.close(); rmSync(dir, { recursive: true }); });

  const client = () => {
    let cookie = '';
    return async (path, body, headers = {}) => {
      const res = await fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers: { origin: base, cookie, ...(body && { 'content-type': 'application/json' }), ...headers },
        body: body && JSON.stringify(body),
      });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      return { status: res.status, body: await res.json(), set, headers: res.headers };
    };
  };
  const connect = async (c) => {
    const { body } = await c('/api/bank/consent', { institutionId: 'maple' });
    return (await c('/api/bank/connect', body)).body;
  };
  return { client, connect, dir, sync, store };
}
const ACCOUNT = { email: 'a@example.com', password: 'correct horse battery' };

test('connecting a bank finds everything with no further input', async (t) => {
  const { client, connect } = await start(t);
  const c = client();
  await c('/api/demo', {});
  const s = await connect(c);
  assert.deepEqual(s.subscriptions.map((x) => x.name).sort(),
    ['Amazon Prime', 'Apple', 'Apple', 'Dropbox', 'Fit4Less', 'Google One', 'Netflix', 'Spotify']);
  assert.deepEqual(s.ended.map((x) => x.name), ['Crave']);
  assert.deepEqual(s.review.map((x) => x.name), ['Lumenotes']);
  assert.deepEqual(s.alerts.map((a) => a.type).sort(), ['overlap', 'price-rise', 'yearly-renewal']);
  assert.equal(s.monthlyCents, 2099 + 1269 + 1299 + 399 + 1299 + 279 + 1807 + 825);
});

test('decisions change the totals and survive a sync', async (t) => {
  const { client, connect } = await start(t);
  const c = client();
  await c('/api/demo', {});
  const s = await connect(c);
  const id = (name) => [...s.subscriptions, ...s.review].find((x) => x.name === name).id;
  await c('/api/decide', { id: id('Lumenotes'), decision: 'confirmed' });
  await c('/api/decide', { id: id('Netflix'), decision: 'cancelling' });
  const after = (await c('/api/sync', {})).body;
  assert.equal(after.monthlyCents, s.monthlyCents + 900 - 2099);
  assert.equal(after.savingCents, 2099);
  assert.equal(after.review.length, 0);
  assert.ok(!after.upcoming.some((u) => u.name === 'Netflix'));
});

test('one user cannot touch another user\'s data', async (t) => {
  const { client, connect } = await start(t);
  const [a, b] = [client(), client()];
  await a('/api/demo', {});
  await b('/api/demo', {});
  const s = await connect(a);
  assert.equal((await b('/api/decide', { id: s.subscriptions[0].id, decision: 'dismissed' })).status, 404);
  assert.equal((await b('/api/bank/disconnect', { id: s.connections[0].id })).status, 404);
  assert.equal((await b('/api/state')).body.subscriptions.length, 0);
});

test('sign-up, wrong password, sign-out and sign-in', async (t) => {
  const { client } = await start(t);
  const c = client();
  const r = await c('/api/signup', ACCOUNT);
  assert.match(r.set, /HttpOnly; SameSite=Strict/);
  assert.equal((await c('/api/state')).body.user.email, ACCOUNT.email);
  await c('/api/logout', {});
  assert.equal((await c('/api/state')).status, 401);
  assert.equal((await c('/api/login', { ...ACCOUNT, password: 'wrong password' })).status, 401);
  assert.equal((await c('/api/login', ACCOUNT)).status, 200);
  assert.equal((await client()('/api/signup', { ...ACCOUNT, password: 'short' })).status, 400);
});

test('repeated password guesses are blocked', async (t) => {
  const { client } = await start(t);
  const c = client();
  let status;
  for (let i = 0; i < 11; i++) ({ status } = await c('/api/login', ACCOUNT));
  assert.equal(status, 429);
});

test('requests from other sites and non-JSON bodies are refused', async (t) => {
  const { client } = await start(t);
  const c = client();
  assert.equal((await c('/api/demo', {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await c('/api/demo', {}, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await c('/../package.json')).status, 404);
});

test('nothing readable about spending reaches the disk', async (t) => {
  const { client, connect, dir } = await start(t);
  const c = client();
  await c('/api/demo', {});
  await connect(c);
  const bytes = readdirSync(dir).map((f) => readFileSync(join(dir, f), 'latin1')).join('');
  for (const word of ['NETFLIX', 'Netflix', 'LOBLAWS', 'J SMITH', 'access-']) assert.ok(!bytes.includes(word), word);
});

test('deleting an account needs the password and removes everything', async (t) => {
  const { client, connect, store } = await start(t);
  const c = client();
  await c('/api/signup', ACCOUNT);
  await connect(c);
  assert.equal((await c('/api/account/delete', { password: 'nope' })).status, 401);
  assert.equal((await c('/api/account/delete', { password: ACCOUNT.password })).status, 200);
  assert.equal(store.userByEmail(ACCOUNT.email), undefined);
  assert.equal(store.allConnections().length, 0);
});

test('encrypted data is tied to its owner', () => {
  const v = createVault(randomBytes(32));
  const sealed = v.seal({ a: 1 }, 'user1');
  assert.deepEqual(v.open(sealed, 'user1'), { a: 1 });
  assert.throws(() => v.open(sealed, 'user2'));
});

test('production refuses to start without its secrets', () => {
  const dir = mkdtempSync(join(tmpdir(), 'subkeeper-'));
  assert.throws(() => loadConfig({ NODE_ENV: 'production' }, dir), /ENCRYPTION_KEY/);
  rmSync(dir, { recursive: true });
});
