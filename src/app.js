import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { checkPassword, hashPassword, hashToken, newToken } from './crypto.js';
import { buildOverview } from './overview.js';
import { today as todayFn } from './dates.js';

const SESSION_MS = 14 * 86_400_000;
const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
// A fixed list, so no request path ever reaches the file system.
const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};
const HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cache-control': 'no-store',
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/** At most `max` attempts per key in each window. */
function limiter(max, windowMs) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.until < now) hits.delete(k);
    let h = hits.get(key);
    if (!h || h.until < now) hits.set(key, (h = { n: 0, until: now + windowMs }));
    if (++h.n > max) throw new HttpError(429, 'Too many tries. Wait 15 minutes and try again.');
  };
}

async function readJson(req) {
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'Send JSON');
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    if ((size += c.length) > 10_000) throw new HttpError(413, 'Request too large');
    chunks.push(c);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  } catch { /* fall through */ }
  throw new HttpError(400, 'Invalid JSON');
}

function credentials({ email, password }) {
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || email.length > 254) {
    throw new HttpError(400, 'Enter a valid email address.');
  }
  if (typeof password !== 'string' || password.length > 200) throw new HttpError(400, 'Enter your password.');
  return { email: email.trim().toLowerCase(), password };
}

export function createApp({ config, store, bank, sync, aiEnabled = false, today = todayFn }) {
  const cookie = config.production ? '__Host-session' : 'session';
  const flags = `Path=/; HttpOnly; SameSite=Strict${config.production ? '; Secure' : ''}`;
  const limitAuth = limiter(10, 15 * 60_000);
  const limitIp = limiter(40, 15 * 60_000);

  const tokenOf = (req) => (req.headers.cookie ?? '').split(/;\s*/)
    .find((c) => c.startsWith(`${cookie}=`))?.slice(cookie.length + 1);

  function signIn(res, userId) {
    const token = newToken();
    store.createSession(hashToken(token), userId, Date.now() + SESSION_MS);
    res.setHeader('set-cookie', `${cookie}=${token}; ${flags}; Max-Age=${SESSION_MS / 1000}`);
  }

  function checkOrigin(req) {
    const { origin, host } = req.headers;
    const ok = config.origin ? origin === config.origin : origin === `http://${host}`;
    if (!ok) throw new HttpError(403, 'Request came from another site');
  }

  function state(userId) {
    const user = store.userById(userId);
    const strip = ({ key, descriptor, connectionId, ...s }) => ({ ...s, seenAs: descriptor });
    const o = buildOverview(store.subscriptions(userId), today());
    return {
      user: { email: user.email, demo: !user.email },
      aiEnabled,
      institutions: bank.institutions(),
      connections: store.connections(userId),
      ...o,
      subscriptions: o.subscriptions.map(strip), ended: o.ended.map(strip), review: o.review.map(strip),
    };
  }

  const open = {
    async 'POST /api/signup'({ res, body }) {
      const { email, password } = credentials(body);
      if (password.length < 10) throw new HttpError(400, 'Use at least 10 characters for your password.');
      limitAuth(email);
      const hash = await hashPassword(password);
      if (store.userByEmail(email)) throw new HttpError(409, 'That email already has an account. Sign in instead.');
      signIn(res, store.createUser(email, hash));
    },
    async 'POST /api/login'({ res, body }) {
      const { email, password } = credentials(body);
      limitAuth(email);
      const user = store.userByEmail(email);
      if (!(await checkPassword(password, user?.password))) throw new HttpError(401, 'Wrong email or password.');
      signIn(res, user.id);
    },
    async 'POST /api/demo'({ res }) { signIn(res, store.createUser(null, null)); },
  };

  const own = {
    'GET /api/state': ({ userId }) => state(userId),
    'POST /api/logout'({ req, res }) {
      store.deleteSession(hashToken(tokenOf(req)));
      res.setHeader('set-cookie', `${cookie}=; ${flags}; Max-Age=0`);
    },
    // With a real provider, its own pop-up runs here and hands the page a public token.
    'POST /api/bank/consent'({ body }) {
      if (!bank.institutions().some((i) => i.id === body.institutionId)) throw new HttpError(400, 'Choose a bank.');
      return bank.createConsent(body.institutionId);
    },
    async 'POST /api/bank/connect'({ userId, body }) {
      let link;
      try { link = await bank.exchange(String(body.publicToken)); } catch { throw new HttpError(400, 'That connection expired. Try again.'); }
      const id = store.addConnection(userId, link.institution.name, link.accessToken);
      await sync.syncConnection(userId, id);
      return state(userId);
    },
    async 'POST /api/sync'({ userId }) { await sync.syncUser(userId); return state(userId); },
    'POST /api/decide'({ userId, body }) {
      const s = store.subscription(userId, String(body.id));
      if (!s) throw new HttpError(404, 'Subscription not found');
      if (!['confirmed', 'dismissed', 'cancelling', null].includes(body.decision)) throw new HttpError(400, 'Unknown choice');
      store.updateSubscription(userId, { ...s, decision: body.decision, decidedOn: today() });
      return state(userId);
    },
    async 'POST /api/bank/disconnect'({ userId, body }) {
      const c = store.connection(userId, String(body.id));
      if (!c) throw new HttpError(404, 'Connection not found');
      await bank.revoke(c.accessToken);
      store.deleteConnection(userId, c.id);
      return state(userId);
    },
    async 'POST /api/account/delete'({ userId, body, res }) {
      const user = store.userById(userId);
      if (user.email) {
        limitAuth(user.email);
        if (!(await checkPassword(String(body.password ?? ''), user.password))) throw new HttpError(401, 'Wrong password.');
      }
      for (const { id } of store.connections(userId)) await bank.revoke(store.connection(userId, id).accessToken);
      store.deleteUser(userId);
      res.setHeader('set-cookie', `${cookie}=; ${flags}; Max-Age=0`);
    },
  };

  async function handle(req, res) {
    for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
    if (config.production) res.setHeader('strict-transport-security', 'max-age=31536000');
    const path = req.url.split('?')[0];

    if (req.method === 'GET' && Object.hasOwn(FILES, path)) {
      const [file, type] = FILES[path];
      res.setHeader('content-type', type);
      return res.end(await readFile(PUBLIC + file));
    }

    const route = `${req.method} ${path}`;
    const isOpen = Object.hasOwn(open, route);
    if (!isOpen && !Object.hasOwn(own, route)) throw new HttpError(404, 'Not found');

    let userId;
    if (isOpen) limitIp(req.socket.remoteAddress);
    else {
      const token = tokenOf(req);
      userId = token && store.sessionUser(hashToken(token));
      if (!userId) throw new HttpError(401, 'Please sign in.');
    }
    let body;
    if (req.method !== 'GET') { checkOrigin(req); body = await readJson(req); }
    const result = await (isOpen ? open : own)[route]({ req, res, body, userId });
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(result ?? { ok: true }));
  }

  return createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (!(err instanceof HttpError)) console.error(err);
      if (res.headersSent) return res.destroy();
      res.statusCode = err instanceof HttpError ? err.status : 500;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ error: err instanceof HttpError ? err.message : 'Something went wrong on our side. Try again.' }));
    });
  });
}
