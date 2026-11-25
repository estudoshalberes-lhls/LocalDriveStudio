/**
 * Local AES-256-GCM File Vault using native Web Crypto API.
 * Format (.ldenc):
 * [6 bytes magic "LDENC1"][16 bytes random salt][12 bytes random IV][AES-GCM ciphertext]
 * Plaintext inside AES-GCM:
 * [4 bytes uint32 BE metaLen][UTF-8 JSON { originalName, mimeType }][raw file bytes]
 */

const MAGIC = new TextEncoder().encode('LDENC1');
const SALT_BYTES = 16;
const IV_BYTES = 12;
const PBKDF2_ITERATIONS = 210_000;

async function deriveAesKey(
  password: string,
  salt: Uint8Array,
  usage: KeyUsage[]
): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    usage
  );
}

export async function encryptFileBytes(
  fileBytes: ArrayBuffer,
  originalName: string,
  mimeType: string,
  password: string
): Promise<Uint8Array> {
  if (!password || password.length < 4) {
    throw new Error('Use uma senha com pelo menos 4 caracteres.');
  }

  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveAesKey(password, salt, ['encrypt']);

  const metaJson = new TextEncoder().encode(
    JSON.stringify({ originalName, mimeType })
  );
  const rawBytes = new Uint8Array(fileBytes);
  const plaintext = new Uint8Array(4 + metaJson.byteLength + rawBytes.byteLength);
  const view = new DataView(plaintext.buffer);
  view.setUint32(0, metaJson.byteLength, false);
  plaintext.set(metaJson, 4);
  plaintext.set(rawBytes, 4 + metaJson.byteLength);

  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    plaintext
  );
  const cipherBytes = new Uint8Array(cipherBuffer);

  const output = new Uint8Array(
    MAGIC.byteLength + SALT_BYTES + IV_BYTES + cipherBytes.byteLength
  );
  output.set(MAGIC, 0);
  output.set(salt, MAGIC.byteLength);
  output.set(iv, MAGIC.byteLength + SALT_BYTES);
  output.set(cipherBytes, MAGIC.byteLength + SALT_BYTES + IV_BYTES);

  return output;
}

export async function decryptFileBytes(
  encryptedBuffer: ArrayBuffer,
  password: string
): Promise<{
  data: Uint8Array;
  originalName: string;
  mimeType: string;
}> {
  if (!password) {
    throw new Error('Informe a senha para descriptografar.');
  }

  const bytes = new Uint8Array(encryptedBuffer);
  const headerLen = MAGIC.byteLength + SALT_BYTES + IV_BYTES;
  if (bytes.byteLength <= headerLen + 16) {
    throw new Error('Arquivo .ldenc inválido ou corrompido.');
  }

  for (let i = 0; i < MAGIC.byteLength; i++) {
    if (bytes[i] !== MAGIC[i]) {
      throw new Error('Formato não reconhecido: este arquivo não foi criptografado pelo LocalDrive Studio.');
    }
  }

  const salt = bytes.slice(MAGIC.byteLength, MAGIC.byteLength + SALT_BYTES);
  const iv = bytes.slice(
    MAGIC.byteLength + SALT_BYTES,
    MAGIC.byteLength + SALT_BYTES + IV_BYTES
  );
  const ciphertext = bytes.slice(headerLen);

  const key = await deriveAesKey(password, salt, ['decrypt']);

  let plainBuffer: ArrayBuffer;
  try {
    plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext
    );
  } catch {
    throw new Error('Senha incorreta ou arquivo adulterado.');
  }

  const plain = new Uint8Array(plainBuffer);
  if (plain.byteLength < 4) {
    throw new Error('Conteúdo descriptografado corrompido.');
  }
  const view = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);
  const metaLen = view.getUint32(0, false);
  if (4 + metaLen > plain.byteLength) {
    throw new Error('Metadados do arquivo criptografado inválidos.');
  }

  const metaStr = new TextDecoder().decode(plain.slice(4, 4 + metaLen));
  const parsed = JSON.parse(metaStr) as {
    originalName?: string;
    mimeType?: string;
  };
  const data = plain.slice(4 + metaLen);

  return {
    data,
    originalName: parsed.originalName || 'arquivo_recuperado',
    mimeType: parsed.mimeType || 'application/octet-stream',
  };
}
