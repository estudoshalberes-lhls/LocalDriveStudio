import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * Vercel serverless capability probe for Web HD na Rede.
 * Signals the browser to use direct peer-to-peer WebRTC (zero server limits,
 * direct LAN speed when on the same Wi-Fi/Ethernet, DTLS-encrypted).
 */
export default function handler(_req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.statusCode = 200;
  res.end(
    JSON.stringify({
      available: false,
      transport: 'p2p-webrtc',
    })
  );
}
