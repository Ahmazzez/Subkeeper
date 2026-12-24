// Finds repeating charges. Pure maths, no AI: given the same transactions it always
// gives the same answer, and the AI never decides how much something costs.
import { addDays, addMonths, daysBetween } from './dates.js';
import { isPrivateTransfer, merchantKey, redact } from './redact.js';

export const CADENCES = {
  weekly: { min: 6, max: 8, needs: 4, grace: 4, perMonth: 52 / 12 },
  monthly: { min: 26, max: 35, needs: 3, grace: 10, perMonth: 1, months: 1 },
  quarterly: { min: 86, max: 97, needs: 3, grace: 20, perMonth: 1 / 3, months: 3 },
  yearly: { min: 355, max: 376, needs: 2, grace: 30, perMonth: 1 / 12, months: 12 },
};

const SAME_PRICE = 0.05; // within 5% counts as unchanged (covers exchange-rate wobble)
const samePrice = (a, b) => Math.abs(a - b) <= Math.max(a, b) * SAME_PRICE;

/** Which rhythm do these charges follow, if any? */
export function findCadence(charges) {
  const gaps = charges.slice(1).map((c, i) => daysBetween(charges[i].date, c.date));
  for (const [name, c] of Object.entries(CADENCES)) {
    if (charges.length < c.needs) continue;
    const onBeat = gaps.filter((g) => g >= c.min && g <= c.max).length;
    if (onBeat / gaps.length >= 0.8) return name;
  }
  return null;
}

/** A subscription keeps its price for long stretches. Groceries and hydro bills don't. */
function steadyPrice(charges) {
  let changes = 0;
  for (let i = 1; i < charges.length; i++) {
    if (!samePrice(charges[i - 1].amountCents, charges[i].amountCents)) changes++;
  }
  return changes <= Math.max(1, Math.floor(charges.length / 8));
}

/**
 * Split one merchant's charges by exact price, for merchants that bill several things
 * (Apple). A group that starts when another stops, on the same rhythm, is a price change.
 */
function splitByPrice(charges) {
  const groups = [];
  for (const c of charges) {
    const g = groups.find((x) => x[0].amountCents === c.amountCents);
    g ? g.push(c) : groups.push([c]);
  }
  if (groups.length > 6) return []; // many different prices is shopping, not subscriptions
  const merged = [];
  for (const g of groups) {
    const before = merged.find((m) => {
      const ratio = g[0].amountCents / m.at(-1).amountCents;
      return m.at(-1).date < g[0].date && ratio > 0.6 && ratio < 1.6 && findCadence([...m, ...g]);
    });
    before ? before.push(...g) : merged.push([...g]);
  }
  return merged;
}

function billingDay(charges) {
  const days = charges.map((c) => Number(c.date.slice(8)));
  if (Math.max(...days) >= 29) return Math.max(...days);
  const count = new Map();
  for (const d of days) count.set(d, (count.get(d) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
}

function nextCharge(charges, cadence, today) {
  const last = charges.at(-1).date;
  const { months } = CADENCES[cadence];
  if (!months) {
    let d = addDays(last, 7);
    while (d < today) d = addDays(d, 7);
    return d;
  }
  const day = billingDay(charges);
  // A charge posted just after month end belongs to the previous month's billing day.
  const base = day - Number(last.slice(8)) > 15 ? addMonths(last, -1, day) : last;
  let n = months;
  let d = addMonths(base, n, day);
  while (d < today) d = addMonths(base, (n += months), day);
  return d;
}

/** One entry per price period, oldest first. */
function priceHistory(charges) {
  const out = [];
  for (const { date, amountCents } of charges) {
    if (!out.length || out.at(-1).amountCents !== amountCents) out.push({ date, amountCents });
  }
  return out;
}

function describe(key, charges, cadence, today) {
  const last = charges.at(-1);
  const c = CADENCES[cadence];
  const typicalGap = c.months ? daysBetween(last.date, addMonths(last.date, c.months)) : 7;
  const active = daysBetween(last.date, today) <= typicalGap + c.grace;
  return {
    key,
    descriptor: redact(last.description),
    cadence,
    amountCents: last.amountCents,
    monthlyCents: Math.round(last.amountCents * c.perMonth),
    chargeCount: charges.length,
    firstCharge: charges[0].date,
    lastCharge: last.date,
    nextCharge: active ? nextCharge(charges, cadence, today) : null,
    active,
    priceHistory: priceHistory(charges),
  };
}

export function detectRecurring(transactions, today) {
  const byMerchant = new Map();
  for (const t of transactions) {
    if (t.amountCents <= 0 || t.date > today || isPrivateTransfer(t.description)) continue;
    const key = merchantKey(t.description);
    if (!key) continue;
    byMerchant.has(key) ? byMerchant.get(key).push(t) : byMerchant.set(key, [t]);
  }

  const found = [];
  for (const [key, charges] of byMerchant) {
    charges.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const whole = steadyPrice(charges) && findCadence(charges);
    if (whole) {
      found.push(describe(key, charges, whole, today));
      continue;
    }
    const parts = splitByPrice(charges)
      .map((g) => [g, findCadence(g)])
      .filter(([, cadence]) => cadence);
    // The parts must explain nearly everything the merchant charged, or it's coincidence.
    const explained = parts.reduce((n, [g]) => n + g.length, 0);
    if (explained / charges.length < 0.8) continue;
    for (const [g, cadence] of parts) {
      found.push(describe(`${key}|${g[0].amountCents}`, g, cadence, today));
    }
  }
  return found;
}
