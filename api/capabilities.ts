import type { IncomingMessage, ServerResponse } from 'node:http';

export default function handler(_req: IncomingMessage, res: ServerResponse) {
  const payload = {
    nodeConverters: false,
    sharp: false,
    libreoffice: false,
    pandoc: false,
    ffmpeg: false,
    builtInFormats: [],
  };

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.statusCode = 200;
  res.end(JSON.stringify(payload));
}
