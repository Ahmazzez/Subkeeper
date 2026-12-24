// Turns stored subscriptions into what the dashboard shows.
import { CADENCES } from './detect.js';
import { addDays, addMonths, daysBetween } from './dates.js';

const OVERLAP = ['Music', 'Cloud storage'];

export function buildOverview(subs, today) {
  const isSub = (s) => s.decision !== 'dismissed' && (s.verdict === 'yes' || ['confirmed', 'cancelling'].includes(s.decision));
  const listed = subs.filter(isSub).sort((a, b) => b.monthlyCents - a.monthlyCents || a.name.localeCompare(b.name));
  const paying = listed.filter((s) => s.active && s.decision !== 'cancelling');
  const cancelling = listed.filter((s) => s.active && s.decision === 'cancelling');
  const sum = (xs) => xs.reduce((n, s) => n + s.monthlyCents, 0);

  const until = addDays(today, 30);
  const upcoming = [];
  for (const s of paying) {
    const day = Number(s.nextCharge.slice(8));
    const { months } = CADENCES[s.cadence];
    const nth = (i) => (months ? addMonths(s.nextCharge, i * months, day) : addDays(s.nextCharge, 7 * i));
    for (let i = 0; nth(i) <= until; i++) {
      if (nth(i) >= today) upcoming.push({ id: s.id, name: s.name, date: nth(i), amountCents: s.amountCents });
    }
  }
  upcoming.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : b.amountCents - a.amountCents));

  const alerts = [];
  for (const s of listed.filter((x) => x.active)) {
    if (s.decision === 'cancelling') {
      if (s.lastCharge > s.decidedOn) alerts.push({ type: 'still-charging', id: s.id, name: s.name, amountCents: s.amountCents, date: s.lastCharge });
      continue;
    }
    const [prev, now] = s.priceHistory.slice(-2);
    if (now && now.amountCents > prev.amountCents && daysBetween(now.date, today) <= 90) {
      alerts.push({ type: 'price-rise', id: s.id, name: s.name, fromCents: prev.amountCents, toCents: now.amountCents, date: now.date });
    }
    if (s.cadence === 'yearly' && daysBetween(today, s.nextCharge) <= 30) {
      alerts.push({ type: 'yearly-renewal', id: s.id, name: s.name, amountCents: s.amountCents, date: s.nextCharge });
    }
  }
  for (const category of OVERLAP) {
    const same = paying.filter((s) => s.category === category);
    if (same.length > 1) alerts.push({ type: 'overlap', category, names: same.map((s) => s.name), monthlyCents: sum(same) });
  }

  return {
    today,
    monthlyCents: sum(paying),
    savingCents: sum(cancelling),
    upcoming,
    alerts,
    subscriptions: listed.filter((s) => s.active),
    ended: listed.filter((s) => !s.active),
    review: subs.filter((s) => s.active && !s.decision && s.verdict === 'unsure'),
  };
}
