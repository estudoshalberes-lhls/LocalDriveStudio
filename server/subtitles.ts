/**
 * "Baixar legenda" for the video player: talks to OpenSubtitles.com with the
 * user's own free API key (sent by the app in a header, never stored here).
 * Only the computer itself may use it (not phones on the network).
 */
import type { Express, Request, Response } from 'express';
import express from 'express';
import { isLoopbackAddress } from './lanUtils.ts';

const API = 'https://api.opensubtitles.com/api/v1';
const UA = 'LocalDriveStudio v1.3';
const MAX_SUB = 2 * 1024 * 1024;

export interface SubtitleResult {
  fileId: number;
  fileName: string;
  language: string;
  release: string;
  downloads: number;
  hashMatch: boolean;
  hearingImpaired: boolean;
  fps: number;
}

type Fetch = typeof fetch;

export function mapSearch(json: unknown): SubtitleResult[] {
  const data = (json as { data?: unknown[] })?.data;
  if (!Array.isArray(data)) return [];
  const out: SubtitleResult[] = [];
  for (const item of data) {
    const a = (item as { attributes?: Record<string, unknown> })?.attributes;
    const file = Array.isArray(a?.files) ? (a!.files as Array<{ file_id?: number; file_name?: string }>)[0] : undefined;
    if (!a || !file || typeof file.file_id !== 'number') continue;
    out.push({
      fileId: file.file_id,
      fileName: String(file.file_name ?? a.release ?? 'legenda'),
      language: String(a.language ?? ''),
      release: String(a.release ?? ''),
      downloads: Number(a.download_count) || 0,
      hashMatch: Boolean(a.moviehash_match),
      hearingImpaired: Boolean(a.hearing_impaired),
      fps: Number(a.fps) || 0,
    });
  }
  return out.sort((x, y) => Number(y.hashMatch) - Number(x.hashMatch) || y.downloads - x.downloads);
}

export function isAllowedDownloadHost(link: string): boolean {
  try {
    const u = new URL(link);
    return u.protocol === 'https:' && /(^|\.)opensubtitles\.(com|org)$/i.test(u.hostname);
  } catch {
    return false;
  }
}

export function registerSubtitles(app: Express, fetchImpl: Fetch = fetch) {
  const localOnly = (req: Request, res: Response): string | null => {
    if (!isLoopbackAddress(req.socket.remoteAddress)) {
      res.status(403).json({ error: 'Disponível só no computador.' });
      return null;
    }
    const key = String(req.get('X-OpenSubtitles-Key') || '').trim();
    if (!/^[A-Za-z0-9]{16,64}$/.test(key)) {
      res.status(400).json({ error: 'Informe a chave de API do OpenSubtitles nas opções de legenda.' });
      return null;
    }
    return key;
  };
  const headers = (key: string) => ({ 'Api-Key': key, 'User-Agent': UA, Accept: 'application/json' });

  app.get('/api/subtitles/search', async (req, res) => {
    const key = localOnly(req, res);
    if (!key) return;
    const params = new URLSearchParams();
    const query = String(req.query.query || '').slice(0, 200).trim();
    const hash = String(req.query.moviehash || '');
    if (query) params.set('query', query);
    if (/^[0-9a-f]{16}$/.test(hash)) params.set('moviehash', hash);
    for (const k of ['season_number', 'episode_number', 'year'] as const) {
      const v = Number(req.query[k]);
      if (Number.isInteger(v) && v > 0) params.set(k, String(v));
    }
    const langs = String(req.query.languages || 'pt-br,pt,en').toLowerCase().replace(/[^a-z,-]/g, '').slice(0, 40);
    params.set('languages', langs.split(',').filter(Boolean).sort().join(','));
    if (!params.has('query') && !params.has('moviehash')) {
      res.status(400).json({ error: 'Nada para buscar.' });
      return;
    }
    try {
      const r = await fetchImpl(`${API}/subtitles?${params.toString()}`, { headers: headers(key) });
      if (!r.ok) {
        res.status(r.status === 401 || r.status === 403 ? 401 : 502).json({ error: r.status === 401 || r.status === 403 ? 'Chave de API recusada pelo OpenSubtitles.' : `OpenSubtitles respondeu ${r.status}.` });
        return;
      }
      res.json({ results: mapSearch(await r.json()) });
    } catch {
      res.status(502).json({ error: 'Sem conexão com o OpenSubtitles.' });
    }
  });

  app.post('/api/subtitles/download', express.json({ limit: '2kb' }), async (req, res) => {
    const key = localOnly(req, res);
    if (!key) return;
    const fileId = Number((req.body as { fileId?: unknown })?.fileId);
    if (!Number.isInteger(fileId) || fileId <= 0) {
      res.status(400).json({ error: 'Legenda inválida.' });
      return;
    }
    try {
      const r = await fetchImpl(`${API}/download`, { method: 'POST', headers: { ...headers(key), 'Content-Type': 'application/json' }, body: JSON.stringify({ file_id: fileId, sub_format: 'srt' }) });
      const body = (await r.json().catch(() => ({}))) as { link?: string; file_name?: string; remaining?: number; message?: string };
      if (!r.ok || !body.link) {
        res.status(r.status === 406 || r.status === 429 ? 429 : 502).json({ error: r.status === 406 || r.status === 429 ? 'Limite diário de downloads do OpenSubtitles atingido.' : body.message || 'Não foi possível baixar.' });
        return;
      }
      if (!isAllowedDownloadHost(body.link)) {
        res.status(502).json({ error: 'Endereço de download inesperado.' });
        return;
      }
      const file = await fetchImpl(body.link, { headers: { 'User-Agent': UA } });
      const buf = Buffer.from(await file.arrayBuffer());
      if (!file.ok || buf.length > MAX_SUB) {
        res.status(502).json({ error: 'Não foi possível baixar.' });
        return;
      }
      res.json({ fileName: String(body.file_name || 'legenda.srt'), remaining: body.remaining ?? null, data: buf.toString('base64') });
    } catch {
      res.status(502).json({ error: 'Sem conexão com o OpenSubtitles.' });
    }
  });
}
