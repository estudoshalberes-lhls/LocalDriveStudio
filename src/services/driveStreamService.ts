/**
 * Client controller for the Google Drive Range-streaming Service Worker.
 * In production builds, the handler is bundled into the single PWA Service Worker
 * (`/sw.js` via `workbox.importScripts`) so there is never a second SW fighting
 * for `scope: '/'` (which would cause `controllerchange` auto-reload loops).
 * Keeps the OAuth token strictly in RAM (never persisted to disk).
 */

let registrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;
let syncedToken: string | null = null;
let swTokenReady = false;
let controllerListenerAttached = false;
let staleStandaloneCleaned = false;

function supportsServiceWorker(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    window.isSecureContext
  );
}

function getRegistrationUrls(reg: ServiceWorkerRegistration): string[] {
  return [
    reg.active?.scriptURL,
    reg.waiting?.scriptURL,
    reg.installing?.scriptURL,
  ].filter((url): url is string => Boolean(url));
}

async function cleanupStaleStandaloneWorkerInProd(): Promise<void> {
  if (staleStandaloneCleaned || !import.meta.env.PROD || !supportsServiceWorker()) {
    return;
  }
  staleStandaloneCleaned = true;
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(
      regs
        .filter((reg) => {
          const urls = getRegistrationUrls(reg);
          // Never unregister a registration that already owns or is upgrading to the unified `/sw.js`.
          if (urls.some((url) => url.endsWith('/sw.js'))) {
            return false;
          }
          return urls.some((url) => url.endsWith('/gdrive-stream-sw.js'));
        })
        .map((reg) => reg.unregister().catch(() => false))
    );
  } catch {
    // ignore cleanup failures
  }
}

async function getActiveRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!supportsServiceWorker()) return null;

  if (import.meta.env.PROD) {
    await cleanupStaleStandaloneWorkerInProd();
    if (!syncedToken) return null;
    try {
      return await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1500)),
      ]);
    } catch {
      return null;
    }
  }

  // In dev mode (`VitePWA` disabled), register `/gdrive-stream-sw.js` only when needed.
  if (!syncedToken && !registrationPromise) return null;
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

function attachControllerChangeSync(): void {
  if (controllerListenerAttached || !supportsServiceWorker()) return;
  controllerListenerAttached = true;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    const ctrl = navigator.serviceWorker.controller;
    if (ctrl && syncedToken) {
      void postTokenToWorker(ctrl, syncedToken).then((ok) => {
        swTokenReady = Boolean(syncedToken) && ok;
      });
    } else {
      swTokenReady = false;
    }
  });
}

export async function syncDriveStreamToken(token: string | null): Promise<boolean> {
  syncedToken = token;
  if (!supportsServiceWorker()) {
    swTokenReady = false;
    return false;
  }

  attachControllerChangeSync();

  if (import.meta.env.PROD) {
    await cleanupStaleStandaloneWorkerInProd();
  }

  // If signed out and no worker is active, avoid registering any SW unnecessarily.
  if (!token && !navigator.serviceWorker.controller && !registrationPromise) {
    swTokenReady = false;
    return false;
  }

  const reg = await getActiveRegistration();
  const targets = [
    navigator.serviceWorker.controller,
    reg?.active ?? null,
    reg?.waiting ?? null,
    reg?.installing ?? null,
  ].filter((w, idx, arr): w is ServiceWorker => Boolean(w) && arr.indexOf(w) === idx);

  if (targets.length === 0) {
    swTokenReady = false;
    return false;
  }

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
 * if the active Service Worker is controlling the page and authorized, or null
 * to use standard cached/progressive download fallback.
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
