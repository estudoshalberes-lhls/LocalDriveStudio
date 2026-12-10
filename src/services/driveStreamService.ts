/**
 * Client controller for the Google Drive Range-streaming Service Worker.
 * Keeps the OAuth token strictly in RAM (never persisted to disk) and only
 * exposes streaming URLs once the SW is actively controlling the page and has
 * acknowledged the current token. Falls back gracefully to null otherwise.
 */

let registrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;
let syncedToken: string | null = null;
let swTokenReady = false;

function supportsServiceWorker(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    window.isSecureContext
  );
}

async function ensureRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!supportsServiceWorker()) return null;
  if (!registrationPromise) {
    registrationPromise = navigator.serviceWorker
      .register('/gdrive-stream-sw.js', { scope: '/' })
      .catch(() => null);
  }
  return registrationPromise;
}

async function postTokenToWorker(
  worker: ServiceWorker,
  token: string | null
): Promise<boolean> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => resolve(false), 1200);
    channel.port1.onmessage = (ev) => {
      window.clearTimeout(timer);
      resolve(Boolean(ev.data?.ok && ev.data?.hasToken === Boolean(token)));
    };
    try {
      worker.postMessage({ type: 'GDRIVE_SET_TOKEN', token }, [channel.port2]);
    } catch {
      window.clearTimeout(timer);
      resolve(false);
    }
  });
}

export async function syncDriveStreamToken(token: string | null): Promise<boolean> {
  syncedToken = token;
  if (!supportsServiceWorker()) {
    swTokenReady = false;
    return false;
  }

  const reg = await ensureRegistration();
  if (!reg) {
    swTokenReady = false;
    return false;
  }

  const targets = [
    navigator.serviceWorker.controller,
    reg.active,
    reg.waiting,
    reg.installing,
  ].filter((w, idx, arr): w is ServiceWorker => Boolean(w) && arr.indexOf(w) === idx);

  let controllerAck = false;
  for (const w of targets) {
    const ok = await postTokenToWorker(w, token);
    if (w === navigator.serviceWorker.controller && ok) {
      controllerAck = true;
    }
  }

  swTokenReady = Boolean(token) && controllerAck;
  return swTokenReady;
}

/**
 * Returns a same-origin `/__gdrive_stream/<fileId>/<filename>` URL capable of
 * HTTP 206 Range streaming (instant playback & seeking for large videos/audio)
 * if the streaming Service Worker is active and authorized, or null to use
 * standard cached/progressive download fallback.
 */
export function getDriveStreamUrl(
  fileId?: string | null,
  filename?: string
): string | null {
  if (!fileId || !syncedToken || !swTokenReady) return null;
  if (!supportsServiceWorker() || !navigator.serviceWorker.controller) {
    return null;
  }
  const safeName = encodeURIComponent(
    (filename || 'media').replace(/[\\/#?%]+/g, '_')
  );
  return `/__gdrive_stream/${encodeURIComponent(fileId)}/${safeName}`;
}
