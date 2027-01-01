import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type SharpModule from 'sharp';
import { registerGoogleDriveOAuth } from './server/googleDriveOAuth.ts';
import { registerLanTransfer } from './server/lanTransfer.ts';
import { registerNetworkHdClient } from './server/networkHdClient.ts';
import { registerRemoteAccess } from './server/remoteAccess.ts';
import { registerVideoDirect } from './server/videoDirect.ts';
import { registerVideoExtras } from './server/videoExtras.ts';
import { registerSubtitles } from './server/subtitles.ts';
import { buildPreviewArgs, parseFfmpegProbe } from './server/videoConversion.ts';
import { registerWebHdRelay } from './server/webHdRelay.ts';
import { localHostOriginGuard, loopbackOnly } from './server/localAccessGuard.ts';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

/**
 * sharp is a native module. Load it on first use so a missing or broken
 * binary only disables server-side image conversion instead of the app.
 */
let sharpLoader: Promise<typeof SharpModule | null> | null = null;
function loadSharp(): Promise<typeof SharpModule | null> {
  sharpLoader ??= import('sharp')
    .then((m) => (m.default ?? m) as unknown as typeof SharpModule)
    .catch((err) => {
      console.warn('sharp indisponível; conversão de imagens no servidor desativada.', err?.message ?? err);
      return null;
    });
  return sharpLoader;
}
async function requireSharp(): Promise<typeof SharpModule> {
  const sharp = await loadSharp();
  if (!sharp) throw new Error('Conversão de imagens indisponível neste computador.');
  return sharp;
}

// Lazy-load heavy document conversion libraries on first use to keep cold boot fast and lean.
let markedLoader: Promise<typeof import('marked')['marked']> | null = null;
function loadMarked() {
  markedLoader ??= import('marked').then((m) => m.marked);
  return markedLoader;
}

type MammothModule = typeof import('mammoth');
let mammothLoader: Promise<MammothModule> | null = null;
function loadMammoth(): Promise<MammothModule> {
  mammothLoader ??= import('mammoth').then(
    (m) => ((m as unknown as { default?: MammothModule }).default ?? m) as MammothModule
  );
  return mammothLoader;
}

let xlsxLoader: Promise<typeof import('xlsx')> | null = null;
function loadXlsx() {
  xlsxLoader ??= import('xlsx');
  return xlsxLoader;
}

let pdfLibLoader: Promise<typeof import('pdf-lib')> | null = null;
function loadPdfLib() {
  pdfLibLoader ??= import('pdf-lib');
  return pdfLibLoader;
}
const MAX_BINARY_BYTES = 50 * 1024 * 1024; // 50 MB hard cap
const UPLOAD_TMP_ROOT = path.join(os.tmpdir(), 'localdrive-uploads');
const THUMB_CACHE_ROOT = path.join(os.tmpdir(), 'localdrive-thumbs');
const MAX_THUMB_CACHE_FILES = 180;
const MAX_CONCURRENT_JOBS = 2;
const MAX_STORED_JOBS = 30;
const JOB_TTL_MS = 10 * 60 * 1000;

fsSync.mkdirSync(UPLOAD_TMP_ROOT, { recursive: true });
fsSync.mkdirSync(THUMB_CACHE_ROOT, { recursive: true });

interface HostCapabilities {
  nodeConverters: boolean;
  sharp: boolean;
  libreoffice: boolean;
  pandoc: boolean;
  ffmpeg: boolean;
  builtInFormats: { from: string[]; to: string }[];
}

const ALLOWED_SOURCE_EXTS = new Set([
  'md',
  'markdown',
  'html',
  'htm',
  'csv',
  'json',
  'txt',
  'docx',
  'doc',
  'odt',
  'rtf',
  'xlsx',
  'xls',
  'ods',
  'mp4',
  'm4v',
  'webm',
  'mov',
  'avi',
  'mkv',
  'ogg',
  'ogv',
  'flv',
  'f4v',
  'wmv',
  'asf',
  'ts',
  'mts',
  'm2ts',
  'vob',
  'mpg',
  'mpeg',
  '3gp',
  '3g2',
  'divx',
  'rmvb',
  'rm',
  'wtv',
  'mxf',
  'mp3',
  'wav',
  'm4a',
  'flac',
  'aac',
  'opus',
  'oga',
  'weba',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'avif',
  'gif',
  'tiff',
  'pdf',
]);

const ALLOWED_TARGET_EXTS = new Set([
  'html',
  'md',
  'json',
  'csv',
  'pdf',
  'docx',
  'xlsx',
  'txt',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'avif',
  'mp4',
  'mp3',
  'wav',
  'webm',
]);

const IMAGE_SOURCE_EXTS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'avif',
  'gif',
  'tiff',
]);
const IMAGE_TARGET_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'avif']);
const TEXT_SOURCE_EXTS = new Set(['md', 'markdown', 'html', 'htm', 'csv', 'json', 'txt']);

function guessOutputMime(ext: string): string {
  switch (ext) {
    case 'html':
      return 'text/html;charset=utf-8';
    case 'md':
      return 'text/markdown;charset=utf-8';
    case 'json':
      return 'application/json;charset=utf-8';
    case 'csv':
      return 'text/csv;charset=utf-8';
    case 'txt':
      return 'text/plain;charset=utf-8';
    case 'pdf':
      return 'application/pdf';
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'avif':
      return 'image/avif';
    case 'mp4':
      return 'video/mp4';
    case 'webm':
      return 'video/webm';
    case 'mp3':
      return 'audio/mpeg';
    case 'wav':
      return 'audio/wav';
    default:
      return 'application/octet-stream';
  }
}

function sanitizeBasename(rawName: string): string {
  const base = path
    .basename(rawName)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/^\.+/, '');
  return base.slice(0, 120) || 'arquivo.bin';
}

function sanitizeHeaderFilename(name: string): string {
  return name.replace(/["\\\r\n]/g, '_');
}

function clampInt(val: unknown, min: number, max: number, fallback?: number): number | undefined {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

/**
 * Magic-byte signature verification to reject spoofed file extensions.
 */
function validateMagicBytes(buf: Buffer, ext: string): { ok: boolean; reason?: string } {
  if (buf.length === 0) {
    return { ok: false, reason: 'Arquivo vazio.' };
  }

  const head = buf.subarray(0, Math.min(buf.length, 32));

  if (ext === 'pdf') {
    if (head.subarray(0, 5).toString('ascii') !== '%PDF-') {
      return { ok: false, reason: 'Assinatura binária não corresponde a um arquivo PDF válido.' };
    }
    return { ok: true };
  }

  if (ext === 'png') {
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (head.length < 8 || !head.subarray(0, 8).equals(pngSig)) {
      return { ok: false, reason: 'Assinatura binária não corresponde a um PNG válido.' };
    }
    return { ok: true };
  }

  if (ext === 'jpg' || ext === 'jpeg') {
    if (head.length < 3 || head[0] !== 0xff || head[1] !== 0xd8 || head[2] !== 0xff) {
      return { ok: false, reason: 'Assinatura binária não corresponde a um JPEG válido.' };
    }
    return { ok: true };
  }

  if (ext === 'webp') {
    if (
      head.length < 12 ||
      head.subarray(0, 4).toString('ascii') !== 'RIFF' ||
      head.subarray(8, 12).toString('ascii') !== 'WEBP'
    ) {
      return { ok: false, reason: 'Assinatura binária não corresponde a um WebP válido.' };
    }
    return { ok: true };
  }

  if (ext === 'gif') {
    const sig = head.subarray(0, 6).toString('ascii');
    if (sig !== 'GIF87a' && sig !== 'GIF89a') {
      return { ok: false, reason: 'Assinatura binária não corresponde a um GIF válido.' };
    }
    return { ok: true };
  }

  if (ext === 'avif') {
    if (head.length < 12 || head.subarray(4, 8).toString('ascii') !== 'ftyp') {
      return { ok: false, reason: 'Assinatura binária não corresponde a um AVIF válido.' };
    }
    return { ok: true };
  }

  if (ext === 'tiff') {
    const sig = head.subarray(0, 4).toString('hex');
    if (sig !== '49492a00' && sig !== '4d4d002a') {
      return { ok: false, reason: 'Assinatura binária não corresponde a um TIFF válido.' };
    }
    return { ok: true };
  }

  if (ext === 'docx' || ext === 'xlsx' || ext === 'odt' || ext === 'ods') {
    // OpenXML / OpenDocument are ZIP containers starting with PK\x03\x04 or PK\x05\x06
    if (head.length < 4 || head[0] !== 0x50 || head[1] !== 0x4b) {
      return {
        ok: false,
        reason: `Assinatura binária não corresponde a um arquivo .${ext} válido.`,
      };
    }
    return { ok: true };
  }

  if (ext === 'doc' || ext === 'xls') {
    const ole2 = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    const isOle = head.length >= 8 && head.subarray(0, 8).equals(ole2);
    const isZip = head.length >= 2 && head[0] === 0x50 && head[1] === 0x4b;
    const isText = !buf.subarray(0, Math.min(buf.length, 512)).includes(0x00);
    if (!isOle && !isZip && !isText) {
      return { ok: false, reason: `Assinatura binária inválida para .${ext}.` };
    }
    return { ok: true };
  }

  if (ext === 'wav') {
    if (
      head.length < 12 ||
      head.subarray(0, 4).toString('ascii') !== 'RIFF' ||
      head.subarray(8, 12).toString('ascii') !== 'WAVE'
    ) {
      return { ok: false, reason: 'Assinatura binária não corresponde a um WAV válido.' };
    }
    return { ok: true };
  }

  if (ext === 'mp4' || ext === 'mov' || ext === 'm4a') {
    if (head.length < 8 || head.subarray(4, 8).toString('ascii') !== 'ftyp') {
      // Allow MOV quicktime atoms (moov/mdat/wide/free)
      const atom = head.subarray(4, 8).toString('ascii');
      if (!['ftyp', 'moov', 'mdat', 'wide', 'free'].includes(atom)) {
        return { ok: false, reason: `Assinatura binária inválida para .${ext}.` };
      }
    }
    return { ok: true };
  }

  if (ext === 'webm' || ext === 'mkv') {
    if (
      head.length < 4 ||
      head[0] !== 0x1a ||
      head[1] !== 0x45 ||
      head[2] !== 0xdf ||
      head[3] !== 0xa3
    ) {
      return { ok: false, reason: `Assinatura binária inválida para .${ext}.` };
    }
    return { ok: true };
  }

  if (TEXT_SOURCE_EXTS.has(ext)) {
    const sample = buf.subarray(0, Math.min(buf.length, 4096));
    if (sample.includes(0x00)) {
      return {
        ok: false,
        reason: `Conteúdo binário detectado em arquivo de texto .${ext}.`,
      };
    }
    return { ok: true };
  }

  return { ok: true };
}

async function checkCommand(candidates: string[], args: string[], timeout = 3000): Promise<string | null> {
  for (const bin of candidates) {
    try {
      await execFileAsync(bin, args, { timeout });
      return bin;
    } catch {
      // Try next binary name
    }
  }
  return null;
}

let cachedCapsResult: {
  caps: HostCapabilities;
  bins: { libreoffice: string | null; pandoc: string | null; ffmpeg: string | null };
  checkedAt: number;
} | null = null;

async function detectCapabilities(): Promise<{
  caps: HostCapabilities;
  bins: { libreoffice: string | null; pandoc: string | null; ffmpeg: string | null };
}> {
  if (cachedCapsResult && Date.now() - cachedCapsResult.checkedAt < 60_000) {
    return { caps: cachedCapsResult.caps, bins: cachedCapsResult.bins };
  }

  const ffmpegCandidates = [
    process.env.FFMPEG_PATH?.trim() || '',
    'ffmpeg',
    '/usr/bin/ffmpeg',
    '/usr/local/bin/ffmpeg',
    '/opt/homebrew/bin/ffmpeg',
  ].filter(Boolean);

  const [libreoffice, pandoc, ffmpeg] = await Promise.all([
    checkCommand(['soffice', 'libreoffice'], ['--version']),
    checkCommand(['pandoc'], ['--version']),
    // Longer: an antivirus may scan the bundled ffmpeg the first time it runs.
    checkCommand(ffmpegCandidates, ['-version'], 15_000),
  ]);

  const result = {
    caps: {
      nodeConverters: true,
      sharp: (await loadSharp()) !== null,
      libreoffice: Boolean(libreoffice),
      pandoc: Boolean(pandoc),
      ffmpeg: Boolean(ffmpeg),
      builtInFormats: [
        { from: ['md', 'markdown'], to: 'html' },
        { from: ['md', 'markdown'], to: 'txt' },
        { from: ['html', 'htm'], to: 'md' },
        { from: ['html', 'htm'], to: 'txt' },
        { from: ['csv'], to: 'json' },
        { from: ['csv'], to: 'xlsx' },
        { from: ['json'], to: 'csv' },
        { from: ['json'], to: 'xlsx' },
        { from: ['xlsx', 'xls', 'ods'], to: 'csv' },
        { from: ['xlsx', 'xls', 'ods'], to: 'json' },
        { from: ['xlsx', 'xls', 'ods'], to: 'html' },
        { from: ['docx'], to: 'html' },
        { from: ['docx'], to: 'md' },
        { from: ['docx'], to: 'txt' },
        { from: ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'tiff'], to: 'webp' },
        { from: ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'tiff'], to: 'jpg' },
        { from: ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'tiff'], to: 'png' },
        { from: ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'tiff'], to: 'avif' },
      ],
    },
    bins: { libreoffice, pandoc, ffmpeg },
  };

  cachedCapsResult = { ...result, checkedAt: Date.now() };
  return result;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function htmlToMarkdown(rawHtml: string): string {
  let out = rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<hr[^>]*>/gi, '\n---\n');

  for (let level = 1; level <= 6; level++) {
    const hashes = '#'.repeat(level);
    const re = new RegExp(`<h${level}[^>]*>([\\s\\S]*?)<\\/h${level}>`, 'gi');
    out = out.replace(re, (_m, inner: string) => `\n${hashes} ${inner.trim()}\n\n`);
  }

  out = out
    .replace(/<(?:strong|b)[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, '**$1**')
    .replace(/<(?:em|i)[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, '*$1*')
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, '\n```\n$1\n```\n')
    .replace(
      /<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
      (_m, href: string, text: string) => {
        const safeHref = /^(https?:|mailto:)/i.test(href.trim()) ? href.trim() : '#';
        return `[${text.trim()}](${safeHref})`;
      }
    )
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_m, inner: string) => `- ${inner.trim()}\n`)
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, inner: string) =>
      inner
        .trim()
        .split(/\r?\n/)
        .map((line) => `> ${line}`)
        .join('\n') + '\n\n'
    )
    .replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, (_m, inner: string) => `${inner.trim()}\n\n`)
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return `${out}\n`;
}

function stripHtmlToPlainText(rawHtml: string): string {
  return rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<\/(?:p|div|h[1-6]|li|tr|blockquote)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim() + '\n';
}

function parseCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      result.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

function csvToJsonObjects(csvText: string): Record<string, string>[] {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];
  const firstLine = lines[0];
  const delimiter =
    (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0)
      ? ';'
      : ',';
  const headers = parseCsvLine(firstLine, delimiter).map(
    (h, idx) => h.trim() || `col_${idx + 1}`
  );
  return lines.slice(1).map((line) => {
    const values = parseCsvLine(line, delimiter);
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h] = values[i] ?? '';
    });
    return obj;
  });
}

function csvToJsonText(csvText: string): string {
  return JSON.stringify(csvToJsonObjects(csvText), null, 2);
}

function jsonTextToCsv(jsonText: string): string {
  const parsed: unknown = JSON.parse(jsonText);
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('O JSON precisa ser uma lista (array) não vazia de objetos.');
  }
  const records = parsed.filter(
    (item): item is Record<string, unknown> =>
      Boolean(item) && typeof item === 'object' && !Array.isArray(item)
  );
  if (records.length === 0) {
    throw new Error('O JSON precisa conter objetos chave-valor para conversão em CSV.');
  }
  const keySet = new Set<string>();
  for (const row of records) {
    for (const k of Object.keys(row)) keySet.add(k);
  }
  const headers = Array.from(keySet);
  const escapeCell = (val: unknown) => {
    const s =
      val === null || val === undefined
        ? ''
        : typeof val === 'object'
          ? JSON.stringify(val)
          : String(val);
    return `"${s.replace(/"/g, '""')}"`;
  };
  const lines = [
    headers.map(escapeCell).join(';'),
    ...records.map((row) => headers.map((h) => escapeCell(row[h])).join(';')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

function wrapHtmlDocument(title: string, bodyHtml: string): string {
  return `<!doctype html>\n<html lang="pt-BR">\n<head>\n<meta charset="utf-8" />\n<title>${escapeHtml(title)}</title>\n<style>body{font-family:system-ui,-apple-system,sans-serif;max-width:860px;margin:40px auto;padding:0 20px;line-height:1.6;color:#0f172a}table{border-collapse:collapse;width:100%;margin:16px 0}th,td{border:1px solid #cbd5e1;padding:6px 10px;text-align:left;font-size:13px}th{background:#f8fafc}pre,code{background:#f1f5f9;border-radius:4px;padding:2px 5px}pre{padding:14px;overflow:auto}</style>\n</head>\n<body>\n${bodyHtml}\n</body>\n</html>\n`;
}

interface ConvertOptions {
  inputBuffer: Buffer;
  safeFileName: string;
  sourceExt: string;
  targetExt: string;
  quality?: number;
  maxWidth?: number;
  maxHeight?: number;
  signal?: AbortSignal;
  onProgress?: (progress: number, detail: string) => void;
}

interface ConvertOutput {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
}

async function performConversion(opts: ConvertOptions): Promise<ConvertOutput> {
  const {
    inputBuffer,
    safeFileName,
    sourceExt,
    targetExt,
    quality,
    maxWidth,
    maxHeight,
    signal,
    onProgress,
  } = opts;

  if (signal?.aborted) {
    throw new DOMException('Conversão cancelada.', 'AbortError');
  }

  const baseWithoutExt = safeFileName.slice(
    0,
    Math.max(1, safeFileName.length - (sourceExt ? sourceExt.length + 1 : 0))
  );
  const normalizedTarget = targetExt === 'jpeg' ? 'jpg' : targetExt;
  const outputFileName = `${baseWithoutExt}.${normalizedTarget}`;
  const outMime = guessOutputMime(normalizedTarget);

  onProgress?.(35, `Convertendo .${sourceExt} para .${normalizedTarget}...`);

  // 1. Markdown -> HTML / TXT
  if (sourceExt === 'md' || sourceExt === 'markdown') {
    const marked = await loadMarked();
    const rendered = await marked.parse(inputBuffer.toString('utf8'));
    if (normalizedTarget === 'html') {
      return {
        buffer: Buffer.from(wrapHtmlDocument(baseWithoutExt, rendered), 'utf8'),
        fileName: outputFileName,
        mimeType: outMime,
      };
    }
    if (normalizedTarget === 'txt') {
      return {
        buffer: Buffer.from(stripHtmlToPlainText(rendered), 'utf8'),
        fileName: outputFileName,
        mimeType: outMime,
      };
    }
  }

  // 2. HTML -> MD / TXT
  if (sourceExt === 'html' || sourceExt === 'htm') {
    const rawHtml = inputBuffer.toString('utf8');
    if (normalizedTarget === 'md') {
      return {
        buffer: Buffer.from(htmlToMarkdown(rawHtml), 'utf8'),
        fileName: outputFileName,
        mimeType: outMime,
      };
    }
    if (normalizedTarget === 'txt') {
      return {
        buffer: Buffer.from(stripHtmlToPlainText(rawHtml), 'utf8'),
        fileName: outputFileName,
        mimeType: outMime,
      };
    }
  }

  // 3. CSV -> JSON / XLSX
  if (sourceExt === 'csv') {
    const csvStr = inputBuffer.toString('utf8');
    if (normalizedTarget === 'json') {
      return {
        buffer: Buffer.from(csvToJsonText(csvStr), 'utf8'),
        fileName: outputFileName,
        mimeType: outMime,
      };
    }
    if (normalizedTarget === 'xlsx') {
      const XLSX = await loadXlsx();
      const rows = csvToJsonObjects(csvStr);
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(rows);
      XLSX.utils.book_append_sheet(wb, ws, 'Dados');
      const out = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
      return { buffer: out, fileName: outputFileName, mimeType: outMime };
    }
  }

  // 4. JSON -> CSV / XLSX
  if (sourceExt === 'json') {
    const jsonStr = inputBuffer.toString('utf8');
    if (normalizedTarget === 'csv') {
      return {
        buffer: Buffer.from(jsonTextToCsv(jsonStr), 'utf8'),
        fileName: outputFileName,
        mimeType: outMime,
      };
    }
    if (normalizedTarget === 'xlsx') {
      const XLSX = await loadXlsx();
      const parsed: unknown = JSON.parse(jsonStr);
      if (!Array.isArray(parsed) || parsed.length === 0) {
        throw new Error('O JSON precisa ser uma lista (array) não vazia de objetos.');
      }
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(parsed as Record<string, unknown>[]);
      XLSX.utils.book_append_sheet(wb, ws, 'Dados');
      const out = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
      return { buffer: out, fileName: outputFileName, mimeType: outMime };
    }
  }

  // 5. XLSX / XLS / ODS -> CSV / JSON / HTML
  if (sourceExt === 'xlsx' || sourceExt === 'xls' || sourceExt === 'ods') {
    if (['csv', 'json', 'html'].includes(normalizedTarget)) {
      const XLSX = await loadXlsx();
      const wb = XLSX.read(inputBuffer, { type: 'buffer' });
      const firstSheetName = wb.SheetNames[0];
      if (!firstSheetName) {
        throw new Error('A planilha não contém abas legíveis.');
      }
      const ws = wb.Sheets[firstSheetName];
      if (normalizedTarget === 'csv') {
        const csvOut = '\uFEFF' + XLSX.utils.sheet_to_csv(ws, { FS: ';' });
        return {
          buffer: Buffer.from(csvOut, 'utf8'),
          fileName: outputFileName,
          mimeType: outMime,
        };
      }
      if (normalizedTarget === 'json') {
        const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });
        return {
          buffer: Buffer.from(JSON.stringify(rows, null, 2), 'utf8'),
          fileName: outputFileName,
          mimeType: outMime,
        };
      }
      if (normalizedTarget === 'html') {
        const tableHtml = XLSX.utils.sheet_to_html(ws, { editable: false });
        return {
          buffer: Buffer.from(wrapHtmlDocument(baseWithoutExt, tableHtml), 'utf8'),
          fileName: outputFileName,
          mimeType: outMime,
        };
      }
    }
  }

  // 6. DOCX -> HTML / MD / TXT (via Mammoth)
  if (sourceExt === 'docx' && ['html', 'md', 'txt'].includes(normalizedTarget)) {
    const mammoth = await loadMammoth();
    const res = await mammoth.convertToHtml({ buffer: inputBuffer });
    if (normalizedTarget === 'html') {
      return {
        buffer: Buffer.from(wrapHtmlDocument(baseWithoutExt, res.value), 'utf8'),
        fileName: outputFileName,
        mimeType: outMime,
      };
    }
    if (normalizedTarget === 'md') {
      return {
        buffer: Buffer.from(htmlToMarkdown(res.value), 'utf8'),
        fileName: outputFileName,
        mimeType: outMime,
      };
    }
    if (normalizedTarget === 'txt') {
      const txtRes = await mammoth.extractRawText({ buffer: inputBuffer });
      return {
        buffer: Buffer.from(txtRes.value, 'utf8'),
        fileName: outputFileName,
        mimeType: outMime,
      };
    }
  }

  // 7. Native Image conversion & resizing via Sharp
  if (IMAGE_SOURCE_EXTS.has(sourceExt) && IMAGE_TARGET_EXTS.has(normalizedTarget)) {
    onProgress?.(55, `Processando imagem (${normalizedTarget.toUpperCase()})...`);
    const sharp = await requireSharp();
    let pipeline = sharp(inputBuffer, { failOn: 'none' }).rotate();
    if (maxWidth || maxHeight) {
      pipeline = pipeline.resize({
        width: maxWidth,
        height: maxHeight,
        fit: 'inside',
        withoutEnlargement: true,
      });
    }
    const q = clampInt(quality, 10, 100, 82) ?? 82;
    if (normalizedTarget === 'jpg') {
      pipeline = pipeline.flatten({ background: '#ffffff' }).jpeg({ quality: q, mozjpeg: true });
    } else if (normalizedTarget === 'webp') {
      pipeline = pipeline.webp({ quality: q });
    } else if (normalizedTarget === 'avif') {
      pipeline = pipeline.avif({ quality: Math.max(20, Math.min(90, q)) });
    } else if (normalizedTarget === 'png') {
      pipeline = pipeline.png({ compressionLevel: 9, palette: q < 90, quality: q });
    }
    const outBuf = await pipeline.toBuffer();
    onProgress?.(85, 'Finalizando imagem...');
    return { buffer: outBuf, fileName: outputFileName, mimeType: outMime };
  }

  // 8. External CLI fallback (FFmpeg / LibreOffice / Pandoc) with strict temp-dir confinement
  const { bins } = await detectCapabilities();
  const isMediaPair =
    [
      'mp4',
      'm4v',
      'webm',
      'mov',
      'avi',
      'mkv',
      'ogg',
      'ogv',
      'flv',
      'f4v',
      'wmv',
      'asf',
      'ts',
      'mts',
      'm2ts',
      'vob',
      'mpg',
      'mpeg',
      '3gp',
      '3g2',
      'divx',
      'rmvb',
      'rm',
      'wtv',
      'mxf',
      'mp3',
      'wav',
      'm4a',
      'flac',
      'aac',
    ].includes(sourceExt) && ['mp4', 'webm', 'mp3', 'wav'].includes(normalizedTarget);
  const isOfficePair =
    ['docx', 'doc', 'odt', 'rtf', 'xlsx', 'xls', 'ods', 'txt', 'html'].includes(sourceExt) &&
    ['pdf', 'docx', 'xlsx', 'html', 'txt'].includes(normalizedTarget);

  if (!isMediaPair && !isOfficePair) {
    throw Object.assign(
      new Error(`Conversão de .${sourceExt} para .${normalizedTarget} não está habilitada.`),
      { statusCode: 400 }
    );
  }

  if (isMediaPair && !bins.ffmpeg) {
    throw Object.assign(
      new Error('FFmpeg não está instalado no servidor para conversão de áudio/vídeo.'),
      { statusCode: 501 }
    );
  }

  if (
    isOfficePair &&
    !bins.libreoffice &&
    !(bins.pandoc && ['docx', 'html', 'txt', 'md'].includes(normalizedTarget))
  ) {
    throw Object.assign(
      new Error('LibreOffice ou Pandoc não está instalado no servidor para conversão de documentos.'),
      { statusCode: 501 }
    );
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'localdrive-conv-'));
  try {
    const inputPath = path.resolve(tempDir, safeFileName);
    if (!inputPath.startsWith(tempDir + path.sep)) {
      throw Object.assign(new Error('Caminho de entrada inválido.'), { statusCode: 400 });
    }
    await fs.writeFile(inputPath, inputBuffer);

    const expectedOutPath = path.resolve(tempDir, outputFileName);
    if (!expectedOutPath.startsWith(tempDir + path.sep)) {
      throw Object.assign(new Error('Caminho de saída inválido.'), { statusCode: 400 });
    }

    onProgress?.(60, 'Executando conversor no servidor...');

    if (isMediaPair && bins.ffmpeg) {
      await execFileAsync(bins.ffmpeg, ['-y', '-i', inputPath, expectedOutPath], {
        cwd: tempDir,
        timeout: 45000,
        signal,
      });
    } else if (bins.libreoffice) {
      await execFileAsync(
        bins.libreoffice,
        ['--headless', '--convert-to', normalizedTarget, '--outdir', tempDir, inputPath],
        { cwd: tempDir, timeout: 45000, signal }
      );
    } else if (bins.pandoc) {
      await execFileAsync(bins.pandoc, [inputPath, '-o', expectedOutPath], {
        cwd: tempDir,
        timeout: 45000,
        signal,
      });
    }

    const outBuf = await fs.readFile(expectedOutPath);
    return { buffer: outBuf, fileName: outputFileName, mimeType: outMime };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

// --- Async Conversion Job Queue with Concurrency Cap & SSE ---

type JobStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled';

interface ConversionJob {
  id: string;
  status: JobStatus;
  progress: number;
  detail: string;
  error?: string;
  inputFilePath: string;
  safeFileName: string;
  sourceExt: string;
  targetExt: string;
  quality?: number;
  maxWidth?: number;
  maxHeight?: number;
  outputFilePath?: string;
  outputFileName?: string;
  outputMimeType?: string;
  abortController: AbortController;
  listeners: Set<Response>;
  createdAt: number;
  cleanupTimer?: ReturnType<typeof setTimeout>;
}

const jobsMap = new Map<string, ConversionJob>();
const jobQueue: string[] = [];
let activeJobCount = 0;

function emitJobEvent(job: ConversionJob) {
  const payload = JSON.stringify({
    jobId: job.id,
    status: job.status,
    progress: job.progress,
    detail: job.detail,
    error: job.error,
    fileName: job.outputFileName,
  });
  for (const res of job.listeners) {
    try {
      res.write(`data: ${payload}\n\n`);
      if (job.status === 'done' || job.status === 'error' || job.status === 'cancelled') {
        res.end();
      }
    } catch {
      // Ignore closed stream
    }
  }
  if (job.status === 'done' || job.status === 'error' || job.status === 'cancelled') {
    job.listeners.clear();
  }
}

function scheduleJobCleanup(job: ConversionJob) {
  if (job.cleanupTimer) clearTimeout(job.cleanupTimer);
  job.cleanupTimer = setTimeout(() => {
    void cleanupJobFiles(job);
    jobsMap.delete(job.id);
  }, JOB_TTL_MS);
}

async function cleanupJobFiles(job: ConversionJob) {
  await fs.rm(job.inputFilePath, { force: true }).catch(() => {});
  if (job.outputFilePath) {
    await fs.rm(job.outputFilePath, { force: true }).catch(() => {});
  }
}

function pruneOldJobs() {
  if (jobsMap.size <= MAX_STORED_JOBS) return;
  const sorted = Array.from(jobsMap.values()).sort((a, b) => a.createdAt - b.createdAt);
  for (const old of sorted) {
    if (jobsMap.size <= MAX_STORED_JOBS) break;
    if (old.status !== 'running' && old.status !== 'queued') {
      if (old.cleanupTimer) clearTimeout(old.cleanupTimer);
      void cleanupJobFiles(old);
      jobsMap.delete(old.id);
    }
  }
}

function pumpJobQueue() {
  while (activeJobCount < MAX_CONCURRENT_JOBS && jobQueue.length > 0) {
    const nextId = jobQueue.shift();
    if (!nextId) break;
    const job = jobsMap.get(nextId);
    if (!job || job.status !== 'queued') continue;

    activeJobCount += 1;
    void runQueuedJob(job).finally(() => {
      activeJobCount = Math.max(0, activeJobCount - 1);
      pumpJobQueue();
    });
  }
}

async function runQueuedJob(job: ConversionJob) {
  if (job.abortController.signal.aborted) {
    job.status = 'cancelled';
    job.detail = 'Cancelado';
    emitJobEvent(job);
    await cleanupJobFiles(job);
    scheduleJobCleanup(job);
    return;
  }

  job.status = 'running';
  job.progress = 25;
  job.detail = 'Lendo arquivo enviado...';
  emitJobEvent(job);

  try {
    const inputBuffer = await fs.readFile(job.inputFilePath);
    const sigCheck = validateMagicBytes(inputBuffer, job.sourceExt);
    if (!sigCheck.ok) {
      throw Object.assign(new Error(sigCheck.reason || 'Assinatura binária inválida.'), {
        statusCode: 415,
      });
    }

    const result = await performConversion({
      inputBuffer,
      safeFileName: job.safeFileName,
      sourceExt: job.sourceExt,
      targetExt: job.targetExt,
      quality: job.quality,
      maxWidth: job.maxWidth,
      maxHeight: job.maxHeight,
      signal: job.abortController.signal,
      onProgress: (progress, detail) => {
        if (job.status === 'running') {
          job.progress = progress;
          job.detail = detail;
          emitJobEvent(job);
        }
      },
    });

    if (job.abortController.signal.aborted) {
      job.status = 'cancelled';
      job.detail = 'Cancelado';
      emitJobEvent(job);
      await cleanupJobFiles(job);
      scheduleJobCleanup(job);
      return;
    }

    const outPath = path.resolve(
      UPLOAD_TMP_ROOT,
      `out-${job.id}-${sanitizeBasename(result.fileName)}`
    );
    if (!outPath.startsWith(UPLOAD_TMP_ROOT + path.sep)) {
      throw new Error('Caminho de saída inválido.');
    }
    await fs.writeFile(outPath, result.buffer);
    await fs.rm(job.inputFilePath, { force: true }).catch(() => {});

    job.outputFilePath = outPath;
    job.outputFileName = result.fileName;
    job.outputMimeType = result.mimeType;
    job.status = 'done';
    job.progress = 90;
    job.detail = 'Pronto para download';
    emitJobEvent(job);
    scheduleJobCleanup(job);
  } catch (err) {
    await fs.rm(job.inputFilePath, { force: true }).catch(() => {});
    if (
      job.abortController.signal.aborted ||
      (err instanceof Error && err.name === 'AbortError')
    ) {
      job.status = 'cancelled';
      job.detail = 'Cancelado pelo usuário';
    } else {
      job.status = 'error';
      job.error =
        err instanceof Error ? err.message : 'Erro interno ao converter arquivo.';
      job.detail = 'Falha na conversão';
    }
    emitJobEvent(job);
    scheduleJobCleanup(job);
  }
}

// --- Sliding-Window In-Memory Rate Limiter ---

function createRateLimiter(maxRequests: number, windowMs: number) {
  const buckets = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'local';
    const now = Date.now();
    const cutoff = now - windowMs;
    const timestamps = (buckets.get(ip) ?? []).filter((t) => t > cutoff);
    if (timestamps.length >= maxRequests) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((timestamps[0] + windowMs - now) / 1000)
      );
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Muitas requisições em sequência. Aguarde ${retryAfterSec}s e tente novamente.`,
      });
      return;
    }
    timestamps.push(now);
    buckets.set(ip, timestamps);
    if (buckets.size > 500) {
      // Bound map growth
      const firstKey = buckets.keys().next().value;
      if (firstKey) buckets.delete(firstKey);
    }
    next();
  };
}

// --- Multer disk storage strictly confined to UPLOAD_TMP_ROOT ---

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_TMP_ROOT),
    filename: (_req, file, cb) => {
      const safe = sanitizeBasename(file.originalname || 'upload.bin');
      const unique = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}-${safe}`;
      cb(null, unique);
    },
  }),
  limits: {
    fileSize: MAX_BINARY_BYTES,
    files: 1,
  },
});

// The installed app converts the user's own files on their own disk, so whole
// films are fine; a shared server keeps the small limits.
const IS_DESKTOP_APP = process.env.LOCALDRIVE_DESKTOP === '1';
const MAX_VIDEO_PREVIEW_BYTES = IS_DESKTOP_APP ? 16 * 1024 ** 3 : 512 * 1024 * 1024;
const videoPreviewUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_TMP_ROOT),
    filename: (_req, file, cb) => {
      const safe = sanitizeBasename(file.originalname || 'video.bin');
      const unique = `vprev-in-${Date.now()}-${crypto.randomBytes(6).toString('hex')}-${safe}`;
      cb(null, unique);
    },
  }),
  limits: {
    fileSize: MAX_VIDEO_PREVIEW_BYTES,
    files: 1,
  },
});

const UNIVERSAL_VIDEO_SOURCE_EXTS = new Set([
  'mp4',
  'm4v',
  'webm',
  'mov',
  'mkv',
  'ogg',
  'ogv',
  'avi',
  'flv',
  'f4v',
  'wmv',
  'asf',
  'ts',
  'mts',
  'm2ts',
  'vob',
  'mpg',
  'mpeg',
  '3gp',
  '3g2',
  'divx',
  'rmvb',
  'rm',
  'wtv',
  'mxf',
  'm1v',
  'm2v',
  'ogm',
  'y4m',
]);

interface VideoPreviewSession {
  id: string;
  mp4Path: string;
  sizeBytes: number;
  width: number;
  height: number;
  duration: number;
  vcodec: string;
  acodec: string;
  mode: 'remux' | 'transcode';
  cleanupTimer: ReturnType<typeof setTimeout>;
  /** Set when the file is played while it is still being written. */
  live?: LiveConversion;
}

const videoPreviewSessions = new Map<string, VideoPreviewSession>();

/** A converted film is kept while it is being watched (each request renews it). */
function keepVideoPreviewSession(id: string): ReturnType<typeof setTimeout> {
  return setTimeout(() => disposeVideoPreviewSession(id), 3 * 60 * 60 * 1000);
}

interface LiveConversion {
  done: boolean;
  failed: boolean;
  abort: AbortController;
  finished: Promise<void>;
}

/** Starts FFmpeg and returns as soon as there is something to play. */
async function startLiveConversion(
  ffmpeg: string,
  args: string[],
  outPath: string,
  signal: AbortSignal
): Promise<LiveConversion> {
  const abort = new AbortController();
  const cancel = () => abort.abort();
  signal.addEventListener('abort', cancel);
  const live: LiveConversion = { done: false, failed: false, abort, finished: Promise.resolve() };
  live.finished = execFileAsync(ffmpeg, args, { signal: abort.signal, maxBuffer: 16 * 1024 * 1024 })
    .then(() => {
      live.done = true;
    })
    .catch(() => {
      live.done = true;
      live.failed = true;
    });
  const startedAt = Date.now();
  while (!live.done) {
    const st = await fs.stat(outPath).catch(() => null);
    if (st && st.size > 256 * 1024) break;
    // A conversion that produces nothing to play in 45s is stuck (slow disk,
    // index at the end of a huge file, codec FFmpeg cannot start on): fail
    // clearly so the viewer falls back instead of loading forever.
    if (Date.now() - startedAt > 45_000) {
      abort.abort();
      // Do not hang past the timeout if FFmpeg ignores the stop signal.
      await Promise.race([
        live.finished.catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 5_000)),
      ]);
      signal.removeEventListener('abort', cancel);
      throw new Error('A decodificação demorou demais para começar neste arquivo.');
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  signal.removeEventListener('abort', cancel);
  if (live.failed) throw new Error('O FFmpeg não conseguiu ler este vídeo.');
  return live;
}

/** Sends a file that is still growing, until the conversion ends. */
async function streamGrowingFile(filePath: string, live: LiveConversion, res: express.Response) {
  const file = await fs.open(filePath, 'r');
  const buffer = Buffer.alloc(1024 * 1024);
  let position = 0;
  try {
    while (!res.destroyed) {
      const finished = live.done;
      const { bytesRead } = await file.read(buffer, 0, buffer.length, position);
      if (bytesRead > 0) {
        position += bytesRead;
        if (!res.write(Buffer.from(buffer.subarray(0, bytesRead)))) {
          await new Promise<void>((resolve) => {
            const go = () => {
              res.off('drain', go);
              res.off('close', go);
              resolve();
            };
            res.on('drain', go);
            res.on('close', go);
          });
        }
      } else if (finished) {
        break;
      } else {
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    }
    res.end();
  } finally {
    await file.close();
  }
}

function disposeVideoPreviewSession(id: string) {
  const session = videoPreviewSessions.get(id);
  if (!session) return;
  clearTimeout(session.cleanupTimer);
  videoPreviewSessions.delete(id);
  // Stop FFmpeg first: Windows cannot delete a file that is being written.
  session.live?.abort.abort();
  void Promise.resolve(session.live?.finished)
    .then(() => fs.rm(session.mp4Path, { force: true }))
    .catch(() => {});
}

/** Converted videos left behind when the program closed; films take gigabytes. */
async function removeLeftoverVideoPreviews() {
  const names = await fs.readdir(UPLOAD_TMP_ROOT).catch(() => [] as string[]);
  for (const name of names.filter((n) => n.startsWith('vprev-'))) {
    const full = path.join(UPLOAD_TMP_ROOT, name);
    const st = await fs.stat(full).catch(() => null);
    // Another copy of a shared server may still be using a recent one.
    if (st && (IS_DESKTOP_APP || Date.now() - st.mtimeMs > 24 * 60 * 60 * 1000)) {
      await fs.rm(full, { force: true }).catch(() => {});
    }
  }
}

async function pruneThumbCache() {
  try {
    const names = await fs.readdir(THUMB_CACHE_ROOT);
    if (names.length <= MAX_THUMB_CACHE_FILES) return;
    const stats = await Promise.all(
      names.map(async (name) => {
        const full = path.join(THUMB_CACHE_ROOT, name);
        const st = await fs.stat(full).catch(() => null);
        return { full, mtimeMs: st?.mtimeMs ?? 0 };
      })
    );
    stats.sort((a, b) => a.mtimeMs - b.mtimeMs);
    const removeCount = stats.length - Math.floor(MAX_THUMB_CACHE_FILES * 0.75);
    for (let i = 0; i < removeCount; i++) {
      await fs.rm(stats[i].full, { force: true }).catch(() => {});
    }
  } catch {
    // Ignore cache cleanup errors
  }
}

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  await removeLeftoverVideoPreviews();

  // Security headers (iframe-safe: explicitly omit X-Frame-Options)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // HTTP gzip/deflate compression (skip SSE streams so events flush immediately)
  app.use(
    compression({
      filter: (req, res) => {
        if (req.path.endsWith('/events')) return false;
        if (req.path === '/api/local/recover-temp-drop') return false;
        const ct = String(res.getHeader('Content-Type') || '');
        if (ct.includes('text/event-stream')) return false;
        return compression.filter(req, res);
      },
    })
  );

  // A1: anti DNS-rebinding/CSRF nas rotas locais (remote/LAN/WebHD têm
  // guardas próprias e precisam da rede — ver localAccessGuard.ts).
  app.use(localHostOriginGuard());

  // A3: corpo JSON pequeno nas rotas de controle do relay WebHD (a resposta
  // do host, que pode listar muitos arquivos, tem teto próprio maior). Estes
  // parsers rodam antes do global; o global ignora corpo já parseado.
  app.use('/api/web-hd/host/reply', express.json({ limit: '5mb' }));
  app.use('/api/web-hd', express.json({ limit: '128kb' }));

  app.use(express.json({ limit: '70mb' }));

  const heavyApiLimiter = createRateLimiter(60, 60_000);
  const lightApiLimiter = createRateLimiter(240, 60_000);
  // A1: conversão/mídia pesada só do próprio computador (a porta do desktop
  // é previsível e o servidor escuta em 0.0.0.0 para o celular).
  const localOnly = loopbackOnly();

  // Health & capabilities
  app.get('/api/health', lightApiLimiter, async (_req, res) => {
    const { caps } = await detectCapabilities();
    res.json({
      status: 'ok',
      uptimeSec: Math.round(process.uptime()),
      activeJobs: activeJobCount,
      queuedJobs: jobQueue.length,
      capabilities: caps,
    });
  });

  app.get('/api/capabilities', lightApiLimiter, async (_req, res) => {
    try {
      const { caps } = await detectCapabilities();
      res.json(caps);
    } catch {
      res.status(500).json({ error: 'Falha ao consultar recursos do servidor.' });
    }
  });

  // Async streaming conversion job queue (multipart/form-data + SSE progress)
  app.post(
    '/api/jobs/convert',
    localOnly,
    heavyApiLimiter,
    upload.single('file'),
    async (req, res) => {
      const uploaded = req.file;
      if (!uploaded) {
        res.status(400).json({ error: 'Nenhum arquivo enviado para conversão.' });
        return;
      }

      const rawTarget = typeof req.body?.targetFormat === 'string' ? req.body.targetFormat : '';
      const safeFileName = sanitizeBasename(uploaded.originalname || 'arquivo.bin');
      const sourceExt = path.extname(safeFileName).replace(/^\./, '').toLowerCase();
      const targetExt = rawTarget.trim().toLowerCase().replace(/^\./, '');

      if (!ALLOWED_SOURCE_EXTS.has(sourceExt) || !ALLOWED_TARGET_EXTS.has(targetExt)) {
        await fs.rm(uploaded.path, { force: true }).catch(() => {});
        res.status(400).json({
          error: `Formato não suportado para conversão (${sourceExt || '?'} → ${targetExt || '?'}).`,
        });
        return;
      }

      pruneOldJobs();
      const jobId = crypto.randomBytes(12).toString('hex');
      const job: ConversionJob = {
        id: jobId,
        status: 'queued',
        progress: 15,
        detail: 'Na fila de processamento...',
        inputFilePath: uploaded.path,
        safeFileName,
        sourceExt,
        targetExt,
        quality: clampInt(req.body?.quality, 10, 100),
        maxWidth: clampInt(req.body?.maxWidth, 32, 8192),
        maxHeight: clampInt(req.body?.maxHeight, 32, 8192),
        abortController: new AbortController(),
        listeners: new Set(),
        createdAt: Date.now(),
      };

      jobsMap.set(jobId, job);
      jobQueue.push(jobId);
      pumpJobQueue();

      res.status(202).json({ jobId, status: job.status });
    }
  );

  // SSE stream for conversion job progress
  app.get('/api/jobs/:id/events', localOnly, lightApiLimiter, (req, res) => {
    const jobId = String(req.params.id || '');
    if (!/^[a-f0-9]{16,32}$/.test(jobId)) {
      res.status(400).json({ error: 'Identificador de tarefa inválido.' });
      return;
    }
    const job = jobsMap.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Tarefa não encontrada ou expirada.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const initialPayload = JSON.stringify({
      jobId: job.id,
      status: job.status,
      progress: job.progress,
      detail: job.detail,
      error: job.error,
      fileName: job.outputFileName,
    });
    res.write(`data: ${initialPayload}\n\n`);

    if (job.status === 'done' || job.status === 'error' || job.status === 'cancelled') {
      res.end();
      return;
    }

    job.listeners.add(res);
    req.on('close', () => {
      job.listeners.delete(res);
    });
  });

  // Binary stream download for completed conversion job
  app.get('/api/jobs/:id/download', localOnly, lightApiLimiter, async (req, res) => {
    const jobId = String(req.params.id || '');
    if (!/^[a-f0-9]{16,32}$/.test(jobId)) {
      res.status(400).json({ error: 'Identificador de tarefa inválido.' });
      return;
    }
    const job = jobsMap.get(jobId);
    if (!job || job.status !== 'done' || !job.outputFilePath || !job.outputFileName) {
      res.status(404).json({ error: 'Arquivo convertido indisponível ou expirado.' });
      return;
    }

    const resolvedOut = path.resolve(job.outputFilePath);
    if (!resolvedOut.startsWith(UPLOAD_TMP_ROOT + path.sep)) {
      res.status(400).json({ error: 'Caminho de saída inválido.' });
      return;
    }

    res.setHeader('Content-Type', job.outputMimeType || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${sanitizeHeaderFilename(job.outputFileName)}"`
    );

    const stream = fsSync.createReadStream(resolvedOut);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Falha ao ler arquivo convertido.' });
      }
    });
    stream.pipe(res);
  });

  // Cancel queued or running job
  app.post('/api/jobs/:id/cancel', localOnly, lightApiLimiter, (req, res) => {
    const jobId = String(req.params.id || '');
    const job = jobsMap.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Tarefa não encontrada.' });
      return;
    }
    if (job.status === 'queued' || job.status === 'running') {
      job.abortController.abort();
      if (job.status === 'queued') {
        job.status = 'cancelled';
        job.detail = 'Cancelado pelo usuário';
        emitJobEvent(job);
        void cleanupJobFiles(job);
        scheduleJobCleanup(job);
      }
    }
    res.json({ ok: true, status: job.status });
  });

  // Direct /api/convert supporting BOTH streaming multipart/form-data AND legacy JSON Base64
  app.post(
    '/api/convert',
    localOnly,
    heavyApiLimiter,
    (req, res, next) => {
      if (req.is('multipart/form-data')) {
        upload.single('file')(req, res, next);
      } else {
        next();
      }
    },
    async (req, res) => {
      const isMultipart = Boolean(req.file);
      let tempUploadedPath: string | null = req.file?.path ?? null;

      try {
        let inputBuffer: Buffer;
        let rawFileName: string;
        let rawTarget: string;
        let quality: number | undefined;
        let maxWidth: number | undefined;
        let maxHeight: number | undefined;

        if (isMultipart && req.file) {
          inputBuffer = await fs.readFile(req.file.path);
          rawFileName = req.file.originalname || 'arquivo.bin';
          rawTarget = typeof req.body?.targetFormat === 'string' ? req.body.targetFormat : '';
          quality = clampInt(req.body?.quality, 10, 100);
          maxWidth = clampInt(req.body?.maxWidth, 32, 8192);
          maxHeight = clampInt(req.body?.maxHeight, 32, 8192);
        } else {
          const body = req.body as
            | {
                fileName?: unknown;
                contentBase64?: unknown;
                targetFormat?: unknown;
                quality?: unknown;
                maxWidth?: unknown;
                maxHeight?: unknown;
              }
            | undefined;

          if (
            !body ||
            typeof body.fileName !== 'string' ||
            typeof body.contentBase64 !== 'string' ||
            typeof body.targetFormat !== 'string'
          ) {
            res.status(400).json({ error: 'Parâmetros inválidos para conversão.' });
            return;
          }
          rawFileName = body.fileName;
          rawTarget = body.targetFormat;
          inputBuffer = Buffer.from(body.contentBase64, 'base64');
          quality = clampInt(body.quality, 10, 100);
          maxWidth = clampInt(body.maxWidth, 32, 8192);
          maxHeight = clampInt(body.maxHeight, 32, 8192);
        }

        if (inputBuffer.length === 0 || inputBuffer.length > MAX_BINARY_BYTES) {
          res.status(413).json({
            error: 'Arquivo vazio ou acima do limite de 50 MB para conversão.',
          });
          return;
        }

        const safeFileName = sanitizeBasename(rawFileName);
        const sourceExt = path.extname(safeFileName).replace(/^\./, '').toLowerCase();
        const targetExt = rawTarget.trim().toLowerCase().replace(/^\./, '');

        if (!ALLOWED_SOURCE_EXTS.has(sourceExt) || !ALLOWED_TARGET_EXTS.has(targetExt)) {
          res.status(400).json({
            error: `Formato não suportado para conversão (${sourceExt || '?'} → ${targetExt || '?'}).`,
          });
          return;
        }

        const sigCheck = validateMagicBytes(inputBuffer, sourceExt);
        if (!sigCheck.ok) {
          res.status(415).json({ error: sigCheck.reason });
          return;
        }

        const output = await performConversion({
          inputBuffer,
          safeFileName,
          sourceExt,
          targetExt,
          quality,
          maxWidth,
          maxHeight,
        });

        if (isMultipart) {
          res.setHeader('Content-Type', output.mimeType);
          res.setHeader(
            'Content-Disposition',
            `attachment; filename="${sanitizeHeaderFilename(output.fileName)}"`
          );
          res.send(output.buffer);
        } else {
          res.json({
            fileName: output.fileName,
            mimeType: output.mimeType,
            contentBase64: output.buffer.toString('base64'),
          });
        }
      } catch (err) {
        const status =
          typeof (err as { statusCode?: number }).statusCode === 'number'
            ? (err as { statusCode: number }).statusCode
            : 500;
        res.status(status).json({
          error:
            err instanceof Error
              ? err.message
              : 'Erro interno na conversão do arquivo.',
        });
      } finally {
        if (tempUploadedPath) {
          await fs.rm(tempUploadedPath, { force: true }).catch(() => {});
        }
      }
    }
  );

  // Image & PDF Optimization / Compression endpoint (multipart binary stream)
  app.post(
    '/api/optimize',
    localOnly,
    heavyApiLimiter,
    upload.single('file'),
    async (req, res) => {
      const uploaded = req.file;
      if (!uploaded) {
        res.status(400).json({ error: 'Nenhum arquivo enviado para otimização.' });
        return;
      }

      try {
        const inputBuffer = await fs.readFile(uploaded.path);
        const safeFileName = sanitizeBasename(uploaded.originalname || 'arquivo.bin');
        const sourceExt = path.extname(safeFileName).replace(/^\./, '').toLowerCase();
        const baseWithoutExt = safeFileName.slice(
          0,
          Math.max(1, safeFileName.length - (sourceExt ? sourceExt.length + 1 : 0))
        );

        const sigCheck = validateMagicBytes(inputBuffer, sourceExt);
        if (!sigCheck.ok) {
          res.status(415).json({ error: sigCheck.reason });
          return;
        }

        const quality = clampInt(req.body?.quality, 15, 100, 78) ?? 78;
        const maxWidth = clampInt(req.body?.maxWidth, 64, 8192);
        const maxHeight = clampInt(req.body?.maxHeight, 64, 8192);
        const requestedFormat =
          typeof req.body?.targetFormat === 'string' && req.body.targetFormat.trim()
            ? req.body.targetFormat.trim().toLowerCase().replace(/^\./, '')
            : '';

        if (sourceExt === 'pdf') {
          const { PDFDocument } = await loadPdfLib();
          const pdfDoc = await PDFDocument.load(inputBuffer, {
            ignoreEncryption: true,
          });
          // Re-serialize with compressed object streams and clean metadata
          const outBytes = await pdfDoc.save({
            useObjectStreams: true,
            addDefaultPage: false,
            objectsPerTick: 100,
          });
          const outBuf = Buffer.from(outBytes);
          const bestBuf = outBuf.length <= inputBuffer.length ? outBuf : inputBuffer;
          const outName = `${baseWithoutExt}_otimizado.pdf`;
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader(
            'Content-Disposition',
            `attachment; filename="${sanitizeHeaderFilename(outName)}"`
          );
          res.setHeader('X-Original-Size', String(inputBuffer.length));
          res.setHeader('X-Optimized-Size', String(bestBuf.length));
          res.send(bestBuf);
          return;
        }

        if (IMAGE_SOURCE_EXTS.has(sourceExt)) {
          const targetExt =
            requestedFormat && IMAGE_TARGET_EXTS.has(requestedFormat)
              ? requestedFormat === 'jpeg'
                ? 'jpg'
                : requestedFormat
              : sourceExt === 'jpeg'
                ? 'jpg'
                : IMAGE_TARGET_EXTS.has(sourceExt)
                  ? sourceExt
                  : 'webp';

          const output = await performConversion({
            inputBuffer,
            safeFileName,
            sourceExt,
            targetExt,
            quality,
            maxWidth,
            maxHeight,
          });

          const outName =
            requestedFormat || maxWidth || maxHeight
              ? output.fileName
              : `${baseWithoutExt}_otimizado.${targetExt}`;

          res.setHeader('Content-Type', output.mimeType);
          res.setHeader(
            'Content-Disposition',
            `attachment; filename="${sanitizeHeaderFilename(outName)}"`
          );
          res.setHeader('X-Original-Size', String(inputBuffer.length));
          res.setHeader('X-Optimized-Size', String(output.buffer.length));
          res.send(output.buffer);
          return;
        }

        res.status(400).json({
          error: `Otimização disponível apenas para imagens (PNG, JPG, WebP, AVIF) e PDF.`,
        });
      } catch (err) {
        res.status(500).json({
          error:
            err instanceof Error
              ? `Falha ao otimizar arquivo: ${err.message}`
              : 'Erro interno ao otimizar arquivo.',
        });
      } finally {
        await fs.rm(uploaded.path, { force: true }).catch(() => {});
      }
    }
  );

  // Fast WebP Thumbnail Generator with bounded SHA-256 disk cache
  app.post(
    '/api/thumbnail',
    localOnly,
    lightApiLimiter,
    upload.single('file'),
    async (req, res) => {
      const uploaded = req.file;
      if (!uploaded) {
        res.status(400).json({ error: 'Imagem não enviada.' });
        return;
      }

      try {
        const inputBuffer = await fs.readFile(uploaded.path);
        const safeFileName = sanitizeBasename(uploaded.originalname || 'image.png');
        const sourceExt = path.extname(safeFileName).replace(/^\./, '').toLowerCase();

        if (!IMAGE_SOURCE_EXTS.has(sourceExt)) {
          res.status(400).json({ error: 'Formato não suportado para miniatura.' });
          return;
        }

        const sigCheck = validateMagicBytes(inputBuffer, sourceExt);
        if (!sigCheck.ok) {
          res.status(415).json({ error: sigCheck.reason });
          return;
        }

        const width = clampInt(req.body?.width, 32, 640, 280) ?? 280;
        const height = clampInt(req.body?.height, 32, 640, 280) ?? 280;
        const hash = crypto
          .createHash('sha256')
          .update(inputBuffer)
          .update(`|${width}x${height}`)
          .digest('hex');

        const cachePath = path.resolve(THUMB_CACHE_ROOT, `${hash}.webp`);
        if (!cachePath.startsWith(THUMB_CACHE_ROOT + path.sep)) {
          res.status(400).json({ error: 'Chave de cache inválida.' });
          return;
        }

        try {
          const cached = await fs.readFile(cachePath);
          res.setHeader('Content-Type', 'image/webp');
          res.setHeader('Cache-Control', 'private, max-age=86400');
          res.setHeader('X-Thumb-Cache', 'HIT');
          res.send(cached);
          return;
        } catch {
          // Cache miss -> generate
        }

        const sharp = await requireSharp();
        const thumb = await sharp(inputBuffer, { failOn: 'none' })
          .rotate()
          .resize({ width, height, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 75 })
          .toBuffer();

        await fs.writeFile(cachePath, thumb).catch(() => {});
        void pruneThumbCache();

        res.setHeader('Content-Type', 'image/webp');
        res.setHeader('Cache-Control', 'private, max-age=86400');
        res.setHeader('X-Thumb-Cache', 'MISS');
        res.send(thumb);
      } catch {
        res.status(500).json({ error: 'Falha ao gerar miniatura.' });
      } finally {
        await fs.rm(uploaded.path, { force: true }).catch(() => {});
      }
    }
  );

  // Only files inside the connected folders, read in place by the installed app.
  const approveMediaPath = async (sourcePath: string) => {
    const approve = (globalThis as { localDriveResolveMedia?: (p: string) => Promise<string> })
      .localDriveResolveMedia;
    return IS_DESKTOP_APP && sourcePath && approve ? approve(sourcePath) : '';
  };

  // Stills, tracks and subtitles read in place by the installed app.
  registerVideoExtras(app, {
    ffmpeg: async () => (await detectCapabilities()).bins.ffmpeg,
    approve: approveMediaPath,
    guard: localOnly,
  });

  // Videos Chromium decodes play inside the viewer straight from the disk
  // (streaming/Range), without conversion or a separate window.
  registerVideoDirect(app, { approve: approveMediaPath, guard: localOnly });

  // Universal Multi-Format Video Decoder (remux or fast H.264/AAC MP4 with HTTP Range streaming)
  app.post(
    '/api/media/video-preview',
    localOnly,
    heavyApiLimiter,
    videoPreviewUpload.single('file'),
    async (req, res) => {
      // The installed app points at the file on disk, so nothing is copied.
      // `temporary` is the only thing ever deleted: never the person's file.
      const temporary = req.file?.path;
      let uploaded: { path: string; originalname: string } | undefined = req.file;
      const sourcePath = String(req.body?.sourcePath ?? '');
      if (!uploaded && sourcePath && IS_DESKTOP_APP) {
        const approve = (globalThis as { localDriveResolveMedia?: (p: string) => Promise<string> })
          .localDriveResolveMedia;
        const real = await approve?.(sourcePath).catch(() => '');
        if (!real) {
          res.status(403).json({ error: 'Arquivo fora das pastas conectadas.' });
          return;
        }
        uploaded = { path: real, originalname: path.basename(real) };
      }
      if (!uploaded) {
        res.status(400).json({ error: 'Vídeo não enviado.' });
        return;
      }
      const discardUpload = async () => {
        if (temporary) await fs.rm(temporary, { force: true }).catch(() => {});
      };

      const safeFileName = sanitizeBasename(uploaded.originalname || 'video.bin');
      const sourceExt = path.extname(safeFileName).replace(/^\./, '').toLowerCase();

      if (!UNIVERSAL_VIDEO_SOURCE_EXTS.has(sourceExt)) {
        await discardUpload();
        res.status(400).json({ error: `Formato .${sourceExt || 'bin'} não reconhecido como vídeo.` });
        return;
      }

      const { bins } = await detectCapabilities();
      if (!bins.ffmpeg) {
        await discardUpload();
        res.status(501).json({ error: 'Decodificador FFmpeg indisponível no servidor.' });
        return;
      }

      const sessionId = crypto.randomBytes(16).toString('hex');
      const outPath = path.resolve(UPLOAD_TMP_ROOT, `vprev-out-${sessionId}.mp4`);
      if (!outPath.startsWith(UPLOAD_TMP_ROOT + path.sep)) {
        await discardUpload();
        res.status(400).json({ error: 'Caminho de saída inválido.' });
        return;
      }

      // Closing the video stops the conversion.
      const abort = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) abort.abort();
      });
      if (res.destroyed) abort.abort();
      try {
        // `ffmpeg -i` with no output "fails" after printing what is inside.
        const info = await execFileAsync(bins.ffmpeg, ['-hide_banner', '-i', uploaded.path], { timeout: 30000 })
          .then((r) => r.stderr)
          .catch((e: { stderr?: string }) => e.stderr ?? '');
        const probe = parseFfmpegProbe(info);
        const { width, height, duration, vcodec, acodec } = probe;
        const convert = (args: string[]) =>
          execFileAsync(bins.ffmpeg as string, args, {
            signal: abort.signal,
            timeout: IS_DESKTOP_APP ? 0 : 180_000,
            maxBuffer: 16 * 1024 * 1024,
          });

        const wantsLive = String(req.body?.live ?? '') === '1';
        const audioIndex = Math.max(0, Math.min(63, Math.trunc(Number(req.body?.audioStreamIndex) || 0)));
        const files = { input: uploaded.path, output: outPath, live: wantsLive, audioIndex };
        const playable = String(req.body?.playable ?? '').split(',');
        const nothingToCopy = { ...probe, vcodec: '', acodec: '' };
        const convertAll = String(req.body?.convertAll ?? '') === '1';
        const plan = buildPreviewArgs(convertAll ? nothingToCopy : probe, { ...files, playable });
        let mode = plan.mode;
        let live: LiveConversion | undefined;
        const run = async (args: string[]) => {
          if (!wantsLive) await convert(args);
          else live = await startLiveConversion(bins.ffmpeg as string, args, outPath, abort.signal);
        };
        try {
          await run(plan.args);
        } catch (err) {
          // A timeout already waited 45s; retrying converted would outlast
          // the viewer's own limit and end in the same stuck screen.
          if (plan.mode !== 'remux' || abort.signal.aborted || String((err as Error)?.message).includes('demorou demais')) throw err;
          // Copying the picture did not work: convert everything.
          mode = 'transcode';
          await run(buildPreviewArgs(nothingToCopy, files).args);
        }
        if (abort.signal.aborted) throw new Error('Abertura cancelada.');

        if (!live) await discardUpload();
        const st = await fs.stat(outPath);
        if (videoPreviewSessions.size >= 12) {
          const oldestKey = videoPreviewSessions.keys().next().value;
          if (oldestKey) disposeVideoPreviewSession(oldestKey);
        }

        const cleanupTimer = keepVideoPreviewSession(sessionId);

        videoPreviewSessions.set(sessionId, {
          id: sessionId,
          mp4Path: outPath,
          sizeBytes: st.size,
          width,
          height,
          duration,
          vcodec,
          acodec,
          mode,
          cleanupTimer,
          live,
        });
        // An uploaded copy is still being read until the conversion ends.
        if (live) void live.finished.then(discardUpload);

        res.json({
          sessionId,
          streamUrl: `/api/media/video-preview/${sessionId}`,
          width,
          height,
          duration,
          vcodec,
          acodec,
          mode,
          live: Boolean(live && !live.done),
        });
      } catch (err) {
        await fs.rm(outPath, { force: true }).catch(() => {});
        // FFmpeg's last line says what is wrong; the whole command helps nobody.
        const said = (err as { stderr?: string }).stderr?.trim().split(/\r?\n/).pop();
        res.status(500).json({
          error:
            err instanceof Error
              ? `Não foi possível ler este vídeo (.${sourceExt}). O arquivo pode estar incompleto ou danificado. (${said || err.message.split('\n')[0].slice(0, 160)})`
              : 'Falha ao preparar vídeo no leitor universal.',
        });
        await discardUpload();
      }
    }
  );

  app.get('/api/media/video-preview/:id', localOnly, async (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[a-f0-9]{16,64}$/.test(id)) {
      res.status(400).json({ error: 'Sessão de vídeo inválida.' });
      return;
    }
    const session = videoPreviewSessions.get(id);
    if (!session) {
      res.status(404).json({ error: 'Sessão de vídeo expirada ou removida.' });
      return;
    }

    clearTimeout(session.cleanupTimer);
    session.cleanupTimer = keepVideoPreviewSession(id);

    if (session.live && !session.live.done) {
      res.status(200);
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Cache-Control', 'no-store');
      await streamGrowingFile(session.mp4Path, session.live, res).catch(() => res.destroy());
      return;
    }
    if (session.live) session.sizeBytes = (await fs.stat(session.mp4Path).catch(() => null))?.size ?? 0;

    const total = session.sizeBytes;
    const range = req.headers.range;
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=600');

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = Math.max(0, Number.parseInt(parts[0] || '0', 10) || 0);
      const end = parts[1]
        ? Math.min(total - 1, Number.parseInt(parts[1], 10))
        : total - 1;
      if (start >= total || end < start) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(end - start + 1));
      fsSync.createReadStream(session.mp4Path, { start, end }).pipe(res);
    } else {
      res.status(200);
      res.setHeader('Content-Length', String(total));
      fsSync.createReadStream(session.mp4Path).pipe(res);
    }
  });

  app.get('/api/media/video-preview/:id/status', localOnly, (req, res) => {
    const session = videoPreviewSessions.get(String(req.params.id || ''));
    if (!session) {
      res.status(404).json({ error: 'Sessão de vídeo expirada ou removida.' });
      return;
    }
    res.json({ done: session.live?.done ?? true, failed: session.live?.failed ?? false });
  });

  app.delete('/api/media/video-preview/:id', localOnly, (req, res) => {
    const id = String(req.params.id || '');
    if (/^[a-f0-9]{16,64}$/.test(id)) {
      disposeVideoPreviewSession(id);
    }
    res.json({ ok: true });
  });

  // Video Studio Tool: Create high-quality Animated GIF from video segment or Strip Audio Track (Mute video)
  app.post(
    '/api/media/video-tool',
    localOnly,
    heavyApiLimiter,
    videoPreviewUpload.single('file'),
    async (req, res) => {
      const uploaded = req.file;
      if (!uploaded) {
        res.status(400).json({ error: 'Nenhum arquivo de vídeo enviado.' });
        return;
      }

      const mode = String(req.body.mode || 'gif').toLowerCase();
      const startSec = Math.max(0, Number.parseFloat(String(req.body.startTime || '0')) || 0);
      const endSec = Math.max(0, Number.parseFloat(String(req.body.endTime || '0')) || 0);
      const originalName = sanitizeBasename(uploaded.originalname || 'video.mp4');
      const baseWithoutExt = originalName.replace(/\.[^.]+$/, '') || 'video';
      const outExt = mode === 'gif' ? 'gif' : mode === 'audio' ? 'mp3' : 'mp4';
      const outPath = path.join(
        os.tmpdir(),
        `ld_vtool_${crypto.randomBytes(8).toString('hex')}.${outExt}`
      );
      const trimArgs: string[] = [];
      if (startSec > 0) {
        trimArgs.push('-ss', startSec.toFixed(3));
      }
      if (endSec > startSec + 0.2) {
        trimArgs.push('-t', (endSec - startSec).toFixed(3));
      }

      const sendOutputFile = async (outFileName: string, mimeType: string, fallbackName: string) => {
        const outBuf = await fs.readFile(outPath);
        const asciiOutFileName =
          outFileName
            .normalize('NFKD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^\x20-\x7E]/g, '_')
            .replace(/["\\;]/g, '') || fallbackName;
        res.setHeader('Content-Type', mimeType);
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${asciiOutFileName}"; filename*=UTF-8''${encodeURIComponent(outFileName)}`
        );
        res.send(outBuf);
      };

      try {
        const { bins } = await detectCapabilities();
        if (!bins.ffmpeg) {
          throw new Error('FFmpeg não disponível no servidor local.');
        }

        if (mode === 'gif') {
          const clipDuration =
            endSec > startSec ? Math.min(15, Math.max(0.5, endSec - startSec)) : 6;
          await execFileAsync(
            bins.ffmpeg,
            [
              '-y',
              '-ss',
              startSec.toFixed(3),
              '-t',
              clipDuration.toFixed(3),
              '-i',
              uploaded.path,
              '-vf',
              'fps=12,scale=520:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer',
              '-loop',
              '0',
              outPath,
            ],
            { timeout: 120000 }
          );
          await sendOutputFile(`${baseWithoutExt}_trecho.gif`, 'image/gif', 'video_trecho.gif');
        } else if (mode === 'audio') {
          const bitrateRaw = String(req.body.bitrate || '192');
          const audioBitrate = ['128', '192', '320'].includes(bitrateRaw) ? bitrateRaw : '192';
          await execFileAsync(
            bins.ffmpeg,
            [
              '-y',
              ...trimArgs,
              '-i',
              uploaded.path,
              '-vn',
              '-c:a',
              'libmp3lame',
              '-b:a',
              `${audioBitrate}k`,
              '-ar',
              '44100',
              outPath,
            ],
            { timeout: 150000 }
          );
          await sendOutputFile(`${baseWithoutExt}_audio.mp3`, 'audio/mpeg', 'video_audio.mp3');
        } else if (mode === 'trim') {
          try {
            await execFileAsync(
              bins.ffmpeg,
              [
                '-y',
                ...trimArgs,
                '-i',
                uploaded.path,
                '-c:v',
                'copy',
                '-c:a',
                'aac',
                '-b:a',
                '192k',
                '-movflags',
                '+faststart',
                outPath,
              ],
              { timeout: 90000 }
            );
          } catch {
            await execFileAsync(
              bins.ffmpeg,
              [
                '-y',
                ...trimArgs,
                '-i',
                uploaded.path,
                '-c:v',
                'libx264',
                '-preset',
                'veryfast',
                '-crf',
                '23',
                '-pix_fmt',
                'yuv420p',
                '-c:a',
                'aac',
                '-b:a',
                '192k',
                '-movflags',
                '+faststart',
                outPath,
              ],
              { timeout: 180000 }
            );
          }
          await sendOutputFile(`${baseWithoutExt}_cortado.mp4`, 'video/mp4', 'video_cortado.mp4');
        } else {
          // mode === 'mute' (strip audio track)
          try {
            await execFileAsync(
              bins.ffmpeg,
              [
                '-y',
                ...trimArgs,
                '-i',
                uploaded.path,
                '-an',
                '-c:v',
                'copy',
                '-movflags',
                '+faststart',
                outPath,
              ],
              { timeout: 90000 }
            );
          } catch {
            await execFileAsync(
              bins.ffmpeg,
              [
                '-y',
                ...trimArgs,
                '-i',
                uploaded.path,
                '-an',
                '-c:v',
                'libx264',
                '-preset',
                'ultrafast',
                '-crf',
                '23',
                '-pix_fmt',
                'yuv420p',
                '-movflags',
                '+faststart',
                outPath,
              ],
              { timeout: 150000 }
            );
          }
          await sendOutputFile(`${baseWithoutExt}_mudo.mp4`, 'video/mp4', 'video_mudo.mp4');
        }
      } catch (err) {
        res.status(500).json({
          error:
            err instanceof Error
              ? err.message
              : 'Falha ao processar ferramenta de vídeo.',
        });
      } finally {
        await fs.rm(uploaded.path, { force: true }).catch(() => {});
        await fs.rm(outPath, { force: true }).catch(() => {});
      }
    }
  );


  // Local-only recovery for WinRAR / 7-Zip / Windows ZIP drag-and-drop temp files
  // when Chromium receives a 0-byte shell stub before/instead of hydrating the extracted file.
  const ARCHIVE_TEMP_DIR_PATTERNS = [
    /^Rar\$[DE][IRXa-z0-9]/i,
    /^7z[EO]/i,
    /^Temp\d+_/i,
    /^wz[0-9a-f]{4}/i,
  ];
  const TEMP_DROP_MAX_AGE_MS = 180_000;
  const TEMP_DROP_MAX_BYTES = 1024 * 1024 * 1024; // 1 GB streamed

  const isLoopbackAddress = (addr: string | undefined): boolean => {
    if (!addr) return false;
    return (
      addr === '127.0.0.1' ||
      addr === '::1' ||
      addr === '::ffff:127.0.0.1' ||
      addr === 'localhost'
    );
  };

  const findRecentArchiveTempFile = async (
    targetBaseName: string
  ): Promise<{ fullPath: string; size: number; freshMs: number; originalMtimeMs: number } | null> => {
    const tmpRoot = os.tmpdir();
    const targetLower = targetBaseName.toLowerCase();
    const now = Date.now();
    let best: {
      fullPath: string;
      size: number;
      freshMs: number;
      originalMtimeMs: number;
    } | null = null;

    let topEntries;
    try {
      topEntries = await fs.readdir(tmpRoot, { withFileTypes: true });
    } catch {
      return null;
    }

    const candidateDirs: { dirPath: string; freshMs: number }[] = [];
    for (const entry of topEntries) {
      if (!entry.isDirectory()) continue;
      if (!ARCHIVE_TEMP_DIR_PATTERNS.some((re) => re.test(entry.name))) continue;
      const dirPath = path.join(tmpRoot, entry.name);
      try {
        const st = await fs.stat(dirPath);
        const dirFreshMs = Math.max(
          st.birthtimeMs || 0,
          st.ctimeMs || 0,
          st.mtimeMs || 0
        );
        if (now - dirFreshMs <= TEMP_DROP_MAX_AGE_MS) {
          candidateDirs.push({ dirPath, freshMs: dirFreshMs });
        }
      } catch {
        // ignore vanished temp dir
      }
    }

    candidateDirs.sort((a, b) => b.freshMs - a.freshMs);

    const scanDir = async (
      dirPath: string,
      dirFreshMs: number,
      depth: number
    ): Promise<void> => {
      if (depth > 3) return;
      let children;
      try {
        children = await fs.readdir(dirPath, { withFileTypes: true });
      } catch {
        return;
      }
      for (const child of children) {
        const childPath = path.join(dirPath, child.name);
        if (child.isFile() && child.name.toLowerCase() === targetLower) {
          try {
            const st = await fs.stat(childPath);
            // NOTE: WinRAR / 7-Zip restore the archive's original historical mtime on extracted files,
            // so we MUST judge recency by birthtimeMs / ctimeMs / parent temp folder age, NOT st.mtimeMs.
            const fileFreshMs = Math.max(
              st.birthtimeMs || 0,
              st.ctimeMs || 0,
              dirFreshMs
            );
            if (
              st.size > 0 &&
              st.size <= TEMP_DROP_MAX_BYTES &&
              now - fileFreshMs <= TEMP_DROP_MAX_AGE_MS &&
              (!best || fileFreshMs > best.freshMs)
            ) {
              best = {
                fullPath: childPath,
                size: st.size,
                freshMs: fileFreshMs,
                originalMtimeMs: st.mtimeMs || Date.now(),
              };
            }
          } catch {
            // ignore vanished file
          }
        } else if (child.isDirectory() && depth < 2) {
          await scanDir(childPath, dirFreshMs, depth + 1);
        }
      }
    };

    for (const cand of candidateDirs.slice(0, 16)) {
      await scanDir(cand.dirPath, cand.freshMs, 0);
      if (best) break;
    }

    return best;
  };

  app.post('/api/local/recover-temp-drop', lightApiLimiter, async (req, res) => {
    const remoteIp = req.ip || req.socket.remoteAddress;
    if (!isLoopbackAddress(remoteIp)) {
      res.status(403).json({ error: 'Recurso disponível apenas em localhost.' });
      return;
    }

    const rawName =
      typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : '';
    if (
      !rawName ||
      rawName.length > 260 ||
      rawName === '.' ||
      rawName === '..' ||
      /[\\/\0]/.test(rawName) ||
      path.basename(rawName) !== rawName
    ) {
      res.status(400).json({ error: 'Nome de arquivo inválido.' });
      return;
    }

    const pollDelays = [0, 120, 200, 300, 450, 600, 800];
    let match: {
      fullPath: string;
      size: number;
      freshMs: number;
      originalMtimeMs: number;
    } | null = null;
    for (const delay of pollDelays) {
      if (delay > 0) {
        await new Promise((r) => setTimeout(r, delay));
      }
      match = await findRecentArchiveTempFile(rawName);
      if (match) break;
    }

    if (!match) {
      res.status(404).json({ error: 'Arquivo temporário não encontrado.' });
      return;
    }

    // Wait until file size stops growing so we don't stream a half-extracted large file (e.g. .mov/.mp4)
    try {
      let prevSize = match.size;
      let latestStat = await fs.stat(match.fullPath);
      for (let attempt = 0; attempt < 10; attempt++) {
        await new Promise((r) => setTimeout(r, 150));
        latestStat = await fs.stat(match.fullPath);
        if (latestStat.size > 0 && latestStat.size === prevSize) {
          break;
        }
        prevSize = latestStat.size;
      }

      if (latestStat.size <= 0 || latestStat.size > TEMP_DROP_MAX_BYTES) {
        res.status(404).json({ error: 'Arquivo temporário indisponível.' });
        return;
      }
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(latestStat.size));
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Recovered-Size', String(latestStat.size));
      res.setHeader(
        'X-Recovered-Mtime',
        String(Math.round(latestStat.mtimeMs || match.originalMtimeMs))
      );

      const stream = fsSync.createReadStream(match.fullPath);
      stream.on('error', () => {
        if (!res.headersSent) {
          res.status(404).json({ error: 'Falha ao ler arquivo temporário.' });
        } else {
          res.destroy();
        }
      });
      stream.pipe(res);
    } catch {
      res.status(404).json({ error: 'Arquivo temporário não está mais disponível.' });
    }
  });

  // Explicit JSON 404 handler for any unmatched /api/* route so it never falls through to HTML SPA
  // Send/receive files with a phone on the same Wi-Fi (QR code, no cloud)
  registerLanTransfer(app);

  // "Baixar legenda" in the video player (OpenSubtitles, user's own key)
  registerSubtitles(app);

  // Persistent Google Drive OAuth 2.0 (Authorization Code + refresh_token)
  registerGoogleDriveOAuth(app, lightApiLimiter);

  // Phone access to shared folders (turned on only by the desktop app)
  const desktopHooks = (globalThis as { __localDriveHooks?: { trashItem?: (p: string) => Promise<void> } }).__localDriveHooks;
  (globalThis as { __localDriveRemote?: unknown }).__localDriveRemote = registerRemoteAccess(app, {
    getFfmpeg: async () => (await detectCapabilities()).bins.ffmpeg,
    getSharp: async () => (await loadSharp()) as never,
    thumbCacheDir: path.join(THUMB_CACHE_ROOT, 'remote'),
    trashItem: desktopHooks?.trashItem,
    port: () => Number(PORT),
  });

  // Connect to another computer's shared HD on the same local network
  registerNetworkHdClient(app, {
    selfPort: () => Number(PORT),
  });

  // Real-time browser-to-browser HD sharing relay (WebSocket /ws/web-hd)
  const httpServer = http.createServer(app);
  registerWebHdRelay(app, httpServer);

  app.all('/api/*', (req, res) => {
    res.status(404).json({
      error: `Rota de API não encontrada (HTTP 404): ${req.method} ${req.originalUrl}`,
    });
  });

  // Multer error handler (e.g., file too large)
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          error: 'O arquivo excede o limite de tamanho permitido pelo servidor.',
        });
        return;
      }
      res.status(400).json({ error: `Erro no envio do arquivo: ${err.message}` });
      return;
    }
    next(err);
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    let viteMiddleware: express.RequestHandler | null = null;
    let viteInitError: Error | null = null;
    const viteReady = import('vite')
      .then(({ createServer: createViteServer }) =>
        createViteServer({
          server: {
            middlewareMode: true,
            hmr: process.env.DISABLE_HMR !== 'true',
            watch: process.env.DISABLE_HMR === 'true' ? null : {},
          },
          appType: 'spa',
        })
      )
      .then((vite) => {
        viteMiddleware = vite.middlewares;
      })
      .catch((err: unknown) => {
        viteInitError = err instanceof Error ? err : new Error(String(err));
        console.error('Failed to initialize Vite dev middleware:', viteInitError);
      });

    app.use(async (req, res, next) => {
      if (!viteMiddleware && !viteInitError) {
        await viteReady;
      }
      if (viteInitError) {
        res.status(503).send('Vite dev server failed to initialize.');
        return;
      }
      if (viteMiddleware) {
        viteMiddleware(req, res, next);
        return;
      }
      next();
    });
  }

  const HOST = process.env.LOCALDRIVE_HOST || '0.0.0.0';
  httpServer.listen(PORT, HOST, () => {
    console.log(`LocalDrive Studio server listening on http://${HOST}:${PORT}`);
  });
}

void createApp();
