// Calendar-date helpers. Dates are 'YYYY-MM-DD' strings so time zones can't shift them.
const DAY = 86_400_000;

export const toMs = (iso) => Date.parse(`${iso}T00:00:00Z`);
export const fromMs = (ms) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (iso, n) => fromMs(toMs(iso) + n * DAY);
export const daysBetween = (a, b) => Math.round((toMs(b) - toMs(a)) / DAY);

/** Today's date where the server runs. */
export function today(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** Add months, clamping to month end (Jan 31 + 1 = Feb 28). `day` restores the billing day. */
export function addMonths(iso, n, day = Number(iso.slice(8))) {
  const [y, m] = iso.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(day, last));
  return first.toISOString().slice(0, 10);
}
