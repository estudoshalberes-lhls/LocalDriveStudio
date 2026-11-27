import type { IncomingMessage, ServerResponse } from 'node:http';

type VercelResponse = ServerResponse & {
  status?: (code: number) => VercelResponse;
  json?: (body: unknown) => void;
};

export default function handler(_req: IncomingMessage, res: VercelResponse) {
  const payload = {
    status: 'ok',
    runtime: 'vercel-serverless',
    uptimeSec: Math.round(process.uptime()),
    activeJobs: 0,
    queuedJobs: 0,
    capabilities: {
      nodeConverters: true,
      sharp: false,
      libreoffice: false,
      pandoc: false,
      ffmpeg: false,
      builtInFormats: [],
    },
  };

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.statusCode = 200;
  res.end(JSON.stringify(payload));
}
