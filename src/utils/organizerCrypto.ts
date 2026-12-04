/**
 * Optional password for the Organizador. organizador.json (and its daily
 * backups) become an AES-GCM envelope; the key comes from the password with
 * PBKDF2-SHA256. Works in the desktop app, in the browser and on the phone
 * (the phone needs HTTPS: WebCrypto only exists on secure pages).
 */
export const ENVELOPE_FORMAT = 'localdrive-organizador-protegido';
const ITERATIONS = 310_000;

export interface OrgLock {
  key: CryptoKey;
  salt: string;
  iterations: number;
}

export interface OrgEnvelope {
  format: typeof ENVELOPE_FORMAT;
  v: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  data: string;
}

export class OrganizerLockedError extends Error {
  constructor(message = 'O organizador está protegido por senha.') {
    super(message);
    this.name = 'OrganizerLockedError';
  }
}

export class WrongPasswordError extends Error {
  constructor() {
    super('Senha incorreta.');
    this.name = 'WrongPasswordError';
  }
}

const b64 = (bytes: Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function cryptoAvailable(): boolean {
  return typeof crypto !== 'undefined' && Boolean(crypto.subtle);
}

export function isEnvelope(raw: unknown): raw is OrgEnvelope {
  return Boolean(raw) && typeof raw === 'object' && (raw as { format?: unknown }).format === ENVELOPE_FORMAT;
}

export async function deriveLock(password: string, salt?: string, iterations = ITERATIONS): Promise<OrgLock> {
  if (!cryptoAvailable()) throw new Error('Este navegador não consegue abrir conteúdo protegido (é preciso HTTPS).');
  const saltBytes = salt ? unb64(salt) : crypto.getRandomValues(new Uint8Array(16));
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return { key, salt: b64(saltBytes), iterations };
}

export async function encryptText(lock: OrgLock, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, lock.key, new TextEncoder().encode(text)));
  const env: OrgEnvelope = { format: ENVELOPE_FORMAT, v: 1, kdf: 'PBKDF2-SHA256', iterations: lock.iterations, salt: lock.salt, iv: b64(iv), data: b64(data) };
  return JSON.stringify(env);
}

/** Decrypts with a lock (same salt) or a password. */
export async function decryptEnvelope(env: OrgEnvelope, secret: OrgLock | string): Promise<{ text: string; lock: OrgLock }> {
  const lock = typeof secret === 'string' ? await deriveLock(secret, env.salt, env.iterations) : secret;
  // A lock from another salt (password changed elsewhere) can't open it: ask again.
  if (lock.salt !== env.salt || lock.iterations !== env.iterations) throw new WrongPasswordError();
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv) }, lock.key, unb64(env.data));
    return { text: new TextDecoder().decode(plain), lock };
  } catch {
    throw new WrongPasswordError();
  }
}
