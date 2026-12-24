import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const scrypt = promisify(scryptCb);

/**
 * AES-256-GCM. `context` ties the ciphertext to its owner and purpose, so a row copied
 * into another user's account cannot be decrypted there.
 */
export function createVault(key) {
  if (key.length !== 32) throw new Error('ENCRYPTION_KEY must be 32 bytes, base64 encoded');
  return {
    seal(value, context) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(context));
      const body = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
    },
    open(sealed, context) {
      const b = Buffer.from(sealed, 'base64');
      const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12), { authTagLength: 16 })
        .setAAD(Buffer.from(context)).setAuthTag(b.subarray(12, 28));
      return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
    },
  };
}

const N = 2 ** 17, R = 8, P = 1;
const derive = (password, salt) => scrypt(password.normalize('NFKC'), salt, 32, { N, r: R, p: P, maxmem: 256 * N * R });

export async function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString('base64')}:${(await derive(password, salt)).toString('base64')}`;
}

const DUMMY = `${Buffer.alloc(16).toString('base64')}:${Buffer.alloc(32).toString('base64')}`;
/** Does the same work when the account doesn't exist, so timing doesn't reveal who has one. */
export async function checkPassword(password, stored) {
  const [salt, hash] = (stored ?? DUMMY).split(':').map((s) => Buffer.from(s, 'base64'));
  return timingSafeEqual(await derive(password, salt), hash) && Boolean(stored);
}

export const newToken = () => randomBytes(32).toString('base64url');
export const hashToken = (t) => createHash('sha256').update(t).digest('hex');
