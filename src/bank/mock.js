// A pretend bank. It invents two years of realistic, messy transactions so the whole
// automatic flow can be exercised with no real accounts involved.
import { randomBytes, createHash } from 'node:crypto';
import { addDays, addMonths, daysBetween, toMs } from '../dates.js';

const INSTITUTIONS = [
  { id: 'maple', name: 'Maple Demo Bank' },
  { id: 'north', name: 'Northern Demo Credit Union' },
];
const CONSENT_TTL_MS = 5 * 60_000;

function rng(seedText) {
  let s = createHash('sha256').update(seedText).digest().readUInt32LE(0);
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// lastAgo: days since the latest charge. prices: newest first, [cents, how many charges].
const SUBSCRIPTIONS = [
  { every: 'month', lastAgo: 12, d: (r) => `NETFLIX.COM ${ref(r, 10)} ON`, prices: [[2099, 1], [1899, 99]] },
  { every: 'month', lastAgo: 24, d: (r) => `SPOTIFY P${ref(r, 8)} STOCKHOLM`, prices: [[1269, 99]] },
  { every: 'month', lastAgo: 8, d: (r) => `DROPBOX*${ref(r, 9)} DUBLIN`, prices: [[1299, 99]], max: 9 },
  { every: 'month', lastAgo: 3, d: () => 'APPLE.COM/BILL 866-712-7753', prices: [[399, 99]] },
  { every: 'month', lastAgo: 17, d: () => 'APPLE.COM/BILL 866-712-7753', prices: [[1299, 99]], max: 14 },
  { every: 'month', lastAgo: 21, d: (r) => `GOOGLE *Google One ${ref(r, 6)}`, prices: [[279, 99]] },
  { every: 'month', lastAgo: 27, d: () => 'FIT4LESS #0427 OTTAWA ON', prices: [[1807, 99]] },
  { every: 'month', lastAgo: 14, d: (r) => `PAYPAL *LUMENOTES ${ref(r, 7)}`, prices: [[900, 99]], max: 7 },
  { every: 'year', lastAgo: 361, d: (r) => `AMZN Prime CA*${ref(r, 7)}`, prices: [[9900, 99]] },
  { every: 'month', lastAgo: 143, d: () => 'CRAVE TORONTO ON', prices: [[2200, 99]] },
];

const ref = (r, n) => Array.from({ length: n }, () => Math.floor(r() * 10)).join('');

/** Charges that would land on a weekend post on the next Monday, as real ones often do. */
function weekday(iso) {
  const dow = new Date(toMs(iso)).getUTCDay();
  return addDays(iso, dow === 6 ? 2 : dow === 0 ? 1 : 0);
}

export function generateTransactions(seed, since, until) {
  const out = [];
  const r = rng(seed);
  const add = (date, description, amountCents) => {
    if (date >= since && date <= until) out.push({ date, description, amountCents });
  };

  for (const s of SUBSCRIPTIONS) {
    const anchor = addDays(until, -s.lastAgo);
    const step = s.every === 'year' ? 12 : 1;
    let tier = 0;
    let used = 0;
    for (let i = 0; i < (s.max ?? 99); i++) {
      const due = addMonths(anchor, -i * step);
      if (due < since) break;
      if (used >= s.prices[tier][1]) { tier++; used = 0; }
      add(weekday(due), s.d(r), s.prices[tier][0]);
      used++;
    }
  }

  // Everyday spending that must NOT be reported as a subscription.
  const span = daysBetween(since, until);
  for (let i = 0; i <= span; i++) {
    const day = addDays(since, i);
    const dow = new Date(toMs(day)).getUTCDay();
    if (r() < 0.3) add(day, `LOBLAWS #${ref(r, 4)} OTTAWA ON`, 1500 + Math.floor(r() * 11000));
    if (r() < 0.35) add(day, `TIM HORTONS #${ref(r, 4)}`, 189 + Math.floor(r() * 900));
    if (r() < 0.07) add(day, `UBER *TRIP ${ref(r, 5)}`, 900 + Math.floor(r() * 2600));
    if (dow === 5) add(day, 'CAMPUS COFFEE CO', 525); // a weekly habit at a fixed price
    if (day.endsWith('-01')) add(day, 'E-TRANSFER SENT J SMITH RENT', 95000);
    if (day.endsWith('-09')) add(day, 'HYDRO OTTAWA BILL PMT', 4800 + Math.floor(r() * 5200));
    if (day.endsWith('-15')) add(day, 'PAYROLL DEPOSIT', -128000);
  }

  return out
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((t, i) => ({ id: `tx_${i}`, ...t }));
}

export class MockBank {
  #consents = new Map();

  institutions() { return INSTITUTIONS; }

  async createConsent(institutionId) {
    const institution = INSTITUTIONS.find((i) => i.id === institutionId);
    if (!institution) throw new Error('Unknown institution');
    for (const [k, v] of this.#consents) if (v.expires < Date.now()) this.#consents.delete(k);
    const publicToken = `public-${randomBytes(18).toString('base64url')}`;
    this.#consents.set(publicToken, { institution, expires: Date.now() + CONSENT_TTL_MS });
    return { publicToken };
  }

  async exchange(publicToken) {
    const consent = this.#consents.get(publicToken);
    this.#consents.delete(publicToken);
    if (!consent || consent.expires < Date.now()) throw new Error('Consent expired');
    return { accessToken: `access-${randomBytes(24).toString('base64url')}`, institution: consent.institution };
  }

  async transactions(accessToken, { since, until }) {
    return generateTransactions(accessToken, since, until);
  }

  async revoke() {}
}
