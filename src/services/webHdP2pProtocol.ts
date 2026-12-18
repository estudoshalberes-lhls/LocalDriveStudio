/**
 * Shared protocol & transport detection for "HD na Rede (Web)".
 *
 * Automatically chooses:
 * - 'http-stream' when running on an Express Node server (AI Studio preview,
 *   Cloud Run, localhost, Desktop) where /api/web-hd/info returns { available: true }.
 * - 'p2p-webrtc' when running on Vercel or any static/serverless host where
 *   files stream directly browser-to-browser via DTLS-encrypted WebRTC DataChannels.
 */

export type WebHdTransportMode = 'http-stream' | 'p2p-webrtc';

const PAIR_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export const P2P_CHUNK_SIZE = 48 * 1024; // 48 KB safe WebRTC DataChannel chunk

export const P2P_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

let cachedTransport: Promise<WebHdTransportMode> | null = null;

export function detectWebHdTransport(): Promise<WebHdTransportMode> {
  if (!cachedTransport) {
    cachedTransport = fetch('/api/web-hd/info', { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) return 'p2p-webrtc' as const;
        const ct = res.headers.get('content-type') || '';
        if (!ct.includes('application/json')) return 'p2p-webrtc' as const;
        const data = (await res.json()) as { available?: boolean };
        return data?.available === true ? ('http-stream' as const) : ('p2p-webrtc' as const);
      })
      .catch(() => 'p2p-webrtc' as const);
  }
  return cachedTransport;
}

export function normalizePairCode8(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.toUpperCase().replace(/[^2-9A-HJ-NP-Z]/g, '');
}

export function formatPairCode8(clean8: string): string {
  return `${clean8.slice(0, 4)}-${clean8.slice(4, 8)}`;
}

export function generatePairCode8(): { clean: string; formatted: string } {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let clean = '';
  for (let i = 0; i < 8; i += 1) {
    clean += PAIR_ALPHABET[bytes[i] % PAIR_ALPHABET.length];
  }
  return { clean, formatted: formatPairCode8(clean) };
}

/**
 * Derives a non-reversible PeerJS signaling ID from the 8-character pairing code.
 * Even knowing the signaling ID does NOT bypass authentication, because the Host
 * also verifies the pairing code inside the DTLS-encrypted DataChannel.
 */
export async function deriveP2pPeerId(cleanCode8: string): Promise<string> {
  const input = textEncoder.encode(`localdrive-webhd-p2p-v1:${cleanCode8}`);
  const digest = await crypto.subtle.digest('SHA-256', input);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `ldhd-${hex.slice(0, 28)}`;
}

/**
 * Binary frame format for WebRTC DataChannel streaming:
 * [4-byte big-endian uint32 headerLen][UTF-8 JSON header][raw payload bytes]
 */
export function packP2pFrame(
  header: Record<string, unknown>,
  payload: Uint8Array
): Uint8Array<ArrayBuffer> {
  const headerBytes = textEncoder.encode(JSON.stringify(header));
  const out = new Uint8Array(new ArrayBuffer(4 + headerBytes.length + payload.byteLength));
  const view = new DataView(out.buffer);
  view.setUint32(0, headerBytes.length, false);
  out.set(headerBytes, 4);
  out.set(payload, 4 + headerBytes.length);
  return out;
}

export function unpackP2pFrame(
  data: unknown
): { header: Record<string, unknown>; payload: Uint8Array } | null {
  let bytes: Uint8Array;
  if (data instanceof ArrayBuffer) {
    bytes = new Uint8Array(data);
  } else if (ArrayBuffer.isView(data)) {
    bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  } else {
    return null;
  }
  if (bytes.byteLength < 6) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLen = view.getUint32(0, false);
  if (headerLen <= 0 || headerLen > 8192 || 4 + headerLen > bytes.byteLength) return null;
  try {
    const header = JSON.parse(
      textDecoder.decode(bytes.subarray(4, 4 + headerLen))
    ) as Record<string, unknown>;
    if (!header || typeof header !== 'object') return null;
    const payload = bytes.subarray(4 + headerLen);
    return { header, payload };
  } catch {
    return null;
  }
}

/**
 * Waits until the WebRTC DataChannel send buffer drops below a safe threshold
 * so large file transfers stream smoothly without overflowing SCTP buffers.
 */
export async function waitForDataChannelDrain(
  dc: RTCDataChannel | undefined | null,
  isAborted: () => boolean,
  highWaterMark = 1024 * 1024,
  lowWaterMark = 256 * 1024
): Promise<void> {
  if (!dc || dc.bufferedAmount <= highWaterMark) return;
  try {
    dc.bufferedAmountLowThreshold = lowWaterMark;
  } catch {
    // Some browsers disallow setting threshold depending on channel state
  }
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      dc.removeEventListener('bufferedamountlow', onLow);
      dc.removeEventListener('close', onClose);
      window.clearInterval(pollTimer);
    };
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else resolve();
    };
    const onLow = () => finish();
    const onClose = () => finish(new Error('Conexão P2P interrompida durante a transferência.'));
    dc.addEventListener('bufferedamountlow', onLow);
    dc.addEventListener('close', onClose);
    const pollTimer = window.setInterval(() => {
      if (isAborted() || dc.readyState !== 'open') {
        finish(new Error('Conexão P2P encerrada durante a transferência.'));
        return;
      }
      if (dc.bufferedAmount <= lowWaterMark) {
        finish();
      }
    }, 20);
  });
}

