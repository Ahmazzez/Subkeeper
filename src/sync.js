import { addDays, today as todayFn } from './dates.js';
import { detectRecurring } from './detect.js';

const HISTORY_DAYS = 760; // just over two years, so yearly renewals are seen twice

export function createSync({ store, bank, identifier, today = todayFn }) {
  const running = new Map();

  async function work(userId, connectionId) {
    const c = store.connection(userId, connectionId);
    if (!c) return;
    const until = today();
    const transactions = await bank.transactions(c.accessToken, { since: addDays(until, -HISTORY_DAYS), until });
    const found = detectRecurring(transactions, until);
    const who = await identifier.identify(found);
    store.replaceSubscriptions(userId, connectionId, found.map((f, i) => ({ ...f, ...who[i] })));
  }

  /** One sync at a time per connection; a second caller waits for the first. */
  function syncConnection(userId, connectionId) {
    if (!running.has(connectionId)) {
      running.set(connectionId, work(userId, connectionId).finally(() => running.delete(connectionId)));
    }
    return running.get(connectionId);
  }

  return {
    syncConnection,
    syncUser: (userId) => Promise.all(store.connections(userId).map((c) => syncConnection(userId, c.id))),
    async syncEveryone() {
      for (const c of store.allConnections()) {
        try { await syncConnection(c.user_id, c.id); } catch (err) { console.error(`Sync failed for ${c.id}: ${err.message}`); }
      }
    },
  };
}
