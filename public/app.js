// All text goes in through textContent, so a hostile merchant name can never become HTML.
const root = document.getElementById('app');
const toastBox = document.getElementById('toast');

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

const money = (cents) => (cents / 100).toLocaleString('en-CA', { style: 'currency', currency: 'CAD' });
const asDate = (iso) => new Date(`${iso}T12:00:00`);
const shortDate = (iso) => asDate(iso).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const PER = { weekly: 'week', monthly: 'month', quarterly: '3 months', yearly: 'year' };

async function api(path, body) {
  const res = await fetch(path, body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    .catch(() => { throw new Error("Can't reach the server. Check that it's running."); });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}

let toastTimer;
function toast(text, undo) {
  clearTimeout(toastTimer);
  toastBox.replaceChildren(h('span', {}, text), ...(undo ? [h('button', { onclick: () => { toastBox.replaceChildren(); undo(); } }, 'Undo')] : []));
  toastTimer = setTimeout(() => toastBox.replaceChildren(), 8000);
}

/** Run an action from a button: block double clicks, show progress, report errors. */
async function busy(button, label, action) {
  const before = button.textContent;
  button.disabled = true;
  if (label) button.textContent = label;
  try { await action(); } catch (err) {
    if (err.status === 401 && err.message === 'Please sign in.') welcome();
    else toast(err.message);
  } finally { button.disabled = false; button.textContent = before; }
}

const show = (...nodes) => root.replaceChildren(...nodes);
const topBar = (...right) => h('header', {}, h('span', { class: 'brand' }, 'Subkeeper'), h('div', { class: 'actions' }, right));

async function load() {
  try { render(await api('/api/state')); } catch (err) {
    if (err.status === 401) welcome();
    else show(topBar(), h('main', { class: 'narrow' }, h('p', {}, err.message), h('button', { onclick: load }, 'Try again')));
  }
}

function render(state) {
  state.connections.length ? dashboard(state) : pickBank(state);
}

function welcome() {
  let creating = true;
  const error = h('p', { class: 'error', role: 'alert' });
  const email = h('input', { type: 'email', name: 'email', autocomplete: 'username', required: true });
  const password = h('input', { type: 'password', name: 'password', required: true });
  const title = h('h2');
  const hint = h('p', { class: 'soft' }, 'At least 10 characters.');
  const submit = h('button', { type: 'submit' });
  const swap = h('button', { type: 'button', class: 'plain', onclick: () => { creating = !creating; label(); } });
  function label() {
    title.textContent = creating ? 'Create an account' : 'Sign in';
    submit.textContent = title.textContent;
    swap.textContent = creating ? 'I already have an account' : 'Create an account instead';
    password.autocomplete = creating ? 'new-password' : 'current-password';
    hint.hidden = !creating;
    error.textContent = '';
  }
  label();

  const form = h('form', { class: 'card stack', onsubmit: async (e) => {
    e.preventDefault();
    error.textContent = '';
    submit.disabled = true;
    try {
      await api(creating ? '/api/signup' : '/api/login', { email: email.value, password: password.value });
      await load();
    } catch (err) { error.textContent = err.message; } finally { submit.disabled = false; }
  } }, title, h('label', {}, 'Email', email), h('div', {}, h('label', {}, 'Password', password), hint), error, submit, swap);

  show(topBar(), h('main', { class: 'welcome' },
    h('div', {},
      h('h1', {}, 'Every subscription you pay for, found for you'),
      h('p', { class: 'lead' }, 'Connect your bank once. Subkeeper finds what renews, what went up in price and what you pay for twice. It never sees your bank password.'),
      h('button', { class: 'primary', onclick: (e) => busy(e.target, 'Starting', async () => { await api('/api/demo', {}); await load(); }) }, 'Try it with a demo bank')),
    form));
}

function pickBank(state) {
  show(topBar(signOutButton()), h('main', { class: 'narrow' },
    h('h1', {}, 'Connect your bank'),
    h('p', {}, 'This is the only step. Your subscriptions appear on the next screen and stay up to date by themselves.'),
    state.institutions.map((i) => h('button', { class: 'bank', onclick: () => consent(i) }, i.name)),
    state.user.demo ? null : accountCard(state)));
}

function consent(bank) {
  const dialog = h('dialog', { 'aria-labelledby': 'consent-title', onclose: () => dialog.remove() },
    h('div', { class: 'stack' },
      h('span', {}, h('span', { class: 'demo-tag' }, 'Simulated bank, made-up data')),
      h('h2', { id: 'consent-title' }, `Let Subkeeper read your ${bank.name} transactions?`),
      h('ul', {}, h('li', {}, 'It can read the last two years of transactions.'),
        h('li', {}, "It can't move money or see your password."),
        h('li', {}, 'You can disconnect at any time.')),
      h('div', { class: 'actions' },
        h('button', { onclick: () => dialog.close() }, "Don't allow"),
        h('button', { class: 'primary', onclick: (e) => busy(e.target, 'Finding subscriptions', async () => {
          const { publicToken } = await api('/api/bank/consent', { institutionId: bank.id });
          const state = await api('/api/bank/connect', { publicToken });
          dialog.close();
          render(state);
        }) }, 'Allow'))));
  document.body.append(dialog);
  dialog.showModal();
}

const signOutButton = () => h('button', { class: 'plain', onclick: (e) => busy(e.target, null, async () => { await api('/api/logout', {}); welcome(); }) }, 'Sign out');

async function decide(s, decision, message) {
  render(await api('/api/decide', { id: s.id, decision }));
  if (message) toast(message, () => decide(s, s.decision).catch((e) => toast(e.message)));
}

function alertText(a) {
  switch (a.type) {
    case 'price-rise': return [`${a.name} went up`, `${money(a.fromCents)} to ${money(a.toCents)} on ${shortDate(a.date)}.`];
    case 'yearly-renewal': return [`${a.name} renews ${shortDate(a.date)}`, `${money(a.amountCents)} for the year. Cancel before then if you don't want it.`];
    case 'overlap': return [`${a.names.length} ${a.category.toLowerCase()} subscriptions`, `${a.names.join(' and ')} cost ${money(a.monthlyCents)} a month together.`];
    case 'still-charging': return [`${a.name} is still charging you`, `${money(a.amountCents)} on ${shortDate(a.date)}, after you started cancelling.`];
  }
}

function calendar(state) {
  const start = asDate(state.today);
  start.setDate(start.getDate() - start.getDay());
  const end = asDate(state.today);
  end.setDate(end.getDate() + 30);
  const cells = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => h('div', { class: 'dow' }, d));
  for (const d = start; d <= end || d.getDay() !== 0; d.setDate(d.getDate() + 1)) {
    const iso = isoOf(d);
    const hits = state.upcoming.filter((u) => u.date === iso);
    const out = iso < state.today || d > end;
    const label = d.getDate() === 1 || iso === state.today ? shortDate(iso) : String(d.getDate());
    cells.push(h('div', { class: `day${out ? ' out' : ''}${hits.length ? ' hit' : ''}${iso === state.today ? ' today' : ''}` }, label,
      hits.map((u) => [h('span', { class: 'who' }, u.name), h('span', { class: 'num' }, money(u.amountCents))]).flat()));
  }
  return h('div', { class: 'calendar' }, cells);
}

function subRow(s) {
  const cancelling = s.decision === 'cancelling';
  const status = !s.active ? `Last charged ${shortDate(s.lastCharge)}`
    : cancelling ? 'Cancelling' : `Next ${shortDate(s.nextCharge)}`;
  const act = (label, decision, message) => h('button', { onclick: (e) => busy(e.target, null, () => decide(s, decision, message)) }, label);
  return h('li', { class: cancelling ? 'cancelling' : '' },
    h('span', { class: 'name' }, s.name), h('span', { class: 'price num' }, money(s.amountCents)),
    h('span', { class: 'soft' }, s.category === 'Other' ? status : `${s.category}, ${status[0].toLowerCase()}${status.slice(1)}`),
    h('span', { class: 'soft per' }, `per ${PER[s.cadence]}`),
    s.active && h('details', {}, h('summary', {}, cancelling ? 'How to finish cancelling' : 'Details and cancel'),
      h('div', { class: 'more' },
        h('p', {}, `On your statement as “${s.seenAs}”, charged ${s.chargeCount} times since ${asDate(s.firstCharge).toLocaleDateString('en-CA', { month: 'short', year: 'numeric' })}.`),
        cancelling && h('p', {}, s.site
          ? ['Cancel it in your account at ', h('a', { href: `https://${s.site}`, target: '_blank', rel: 'noopener noreferrer' }, s.site), '. You get an alert here if they charge you again.']
          : `Cancel it in your account with ${s.name}. You get an alert here if they charge you again.`),
        h('div', { class: 'actions' }, cancelling
          ? act('Keep it after all', 'confirmed')
          : [act("I'm cancelling this", 'cancelling', `${s.name} taken out of your total.`), act('Not a subscription', 'dismissed', `${s.name} removed.`)]))));
}

function accountCard(state) {
  const password = h('input', { type: 'password', autocomplete: 'current-password' });
  return h('section', { class: 'card footer' },
    h('h2', {}, 'Your data'),
    h('p', { class: 'soft' }, 'Transactions are read, checked and thrown away. Your subscription list and bank connection are kept, encrypted.',
      state.aiEnabled ? ' Unfamiliar merchant names go to Claude to be identified, with numbers and personal payments removed first.' : ''),
    state.connections.map((c) => h('div', { class: 'row' },
      h('span', {}, c.institution, h('span', { class: 'soft' }, c.synced ? `, checked ${new Date(c.synced).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : '')),
      h('div', { class: 'actions' },
        h('button', { onclick: (e) => busy(e.target, 'Checking', async () => { render(await api('/api/sync', {})); toast('Up to date.'); }) }, 'Check now'),
        h('button', { onclick: (e) => busy(e.target, null, async () => {
          if (confirm(`Disconnect ${c.institution}? Its subscriptions are deleted from Subkeeper.`)) render(await api('/api/bank/disconnect', { id: c.id }));
        }) }, 'Disconnect')))),
    h('details', {}, h('summary', {}, 'Delete my account'),
      h('form', { class: 'stack', onsubmit: (e) => {
        e.preventDefault();
        busy(e.submitter, null, async () => { await api('/api/account/delete', { password: password.value }); welcome(); toast('Account and data deleted.'); });
      } },
        h('p', { class: 'soft' }, "This removes your account, bank connection and subscription list. It can't be undone."),
        !state.user.demo && h('label', {}, 'Password', password),
        h('button', { type: 'submit' }, 'Delete everything'))));
}

function dashboard(state) {
  const dueSoon = state.upcoming.reduce((n, u) => n + u.amountCents, 0);
  const review = state.review[0];
  show(topBar(h('span', { class: 'soft' }, state.user.demo ? 'Demo, deleted after a day' : state.user.email), signOutButton()),
    h('main', {},
      h('div', { class: 'total' },
        h('h1', {}, h('span', { class: 'soft' }, 'Your subscriptions cost'), h('strong', { class: 'num' }, money(state.monthlyCents)), h('span', { class: 'soft' }, `a month, or ${money(state.monthlyCents * 12)} a year`)),
        state.savingCents > 0 && h('p', {}, 'You save ', h('b', { class: 'num' }, money(state.savingCents)), ' a month once your cancellations go through.')),
      review && h('section', { class: 'card ask' },
        h('div', {}, h('h2', {}, `Is ${review.name} a subscription?`), h('p', { class: 'soft' }, `${money(review.amountCents)} every ${PER[review.cadence]}, ${review.chargeCount} times so far.`)),
        h('div', { class: 'actions' },
          h('button', { onclick: (e) => busy(e.target, null, () => decide(review, 'dismissed', `${review.name} left out.`)) }, 'No'),
          h('button', { class: 'primary', onclick: (e) => busy(e.target, null, () => decide(review, 'confirmed', `${review.name} added.`)) }, 'Yes, add it'))),
      state.alerts.length > 0 && h('div', { class: 'alerts' }, state.alerts.map((a) => {
        const [title, text] = alertText(a);
        return h('div', { class: 'alert' }, h('b', {}, title), h('p', {}, text));
      })),
      h('div', { class: 'columns' },
        h('section', { class: 'card' }, h('h2', {}, 'Next 30 days'), h('p', { class: 'soft num' }, state.upcoming.length ? `${money(dueSoon)} in ${state.upcoming.length} charges` : 'Nothing due'),
          calendar(state),
          h('ul', { class: 'agenda' }, state.upcoming.map((u) => h('li', {}, h('span', { class: 'soft' }, shortDate(u.date)), h('span', {}, u.name), h('span', { class: 'num' }, money(u.amountCents)))))),
        h('section', { class: 'card' }, h('h2', {}, `Active (${state.subscriptions.length})`),
          state.subscriptions.length ? h('ul', { class: 'subs' }, state.subscriptions.map(subRow)) : h('p', { class: 'soft' }, 'No subscriptions found yet. Subkeeper checks again every six hours.'),
          state.ended.length > 0 && h('details', {}, h('summary', {}, `Ended (${state.ended.length})`), h('ul', { class: 'subs' }, state.ended.map(subRow))))),
      accountCard(state)));
}

load();
