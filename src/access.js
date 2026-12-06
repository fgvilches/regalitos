import crypto from 'node:crypto';

// Sin 0/O/1/I/L: se dictan por teléfono o WhatsApp sin ambigüedad.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8; // 31^8 ≈ 8,5e11 combinaciones (~40 bits)

export const MAX_CODE_ATTEMPTS = 8;
export const CODE_LOCK_MS = 15 * 60 * 1000;

function scrypt(secret, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(secret, salt, 32, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export function makeAccessCode() {
  let out = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) out += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

/** "abcd-efgh " → "ABCDEFGH" */
export function normalizeAccessCode(raw) {
  return String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export async function hashAccessCode(code) {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = await scrypt(normalizeAccessCode(code), salt);
  return { hash: key.toString('hex'), salt };
}

export async function verifyAccessCode(code, participant) {
  if (!participant?.code_hash || !participant?.code_salt) return false;
  const expected = Buffer.from(participant.code_hash, 'hex');
  const key = await scrypt(normalizeAccessCode(code), participant.code_salt);
  return key.length === expected.length && crypto.timingSafeEqual(key, expected);
}
