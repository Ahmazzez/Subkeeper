import { existsSync } from 'node:fs';
import { createBankProvider } from './bank/index.js';
import { createIdentifier } from './ai/identify.js';
import { createApp } from './app.js';
import { createSync } from './sync.js';
import { createVault } from './crypto.js';
import { loadConfig } from './config.js';
import { openStore } from './store.js';

if (existsSync('.env')) process.loadEnvFile('.env');
const config = loadConfig();
const store = openStore(config.dbPath, createVault(config.encryptionKey));
const bank = createBankProvider();
const identifier = createIdentifier({ apiKey: config.apiKey, model: config.aiModel });
const sync = createSync({ store, bank, identifier });

const SIX_HOURS = 6 * 3_600_000;
const background = async () => { store.cleanUp(); await sync.syncEveryone(); };
background();
setInterval(background, SIX_HOURS).unref();

createApp({ config, store, bank, sync, aiEnabled: identifier.aiEnabled })
  .listen(config.port, config.production ? '0.0.0.0' : '127.0.0.1', () => {
    console.log(`Subkeeper is running at ${config.origin ?? `http://localhost:${config.port}`}`);
    console.log(identifier.aiEnabled ? `AI: on (${config.aiModel})` : 'AI: off, using built-in rules. Set ANTHROPIC_API_KEY to turn it on.');
  });
