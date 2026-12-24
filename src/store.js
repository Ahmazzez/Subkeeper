// SQLite storage. Bank tokens and subscription details are encrypted before they get here.
// Raw transactions are never stored: each sync reads them, works in memory and drops them.
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

export function openStore(path, vault) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, email TEXT UNIQUE, password TEXT, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, expires INTEGER NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS connections (
      id TEXT PRIMARY KEY, institution TEXT NOT NULL, token TEXT NOT NULL, synced INTEGER,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS subscriptions (
      id TEXT PRIMARY KEY, data TEXT NOT NULL,
      connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE);
    CREATE INDEX IF NOT EXISTS subs_by_user ON subscriptions(user_id);
  `);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const get = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const subCtx = (userId) => `sub:${userId}`;
  const tokenCtx = (userId) => `bank-token:${userId}`;
  const readSub = (row) => ({ ...vault.open(row.data, subCtx(row.user_id)), id: row.id, connectionId: row.connection_id });

  return {
    close: () => db.close(),

    createUser(email, password) {
      const id = randomUUID();
      run('INSERT INTO users (id, email, password, created) VALUES (?, ?, ?, ?)', id, email, password, Date.now());
      return id;
    },
    userByEmail: (email) => get('SELECT * FROM users WHERE email = ?', email),
    userById: (id) => get('SELECT * FROM users WHERE id = ?', id),
    deleteUser: (id) => run('DELETE FROM users WHERE id = ?', id),

    createSession: (hash, userId, expires) =>
      run('INSERT INTO sessions (token_hash, user_id, expires) VALUES (?, ?, ?)', hash, userId, expires),
    sessionUser: (hash) => get('SELECT user_id FROM sessions WHERE token_hash = ? AND expires > ?', hash, Date.now())?.user_id,
    deleteSession: (hash) => run('DELETE FROM sessions WHERE token_hash = ?', hash),

    addConnection(userId, institution, accessToken) {
      const id = randomUUID();
      run('INSERT INTO connections (id, user_id, institution, token) VALUES (?, ?, ?, ?)',
        id, userId, institution, vault.seal(accessToken, tokenCtx(userId)));
      return id;
    },
    connections: (userId) => all('SELECT id, institution, synced FROM connections WHERE user_id = ?', userId),
    connection(userId, id) {
      const c = get('SELECT * FROM connections WHERE id = ? AND user_id = ?', id, userId);
      return c && { id: c.id, institution: c.institution, accessToken: vault.open(c.token, tokenCtx(userId)) };
    },
    allConnections: () => all('SELECT id, user_id FROM connections'),
    deleteConnection: (userId, id) => run('DELETE FROM connections WHERE id = ? AND user_id = ?', id, userId),

    subscriptions: (userId) => all('SELECT * FROM subscriptions WHERE user_id = ?', userId).map(readSub),
    subscription(userId, id) {
      const row = get('SELECT * FROM subscriptions WHERE id = ? AND user_id = ?', id, userId);
      return row && readSub(row);
    },
    updateSubscription(userId, { id, connectionId, ...data }) {
      run('UPDATE subscriptions SET data = ? WHERE id = ? AND user_id = ?', vault.seal(data, subCtx(userId)), id, userId);
    },
    /** Swap in the latest results, keeping ids and whatever the user decided. */
    replaceSubscriptions(userId, connectionId, found) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (!get('SELECT 1 FROM connections WHERE id = ? AND user_id = ?', connectionId, userId)) {
          db.exec('ROLLBACK'); // disconnected while the sync was running
          return;
        }
        const before = new Map(all('SELECT * FROM subscriptions WHERE connection_id = ?', connectionId)
          .map(readSub).map((s) => [s.key, s]));
        run('DELETE FROM subscriptions WHERE connection_id = ?', connectionId);
        for (const f of found) {
          const old = before.get(f.key);
          const data = { ...f, decision: old?.decision ?? null, decidedOn: old?.decidedOn ?? null };
          run('INSERT INTO subscriptions (id, user_id, connection_id, data) VALUES (?, ?, ?, ?)',
            old?.id ?? randomUUID(), userId, connectionId, vault.seal(data, subCtx(userId)));
        }
        run('UPDATE connections SET synced = ? WHERE id = ?', Date.now(), connectionId);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },

    /** Expired sessions, and demo accounts (no email) older than a day. */
    cleanUp() {
      run('DELETE FROM sessions WHERE expires <= ?', Date.now());
      run('DELETE FROM users WHERE email IS NULL AND created < ?', Date.now() - 86_400_000);
    },
  };
}
