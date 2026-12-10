// Google Drive Range-streaming Service Worker handler.
// Strictly intercepts ONLY `/__gdrive_stream/<fileId>/...` requests.
// Loaded via Workbox `importScripts` inside `/sw.js` in production (avoiding
// scope `/` collisions with the PWA Service Worker) and optionally standalone in dev.

let activeDriveToken = null;

if (
  typeof self !== 'undefined' &&
  self.location &&
  self.location.pathname.endsWith('/gdrive-stream-sw.js')
) {
  self.addEventListener('install', (event) => {
    event.waitUntil(self.skipWaiting());
  });

  self.addEventListener('activate', (event) => {
    event.waitUntil(self.clients.claim());
  });
}

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'GDRIVE_SET_TOKEN') {
    activeDriveToken = typeof data.token === 'string' && data.token ? data.token : null;
    if (event.ports && event.ports[0]) {
      event.ports[0].postMessage({ ok: true, hasToken: Boolean(activeDriveToken) });
    }
  } else if (data.type === 'GDRIVE_PING') {
    if (event.ports && event.ports[0]) {
      event.ports[0].postMessage({ ok: true, hasToken: Boolean(activeDriveToken) });
    }
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' && req.method !== 'HEAD') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith('/__gdrive_stream/')) return;

  const rest = url.pathname.slice('/__gdrive_stream/'.length);
  const fileId = decodeURIComponent(rest.split('/')[0] || '');
  if (!fileId) {
    event.respondWith(new Response('Missing fileId', { status: 400 }));
    return;
  }

  event.respondWith(handleDriveStreamFetch(req, fileId));
});

async function handleDriveStreamFetch(req, fileId) {
  if (!activeDriveToken) {
    return new Response('Google Drive stream token unavailable', {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  const upstreamUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;
  const headers = new Headers();
  headers.set('Authorization', `Bearer ${activeDriveToken}`);

  const rangeHeader = req.headers.get('Range');
  if (rangeHeader) {
    headers.set('Range', rangeHeader);
  }

  try {
    const upstreamRes = await fetch(upstreamUrl, {
      method: req.method,
      headers,
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
    });

    const outHeaders = new Headers();
    const copyHeaders = [
      'content-type',
      'content-length',
      'content-range',
      'accept-ranges',
      'etag',
      'last-modified',
    ];
    for (const h of copyHeaders) {
      const v = upstreamRes.headers.get(h);
      if (v) outHeaders.set(h, v);
    }
    if (!outHeaders.has('accept-ranges')) {
      outHeaders.set('accept-ranges', 'bytes');
    }
    outHeaders.set('Cache-Control', 'private, no-store');

    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      statusText: upstreamRes.statusText,
      headers: outHeaders,
    });
  } catch {
    return new Response('Stream network error', {
      status: 502,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
}
