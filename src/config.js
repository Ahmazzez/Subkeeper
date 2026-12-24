import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

export function loadConfig(env = process.env, root = process.cwd()) {
  const production = env.NODE_ENV === 'production';
  const dataDir = join(root, 'data');
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });

  let key = env.ENCRYPTION_KEY;
  if (!key) {
    if (production) throw new Error('ENCRYPTION_KEY is required in production');
    const file = join(dataDir, 'dev.key');
    if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('base64'), { mode: 0o600 });
    key = readFileSync(file, 'utf8').trim();
  }
  if (production && !env.APP_ORIGIN) throw new Error('APP_ORIGIN is required in production');

  return {
    production,
    port: Number(env.PORT) || 3000,
    origin: env.APP_ORIGIN || null,
    encryptionKey: Buffer.from(key, 'base64'),
    dbPath: join(dataDir, 'subkeeper.db'),
    apiKey: env.ANTHROPIC_API_KEY || null,
    aiModel: env.AI_MODEL || 'claude-haiku-5-5',
  };
}
