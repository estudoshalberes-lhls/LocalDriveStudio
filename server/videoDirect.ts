/**
 * Direct playback inside the program: a video Chromium decodes (MP4, WebM,
 * MOV, MKV...) is streamed from the disk with HTTP Range, so the viewer can
 * start and seek without copying or converting anything. Only files inside
 * the connected folders are served, and only through a short-lived session
 * the page asked for by name — never by path in the URL.
 */
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import express, { type Express, type RequestHandler } from 'express';

export interface VideoDirectOptions {
  /** The real path when it is inside a connected folder, '' otherwise. */
  approve: (sourcePath: string) => Promise<string>;
  guard?: RequestHandler;
}

const DIRECT_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  ogv: 'video/ogg',
  '3gp': 'video/3gpp',
  '3g2': 'video/3gpp2',
};

export const directVideoMime = (ext: string): string | null =>
  DIRECT_MIME[ext.toLowerCase().replace(/^\./, '')] ?? null;

/** `bytes=start-end`, `bytes=start-` and suffix `bytes=-N`; null = whole file. */
export function parseByteRange(
  header: string | undefined,
  total: number
): { start: number; end: number } | 'invalid' | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === '' && match[2] === '')) return 'invalid';
  if (match[1] === '') {
    const suffix = Number(match[2]);
    if (!(suffix > 0)) return 'invalid';
    return { start: Math.max(0, total - suffix), end: total - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] === '' ? total - 1 : Math.min(total - 1, Number(match[2]));
  if (start >= total || end < start) return 'invalid';
  return { start, end };
}

interface DirectSession {
  filePath: string;
  size: number;
  mime: string;
  timer: ReturnType<typeof setTimeout>;
}

const SESSION_TTL_MS = 3 * 60 * 60 * 1000;
const MAX_SESSIONS = 12;

export function registerVideoDirect(app: Express, options: VideoDirectOptions): void {
  const sessions = new Map<string, DirectSession>();
  const guard = options.guard ?? ((_req, _res, next) => next());

  const keep = (id: string, session: DirectSession) => {
    clearTimeout(session.timer);
    session.timer = setTimeout(() => sessions.delete(id), SESSION_TTL_MS);
    session.timer.unref?.();
  };

  app.post('/api/media/video-direct', guard, express.json({ limit: '8kb' }), async (req, res) => {
    const file = await options.approve(String(req.body?.sourcePath ?? '')).catch(() => '');
    if (!file) {
      res.status(403).json({ error: 'Arquivo fora das pastas conectadas.' });
      return;
    }
    const mime = directVideoMime(path.extname(file));
    if (!mime) {
      res.status(400).json({ error: 'Este formato toca convertido, não direto.' });
      return;
    }
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile()) {
      res.status(404).json({ error: 'Vídeo não encontrado no HD.' });
      return;
    }
    if (sessions.size >= MAX_SESSIONS) {
      const oldest = sessions.keys().next().value;
      if (oldest) {
        clearTimeout(sessions.get(oldest)?.timer);
        sessions.delete(oldest);
      }
    }
    const id = crypto.randomBytes(16).toString('hex');
    const session: DirectSession = { filePath: file, size: stat.size, mime, timer: setTimeout(() => {}, 0) };
    sessions.set(id, session);
    keep(id, session);
    res.json({ streamUrl: `/api/media/video-direct/${id}`, size: stat.size });
  });

  app.get('/api/media/video-direct/:id', guard, async (req, res) => {
    const id = String(req.params.id || '');
    const session = /^[a-f0-9]{16,64}$/.test(id) ? sessions.get(id) : undefined;
    if (!session) {
      res.status(404).json({ error: 'Sessão de vídeo expirada ou removida.' });
      return;
    }
    keep(id, session);
    // The file may have grown or been replaced since the session opened.
    const total = (await fs.stat(session.filePath).catch(() => null))?.size ?? session.size;
    const range = parseByteRange(req.headers.range, total);
    res.setHeader('Content-Type', session.mime);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, no-store');
    if (range === 'invalid') {
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }
    if (range) {
      res.status(206);
      res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${total}`);
      res.setHeader('Content-Length', String(range.end - range.start + 1));
      fsSync.createReadStream(session.filePath, range).pipe(res);
    } else {
      res.status(200);
      res.setHeader('Content-Length', String(total));
      fsSync.createReadStream(session.filePath).pipe(res);
    }
  });

  app.delete('/api/media/video-direct/:id', guard, (req, res) => {
    const id = String(req.params.id || '');
    const session = sessions.get(id);
    if (session) {
      clearTimeout(session.timer);
      sessions.delete(id);
    }
    res.json({ ok: true });
  });
}
