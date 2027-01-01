/**
 * What the installed app asks of its own FFmpeg besides playing: a still of a
 * video the player cannot show, the list of tracks and one subtitle. Only files
 * inside the connected folders are read.
 */
import { execFile } from 'node:child_process';
import express, { type Express, type Request, type RequestHandler, type Response } from 'express';

export interface VideoExtrasOptions {
  /** Path of the FFmpeg program, or null when there is none. */
  ffmpeg: () => Promise<string | null>;
  /** The real path when it is inside a connected folder, '' otherwise. */
  approve: (sourcePath: string) => Promise<string>;
  guard?: RequestHandler;
}

const run = (bin: string, args: string[], timeoutMs = 60_000) =>
  new Promise<{ ok: boolean; stdout: Buffer; stderr: string }>((resolve) => {
    execFile(bin, args, { encoding: 'buffer', timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) =>
      resolve({ ok: !error, stdout, stderr: stderr.toString('utf8') })
    );
  });

/**
 * Thumbnails are decoration: at most two FFmpeg stills at once, so a folder
 * full of videos never saturates the disk/CPU and slows navigation. Extra
 * requests wait briefly, then give up (the grid keeps its placeholder and
 * asks again when the item is seen again).
 */
let stillsRunning = 0;
const stillWaiters: Array<() => void> = [];
async function withStillSlot<T>(work: () => Promise<T>): Promise<T | null> {
  if (stillsRunning >= 2) {
    const got = await new Promise<boolean>((resolve) => {
      const waiter = () => resolve(true);
      stillWaiters.push(waiter);
      setTimeout(() => {
        const at = stillWaiters.indexOf(waiter);
        if (at >= 0) stillWaiters.splice(at, 1);
        resolve(false);
      }, 10_000);
    });
    if (!got) return null;
  }
  stillsRunning += 1;
  try {
    return await work();
  } finally {
    stillsRunning -= 1;
    stillWaiters.shift()?.();
  }
}

export function registerVideoExtras(app: Express, options: VideoExtrasOptions): void {
  const route = (name: string, handle: (bin: string, file: string, req: Request, res: Response) => Promise<void>) => {
    app.post(`/api/media/${name}`, options.guard ?? ((_req, _res, next) => next()), express.json({ limit: '8kb' }), async (req, res) => {
      const file = await options.approve(String(req.body?.sourcePath ?? '')).catch(() => '');
      if (!file) {
        res.status(403).json({ error: 'Arquivo fora das pastas conectadas.' });
        return;
      }
      const bin = await options.ffmpeg();
      if (!bin) {
        res.status(501).json({ error: 'Decodificador FFmpeg indisponível.' });
        return;
      }
      await handle(bin, file, req, res);
    });
  };

  route('video-thumbnail', async (bin, file, _req, res) => {
    const still = await withStillSlot(async () => {
      // A frame a little into the video; very short ones only have the first.
      // Short timeouts: a thumbnail that takes longer is not worth the wait,
      // and must not hold the grid's queue behind it.
      for (const [at, timeoutMs] of [['3', 8_000], ['0', 5_000]] as const) {
        const { stdout } = await run(bin, ['-hide_banner', '-loglevel', 'error', '-ss', at, '-i', file, '-map', '0:V:0',
          '-frames:v', '1', '-vf', 'scale=360:-2', '-f', 'image2pipe', '-c:v', 'mjpeg', 'pipe:1'], timeoutMs);
        if (stdout.length > 0) return stdout;
      }
      return Buffer.alloc(0);
    });
    if (still === null) {
      // Busy: not "unreadable" — the grid may ask again later.
      res.status(503).json({ error: 'Miniatura ocupada; tente de novo.' });
      return;
    }
    if (still.length > 0) {
      res.type('image/jpeg').send(still);
      return;
    }
    res.status(422).json({ error: 'Não foi possível tirar uma imagem deste vídeo.' });
  });

  route('video-info', async (bin, file, _req, res) => {
    // With no output FFmpeg "fails" after printing what is inside.
    const { stderr } = await run(bin, ['-hide_banner', '-i', file]);
    res.json({ log: stderr });
  });

  route('video-subtitle', async (bin, file, req, res) => {
    const index = Math.max(0, Math.trunc(Number(req.body?.index) || 0));
    const { ok, stdout } = await run(bin, ['-hide_banner', '-loglevel', 'error', '-i', file, '-map', `0:s:${index}`, '-f', 'webvtt', 'pipe:1']);
    if (!ok || stdout.length === 0) {
      res.status(422).json({ error: 'O FFmpeg não conseguiu extrair esta legenda.' });
      return;
    }
    res.type('text/vtt').send(stdout);
  });
}
