import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import mammoth from 'mammoth';
import { marked } from 'marked';
import multer from 'multer';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import * as XLSX from 'xlsx';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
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

async function checkCommand(candidates: string[], args: string[]): Promise<string | null> {
  for (const bin of candidates) {
    try {
      await execFileAsync(bin, args, { timeout: 3000 });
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
    checkCommand(ffmpegCandidates, ['-version']),
  ]);

  const result = {
    caps: {
      nodeConverters: true,
      sharp: true,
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

const MAX_VIDEO_PREVIEW_BYTES = 512 * 1024 * 1024;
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
}

const videoPreviewSessions = new Map<string, VideoPreviewSession>();

function disposeVideoPreviewSession(id: string) {
  const session = videoPreviewSessions.get(id);
  if (!session) return;
  clearTimeout(session.cleanupTimer);
  videoPreviewSessions.delete(id);
  void fs.rm(session.mp4Path, { force: true }).catch(() => {});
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
        const ct = String(res.getHeader('Content-Type') || '');
        if (ct.includes('text/event-stream')) return false;
        return compression.filter(req, res);
      },
    })
  );

  app.use(express.json({ limit: '70mb' }));

  const heavyApiLimiter = createRateLimiter(60, 60_000);
  const lightApiLimiter = createRateLimiter(240, 60_000);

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
  app.get('/api/jobs/:id/events', lightApiLimiter, (req, res) => {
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
  app.get('/api/jobs/:id/download', lightApiLimiter, async (req, res) => {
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
  app.post('/api/jobs/:id/cancel', lightApiLimiter, (req, res) => {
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

  // Universal Multi-Format Video Decoder (remux or fast H.264/AAC MP4 with HTTP Range streaming)
  app.post(
    '/api/media/video-preview',
    heavyApiLimiter,
    videoPreviewUpload.single('file'),
    async (req, res) => {
      const uploaded = req.file;
      if (!uploaded) {
        res.status(400).json({ error: 'Vídeo não enviado.' });
        return;
      }

      const safeFileName = sanitizeBasename(uploaded.originalname || 'video.bin');
      const sourceExt = path.extname(safeFileName).replace(/^\./, '').toLowerCase();

      if (!UNIVERSAL_VIDEO_SOURCE_EXTS.has(sourceExt)) {
        await fs.rm(uploaded.path, { force: true }).catch(() => {});
        res.status(400).json({ error: `Formato .${sourceExt || 'bin'} não reconhecido como vídeo.` });
        return;
      }

      const { bins } = await detectCapabilities();
      if (!bins.ffmpeg) {
        await fs.rm(uploaded.path, { force: true }).catch(() => {});
        res.status(501).json({ error: 'Decodificador FFmpeg indisponível no servidor.' });
        return;
      }

      const sessionId = crypto.randomBytes(16).toString('hex');
      const outPath = path.resolve(UPLOAD_TMP_ROOT, `vprev-out-${sessionId}.mp4`);
      if (!outPath.startsWith(UPLOAD_TMP_ROOT + path.sep)) {
        await fs.rm(uploaded.path, { force: true }).catch(() => {});
        res.status(400).json({ error: 'Caminho de saída inválido.' });
        return;
      }

      try {
        let width = 0;
        let height = 0;
        let duration = 0;
        let vcodec = 'desconhecido';
        let acodec = 'nenhum';
        let pixFmt = '';

        try {
          const ffprobeBin = bins.ffmpeg.replace(/ffmpeg(\.exe)?$/i, 'ffprobe$1');
          const { stdout } = await execFileAsync(
            ffprobeBin,
            [
              '-v',
              'quiet',
              '-print_format',
              'json',
              '-show_format',
              '-show_streams',
              uploaded.path,
            ],
            { timeout: 15000 }
          );
          const parsed = JSON.parse(stdout) as {
            format?: { duration?: string };
            streams?: {
              codec_type?: string;
              codec_name?: string;
              width?: number;
              height?: number;
              pix_fmt?: string;
              duration?: string;
            }[];
          };
          const vStream = parsed.streams?.find((s) => s.codec_type === 'video');
          const aStream = parsed.streams?.find((s) => s.codec_type === 'audio');
          if (vStream) {
            width = Number(vStream.width) || 0;
            height = Number(vStream.height) || 0;
            vcodec = vStream.codec_name || 'desconhecido';
            pixFmt = vStream.pix_fmt || '';
          }
          if (aStream) {
            acodec = aStream.codec_name || 'desconhecido';
          }
          duration =
            Number(parsed.format?.duration) || Number(vStream?.duration) || 0;
        } catch {
          // Proceed directly with transcode if ffprobe fails
        }

        const canFastRemux =
          vcodec === 'h264' &&
          (!pixFmt || pixFmt === 'yuv420p') &&
          (acodec === 'aac' || acodec === 'mp3' || acodec === 'nenhum');

        let mode: 'remux' | 'transcode' = 'transcode';
        let remuxSucceeded = false;

        if (canFastRemux) {
          try {
            await execFileAsync(
              bins.ffmpeg,
              [
                '-y',
                '-i',
                uploaded.path,
                '-map',
                '0:v:0',
                '-map',
                '0:a:0?',
                '-c:v',
                'copy',
                '-c:a',
                'copy',
                '-movflags',
                '+faststart',
                outPath,
              ],
              { timeout: 60000 }
            );
            remuxSucceeded = true;
            mode = 'remux';
          } catch {
            remuxSucceeded = false;
          }
        }

        if (!remuxSucceeded) {
          await execFileAsync(
            bins.ffmpeg,
            [
              '-y',
              '-i',
              uploaded.path,
              '-map',
              '0:v:0?',
              '-map',
              '0:a:0?',
              '-vf',
              'scale=trunc(iw/2)*2:trunc(ih/2)*2',
              '-c:v',
              'libx264',
              '-preset',
              'ultrafast',
              '-crf',
              '23',
              '-pix_fmt',
              'yuv420p',
              '-c:a',
              'aac',
              '-b:a',
              '192k',
              '-ar',
              '44100',
              '-ac',
              '2',
              '-movflags',
              '+faststart',
              outPath,
            ],
            { timeout: 180000 }
          );
          mode = 'transcode';
        }

        const st = await fs.stat(outPath);
        if (videoPreviewSessions.size >= 12) {
          const oldestKey = videoPreviewSessions.keys().next().value;
          if (oldestKey) disposeVideoPreviewSession(oldestKey);
        }

        const cleanupTimer = setTimeout(
          () => disposeVideoPreviewSession(sessionId),
          15 * 60 * 1000
        );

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
        });

        res.json({
          sessionId,
          streamUrl: `/api/media/video-preview/${sessionId}`,
          width,
          height,
          duration,
          vcodec,
          acodec,
          mode,
        });
      } catch (err) {
        await fs.rm(outPath, { force: true }).catch(() => {});
        res.status(500).json({
          error:
            err instanceof Error
              ? `Falha ao decodificar vídeo (.${sourceExt}): ${err.message}`
              : 'Falha ao preparar vídeo no leitor universal.',
        });
      } finally {
        await fs.rm(uploaded.path, { force: true }).catch(() => {});
      }
    }
  );

  app.get('/api/media/video-preview/:id', async (req, res) => {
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

  app.delete('/api/media/video-preview/:id', (req, res) => {
    const id = String(req.params.id || '');
    if (/^[a-f0-9]{16,64}$/.test(id)) {
      disposeVideoPreviewSession(id);
    }
    res.json({ ok: true });
  });

  // Video Studio Tool: Create high-quality Animated GIF from video segment or Strip Audio Track (Mute video)
  app.post(
    '/api/media/video-tool',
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

  // ============================================================================
  // ============================================================================
  // YouTube -> MP3 / MP4 Direct Downloader & Converter Studio
  // ============================================================================
  const YT_DLP_CACHE_PATH = path.join(os.tmpdir(), 'localdrive-yt-dlp-bin');
  const REAL_BROWSER_USER_AGENTS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0',
  ] as const;
  const DEFAULT_BROWSER_USER_AGENT = REAL_BROWSER_USER_AGENTS[0];
  let ytDlpDownloadPromise: Promise<string | null> | null = null;

  type YtdlModuleType = typeof import('@distube/ytdl-core');
  interface SharedYtdlBundle {
    mod: YtdlModuleType;
    ytdl: import('@distube/ytdl-core').Ytdl;
    Quality: typeof import('@distube/ytdl-core').Quality;
    Client: typeof import('@distube/ytdl-core').Client;
    poProvider?: import('@distube/ytdl-core').PoTokenProvider;
    safeFetch: typeof fetch;
  }

  let sharedYtdlInstancePromise: Promise<SharedYtdlBundle> | null = null;

  interface UserAgentAudit {
    incoming: string;
    effective: string;
    isValidBrowser: boolean;
    reason: string;
  }

  const sleepMs = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));

  function formatUnknownError(err: unknown, fallback = 'Erro desconhecido'): string {
    if (err instanceof Error) {
      const m = err.message?.trim();
      if (m && m !== '[object Object]') return m;
    }
    if (typeof err === 'string') {
      const trimmed = err.trim();
      if (trimmed && trimmed !== '[object Object]') return trimmed;
    }
    if (err && typeof err === 'object') {
      const obj = err as Record<string, unknown>;
      if (typeof obj.message === 'string' && obj.message.trim() && obj.message !== '[object Object]') {
        return obj.message.trim();
      }
      if (typeof obj.error === 'string' && obj.error.trim() && obj.error !== '[object Object]') {
        return obj.error.trim();
      }
      try {
        const serialized = JSON.stringify(err);
        if (serialized && serialized !== '{}') return serialized.slice(0, 240);
      } catch {
        // ignore circular JSON
      }
    }
    return fallback;
  }

  function resolveYouTubeUserAgent(req: Request): UserAgentAudit {
    const rawUa = String(req.headers['user-agent'] || '').trim();
    const botLikePattern =
      /(curl|wget|python|node|undici|axios|httpclient|postman|bot|spider|crawler|headless|scraper)/i;
    const browserPattern = /(Mozilla\/5\.0.*(Chrome|Firefox|Safari|Edg|OPR)\/)/i;

    if (!rawUa) {
      return {
        incoming: '(ausente)',
        effective: DEFAULT_BROWSER_USER_AGENT,
        isValidBrowser: false,
        reason: 'Cabeçalho User-Agent ausente; aplicado User-Agent padrão de navegador.',
      };
    }

    if (botLikePattern.test(rawUa) || !browserPattern.test(rawUa)) {
      return {
        incoming: rawUa.slice(0, 120),
        effective: DEFAULT_BROWSER_USER_AGENT,
        isValidBrowser: false,
        reason: 'User-Agent não reconhecido como navegador moderno; substituído por User-Agent Chrome desktop.',
      };
    }

    return {
      incoming: rawUa.slice(0, 120),
      effective: rawUa,
      isValidBrowser: true,
      reason: 'User-Agent de navegador validado.',
    };
  }

  function createYtDiagLogger(jobId: string, diagnostics: string[]) {
    return (level: 'info' | 'warn' | 'error', stage: string, message: string) => {
      const entry = `[${stage}] ${message}`;
      diagnostics.push(entry);
      const formatted = `[YouTubeDownloader][${jobId}] ${entry}`;
      if (level === 'error') {
        console.error(formatted);
      } else if (level === 'warn') {
        console.warn(formatted);
      } else {
        console.info(formatted);
      }
    };
  }

  function execFileCapture(
    file: string,
    args: string[],
    options: { timeout?: number; maxBuffer?: number } = {}
  ): Promise<{ exitCode: number; stdout: string; stderr: string; error?: Error }> {
    return new Promise((resolve) => {
      execFile(
        file,
        args,
        {
          timeout: options.timeout ?? 30000,
          maxBuffer: options.maxBuffer ?? 15 * 1024 * 1024,
        },
        (err, stdout, stderr) => {
          const exitCode =
            err && typeof (err as { code?: unknown }).code === 'number'
              ? ((err as unknown) as { code: number }).code
              : err
                ? 1
                : 0;
          resolve({
            exitCode,
            stdout: String(stdout || ''),
            stderr: String(stderr || ''),
            error: err ?? undefined,
          });
        }
      );
    });
  }

  function classifyYouTubeError(params: {
    code?: string;
    detail?: string;
    oembedStatus?: number | null;
    confirmedNotFound?: boolean;
  }): { httpStatus: number; errorCode: string; friendlyMessage: string } {
    const code = (params.code || '').toUpperCase();
    const detail = (params.detail || '').trim();
    const lower = detail.toLowerCase();

    if (
      lower.includes('live stream recording is not available') ||
      lower.includes('live event will begin') ||
      lower.includes('premiere')
    ) {
      return {
        httpStatus: 422,
        errorCode: 'LIVE_STREAM_UNAVAILABLE',
        friendlyMessage:
          'Este link corresponde a uma transmissão ao vivo (Live) ou estreia sem gravação disponível para download.',
      };
    }

    if (
      params.confirmedNotFound ||
      code === 'NOT_FOUND' ||
      lower.includes('video unavailable') ||
      lower.includes('this video is unavailable')
    ) {
      return {
        httpStatus: 404,
        errorCode: 'NOT_FOUND',
        friendlyMessage:
          'Vídeo não encontrado no YouTube (HTTP 404). Verifique se o link está correto ou se o vídeo foi removido.',
      };
    }

    if (code === 'PRIVATE' || lower.includes('private video')) {
      return {
        httpStatus: 403,
        errorCode: 'PRIVATE',
        friendlyMessage:
          'Este vídeo é privado no YouTube e não pode ser baixado sem autenticação da conta proprietária.',
      };
    }

    if (
      code === 'AGE_RESTRICTED' ||
      lower.includes('age-restricted') ||
      lower.includes('confirm your age')
    ) {
      return {
        httpStatus: 403,
        errorCode: 'AGE_RESTRICTED',
        friendlyMessage:
          'Este vídeo possui restrição de idade no YouTube. Abra "Opções avançadas" e cole um cookie de sessão válido do YouTube para continuar.',
      };
    }

    if (
      code === 'MEMBERS_ONLY' ||
      code === 'PREMIUM_ONLY' ||
      lower.includes('members-only') ||
      lower.includes('join this channel')
    ) {
      return {
        httpStatus: 403,
        errorCode: 'MEMBERS_ONLY',
        friendlyMessage:
          'Este vídeo é exclusivo para membros do canal ou assinantes YouTube Premium.',
      };
    }

    if (
      code === 'REGION_BLOCKED' ||
      lower.includes('not available in your country')
    ) {
      return {
        httpStatus: 451,
        errorCode: 'REGION_BLOCKED',
        friendlyMessage:
          'Este vídeo está bloqueado por restrição geográfica na região do servidor.',
      };
    }

    if (
      code === 'BOT_CHECK' ||
      lower.includes('not a bot') ||
      lower.includes('sign in to confirm')
    ) {
      return {
        httpStatus: 429,
        errorCode: 'BOT_CHECK',
        friendlyMessage:
          'O YouTube aplicou verificação anti-bot para o IP deste servidor e nenhuma fonte alternativa compatível foi encontrada. Você pode abrir "Opções avançadas" e colar um cookie de sessão do YouTube para liberar o download direto.',
      };
    }

    if (code === 'RATE_LIMITED' || lower.includes('429')) {
      return {
        httpStatus: 429,
        errorCode: 'RATE_LIMITED',
        friendlyMessage:
          'O YouTube limitou temporariamente as requisições (HTTP 429). Aguarde alguns segundos e tente novamente.',
      };
    }

    return {
      httpStatus: 500,
      errorCode: code || 'DOWNLOAD_FAILED',
      friendlyMessage: detail
        ? `Falha ao baixar/converter vídeo do YouTube: ${detail}`
        : 'Não foi possível baixar ou converter este vídeo do YouTube no momento.',
    };
  }

  // Custom fetch factory for @distube/ytdl-core and its worker threads:
  // 1. Always injects a real desktop browser User-Agent and realistic Accept-Language header.
  // 2. Patches YouTube player base.js so `a.addOnDisposeCallback(` never crashes the VM solver worker.
  // 3. Handles HTTP 404 on stale player URLs by discovering the current player ID from /iframe_api.
  function createYtdlFetch(userAgent: string = DEFAULT_BROWSER_USER_AGENT): typeof fetch {
    const effectiveUa = userAgent.trim() || DEFAULT_BROWSER_USER_AGENT;
    return async (input, init) => {
      const urlStr =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;

      const mergedHeaders = new Headers(init?.headers);
      if (!mergedHeaders.has('User-Agent')) {
        mergedHeaders.set('User-Agent', effectiveUa);
      }
      if (!mergedHeaders.has('Accept-Language')) {
        mergedHeaders.set('Accept-Language', 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7');
      }
      const nextInit: RequestInit = { ...init, headers: mergedHeaders };

      let res = await fetch(input, nextInit);

      if (res.status === 404 && urlStr.includes('/s/player/') && urlStr.endsWith('/base.js')) {
        console.warn(`[YouTubeDownloader] Player base.js retornou HTTP 404 (${urlStr}); buscando playerId atual via /iframe_api.`);
        try {
          const iframeRes = await fetch('https://www.youtube.com/iframe_api', {
            headers: {
              'User-Agent': effectiveUa,
              'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
            },
          });
          if (iframeRes.ok) {
            const iframeTxt = await iframeRes.text();
            const currentId = /player\\?\/([\da-f]{8})\\?\//u.exec(iframeTxt)?.[1];
            if (currentId) {
              const refreshedUrl = `https://www.youtube.com/s/player/${currentId}/player_ias.vflset/en_US/base.js`;
              res = await fetch(refreshedUrl, nextInit);
            }
          }
        } catch {
          // Keep original response if fallback discovery fails
        }
      }

      if (res.ok && urlStr.includes('/s/player/') && urlStr.includes('/base.js')) {
        const sourceText = await res.text();
        const patchedSource = sourceText.replace(
          /([a-zA-Z_$][\w$]*)\.addOnDisposeCallback\(/g,
          '$1.addOnDisposeCallback&&$1.addOnDisposeCallback('
        );
        return new Response(patchedSource, {
          status: res.status,
          statusText: res.statusText,
          headers: res.headers,
        });
      }

      return res;
    };
  }

  const ytdlSafeFetch: typeof fetch = createYtdlFetch(DEFAULT_BROWSER_USER_AGENT);

  interface ParsedYouTubeCookie {
    ytdlHttpCookie?: string;
    ytDlpRawCookie?: string;
    isNetscape: boolean;
    hasAuthTokens: boolean;
    warning?: string;
  }

  function parseAndValidateYouTubeCookie(rawCookie?: string): ParsedYouTubeCookie {
    const trimmed = (rawCookie || '').trim();
    if (!trimmed) {
      return { isNetscape: false, hasAuthTokens: false };
    }

    const pairs = new Map<string, string>();
    const isNetscape =
      trimmed.includes('\t') &&
      trimmed
        .split(/\r?\n/)
        .some((line) => !line.startsWith('#') && line.split('\t').length >= 7);

    if (isNetscape) {
      for (const rawLine of trimmed.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const cols = line.split('\t');
        if (cols.length < 7) continue;
        const domain = cols[0].toLowerCase();
        const name = cols[5].trim();
        const value = cols[6].trim();
        if (
          name &&
          value &&
          (domain.includes('youtube.com') || domain.includes('google.com'))
        ) {
          pairs.set(name, value);
        }
      }
    } else {
      const cleaned = trimmed
        .replace(/^cookie\s*:\s*/i, '')
        .replace(/[\r\n]+/g, '; ');
      for (const part of cleaned.split(';')) {
        const eqIdx = part.indexOf('=');
        if (eqIdx <= 0) continue;
        const name = part.slice(0, eqIdx).trim();
        const value = part.slice(eqIdx + 1).trim();
        if (name && value) {
          pairs.set(name, value);
        }
      }
    }

    const hasAuthTokens = Boolean(
      pairs.get('SAPISID') ||
        pairs.get('__Secure-3PAPISID') ||
        pairs.get('__Secure-1PAPISID')
    );

    if (!hasAuthTokens) {
      return {
        isNetscape,
        hasAuthTokens: false,
        warning:
          'Cookie informado não contém SAPISID/__Secure-3PAPISID (sessão desconectada); ignorado automaticamente para prosseguir sem erro.',
      };
    }

    const httpCookie = Array.from(pairs.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');

    return {
      ytdlHttpCookie: httpCookie,
      ytDlpRawCookie: isNetscape ? trimmed : httpCookie,
      isNetscape,
      hasAuthTokens: true,
    };
  }

  async function getSharedYtdl(
    cookie?: string,
    options?: {
      userAgent?: string;
      clients?: readonly import('@distube/ytdl-core').Client[];
      fresh?: boolean;
    }
  ): Promise<SharedYtdlBundle> {
    if (!sharedYtdlInstancePromise) {
      sharedYtdlInstancePromise = (async () => {
        const rawMod = (await import('@distube/ytdl-core')) as YtdlModuleType & {
          default?: YtdlModuleType;
        };
        const mod: YtdlModuleType = rawMod.Ytdl ? rawMod : (rawMod.default ?? rawMod);
        if (typeof mod.Ytdl !== 'function') {
          throw new Error('Módulo @distube/ytdl-core inválido: classe Ytdl não encontrada.');
        }

        let poProvider: import('@distube/ytdl-core').PoTokenProvider | undefined;
        try {
          if (typeof mod.createPoTokenProvider === 'function') {
            poProvider = await mod.createPoTokenProvider({
              fetch: ytdlSafeFetch,
              timeoutMs: 20000,
            });
          }
        } catch (poErr) {
          console.warn(
            `[YouTubeDownloader] Falha ao inicializar BotGuard PO Token Provider: ${poErr instanceof Error ? poErr.message : String(poErr)}`
          );
          poProvider = undefined;
        }

        const ytdl = new mod.Ytdl({
          fetch: ytdlSafeFetch,
          timeoutMs: 25000,
          ...(poProvider ? { getPoToken: poProvider } : {}),
        });

        return {
          mod,
          ytdl,
          Quality: mod.Quality,
          Client: mod.Client,
          poProvider,
          safeFetch: ytdlSafeFetch,
        };
      })().catch((err) => {
        sharedYtdlInstancePromise = null;
        throw err;
      });
    }

    const baseBundle = await sharedYtdlInstancePromise;
    const parsedCookie = parseAndValidateYouTubeCookie(cookie);
    const cleanCookie = parsedCookie.ytdlHttpCookie;
    const customUa = options?.userAgent?.trim();
    const needsCustomInstance = Boolean(
      cleanCookie || customUa || options?.clients || options?.fresh
    );

    if (needsCustomInstance) {
      const boundFetch = customUa ? createYtdlFetch(customUa) : baseBundle.safeFetch;
      try {
        const customYtdl = new baseBundle.mod.Ytdl({
          fetch: boundFetch,
          ...(cleanCookie ? { cookie: cleanCookie } : {}),
          ...(options?.clients ? { clients: options.clients } : {}),
          timeoutMs: 25000,
          ...(baseBundle.poProvider ? { getPoToken: baseBundle.poProvider } : {}),
        });
        return { ...baseBundle, ytdl: customYtdl, safeFetch: boundFetch };
      } catch (instanceErr) {
        console.warn(
          `[YouTubeDownloader] Falha ao criar instância personalizada do Ytdl: ${instanceErr instanceof Error ? instanceErr.message : String(instanceErr)}`
        );
      }
    }
    return baseBundle;
  }

  function isRetryableYtdlError(err: unknown): boolean {
    const code = String((err as { code?: unknown })?.code || '').toUpperCase();
    const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();

    const terminalCodes = new Set([
      'NOT_FOUND',
      'PRIVATE',
      'AGE_RESTRICTED',
      'MEMBERS_ONLY',
      'PREMIUM_ONLY',
      'REGION_BLOCKED',
      'INVALID_ARGUMENT',
      'LIVE_STREAM_UNAVAILABLE',
    ]);
    if (terminalCodes.has(code)) return false;

    if (
      msg.includes('video unavailable') ||
      msg.includes('private video') ||
      msg.includes('live stream recording is not available') ||
      msg.includes('live event will begin') ||
      msg.includes('not available in your country') ||
      msg.includes('members-only') ||
      msg.includes('confirm your age')
    ) {
      return false;
    }

    return true;
  }

  async function fetchYtdlInfoWithRetry(params: {
    canonicalUrl: string;
    cookie?: string;
    primaryUserAgent: string;
    maxAttempts?: number;
    log: (level: 'info' | 'warn' | 'error', stage: string, msg: string) => void;
  }): Promise<{
    bundle: SharedYtdlBundle;
    info: import('@distube/ytdl-core').VideoInfo;
    attempts: number;
  }> {
    const { canonicalUrl, cookie, primaryUserAgent, maxAttempts = 3, log } = params;
    const baseBundle = await getSharedYtdl();
    const { Client } = baseBundle;

    const uaRotation = Array.from(
      new Set([primaryUserAgent, ...REAL_BROWSER_USER_AGENTS])
    );
    const clientProfiles: (readonly import('@distube/ytdl-core').Client[] | undefined)[] = [
      undefined, // Attempt 1: ytdl-core DEFAULT_CLIENTS
      [Client.WebEmbedded, Client.Tv, Client.Mweb, Client.WebMusic, Client.VisionOS],
      [Client.Tv, Client.Mweb, Client.WebEmbedded],
    ];

    let lastErr: unknown = new Error('Falha ao extrair metadados com ytdl-core.');
    const parsedCookie = parseAndValidateYouTubeCookie(cookie);
    let effectiveCookie = parsedCookie.ytdlHttpCookie;
    if (parsedCookie.warning) {
      log('warn', 'CookieCheck', parsedCookie.warning);
    }

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const attemptUa = uaRotation[(attempt - 1) % uaRotation.length];
      const attemptClients = clientProfiles[(attempt - 1) % clientProfiles.length];

      try {
        const bundle = await getSharedYtdl(effectiveCookie, {
          userAgent: attemptUa,
          clients: attemptClients,
          fresh: attempt > 1,
        });
        log(
          'info',
          'YtdlCore',
          `Tentativa ${attempt}/${maxAttempts} de extração via ytdl-core (UA=${attemptUa.slice(0, 48)}..., perfil=${attemptClients ? attemptClients.join(',') : 'DEFAULT'}).`
        );
        const info = await bundle.ytdl.getInfo(canonicalUrl);
        if (!info?.videoDetails) {
          throw new Error('ytdl-core retornou resposta sem videoDetails.');
        }
        return { bundle, info, attempts: attempt };
      } catch (err) {
        lastErr = err;
        const errCode = (err as { code?: string })?.code || 'UNKNOWN';
        const errMsg = formatUnknownError(err);
        const isCookieErr = /sapisid|signed out|cookie/i.test(errMsg);
        if (isCookieErr && effectiveCookie) {
          log(
            'warn',
            'CookieCheck',
            `Cookie rejeitado pelo ytdl-core (${errMsg}); repetindo automaticamente sem cookie.`
          );
          effectiveCookie = undefined;
          continue;
        }
        const retryable = isRetryableYtdlError(err);

        log(
          'warn',
          'YtdlCore',
          `Tentativa ${attempt}/${maxAttempts} falhou (${errCode}): ${errMsg}`
        );

        if (!retryable || attempt >= maxAttempts) {
          break;
        }

        const backoffMs = Math.min(2500, 450 * Math.pow(2, attempt - 1));
        log(
          'info',
          'YtdlRetry',
          `Aguardando ${backoffMs}ms antes da tentativa ${attempt + 1}/${maxAttempts} com rotação de User-Agent e cliente.`
        );
        await sleepMs(backoffMs);
      }
    }

    throw lastErr;
  }

  async function fetchYtdlDiscoveryMetadata(params: {
    videoId: string;
    canonicalUrl: string;
    cookie?: string;
    userAgent: string;
    log: (level: 'info' | 'warn' | 'error', stage: string, msg: string) => void;
  }): Promise<{
    found: boolean;
    title?: string;
    author?: string;
    durationSeconds?: number;
    thumbnailUrl?: string;
  }> {
    const { videoId, canonicalUrl, cookie, userAgent, log } = params;
    try {
      const { ytdl } = await getSharedYtdl(cookie, { userAgent });

      // 1. Try ytdl.getSong (YouTube Music single-request metadata, often works even under watch BOT_CHECK)
      try {
        const song = await ytdl.getSong(canonicalUrl);
        if (song?.title) {
          const thumbs = song.thumbnails;
          log('info', 'YtdlDiscovery', `Metadados obtidos via ytdl.getSong ("${song.title}").`);
          return {
            found: true,
            title: song.title,
            author: song.author?.name,
            durationSeconds:
              typeof song.lengthSeconds === 'number' && song.lengthSeconds > 0
                ? Math.round(song.lengthSeconds)
                : undefined,
            thumbnailUrl:
              Array.isArray(thumbs) && thumbs.length > 0
                ? thumbs[thumbs.length - 1]?.url
                : undefined,
          };
        }
      } catch {
        // Non-music videos are not listed on YT Music; continue to ytdl.search
      }

      // 2. Try ytdl.search(videoId) (InnerTube search API via ytdl-core)
      const searchHits = await ytdl.search(videoId, { limit: 6 });
      const exactHit = searchHits.find((item) => item.id === videoId);
      if (exactHit) {
        const thumbs = exactHit.thumbnails;
        log(
          'info',
          'YtdlDiscovery',
          `Metadados obtidos via ytdl.search ("${exactHit.title}", ${exactHit.lengthSeconds || 0}s).`
        );
        return {
          found: true,
          title: exactHit.title,
          author: exactHit.author?.name,
          durationSeconds:
            typeof exactHit.lengthSeconds === 'number' && exactHit.lengthSeconds > 0
              ? Math.round(exactHit.lengthSeconds)
              : undefined,
          thumbnailUrl:
            Array.isArray(thumbs) && thumbs.length > 0
              ? thumbs[thumbs.length - 1]?.url
              : undefined,
        };
      }
    } catch (discErr) {
      log(
        'warn',
        'YtdlDiscovery',
        `Descoberta via ytdl-core falhou: ${discErr instanceof Error ? discErr.message : String(discErr)}`
      );
    }

    return { found: false };
  }

  // Cached public Invidious HTTPS instances discovered from api.invidious.io
  let cachedInvidiousOrigins: { origins: string[]; fetchedAt: number } | null = null;

  function isSafePublicHttpsOrigin(rawUri: string): string | null {
    try {
      const parsed = new URL(rawUri);
      if (parsed.protocol !== 'https:') return null;
      const host = parsed.hostname.toLowerCase();
      if (
        !host ||
        host === 'localhost' ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
        host.includes(':')
      ) {
        return null;
      }
      return parsed.origin;
    } catch {
      return null;
    }
  }

  async function getPublicInvidiousOrigins(): Promise<string[]> {
    const now = Date.now();
    if (cachedInvidiousOrigins && now - cachedInvidiousOrigins.fetchedAt < 30 * 60 * 1000) {
      return cachedInvidiousOrigins.origins;
    }

    const fallbackOrigins = [
      'https://yt.chocolatemoo53.com',
      'https://inv.nadeko.net',
      'https://invidious.nerdvpn.de',
    ];

    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 3500);
      try {
        const res = await fetch('https://api.invidious.io/instances.json?sort_by=api,health', {
          signal: ac.signal,
          headers: { 'User-Agent': DEFAULT_BROWSER_USER_AGENT, Accept: 'application/json' },
        });
        if (res.ok) {
          const rows = (await res.json()) as unknown;
          if (Array.isArray(rows)) {
            const discovered: string[] = [];
            for (const row of rows) {
              if (!Array.isArray(row) || row.length < 2) continue;
              const info = row[1] as { api?: boolean; type?: string; uri?: string } | null;
              if (info?.api === true && info?.type === 'https' && typeof info.uri === 'string') {
                const safe = isSafePublicHttpsOrigin(info.uri);
                if (safe && !discovered.includes(safe)) {
                  discovered.push(safe);
                }
              }
              if (discovered.length >= 4) break;
            }
            if (discovered.length > 0) {
              const merged = Array.from(new Set([...discovered, ...fallbackOrigins])).slice(0, 5);
              cachedInvidiousOrigins = { origins: merged, fetchedAt: now };
              return merged;
            }
          }
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Use curated fallback list if directory lookup fails
    }

    cachedInvidiousOrigins = { origins: fallbackOrigins, fetchedAt: now };
    return fallbackOrigins;
  }

  interface AlternativeMetadataResult {
    found: boolean;
    notFoundConfirmed?: boolean;
    title?: string;
    author?: string;
    durationSeconds?: number;
    thumbnailUrl?: string;
    metadataSource?: 'invidious' | 'yt-dlp';
    metadataProvider?: string;
  }

  /**
   * Alternative public API metadata retrieval (Piped / Invidious / Noembed)
   * to bypass YouTube's internal InnerTube/ytdl-core bot protection.
   */
  async function fetchPublicApiMetadata(params: {
    videoId: string;
    canonicalUrl: string;
    userAgent: string;
    log: (level: 'info' | 'warn' | 'error', stage: string, msg: string) => void;
  }): Promise<AlternativeMetadataResult> {
    const { videoId, canonicalUrl, userAgent, log } = params;
    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      return { found: false };
    }

    const fetchJsonWithTimeout = async (url: string, timeoutMs = 4500) => {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), timeoutMs);
      try {
        const res = await fetch(url, {
          signal: ac.signal,
          headers: {
            'User-Agent': userAgent,
            Accept: 'application/json',
          },
        });
        const text = await res.text().catch(() => '');
        let json: Record<string, unknown> | null = null;
        try {
          if (text) json = JSON.parse(text) as Record<string, unknown>;
        } catch {
          json = null;
        }
        return { ok: res.ok, status: res.status, json };
      } finally {
        clearTimeout(timer);
      }
    };

    const invidiousOrigins = await getPublicInvidiousOrigins();
    const pipedOrigins = [
      'https://api.piped.private.coffee',
      'https://pipedapi.kavin.rocks',
    ];

    type CandidateTask = {
      label: string;
      kind: 'piped' | 'invidious';
      url: string;
    };

    const candidates: CandidateTask[] = [
      ...pipedOrigins.map((origin) => ({
        label: `Piped (${new URL(origin).hostname})`,
        kind: 'piped' as const,
        url: `${origin}/streams/${videoId}`,
      })),
      ...invidiousOrigins.slice(0, 3).map((origin) => ({
        label: `Invidious (${new URL(origin).hostname})`,
        kind: 'invidious' as const,
        url: `${origin}/api/v1/videos/${videoId}?fields=title,author,lengthSeconds,videoThumbnails`,
      })),
    ];

    let sawExplicitNotFound = false;

    const tryCandidate = async (cand: CandidateTask): Promise<AlternativeMetadataResult> => {
      const resp = await fetchJsonWithTimeout(cand.url, 4500);
      if (resp.status === 404) {
        const errText = String(resp.json?.error || resp.json?.message || '').toLowerCase();
        if (errText.includes('unavailable') || errText.includes('not found') || errText.includes('private')) {
          sawExplicitNotFound = true;
        }
        throw new Error(`${cand.label} HTTP 404`);
      }
      if (!resp.ok || !resp.json) {
        throw new Error(`${cand.label} HTTP ${resp.status}`);
      }

      if (cand.kind === 'piped') {
        const title = typeof resp.json.title === 'string' ? resp.json.title.trim() : '';
        if (!title) throw new Error(`${cand.label} sem título`);
        const author =
          typeof resp.json.uploader === 'string' && resp.json.uploader.trim()
            ? resp.json.uploader.trim()
            : undefined;
        const dur = Number(resp.json.duration || 0);
        const thumb =
          typeof resp.json.thumbnailUrl === 'string' && resp.json.thumbnailUrl.startsWith('https://')
            ? resp.json.thumbnailUrl
            : undefined;
        return {
          found: true,
          title,
          author,
          durationSeconds: Number.isFinite(dur) && dur > 0 ? Math.round(dur) : undefined,
          thumbnailUrl: thumb,
          metadataSource: 'invidious',
          metadataProvider: cand.label,
        };
      }

      // Invidious API v1 response
      const title = typeof resp.json.title === 'string' ? resp.json.title.trim() : '';
      if (!title) throw new Error(`${cand.label} sem título`);
      const author =
        typeof resp.json.author === 'string' && resp.json.author.trim()
          ? resp.json.author.trim()
          : undefined;
      const dur = Number(resp.json.lengthSeconds || 0);
      let thumb: string | undefined;
      if (Array.isArray(resp.json.videoThumbnails) && resp.json.videoThumbnails.length > 0) {
        const firstThumb = resp.json.videoThumbnails[0] as { url?: string } | undefined;
        if (typeof firstThumb?.url === 'string' && firstThumb.url.startsWith('https://')) {
          thumb = firstThumb.url;
        }
      }
      return {
        found: true,
        title,
        author,
        durationSeconds: Number.isFinite(dur) && dur > 0 ? Math.round(dur) : undefined,
        thumbnailUrl: thumb,
        metadataSource: 'invidious',
        metadataProvider: cand.label,
      };
    };

    try {
      const winner = await Promise.any(candidates.map((c) => tryCandidate(c)));
      log(
        'info',
        'PublicAPI',
        `Metadados alternativos obtidos via ${winner.metadataProvider} ("${winner.title}", ${winner.durationSeconds || 0}s).`
      );
      return winner;
    } catch (aggErr) {
      const reasons =
        aggErr instanceof AggregateError
          ? aggErr.errors.map((e) => formatUnknownError(e)).slice(0, 4).join('; ')
          : formatUnknownError(aggErr);
      log('warn', 'PublicAPI', `Instâncias Invidious/Piped indisponíveis: ${reasons}`);
    }

    // Secondary lightweight public API fallback: noembed.com (public oEmbed aggregator)
    try {
      const noembedResp = await fetchJsonWithTimeout(
        `https://noembed.com/embed?url=${encodeURIComponent(canonicalUrl)}`,
        4000
      );
      if (
        noembedResp.ok &&
        noembedResp.json &&
        !noembedResp.json.error &&
        typeof noembedResp.json.title === 'string' &&
        noembedResp.json.title.trim()
      ) {
        const title = noembedResp.json.title.trim();
        const author =
          typeof noembedResp.json.author_name === 'string' && noembedResp.json.author_name.trim()
            ? noembedResp.json.author_name.trim()
            : undefined;
        const thumb =
          typeof noembedResp.json.thumbnail_url === 'string' &&
          noembedResp.json.thumbnail_url.startsWith('https://')
            ? noembedResp.json.thumbnail_url
            : undefined;
        log('info', 'PublicAPI', `Metadados obtidos via Noembed API ("${title}").`);
        return {
          found: true,
          title,
          author,
          thumbnailUrl: thumb,
          metadataSource: 'invidious',
          metadataProvider: 'Noembed Public API',
        };
      }
      if (noembedResp.json?.error) {
        log('warn', 'PublicAPI', `Noembed retornou: ${String(noembedResp.json.error)}`);
      }
    } catch (neErr) {
      log('warn', 'PublicAPI', `Falha no Noembed API: ${formatUnknownError(neErr)}`);
    }

    return { found: false, notFoundConfirmed: sawExplicitNotFound };
  }

  /**
   * Optional secondary backend command: yt-dlp --dump-single-json
   * Uses execFile with strict argument array (no shell) and validated canonical URL.
   */
  async function fetchYtDlpMetadata(params: {
    videoId: string;
    canonicalUrl: string;
    cookie?: string;
    userAgent: string;
    jobId: string;
    log: (level: 'info' | 'warn' | 'error', stage: string, msg: string) => void;
  }): Promise<AlternativeMetadataResult> {
    const { videoId, canonicalUrl, cookie, userAgent, jobId, log } = params;
    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      return { found: false };
    }

    const ytDlpBin = await ensureYtDlpBinary();
    if (!ytDlpBin) {
      log('warn', 'YtDlpInfo', 'Binário yt-dlp indisponível para extração secundária de metadados.');
      return { found: false };
    }

    let cookieFilePath: string | null = null;
    try {
      const parsedCookie = parseAndValidateYouTubeCookie(cookie);
      const extraCookieArgs: string[] = [];
      if (parsedCookie.hasAuthTokens && parsedCookie.ytDlpRawCookie) {
        if (parsedCookie.isNetscape) {
          cookieFilePath = path.join(UPLOAD_TMP_ROOT, `yt_info_cookies_${jobId}.txt`);
          await fs.writeFile(cookieFilePath, parsedCookie.ytDlpRawCookie, 'utf8');
          extraCookieArgs.push('--cookies', cookieFilePath);
        } else {
          const sanitizedCookie = parsedCookie.ytDlpRawCookie.replace(/[\r\n]+/g, ' ').trim();
          if (sanitizedCookie) {
            extraCookieArgs.push('--add-header', `Cookie:${sanitizedCookie}`);
          }
        }
      }

      const args = [
        '--dump-single-json',
        '--no-download',
        '--no-playlist',
        '--no-warnings',
        '--js-runtimes',
        'node',
        '--user-agent',
        userAgent.replace(/[\r\n]+/g, ' ').trim() || DEFAULT_BROWSER_USER_AGENT,
        '--extractor-args',
        'youtube:player_client=web_music,mweb,tv,web_embedded',
        ...extraCookieArgs,
        '--',
        canonicalUrl,
      ];

      log('info', 'YtDlpInfo', 'Executando comando secundário yt-dlp --dump-single-json...');
      const run = await execFileCapture(ytDlpBin, args, {
        timeout: 22000,
        maxBuffer: 12 * 1024 * 1024,
      });

      if (run.exitCode === 0 && run.stdout.trim()) {
        const parsed = JSON.parse(run.stdout.trim()) as {
          title?: string;
          uploader?: string;
          channel?: string;
          artist?: string;
          duration?: number;
          thumbnail?: string;
        };
        const title = typeof parsed.title === 'string' ? parsed.title.trim() : '';
        if (title) {
          const author = parsed.uploader || parsed.channel || parsed.artist || undefined;
          const dur = Number(parsed.duration || 0);
          const thumb =
            typeof parsed.thumbnail === 'string' && parsed.thumbnail.startsWith('https://')
              ? parsed.thumbnail
              : undefined;
          log(
            'info',
            'YtDlpInfo',
            `Metadados extraídos via yt-dlp ("${title}", ${Number.isFinite(dur) ? Math.round(dur) : 0}s).`
          );
          return {
            found: true,
            title,
            author,
            durationSeconds: Number.isFinite(dur) && dur > 0 ? Math.round(dur) : undefined,
            thumbnailUrl: thumb,
            metadataSource: 'yt-dlp',
            metadataProvider: 'yt-dlp CLI (--dump-single-json)',
          };
        }
      }

      const stderrTail =
        run.stderr
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(-1)[0] || `exit code ${run.exitCode}`;
      log('warn', 'YtDlpInfo', `yt-dlp secundário falhou: ${stderrTail}`);
      const isNotFound = /video unavailable|private video|removed/i.test(stderrTail);
      return { found: false, notFoundConfirmed: isNotFound };
    } catch (err) {
      log('warn', 'YtDlpInfo', `Erro ao executar yt-dlp secundário: ${formatUnknownError(err)}`);
      return { found: false };
    } finally {
      if (cookieFilePath) {
        await fs.rm(cookieFilePath, { force: true }).catch(() => {});
      }
    }
  }

  function extractYouTubeVideoId(rawUrl: string): string | null {
    const trimmed = rawUrl.trim();
    if (!trimmed) return null;
    if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
      return trimmed;
    }
    try {
      const withProto =
        /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      const parsed = new URL(withProto);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
      }
      const host = parsed.hostname.toLowerCase();
      const allowedHosts = new Set([
        'youtube.com',
        'www.youtube.com',
        'm.youtube.com',
        'music.youtube.com',
        'youtu.be',
        'www.youtu.be',
        'youtube-nocookie.com',
        'www.youtube-nocookie.com',
      ]);
      if (!allowedHosts.has(host)) {
        return null;
      }
      if (host === 'youtu.be' || host === 'www.youtu.be') {
        const seg = parsed.pathname.split('/').filter(Boolean)[0] || '';
        return /^[a-zA-Z0-9_-]{11}$/.test(seg) ? seg : null;
      }
      const vParam = parsed.searchParams.get('v') || parsed.searchParams.get('vi');
      if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) {
        return vParam;
      }
      const pathParts = parsed.pathname.split('/').filter(Boolean);
      if (
        pathParts.length >= 2 &&
        (pathParts[0] === 'shorts' ||
          pathParts[0] === 'embed' ||
          pathParts[0] === 'live' ||
          pathParts[0] === 'v' ||
          pathParts[0] === 'e')
      ) {
        const candidate = pathParts[1];
        return /^[a-zA-Z0-9_-]{11}$/.test(candidate) ? candidate : null;
      }
      return null;
    } catch {
      return null;
    }
  }

  async function ensureYtDlpBinary(): Promise<string | null> {
    const systemBin = await checkCommand(['yt-dlp'], ['--version']);
    if (systemBin) return systemBin;

    try {
      const st = await fs.stat(YT_DLP_CACHE_PATH);
      if (st.isFile() && st.size > 100_000) {
        return YT_DLP_CACHE_PATH;
      }
    } catch {
      // Not cached yet
    }

    if (!ytDlpDownloadPromise) {
      ytDlpDownloadPromise = (async () => {
        try {
          const resp = await fetch(
            'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp',
            {
              redirect: 'follow',
              headers: { 'User-Agent': DEFAULT_BROWSER_USER_AGENT },
            }
          );
          if (!resp.ok) return null;
          const arrayBuf = await resp.arrayBuffer();
          const buf = Buffer.from(arrayBuf);
          if (buf.byteLength < 100_000) return null;
          const tempDownload = `${YT_DLP_CACHE_PATH}.${process.pid}.tmp`;
          await fs.writeFile(tempDownload, buf, { mode: 0o755 });
          await fs.chmod(tempDownload, 0o755);
          await fs.rename(tempDownload, YT_DLP_CACHE_PATH);
          return YT_DLP_CACHE_PATH;
        } catch {
          return null;
        } finally {
          ytDlpDownloadPromise = null;
        }
      })();
    }

    return ytDlpDownloadPromise;
  }

  // Resilient audio mirror fallback when YouTube blocks datacenter IP with BOT_CHECK.
  // Uses `--ignore-errors --flat-playlist` so DRM-protected Go+ tracks never abort the search,
  // ranks candidates by title fidelity + duration proximity + variant penalty + plays,
  // and tries up to 6 candidates sequentially skipping any DRM/blocked items.
  async function downloadMirrorAudioViaYtDlp(params: {
    ytDlpBin: string;
    title: string;
    author: string;
    targetDurationSec: number;
    rawMediaPath: string;
    jobId: string;
    userAgent: string;
    log: (level: 'info' | 'warn' | 'error', stage: string, msg: string) => void;
  }): Promise<{ filePath: string; matchedTitle: string } | null> {
    const {
      ytDlpBin,
      title,
      author,
      targetDurationSec,
      rawMediaPath,
      jobId,
      userAgent,
      log,
    } = params;

    const beforePipe = title.includes('|') ? title.split('|')[0].trim() : title;
    const cleanTitle = beforePipe
      .replace(/\((?:official|lyric|lyrics|music|hd|4k|hq|audio|video|remaster|remastered|visualizer)[^)]*\)/gi, ' ')
      .replace(/\[(?:official|lyric|lyrics|music|hd|4k|hq|audio|video|remaster|remastered|visualizer)[^\]]*\]/gi, ' ')
      .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!cleanTitle) return null;

    const strippedParentheses = beforePipe
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const candidateQueries = Array.from(
      new Set(
        [
          cleanTitle,
          strippedParentheses && strippedParentheses !== cleanTitle ? strippedParentheses : '',
          author &&
          author !== 'YouTube' &&
          !cleanTitle.toLowerCase().includes(author.toLowerCase())
            ? `${author} ${cleanTitle}`
            : '',
        ].filter((q) => q.length >= 3)
      )
    );

    const variantKeywords = [
      'slowed',
      'reverb',
      'nightcore',
      '8d',
      'techno',
      'karaoke',
      'instrumental',
      'cover',
      'remix',
      'mashup',
      'sped up',
      'bass boosted',
      'live',
      'acoustic',
    ];
    const originalTitleLower = title.toLowerCase();

    for (const q of candidateQueries) {
      log('info', 'FallbackMirror', `Buscando espelho de áudio via SoundCloud: "${q}"`);
      const searchRes = await execFileCapture(
        ytDlpBin,
        [
          '--ignore-errors',
          '--flat-playlist',
          '--dump-json',
          '--no-warnings',
          '--user-agent',
          userAgent,
          `scsearch15:${q}`,
        ],
        { timeout: 25000, maxBuffer: 15 * 1024 * 1024 }
      );

      interface ScFlatCandidate {
        id?: string;
        title?: string;
        duration?: number;
        url?: string;
        webpage_url?: string;
        view_count?: number;
      }

      const rawLines = searchRes.stdout.trim().split('\n').filter(Boolean);
      const items = rawLines
        .map((line) => {
          try {
            return JSON.parse(line) as ScFlatCandidate;
          } catch {
            return null;
          }
        })
        .filter(
          (
            it
          ): it is ScFlatCandidate & {
            duration: number;
            targetUrl: string;
          } => {
            if (!it || typeof it.duration !== 'number') return false;
            const minDurationSec =
              targetDurationSec > 0 && targetDurationSec < 60 ? 10 : 25;
            if (it.duration < minDurationSec || it.duration > 3600) return false;
            const targetUrl =
              (typeof it.webpage_url === 'string' && it.webpage_url.startsWith('http')
                ? it.webpage_url
                : typeof it.url === 'string' && it.url.startsWith('http')
                  ? it.url
                  : '');
            if (!targetUrl) return false;
            (it as ScFlatCandidate & { targetUrl?: string }).targetUrl = targetUrl;
            return true;
          }
        );

      log(
        'info',
        'FallbackMirror',
        `Busca retornou ${rawLines.length} entradas (${items.length} faixas elegíveis).`
      );

      if (items.length === 0) continue;

      const queryWords = cleanTitle
        .toLowerCase()
        .split(/[\s-]+/)
        .filter((w) => w.length >= 3);

      const scoreCandidate = (cand: ScFlatCandidate & { duration: number }) => {
        const candTitle = (cand.title || '').toLowerCase();
        let score = 0;

        // 1. Word match fidelity
        const matches = queryWords.filter((w) => candTitle.includes(w)).length;
        score += matches * 25;

        // 2. Variant penalty/bonus (avoid slowed/reverb/remix unless original YouTube title asks for it)
        for (const kw of variantKeywords) {
          const inOrig = originalTitleLower.includes(kw);
          const inCand = candTitle.includes(kw);
          if (inCand && !inOrig) {
            score -= 45;
          } else if (inCand && inOrig) {
            score += 30;
          }
        }

        // 3. Duration proximity bonus & avoid 30s Go+ previews for full-length songs
        if (targetDurationSec > 60) {
          if (cand.duration < 55) score -= 60;
          const diff = Math.abs(cand.duration - targetDurationSec);
          if (diff <= 12) score += 45;
          else if (diff <= 25) score += 25;
          else if (diff <= 60) score += 5;
          else score -= Math.min(40, Math.round(diff / 10));
        } else if (targetDurationSec > 0) {
          const diff = Math.abs(cand.duration - targetDurationSec);
          if (diff <= 10) score += 40;
          else if (diff <= 25) score += 15;
        } else if (cand.duration < 55) {
          score -= 35;
        }

        // 4. Popularity tie-breaker
        if (typeof cand.view_count === 'number' && cand.view_count > 0) {
          score += Math.min(18, Math.log10(cand.view_count + 1) * 2.5);
        }

        return score;
      };

      items.sort((a, b) => scoreCandidate(b) - scoreCandidate(a));

      // Try up to 6 top-ranked candidates, skipping DRM-protected (Go+) tracks cleanly
      const topCandidates = items.slice(0, 6);
      for (let idx = 0; idx < topCandidates.length; idx++) {
        const cand = topCandidates[idx];
        const attemptPrefix = `yt_raw_${jobId}_mirror_${idx}`;
        const outTemplate = `${rawMediaPath}_mirror_${idx}.%(ext)s`;

        log(
          'info',
          'FallbackMirror',
          `Tentando candidato #${idx + 1}/${topCandidates.length}: "${cand.title || cand.id}" (${Math.round(cand.duration)}s)`
        );

        const dlRes = await execFileCapture(
          ytDlpBin,
          [
            '--no-playlist',
            '--no-warnings',
            '--user-agent',
            userAgent,
            '-f',
            'bestaudio/best',
            '-o',
            outTemplate,
            cand.targetUrl,
          ],
          { timeout: 45000, maxBuffer: 10 * 1024 * 1024 }
        );

        if (dlRes.exitCode !== 0) {
          const reasonLine =
            dlRes.stderr
              .split('\n')
              .map((l) => l.trim())
              .filter(Boolean)
              .slice(-1)[0] || `exit code ${dlRes.exitCode}`;
          log(
            'warn',
            'FallbackMirror',
            `Candidato #${idx + 1} ignorado: ${reasonLine}`
          );
          continue;
        }

        try {
          const dirFiles = await fs.readdir(UPLOAD_TMP_ROOT);
          const match = dirFiles.find((f) => f.startsWith(`${attemptPrefix}.`));
          if (match) {
            const fullPath = path.join(UPLOAD_TMP_ROOT, match);
            const st = await fs.stat(fullPath);
            if (st.size > 4096) {
              log(
                'info',
                'FallbackMirror',
                `Espelho baixado com sucesso: "${cand.title || match}" (${st.size} bytes).`
              );
              return {
                filePath: fullPath,
                matchedTitle: cand.title || title,
              };
            }
          }
        } catch {
          // continue to next candidate
        }
      }
    }

    return null;
  }

  interface FastInnerTubeFormat {
    url?: string;
    mimeType?: string;
    bitrate?: number;
    averageBitrate?: number;
    height?: number;
    contentLength?: string;
  }

  interface FastInnerTubeResult {
    clientId: string;
    ua: string;
    title: string;
    author: string;
    durationSeconds: number;
    thumbnailUrl?: string;
    combinedFormats: FastInnerTubeFormat[];
    adaptiveFormats: FastInnerTubeFormat[];
  }

  const FAST_INNERTUBE_CLIENTS = [
    {
      id: 'ios',
      ua: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
      context: {
        client: {
          clientName: 'IOS',
          clientVersion: '20.10.4',
          deviceMake: 'Apple',
          deviceModel: 'iPhone16,2',
          osName: 'iPhone',
          osVersion: '18.3.2.22D82',
          hl: 'pt',
          gl: 'BR',
        },
      },
    },
    {
      id: 'android_vr',
      ua: 'com.google.android.apps.youtube.vr.oculus/1.61.48 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
      context: {
        client: {
          clientName: 'ANDROID_VR',
          clientVersion: '1.61.48',
          deviceMake: 'Oculus',
          deviceModel: 'Quest 3',
          androidSdkVersion: 32,
          osName: 'Android',
          osVersion: '12L',
          hl: 'pt',
          gl: 'BR',
        },
      },
    },
    {
      id: 'tv_embedded',
      ua: 'Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version',
      context: {
        client: {
          clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER',
          clientVersion: '2.0',
          hl: 'pt',
          gl: 'BR',
        },
        thirdParty: {
          embedUrl: 'https://www.youtube.com',
        },
      },
    },
  ] as const;

  function isSafeGoogleVideoUrl(rawUrl: string): boolean {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:') return false;
      const host = parsed.hostname.toLowerCase();
      return host === 'googlevideo.com' || host.endsWith('.googlevideo.com');
    } catch {
      return false;
    }
  }

  async function fetchFastInnerTubePlayer(videoId: string): Promise<FastInnerTubeResult | null> {
    try {
      return await Promise.any(
        FAST_INNERTUBE_CLIENTS.map(async (client) => {
          const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
            method: 'POST',
            signal: AbortSignal.timeout(3400),
            headers: {
              'Content-Type': 'application/json',
              'User-Agent': client.ua,
              'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
            },
            body: JSON.stringify({
              videoId,
              context: client.context,
              contentCheckOk: true,
              racyCheckOk: true,
            }),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = (await res.json()) as {
            playabilityStatus?: { status?: string };
            videoDetails?: {
              title?: string;
              author?: string;
              lengthSeconds?: string;
              thumbnail?: { thumbnails?: { url?: string }[] };
            };
            streamingData?: {
              formats?: FastInnerTubeFormat[];
              adaptiveFormats?: FastInnerTubeFormat[];
            };
          };
          if (data.playabilityStatus?.status && data.playabilityStatus.status !== 'OK') {
            throw new Error(data.playabilityStatus.status);
          }
          const combinedFormats = (data.streamingData?.formats || []).filter(
            (f) => typeof f.url === 'string' && isSafeGoogleVideoUrl(f.url)
          );
          const adaptiveFormats = (data.streamingData?.adaptiveFormats || []).filter(
            (f) => typeof f.url === 'string' && isSafeGoogleVideoUrl(f.url)
          );
          if (combinedFormats.length === 0 && adaptiveFormats.length === 0) {
            throw new Error('No direct streams');
          }
          const thumbs = data.videoDetails?.thumbnail?.thumbnails;
          const thumbCandidate =
            Array.isArray(thumbs) && thumbs.length > 0
              ? thumbs[thumbs.length - 1]?.url
              : undefined;
          return {
            clientId: client.id,
            ua: client.ua,
            title: data.videoDetails?.title?.trim() || '',
            author: data.videoDetails?.author?.trim() || 'YouTube',
            durationSeconds: Math.max(0, Math.round(Number(data.videoDetails?.lengthSeconds || 0) || 0)),
            thumbnailUrl:
              thumbCandidate && thumbCandidate.startsWith('https://') ? thumbCandidate : undefined,
            combinedFormats,
            adaptiveFormats,
          } satisfies FastInnerTubeResult;
        })
      );
    } catch {
      return null;
    }
  }

  async function downloadGoogleVideoStreamToDisk(params: {
    url: string;
    ua: string;
    destPath: string;
    expectedBytes?: number;
    onProgress?: (pct: number) => void;
  }): Promise<number> {
    const { url, ua, destPath, expectedBytes = 0, onProgress } = params;
    if (!isSafeGoogleVideoUrl(url)) {
      throw new Error('URL de stream inválida.');
    }
    const resolvedDest = path.resolve(destPath);
    if (!resolvedDest.startsWith(UPLOAD_TMP_ROOT + path.sep)) {
      throw new Error('Destino temporário fora do diretório seguro.');
    }
    await fs.rm(resolvedDest, { force: true }).catch(() => {});

    let total = Number(expectedBytes || 0);
    if (!Number.isFinite(total) || total <= 0) {
      const probeRes = await fetch(url, {
        method: 'GET',
        signal: AbortSignal.timeout(8000),
        headers: { 'User-Agent': ua, Range: 'bytes=0-1023' },
      });
      if (!probeRes.ok && probeRes.status !== 206) {
        throw new Error(`HTTP ${probeRes.status} ao sondar stream direto.`);
      }
      const cr = probeRes.headers.get('content-range') || '';
      const m = /bytes\s+\d+-\d+\/(\d+)/i.exec(cr);
      if (m) {
        total = Number(m[1]) || 0;
      } else if (probeRes.status === 200) {
        total = Number(probeRes.headers.get('content-length') || 0) || 0;
      }
      try {
        await probeRes.body?.cancel();
      } catch {
        // ignore cancel error
      }
    }

    const writer = fsSync.createWriteStream(resolvedDest);
    let received = 0;
    let lastPct = -1;

    try {
      if (total > 0) {
        // Native YouTube DASH ?range=start-end segmented transfer (bypasses ~40 KB/s progressive throttle -> ~20 MB/s)
        const SEGMENT_BYTES = 1_048_576;
        const CONCURRENCY = 3;
        const ranges: Array<{ s: number; e: number }> = [];
        for (let cursor = 0; cursor < total; cursor += SEGMENT_BYTES) {
          ranges.push({ s: cursor, e: Math.min(total - 1, cursor + SEGMENT_BYTES - 1) });
        }

        for (let i = 0; i < ranges.length; i += CONCURRENCY) {
          const batch = ranges.slice(i, i + CONCURRENCY);
          const batchBuffers = await Promise.all(
            batch.map(async ({ s, e }) => {
              let lastErr: unknown;
              for (let attempt = 1; attempt <= 3; attempt++) {
                try {
                  const segUrl = new URL(url);
                  segUrl.searchParams.set('range', `${s}-${e}`);
                  const r = await fetch(segUrl.toString(), {
                    method: 'GET',
                    signal: AbortSignal.timeout(25_000),
                    headers: { 'User-Agent': ua },
                  });
                  if (!r.ok && r.status !== 206) {
                    throw new Error(`HTTP ${r.status} no segmento ${s}-${e}`);
                  }
                  const ct = (r.headers.get('content-type') || '').toLowerCase();
                  if (ct.includes('text/html') || ct.includes('application/json')) {
                    throw new Error(`Tipo de conteúdo inesperado (${ct}).`);
                  }
                  return Buffer.from(await r.arrayBuffer());
                } catch (segErr) {
                  lastErr = segErr;
                  if (attempt < 3) await sleepMs(300 * attempt);
                }
              }
              throw lastErr;
            })
          );

          for (const buf of batchBuffers) {
            if (buf.byteLength > 0) {
              received += buf.byteLength;
              if (!writer.write(buf)) {
                await new Promise<void>((resolve, reject) => {
                  writer.once('drain', resolve);
                  writer.once('error', reject);
                });
              }
            }
          }

          if (onProgress) {
            const pct = Math.min(99, Math.round((received / total) * 100));
            if (pct !== lastPct) {
              lastPct = pct;
              onProgress(pct);
            }
          }
        }
      } else {
        const res = await fetch(url, {
          method: 'GET',
          signal: AbortSignal.timeout(180_000),
          headers: { 'User-Agent': ua },
        });
        if (!res.ok || !res.body) {
          throw new Error(`HTTP ${res.status} ao baixar stream direto.`);
        }
        const reader = res.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            received += value.byteLength;
            if (!writer.write(Buffer.from(value))) {
              await new Promise<void>((resolve, reject) => {
                writer.once('drain', resolve);
                writer.once('error', reject);
              });
            }
          }
        }
      }

      await new Promise<void>((resolve, reject) => {
        writer.on('finish', resolve);
        writer.on('error', reject);
        writer.end();
      });
    } catch (err) {
      writer.destroy();
      await fs.rm(resolvedDest, { force: true }).catch(() => {});
      throw err;
    }

    const st = await fs.stat(resolvedDest);
    if (st.size <= 1024) {
      await fs.rm(resolvedDest, { force: true }).catch(() => {});
      throw new Error('Stream direto retornou arquivo vazio.');
    }
    return st.size;
  }

  app.post('/api/media/youtube-info', express.json(), async (req, res) => {
    const infoJobId = `info-${crypto.randomBytes(4).toString('hex')}`;
    const diagnostics: string[] = [];
    const log = createYtDiagLogger(infoJobId, diagnostics);
    const uaAudit = resolveYouTubeUserAgent(req);
    log(
      uaAudit.isValidBrowser ? 'info' : 'warn',
      'UserAgent',
      `${uaAudit.reason} (recebido: ${uaAudit.incoming})`
    );

    const rawUrl = String(req.body?.url || '').trim();
    const cookie = typeof req.body?.cookie === 'string' ? req.body.cookie.trim() : undefined;
    const rawStrategy = String(req.body?.metadataStrategy || 'auto').toLowerCase().trim();
    const metadataStrategy: 'auto' | 'ytdl-core' | 'invidious' | 'yt-dlp' =
      rawStrategy === 'invidious' || rawStrategy === 'yt-dlp' || rawStrategy === 'ytdl-core'
        ? rawStrategy
        : 'auto';

    const videoId = extractYouTubeVideoId(rawUrl);
    if (!videoId) {
      log('warn', 'Validation', `URL inválida recebida: "${rawUrl.slice(0, 120)}"`);
      res.status(400).json({
        error:
          'Link do YouTube inválido. Cole um link do tipo youtube.com/watch?v=... ou youtu.be/...',
        errorCode: 'INVALID_URL',
        diagnostics,
      });
      return;
    }

    log('info', 'Strategy', `Estratégia de metadados solicitada: ${metadataStrategy}`);

    const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
    let title = `YouTube_${videoId}`;
    let author = 'YouTube';
    let thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    let durationSeconds = 0;
    let ytdlNotFound = false;
    let foundMetadata = false;
    let oembedStatus: number | null = null;
    let metadataSource: 'ytdl-core' | 'invidious' | 'yt-dlp' | 'ytdl-discovery' | 'oembed' =
      'ytdl-core';
    let metadataProvider = 'ytdl-core (Primário)';
    let lastErrorCode = '';
    let lastErrorDetail = '';

    const applyAlternative = (alt: AlternativeMetadataResult) => {
      if (!alt.found) return false;
      foundMetadata = true;
      ytdlNotFound = false;
      if (alt.title) title = alt.title;
      if (alt.author) author = alt.author;
      if (alt.durationSeconds) durationSeconds = alt.durationSeconds;
      if (alt.thumbnailUrl) thumbnailUrl = alt.thumbnailUrl;
      if (alt.metadataSource) metadataSource = alt.metadataSource;
      if (alt.metadataProvider) metadataProvider = alt.metadataProvider;
      return true;
    };

    const runYtdlPrimary = async () => {
      try {
        const { info, attempts } = await fetchYtdlInfoWithRetry({
          canonicalUrl,
          cookie,
          primaryUserAgent: uaAudit.effective,
          maxAttempts: 2,
          log,
        });
        foundMetadata = true;
        ytdlNotFound = false;
        metadataSource = 'ytdl-core';
        metadataProvider = `ytdl-core (${info.client || 'default'}, tentativa ${attempts})`;
        if (info.videoDetails.title) title = info.videoDetails.title;
        if (info.videoDetails.author?.name) author = info.videoDetails.author.name;
        const len = Number(info.videoDetails.lengthSeconds || 0);
        if (Number.isFinite(len) && len > 0) durationSeconds = Math.round(len);
        const thumbs = info.videoDetails.thumbnails;
        if (Array.isArray(thumbs) && thumbs.length > 0) {
          thumbnailUrl = thumbs[thumbs.length - 1]?.url || thumbnailUrl;
        }
        log(
          'info',
          'YtdlInfo',
          `Metadados completos extraídos via ytdl-core na tentativa ${attempts} (${durationSeconds}s, ${info.formats.length} formatos).`
        );
      } catch (err) {
        const errCode = (err as { code?: string })?.code || 'UNKNOWN';
        const errMsg = formatUnknownError(err);
        lastErrorCode = errCode;
        lastErrorDetail = errMsg;
        if (errCode === 'NOT_FOUND') {
          ytdlNotFound = true;
        }
        log('warn', 'YtdlInfo', `ytdl-core getInfo esgotou tentativas (${errCode}): ${errMsg}`);
      }
    };

    const runOembedSupplement = async () => {
      try {
        const oembedRes = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`,
          {
            headers: {
              'User-Agent': uaAudit.effective,
              'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
            },
          }
        );
        oembedStatus = oembedRes.status;
        log('info', 'oEmbedFallback', `HTTP ${oembedRes.status} para vídeo ${videoId}`);
        if (oembedRes.ok) {
          const data = (await oembedRes.json()) as {
            title?: string;
            author_name?: string;
            thumbnail_url?: string;
          };
          if (data.title) {
            title = data.title;
            foundMetadata = true;
            ytdlNotFound = false;
            metadataSource = 'oembed';
            metadataProvider = 'YouTube oEmbed';
          }
          if (data.author_name && author === 'YouTube') author = data.author_name;
          if (data.thumbnail_url) thumbnailUrl = data.thumbnail_url;
        }
      } catch (oembedErr) {
        log(
          'warn',
          'oEmbedFallback',
          `Falha de rede no oEmbed: ${formatUnknownError(oembedErr)}`
        );
      }
    };

    if (metadataStrategy === 'invidious') {
      // Explicit Invidious / Piped public API bypass mode
      const pubRes = await fetchPublicApiMetadata({
        videoId,
        canonicalUrl,
        userAgent: uaAudit.effective,
        log,
      });
      if (!applyAlternative(pubRes)) {
        if (pubRes.notFoundConfirmed) ytdlNotFound = true;
        const ytDlpRes = await fetchYtDlpMetadata({
          videoId,
          canonicalUrl,
          cookie,
          userAgent: uaAudit.effective,
          jobId: infoJobId,
          log,
        });
        if (!applyAlternative(ytDlpRes)) {
          await runOembedSupplement();
        }
      }
    } else if (metadataStrategy === 'yt-dlp') {
      // Explicit optional secondary yt-dlp command mode
      const ytDlpRes = await fetchYtDlpMetadata({
        videoId,
        canonicalUrl,
        cookie,
        userAgent: uaAudit.effective,
        jobId: infoJobId,
        log,
      });
      if (!applyAlternative(ytDlpRes)) {
        if (ytDlpRes.notFoundConfirmed) ytdlNotFound = true;
        const pubRes = await fetchPublicApiMetadata({
          videoId,
          canonicalUrl,
          userAgent: uaAudit.effective,
          log,
        });
        if (!applyAlternative(pubRes)) {
          await runOembedSupplement();
        }
      }
    } else if (metadataStrategy === 'ytdl-core') {
      // Strict primary ytdl-core only (for diagnostic comparison)
      await runYtdlPrimary();
      if (!foundMetadata) {
        const classified = classifyYouTubeError({
          code: lastErrorCode,
          detail: lastErrorDetail,
          confirmedNotFound: ytdlNotFound,
        });
        res.status(classified.httpStatus).json({
          error: classified.friendlyMessage,
          errorCode: classified.errorCode,
          diagnostics,
        });
        return;
      }
    } else {
      // Default 'auto': Fast Direct InnerTube (~100ms) -> Primary ytdl-core -> Public Invidious/Piped -> yt-dlp CLI -> oEmbed
      const fastInnerTube = await fetchFastInnerTubePlayer(videoId);
      if (fastInnerTube && fastInnerTube.title) {
        foundMetadata = true;
        ytdlNotFound = false;
        title = fastInnerTube.title;
        if (fastInnerTube.author) author = fastInnerTube.author;
        if (fastInnerTube.durationSeconds > 0) durationSeconds = fastInnerTube.durationSeconds;
        if (fastInnerTube.thumbnailUrl) thumbnailUrl = fastInnerTube.thumbnailUrl;
        metadataSource = 'ytdl-core';
        metadataProvider = `InnerTube ${fastInnerTube.clientId.toUpperCase()} (Direto)`;
        log(
          'info',
          'FastInnerTube',
          `Metadados extraídos em baixa latência via InnerTube (${fastInnerTube.clientId}, ${durationSeconds}s).`
        );
      }

      if (!foundMetadata) {
        await runYtdlPrimary();
      }

      if (!foundMetadata) {
        // Bypass YouTube internal bot protection / false 404 via Invidious / Piped / Noembed public API first
        const pubRes = await fetchPublicApiMetadata({
          videoId,
          canonicalUrl,
          userAgent: uaAudit.effective,
          log,
        });
        applyAlternative(pubRes);
      }

      if (!foundMetadata) {
        // Optional secondary backend command: yt-dlp --dump-single-json
        const ytDlpRes = await fetchYtDlpMetadata({
          videoId,
          canonicalUrl,
          cookie,
          userAgent: uaAudit.effective,
          jobId: infoJobId,
          log,
        });
        applyAlternative(ytDlpRes);
      }

      if (!foundMetadata) {
        // Secondary ytdl-core discovery lookup (ytdl.getSong + ytdl.search)
        const disc = await fetchYtdlDiscoveryMetadata({
          videoId,
          canonicalUrl,
          cookie,
          userAgent: uaAudit.effective,
          log,
        });
        if (disc.found) {
          foundMetadata = true;
          ytdlNotFound = false;
          metadataSource = 'ytdl-discovery';
          metadataProvider = 'ytdl-core Discovery (Music/Search)';
          if (disc.title) title = disc.title;
          if (disc.author) author = disc.author;
          if (disc.durationSeconds) durationSeconds = disc.durationSeconds;
          if (disc.thumbnailUrl) thumbnailUrl = disc.thumbnailUrl;
        }
      }

      if (!foundMetadata || title === `YouTube_${videoId}`) {
        await runOembedSupplement();
      }
    }

    if (ytdlNotFound && !foundMetadata && (oembedStatus === 404 || oembedStatus === 400 || oembedStatus === null)) {
      res.status(404).json({
        error:
          'Vídeo não encontrado ou indisponível no YouTube (HTTP 404). Verifique se o link está correto ou se o vídeo foi removido.',
        errorCode: 'NOT_FOUND',
        diagnostics,
      });
      return;
    }

    const suggestedFileName =
      title
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 110) || `YouTube_${videoId}`;

    res.json({
      videoId,
      canonicalUrl,
      title,
      author,
      thumbnailUrl,
      durationSeconds,
      suggestedFileName,
      metadataSource,
      metadataProvider,
      diagnostics,
    });
  });

  app.post('/api/media/youtube-watch-title', express.json(), async (req, res) => {
    const rawUrl = String(req.body?.url || '').trim();
    const videoId = extractYouTubeVideoId(rawUrl);
    if (!videoId) {
      res.status(400).json({ error: 'Link do YouTube inválido.', ok: false });
      return;
    }

    const uaAudit = resolveYouTubeUserAgent(req);
    const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;

    try {
      const watchRes = await fetch(canonicalUrl, {
        method: 'GET',
        signal: AbortSignal.timeout(7500),
        headers: {
          'User-Agent': uaAudit.effective,
          'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
          Cookie: 'CONSENT=YES+cb.20210328-17-p0.en+FX+999',
        },
      });

      if (!watchRes.ok || !watchRes.body) {
        res.json({
          ok: false,
          httpStatus: watchRes.status,
          title: null,
        });
        return;
      }

      const reader = watchRes.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let collected = '';
      let totalBytes = 0;
      const maxBytes = 1_400_000;
      try {
        while (totalBytes < maxBytes) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            totalBytes += value.byteLength;
            collected += decoder.decode(value, { stream: true });
            if (/<\/title>/i.test(collected)) {
              void reader.cancel().catch(() => {});
              break;
            }
          }
        }
        collected += decoder.decode();
      } finally {
        reader.releaseLock();
      }

      const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(collected);
      const ogMatch =
        /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(collected) ||
        /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i.exec(collected);
      const rawTitle =
        (ogMatch?.[1] || titleMatch?.[1] || '').replace(/\s+/g, ' ').trim() || null;
      const isGenericShell =
        !rawTitle || /^-?\s*youtube$/i.test(rawTitle);
      const isBotShell =
        isGenericShell && /sign in to confirm|not a bot|consent\.youtube/i.test(collected);

      res.json({
        ok: Boolean(rawTitle) && !isGenericShell,
        httpStatus: watchRes.status,
        title: isGenericShell ? null : rawTitle,
        botShell: isBotShell,
      });
    } catch {
      res.json({
        ok: false,
        httpStatus: null,
        title: null,
      });
    }
  });

  interface YouTubePipelineParams {
    jobId: string;
    videoId: string;
    format: 'mp3' | 'mp4';
    bitrate: string;
    maxVideoHeight: number;
    startSec: number;
    endSec: number;
    normalizeAudio: boolean;
    customTitle: string;
    cookie?: string;
    uaAudit: ReturnType<typeof resolveYouTubeUserAgent>;
    onProgress?: (pct: number, stage: string, meta?: { title?: string; author?: string }) => void;
  }

  interface YouTubePipelineSuccess {
    finalOutPath: string;
    finalFileName: string;
    asciiFileName: string;
    mimeType: string;
    size: number;
    title: string;
    author: string;
    source: 'innertube-direct' | 'ytdl-core' | 'yt-dlp' | 'ytdl-alt' | 'mirror-fallback';
    needsClientMp3Encode?: boolean;
    diagnostics: string[];
  }

  class YouTubePipelineError extends Error {
    httpStatus: number;
    errorCode: string;
    diagnostics: string[];
    constructor(message: string, httpStatus: number, errorCode: string, diagnostics: string[]) {
      super(message);
      this.httpStatus = httpStatus;
      this.errorCode = errorCode;
      this.diagnostics = diagnostics;
    }
  }

  async function runYouTubeDownloadAndConvert(
    params: YouTubePipelineParams
  ): Promise<YouTubePipelineSuccess> {
    const {
      jobId,
      videoId,
      format,
      bitrate,
      maxVideoHeight,
      startSec,
      endSec,
      normalizeAudio,
      customTitle,
      cookie,
      uaAudit,
      onProgress,
    } = params;

    const diagnostics: string[] = [];
    const log = createYtDiagLogger(jobId, diagnostics);
    log(
      uaAudit.isValidBrowser ? 'info' : 'warn',
      'UserAgent',
      `${uaAudit.reason} (recebido: ${uaAudit.incoming})`
    );
    log(
      'info',
      'Start',
      `Iniciando download videoId=${videoId}, formato=${format}, bitrate=${bitrate}k, maxHeight=${maxVideoHeight}p, cookie=${cookie ? 'presente' : 'ausente'}`
    );

    const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const { bins } = await detectCapabilities();
    const hasFfmpeg = Boolean(bins.ffmpeg);
    if (!hasFfmpeg) {
      log(
        'warn',
        'Capabilities',
        'Binário FFmpeg não encontrado no servidor — operando em modo direto (conversão MP3 será feita no navegador).'
      );
    }

    const rawMediaPath = path.join(UPLOAD_TMP_ROOT, `yt_raw_${jobId}`);
    const finalOutPath = path.join(UPLOAD_TMP_ROOT, `yt_out_${jobId}.${format}`);

    let youtubeOriginalTitle = '';
    let resolvedTitle = customTitle || `YouTube_${videoId}`;
    let resolvedAuthor = 'YouTube';
    let targetDurationSec = 0;
    let downloadedRawPath: string | null = null;
    let downloadedSeparateAudioPath: string | null = null;
    let rawMimeType = format === 'mp3' ? 'audio/mp4' : 'video/mp4';
    let usedAudioOnlyForMp4 = false;
    let downloadSource:
      | 'innertube-direct'
      | 'ytdl-core'
      | 'yt-dlp'
      | 'ytdl-alt'
      | 'mirror-fallback' = 'innertube-direct';
    let lastErrorDetail = '';
    let lastErrorCode = '';
    let oembedStatus: number | null = null;
    let ytdlNotFound = false;

    const pipeYtdlStreamWithRetry = async (
      initialYtdl: import('@distube/ytdl-core').Ytdl,
      initialInfo: import('@distube/ytdl-core').VideoInfo,
      buildOptions: (
        infoObj: import('@distube/ytdl-core').VideoInfo
      ) => import('@distube/ytdl-core').DownloadOptions,
      destPath: string,
      streamLabel: string,
      maxStreamAttempts = 3
    ) => {
      let currentYtdl = initialYtdl;
      let currentInfo = initialInfo;
      let lastStreamErr: unknown = new Error(`Falha no stream ${streamLabel}`);

      for (let attempt = 1; attempt <= maxStreamAttempts; attempt++) {
        try {
          await fs.rm(destPath, { force: true }).catch(() => {});
          const dlOptions = buildOptions(currentInfo);
          await new Promise<void>((resolve, reject) => {
            const stream = currentYtdl.download(currentInfo, {
              ...dlOptions,
              onRetry: (evt) => {
                log(
                  'warn',
                  `YtdlStream:${streamLabel}`,
                  `Retry interno do stream #${evt.attempt} (cliente=${evt.client}): ${evt.reason}`
                );
              },
            });
            const fileOut = fsSync.createWriteStream(destPath);
            stream.on('error', reject);
            fileOut.on('error', reject);
            fileOut.on('finish', () => resolve());
            stream.pipe(fileOut);
          });
          const st = await fs.stat(destPath);
          if (st.size <= 1024) {
            throw new Error('Stream de mídia vazio retornado pelo YouTube.');
          }
          return;
        } catch (streamErr) {
          lastStreamErr = streamErr;
          await fs.rm(destPath, { force: true }).catch(() => {});
          const msg = streamErr instanceof Error ? streamErr.message : String(streamErr);
          log(
            'warn',
            `YtdlStream:${streamLabel}`,
            `Tentativa de stream ${attempt}/${maxStreamAttempts} falhou: ${msg}`
          );

          if (!isRetryableYtdlError(streamErr) || attempt >= maxStreamAttempts) {
            break;
          }

          const backoffMs = Math.min(2500, 500 * Math.pow(2, attempt - 1));
          await sleepMs(backoffMs);

          const rotatedUa =
            REAL_BROWSER_USER_AGENTS[attempt % REAL_BROWSER_USER_AGENTS.length];
          const refreshed = await fetchYtdlInfoWithRetry({
            canonicalUrl,
            cookie,
            primaryUserAgent: rotatedUa,
            maxAttempts: 2,
            log,
          });
          currentYtdl = refreshed.bundle.ytdl;
          currentInfo = refreshed.info;
        }
      }

      throw lastStreamErr;
    };

    try {
      // Strategy 0 (Fastest ~100ms resolve + ~20 MB/s DASH range download): Direct InnerTube
      onProgress?.(6, 'Consultando streams diretos do YouTube (InnerTube)...');
      try {
        const direct = await fetchFastInnerTubePlayer(videoId);
        if (direct) {
          if (direct.title) {
            youtubeOriginalTitle = direct.title;
            if (!customTitle) resolvedTitle = direct.title;
          }
          if (direct.author) resolvedAuthor = direct.author;
          if (direct.durationSeconds > 0) targetDurationSec = direct.durationSeconds;
          onProgress?.(12, `Stream localizado via InnerTube (${direct.clientId.toUpperCase()})...`, {
            title: resolvedTitle,
            author: resolvedAuthor,
          });

          const directPath = `${rawMediaPath}_it.media`;
          if (format === 'mp3') {
            const bestAudio =
              direct.adaptiveFormats
                .filter((f) => (f.mimeType || '').startsWith('audio/') && /mp4|m4a/i.test(f.mimeType || ''))
                .sort((a, b) => Number(b.averageBitrate || b.bitrate || 0) - Number(a.averageBitrate || a.bitrate || 0))[0] ||
              direct.adaptiveFormats
                .filter((f) => (f.mimeType || '').startsWith('audio/'))
                .sort((a, b) => Number(b.averageBitrate || b.bitrate || 0) - Number(a.averageBitrate || a.bitrate || 0))[0] ||
              direct.combinedFormats[0];

            if (bestAudio?.url) {
              const bytes = await downloadGoogleVideoStreamToDisk({
                url: bestAudio.url,
                ua: direct.ua,
                destPath: directPath,
                expectedBytes: Number(bestAudio.contentLength || 0),
                onProgress: (pct) => {
                  const mapped = 15 + Math.round(pct * 0.55);
                  onProgress?.(mapped, `Baixando faixa de áudio (${pct}%)...`);
                },
              });
              downloadedRawPath = directPath;
              rawMimeType = (bestAudio.mimeType || 'audio/mp4').split(';')[0].trim() || 'audio/mp4';
              downloadSource = 'innertube-direct';
              log(
                'info',
                'Strategy0:InnerTube',
                `Áudio baixado diretamente via InnerTube (${direct.clientId}, ${bytes} bytes).`
              );
            }
          } else {
            const bestCombined = direct.combinedFormats
              .filter((f) => (f.height || 0) <= maxVideoHeight)
              .sort((a, b) => {
                const aMp4 = /mp4/i.test(a.mimeType || '') ? 1 : 0;
                const bMp4 = /mp4/i.test(b.mimeType || '') ? 1 : 0;
                if (bMp4 !== aMp4) return bMp4 - aMp4;
                return (b.height || 0) - (a.height || 0);
              })[0];

            const bestAdaptiveVideo = direct.adaptiveFormats
              .filter((f) => (f.mimeType || '').startsWith('video/') && (f.height || 0) <= maxVideoHeight)
              .sort((a, b) => {
                const aAvc = /avc1|h264/i.test(a.mimeType || '') ? 2 : /mp4/i.test(a.mimeType || '') ? 1 : 0;
                const bAvc = /avc1|h264/i.test(b.mimeType || '') ? 2 : /mp4/i.test(b.mimeType || '') ? 1 : 0;
                const hDiff = (b.height || 0) - (a.height || 0);
                if (Math.abs(hDiff) >= 120) return hDiff;
                if (bAvc !== aAvc) return bAvc - aAvc;
                return hDiff;
              })[0];

            const bestAdaptiveAudio = direct.adaptiveFormats
              .filter((f) => (f.mimeType || '').startsWith('audio/'))
              .sort((a, b) => {
                const aMp4 = /mp4|m4a/i.test(a.mimeType || '') ? 1 : 0;
                const bMp4 = /mp4|m4a/i.test(b.mimeType || '') ? 1 : 0;
                if (bMp4 !== aMp4) return bMp4 - aMp4;
                return Number(b.averageBitrate || b.bitrate || 0) - Number(a.averageBitrate || a.bitrate || 0);
              })[0];

            const preferAdaptive =
              hasFfmpeg &&
              Boolean(bestAdaptiveVideo?.url && bestAdaptiveAudio?.url) &&
              (bestAdaptiveVideo.height || 0) > (bestCombined?.height || 0);

            if (!preferAdaptive && bestCombined?.url) {
              const bytes = await downloadGoogleVideoStreamToDisk({
                url: bestCombined.url,
                ua: direct.ua,
                destPath: directPath,
                expectedBytes: Number(bestCombined.contentLength || 0),
                onProgress: (pct) => {
                  const mapped = 15 + Math.round(pct * 0.55);
                  onProgress?.(mapped, `Baixando vídeo MP4 (${pct}%)...`);
                },
              });
              downloadedRawPath = directPath;
              rawMimeType = (bestCombined.mimeType || 'video/mp4').split(';')[0].trim() || 'video/mp4';
              downloadSource = 'innertube-direct';
              log(
                'info',
                'Strategy0:InnerTube',
                `Vídeo combinado baixado diretamente via InnerTube (${direct.clientId}, ${bytes} bytes).`
              );
            } else if (hasFfmpeg && bestAdaptiveVideo?.url && bestAdaptiveAudio?.url) {
              const audioPath = `${rawMediaPath}_it_audio.media`;
              let vidPct = 0;
              let audPct = 0;
              const emitDualProgress = () => {
                const avg = Math.round(vidPct * 0.75 + audPct * 0.25);
                onProgress?.(15 + Math.round(avg * 0.55), `Baixando vídeo + áudio HD (${avg}%)...`);
              };
              const [vBytes, aBytes] = await Promise.all([
                downloadGoogleVideoStreamToDisk({
                  url: bestAdaptiveVideo.url,
                  ua: direct.ua,
                  destPath: directPath,
                  expectedBytes: Number(bestAdaptiveVideo.contentLength || 0),
                  onProgress: (pct) => {
                    vidPct = pct;
                    emitDualProgress();
                  },
                }),
                downloadGoogleVideoStreamToDisk({
                  url: bestAdaptiveAudio.url,
                  ua: direct.ua,
                  destPath: audioPath,
                  expectedBytes: Number(bestAdaptiveAudio.contentLength || 0),
                  onProgress: (pct) => {
                    audPct = pct;
                    emitDualProgress();
                  },
                }),
              ]);
              downloadedRawPath = directPath;
              downloadedSeparateAudioPath = audioPath;
              downloadSource = 'innertube-direct';
              log(
                'info',
                'Strategy0:InnerTube',
                `Streams adaptativos HD baixados via InnerTube (${direct.clientId}, vídeo=${vBytes}B, áudio=${aBytes}B).`
              );
            }
          }
        }
      } catch (itErr) {
        log('warn', 'Strategy0:InnerTube', `InnerTube direto falhou: ${formatUnknownError(itErr)}`);
        downloadedRawPath = null;
        downloadedSeparateAudioPath = null;
      }

      // Strategy 1: @distube/ytdl-core with real browser User-Agent & multi-attempt retry
      if (!downloadedRawPath) {
        onProgress?.(18, 'Tentando extração via ytdl-core...');
        try {
          const { bundle, info, attempts } = await fetchYtdlInfoWithRetry({
            canonicalUrl,
            cookie,
            primaryUserAgent: uaAudit.effective,
            maxAttempts: 2,
            log,
          });
          const { ytdl, Quality } = bundle;
          ytdlNotFound = false;

          if (info.videoDetails?.title) {
            youtubeOriginalTitle = info.videoDetails.title;
            if (!customTitle) {
              resolvedTitle = info.videoDetails.title;
            }
          }
          if (info.videoDetails?.author?.name) {
            resolvedAuthor = info.videoDetails.author.name;
          }
          if (info.videoDetails?.lengthSeconds) {
            targetDurationSec = Number(info.videoDetails.lengthSeconds) || 0;
          }
          onProgress?.(32, 'Baixando mídia via ytdl-core...', {
            title: resolvedTitle,
            author: resolvedAuthor,
          });

          const ytdlPath = `${rawMediaPath}.media`;
          if (format === 'mp3') {
            await pipeYtdlStreamWithRetry(
              ytdl,
              info,
              () => ({
                quality: Quality.HighestAudio,
                filter: [
                  { hasAudio: true, hasVideo: false },
                  { hasAudio: true },
                ],
              }),
              ytdlPath,
              'audio'
            );
            downloadedRawPath = ytdlPath;
            downloadSource = 'ytdl-core';
            log(
              'info',
              'Strategy1:ytdl-core',
              `Áudio extraído diretamente via ytdl-core (cliente=${info.client}, tentativa=${attempts}).`
            );
          } else {
            const combinedMp4Formats = info.formats
              .filter(
                (f) =>
                  f.hasAudio &&
                  f.hasVideo &&
                  (f.height ?? 0) <= maxVideoHeight
              )
              .sort((a, b) => {
                const aMp4 = /mp4/i.test(a.mimeType || '') ? 1 : 0;
                const bMp4 = /mp4/i.test(b.mimeType || '') ? 1 : 0;
                if (bMp4 !== aMp4) return bMp4 - aMp4;
                return (b.height ?? 0) - (a.height ?? 0);
              });

            const bestAdaptiveVideo = info.formats
              .filter((f) => f.hasVideo && !f.hasAudio && (f.height ?? 0) <= maxVideoHeight)
              .sort((a, b) => {
                const aAvc = /avc1|h264/i.test(a.mimeType || '') ? 2 : /mp4/i.test(a.mimeType || '') ? 1 : 0;
                const bAvc = /avc1|h264/i.test(b.mimeType || '') ? 2 : /mp4/i.test(b.mimeType || '') ? 1 : 0;
                const hDiff = (b.height ?? 0) - (a.height ?? 0);
                if (Math.abs(hDiff) >= 120) return hDiff;
                if (bAvc !== aAvc) return bAvc - aAvc;
                return hDiff;
              })[0];

            const preferAdaptive =
              hasFfmpeg &&
              Boolean(bestAdaptiveVideo) &&
              (bestAdaptiveVideo.height ?? 0) > (combinedMp4Formats[0]?.height ?? 0) &&
              info.formats.some((f) => f.hasAudio);

            if (!preferAdaptive && combinedMp4Formats.length > 0) {
              await pipeYtdlStreamWithRetry(
                ytdl,
                info,
                (currentInfo) => {
                  const chosen = currentInfo.formats
                    .filter((f) => f.hasAudio && f.hasVideo && (f.height ?? 0) <= maxVideoHeight)
                    .sort((a, b) => (b.height ?? 0) - (a.height ?? 0))[0];
                  return chosen
                    ? { format: chosen }
                    : {
                        quality: Quality.Highest,
                        filter: [{ hasAudio: true, hasVideo: true }],
                      };
                },
                ytdlPath,
                'combined-mp4'
              );
              downloadedRawPath = ytdlPath;
              rawMimeType =
                (combinedMp4Formats[0]?.mimeType || 'video/mp4').split(';')[0].trim() || 'video/mp4';
              downloadSource = 'ytdl-core';
              log(
                'info',
                'Strategy1:ytdl-core',
                `Vídeo+áudio combinados extraídos via ytdl-core (cliente=${info.client}, tentativa=${attempts}).`
              );
            } else if (hasFfmpeg) {
              const audioPath = `${rawMediaPath}_audio.media`;
              await Promise.all([
                pipeYtdlStreamWithRetry(
                  ytdl,
                  info,
                  (currentInfo) => {
                    const videoCandidates = currentInfo.formats
                      .filter((f) => f.hasVideo && (f.height ?? 0) <= maxVideoHeight)
                      .sort((a, b) => {
                        const aAvc = /avc1|h264/i.test(a.mimeType || '') ? 2 : /mp4/i.test(a.mimeType || '') ? 1 : 0;
                        const bAvc = /avc1|h264/i.test(b.mimeType || '') ? 2 : /mp4/i.test(b.mimeType || '') ? 1 : 0;
                        const hDiff = (b.height ?? 0) - (a.height ?? 0);
                        if (Math.abs(hDiff) >= 120) return hDiff;
                        if (bAvc !== aAvc) return bAvc - aAvc;
                        return hDiff;
                      });
                    const chosenVideoFormat = videoCandidates[0];
                    return chosenVideoFormat
                      ? { format: chosenVideoFormat }
                      : {
                          quality: Quality.HighestVideo,
                          filter: [{ hasVideo: true }],
                        };
                  },
                  ytdlPath,
                  'adaptive-video'
                ),
                pipeYtdlStreamWithRetry(
                  ytdl,
                  info,
                  (currentInfo) => {
                    const m4aAudio = currentInfo.formats
                      .filter((f) => f.hasAudio && !f.hasVideo && /mp4|m4a/i.test(f.mimeType || ''))
                      .sort((a, b) => (b.audioBitrate ?? 0) - (a.audioBitrate ?? 0))[0];
                    return m4aAudio
                      ? { format: m4aAudio }
                      : {
                          quality: Quality.HighestAudio,
                          filter: [
                            { hasAudio: true, hasVideo: false },
                            { hasAudio: true },
                          ],
                        };
                  },
                  audioPath,
                  'adaptive-audio'
                ),
              ]);
              downloadedRawPath = ytdlPath;
              downloadedSeparateAudioPath = audioPath;
              downloadSource = 'ytdl-core';
              log(
                'info',
                'Strategy1:ytdl-core',
                `Streams adaptativos vídeo+áudio extraídos via ytdl-core (cliente=${info.client}, tentativa=${attempts}).`
              );
            }
          }
        } catch (ytdlErr) {
          const code = (ytdlErr as { code?: string })?.code || 'UNKNOWN';
          const msg = formatUnknownError(ytdlErr);
          lastErrorCode = code;
          lastErrorDetail = msg;
          if (code === 'NOT_FOUND') {
            ytdlNotFound = true;
          }
          log('warn', 'Strategy1:ytdl-core', `Todas as tentativas ytdl-core falharam (${code}): ${msg}`);
          downloadedRawPath = null;
          downloadedSeparateAudioPath = null;
        }
      }

      // Strategy 1b: Enrich title/duration via Public API (Invidious/Piped), ytdl-core discovery & oEmbed supplement
      if (!downloadedRawPath && !(oembedStatus === 404 && ytdlNotFound)) {
        onProgress?.(36, 'Consultando metadados alternativos (Piped / Invidious / oEmbed)...');
        const pubMeta = await fetchPublicApiMetadata({
          videoId,
          canonicalUrl,
          userAgent: uaAudit.effective,
          log,
        });
        if (pubMeta.found) {
          ytdlNotFound = false;
          if (pubMeta.title) {
            youtubeOriginalTitle = pubMeta.title;
            if (!customTitle) resolvedTitle = pubMeta.title;
          }
          if (pubMeta.author && resolvedAuthor === 'YouTube') {
            resolvedAuthor = pubMeta.author;
          }
          if (pubMeta.durationSeconds && targetDurationSec === 0) {
            targetDurationSec = pubMeta.durationSeconds;
          }
        }

        if (!youtubeOriginalTitle || targetDurationSec === 0) {
          const disc = await fetchYtdlDiscoveryMetadata({
            videoId,
            canonicalUrl,
            cookie,
            userAgent: uaAudit.effective,
            log,
          });
          if (disc.found) {
            ytdlNotFound = false;
            if (disc.title && !youtubeOriginalTitle) {
              youtubeOriginalTitle = disc.title;
              if (!customTitle) resolvedTitle = disc.title;
            }
            if (disc.author && resolvedAuthor === 'YouTube') {
              resolvedAuthor = disc.author;
            }
            if (disc.durationSeconds && targetDurationSec === 0) {
              targetDurationSec = disc.durationSeconds;
            }
          }
        }

        if (!youtubeOriginalTitle) {
          try {
            const oembedRes = await fetch(
              `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`,
              {
                headers: {
                  'User-Agent': uaAudit.effective,
                  'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
                },
              }
            );
            oembedStatus = oembedRes.status;
            if (oembedRes.ok) {
              const data = (await oembedRes.json()) as {
                title?: string;
                author_name?: string;
              };
              if (data.title) {
                youtubeOriginalTitle = data.title;
                if (!customTitle) resolvedTitle = data.title;
              }
              if (data.author_name && resolvedAuthor === 'YouTube') {
                resolvedAuthor = data.author_name;
              }
            }
          } catch {
            // ignore oEmbed supplement failure
          }
        }
      }

      // Strategy 2 (Fallback): yt-dlp standalone binary with modern InnerTube client rotation & PO token
      if (!downloadedRawPath && !(oembedStatus === 404 && ytdlNotFound)) {
        onProgress?.(44, 'Extraindo stream via yt-dlp...');
        const ytDlpBin = await ensureYtDlpBinary();
        if (!ytDlpBin) {
          log('warn', 'Strategy2:yt-dlp', 'Binário yt-dlp indisponível no servidor.');
        } else {
          let cookieFilePath: string | null = null;
          try {
            const { poProvider, Client } = await getSharedYtdl(cookie);
            let poTokenArg = '';
            if (poProvider) {
              try {
                const poToken = await poProvider({
                  contentBinding: videoId,
                  client: Client.Mweb,
                  signal: undefined,
                });
                if (poToken) {
                  poTokenArg = `;po_token=mweb.gvs+${poToken},web.gvs+${poToken}`;
                }
              } catch {
                // proceed without poTokenArg
              }
            }

            const parsedCookie = parseAndValidateYouTubeCookie(cookie);
            const extraCookieArgs: string[] = [];
            if (parsedCookie.hasAuthTokens && parsedCookie.ytDlpRawCookie) {
              if (parsedCookie.isNetscape) {
                cookieFilePath = path.join(UPLOAD_TMP_ROOT, `yt_cookies_${jobId}.txt`);
                await fs.writeFile(cookieFilePath, parsedCookie.ytDlpRawCookie, 'utf8');
                extraCookieArgs.push('--cookies', cookieFilePath);
              } else {
                const sanitizedCookie = parsedCookie.ytDlpRawCookie
                  .replace(/[\r\n]+/g, ' ')
                  .trim();
                if (sanitizedCookie) {
                  extraCookieArgs.push('--add-header', `Cookie:${sanitizedCookie}`);
                }
              }
            }

            const outTemplate = `${rawMediaPath}.%(ext)s`;
            const clientAttempts = [
              `youtube:player_client=android_vr,ios,tv,mweb,web_embedded${poTokenArg}`,
              `youtube:player_client=web_music,mweb,tv_embedded${poTokenArg}`,
            ];

            for (let cIdx = 0; cIdx < clientAttempts.length && !downloadedRawPath; cIdx++) {
              const baseArgs = [
                '--js-runtimes',
                'node',
                '--user-agent',
                uaAudit.effective.replace(/[\r\n]+/g, ' ').trim() || DEFAULT_BROWSER_USER_AGENT,
                '--extractor-args',
                clientAttempts[cIdx],
                '--no-playlist',
                '--no-warnings',
                '--socket-timeout',
                '15',
                '--retries',
                '2',
                ...extraCookieArgs,
              ];
              const ytArgs =
                format === 'mp3'
                  ? [...baseArgs, '-f', 'bestaudio/best', '-o', outTemplate, '--', canonicalUrl]
                  : hasFfmpeg
                    ? [
                        ...baseArgs,
                        '-f',
                        cIdx === 0
                          ? `bestvideo[height<=${maxVideoHeight}][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=${maxVideoHeight}]+bestaudio/best[height<=${maxVideoHeight}]/best`
                          : `best[height<=${maxVideoHeight}]/best`,
                        '--merge-output-format',
                        'mp4',
                        '-o',
                        outTemplate,
                        '--',
                        canonicalUrl,
                      ]
                    : [
                        ...baseArgs,
                        '-f',
                        `best[height<=${maxVideoHeight}][ext=mp4]/best[height<=${maxVideoHeight}]/best`,
                        '-o',
                        outTemplate,
                        '--',
                        canonicalUrl,
                      ];

              const ytDlpRun = await execFileCapture(ytDlpBin, ytArgs, {
                timeout: 45000,
                maxBuffer: 10 * 1024 * 1024,
              });

              if (ytDlpRun.exitCode === 0) {
                const dirFiles = await fs.readdir(UPLOAD_TMP_ROOT);
                const match = dirFiles.find(
                  (f) =>
                    f.startsWith(`yt_raw_${jobId}.`) &&
                    !f.endsWith('.media') &&
                    !f.endsWith('.part') &&
                    !f.includes('_mirror_')
                );
                if (match) {
                  const candidatePath = path.resolve(UPLOAD_TMP_ROOT, match);
                  if (candidatePath.startsWith(UPLOAD_TMP_ROOT + path.sep)) {
                    const st = await fs.stat(candidatePath).catch(() => null);
                    if (st && st.size > 1024) {
                      downloadedRawPath = candidatePath;
                      const extLower = path.extname(match).toLowerCase();
                      if (extLower === '.mp3') rawMimeType = 'audio/mpeg';
                      else if (extLower === '.m4a') rawMimeType = 'audio/mp4';
                      else if (extLower === '.webm') rawMimeType = format === 'mp3' ? 'audio/webm' : 'video/webm';
                      else if (extLower === '.ogg' || extLower === '.opus') rawMimeType = 'audio/ogg';
                      else if (extLower === '.mp4') rawMimeType = 'video/mp4';
                      downloadSource = 'yt-dlp';
                      log(
                        'info',
                        'Strategy2:yt-dlp',
                        `Download direto concluído via yt-dlp perfil #${cIdx + 1} (${match}, ${st.size} bytes).`
                      );
                    }
                  }
                }
              } else {
                const stderrTail =
                  ytDlpRun.stderr
                    .split('\n')
                    .map((l) => l.trim())
                    .filter(Boolean)
                    .slice(-1)[0] || `exit code ${ytDlpRun.exitCode}`;
                log('warn', 'Strategy2:yt-dlp', `yt-dlp perfil #${cIdx + 1} falhou: ${stderrTail}`);
                if (!lastErrorDetail) {
                  lastErrorDetail = stderrTail;
                }
                if (/sign in to confirm you.?re not a bot/i.test(stderrTail)) {
                  lastErrorCode = 'BOT_CHECK';
                }
              }
            }
          } finally {
            if (cookieFilePath) {
              await fs.rm(cookieFilePath, { force: true }).catch(() => {});
            }
          }

          // Strategy 3 (Resilient Audio Mirror Fallback via flat-playlist SoundCloud search with DRM skip)
          const lookupTitle =
            youtubeOriginalTitle ||
            (resolvedTitle && resolvedTitle !== `YouTube_${videoId}` ? resolvedTitle : '');
          if (!downloadedRawPath && lookupTitle) {
            onProgress?.(55, 'Buscando espelho alternativo de áudio sem cookies...');
            const mirrorResult = await downloadMirrorAudioViaYtDlp({
              ytDlpBin,
              title: lookupTitle,
              author: resolvedAuthor,
              targetDurationSec,
              rawMediaPath,
              jobId,
              userAgent: uaAudit.effective,
              log,
            });
            if (mirrorResult) {
              downloadedRawPath = mirrorResult.filePath;
              downloadSource = 'mirror-fallback';
              if (format === 'mp4') {
                usedAudioOnlyForMp4 = true;
              }
            }
          }
        }
      }

      if (!downloadedRawPath) {
        const classified = classifyYouTubeError({
          code: lastErrorCode,
          detail: lastErrorDetail,
          oembedStatus,
          confirmedNotFound: oembedStatus === 404 && ytdlNotFound,
        });
        log(
          'error',
          'Failed',
          `Todas as estratégias falharam (${classified.errorCode} / HTTP ${classified.httpStatus}): ${classified.friendlyMessage}`
        );
        throw new YouTubePipelineError(
          classified.friendlyMessage,
          classified.httpStatus,
          classified.errorCode,
          diagnostics
        );
      }

      lastErrorCode = '';
      lastErrorDetail = '';

      let needsClientMp3Encode = false;

      if (!bins.ffmpeg) {
        onProgress?.(
          85,
          format === 'mp3'
            ? 'Preparando áudio para conversão MP3 no navegador...'
            : 'Finalizando arquivo de vídeo MP4...',
          { title: resolvedTitle, author: resolvedAuthor }
        );
        await fs.copyFile(downloadedRawPath, finalOutPath);
        needsClientMp3Encode = format === 'mp3' && rawMimeType !== 'audio/mpeg';
      } else {
        // Convert / Master with FFmpeg into final MP3 or MP4
        onProgress?.(
          75,
          format === 'mp3'
            ? `Convertendo para MP3 ${bitrate} kbps via FFmpeg...`
            : 'Processando e finalizando vídeo MP4 via FFmpeg...',
          { title: resolvedTitle, author: resolvedAuthor }
        );

        const timeArgs: string[] = [];
        if (startSec > 0) {
          timeArgs.push('-ss', startSec.toFixed(3));
        }
        if (endSec > startSec + 0.5) {
          timeArgs.push('-t', (endSec - startSec).toFixed(3));
        }
        const safeMetaTitle = resolvedTitle.replace(/[\x00-\x1F\x7F]+/g, ' ').trim();
        const safeMetaAuthor = resolvedAuthor.replace(/[\x00-\x1F\x7F]+/g, ' ').trim();

        if (format === 'mp3') {
          const filterArgs: string[] = [];
          if (normalizeAudio) {
            filterArgs.push('-af', 'loudnorm=I=-16:TP=-1.5:LRA=11');
          }
          await execFileAsync(
            bins.ffmpeg,
          [
            '-y',
            ...timeArgs,
            '-i',
            downloadedRawPath,
            '-vn',
            ...filterArgs,
            '-c:a',
            'libmp3lame',
            '-b:a',
            `${bitrate}k`,
            '-ar',
            '44100',
            '-metadata',
            `title=${safeMetaTitle}`,
            '-metadata',
            `artist=${safeMetaAuthor}`,
            finalOutPath,
          ],
          { timeout: 240000 }
        );
      } else if (downloadedSeparateAudioPath) {
        try {
          await execFileAsync(
            bins.ffmpeg,
            [
              '-y',
              ...timeArgs,
              '-i',
              downloadedRawPath,
              ...timeArgs,
              '-i',
              downloadedSeparateAudioPath,
              '-c:v',
              'copy',
              '-c:a',
              'aac',
              '-b:a',
              '192k',
              '-map',
              '0:v:0',
              '-map',
              '1:a:0',
              '-shortest',
              '-movflags',
              '+faststart',
              finalOutPath,
            ],
            { timeout: 180000 }
          );
        } catch {
          await execFileAsync(
            bins.ffmpeg,
            [
              '-y',
              ...timeArgs,
              '-i',
              downloadedRawPath,
              ...timeArgs,
              '-i',
              downloadedSeparateAudioPath,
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
              '-map',
              '0:v:0',
              '-map',
              '1:a:0',
              '-shortest',
              '-movflags',
              '+faststart',
              finalOutPath,
            ],
            { timeout: 240000 }
          );
        }
      } else if (usedAudioOnlyForMp4) {
        const thumbPath = path.join(UPLOAD_TMP_ROOT, `yt_thumb_${jobId}.jpg`);
        let hasThumb = false;
        try {
          const thumbRes = await fetch(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, {
            headers: { 'User-Agent': uaAudit.effective },
          });
          if (thumbRes.ok) {
            const thumbBuf = Buffer.from(await thumbRes.arrayBuffer());
            if (thumbBuf.byteLength > 1000) {
              await fs.writeFile(thumbPath, thumbBuf);
              hasThumb = true;
            }
          }
        } catch {
          hasThumb = false;
        }

        if (hasThumb) {
          await execFileAsync(
            bins.ffmpeg,
            [
              '-y',
              '-loop',
              '1',
              '-i',
              thumbPath,
              ...timeArgs,
              '-i',
              downloadedRawPath,
              '-c:v',
              'libx264',
              '-tune',
              'stillimage',
              '-preset',
              'ultrafast',
              '-pix_fmt',
              'yuv420p',
              '-vf',
              'scale=trunc(iw/2)*2:trunc(ih/2)*2',
              '-c:a',
              'aac',
              '-b:a',
              '192k',
              '-shortest',
              '-movflags',
              '+faststart',
              finalOutPath,
            ],
            { timeout: 240000 }
          );
          await fs.rm(thumbPath, { force: true }).catch(() => {});
        } else {
          await execFileAsync(
            bins.ffmpeg,
            [
              '-y',
              '-f',
              'lavfi',
              '-i',
              'color=c=black:s=1280x720:r=15',
              ...timeArgs,
              '-i',
              downloadedRawPath,
              '-c:v',
              'libx264',
              '-preset',
              'ultrafast',
              '-pix_fmt',
              'yuv420p',
              '-c:a',
              'aac',
              '-b:a',
              '192k',
              '-shortest',
              '-movflags',
              '+faststart',
              finalOutPath,
            ],
            { timeout: 240000 }
          );
        }
      } else {
        try {
          await execFileAsync(
            bins.ffmpeg,
            [
              '-y',
              ...timeArgs,
              '-i',
              downloadedRawPath,
              '-c:v',
              'copy',
              '-c:a',
              'aac',
              '-b:a',
              '192k',
              '-movflags',
              '+faststart',
              finalOutPath,
            ],
            { timeout: 180000 }
          );
        } catch {
          await execFileAsync(
            bins.ffmpeg,
            [
              '-y',
              ...timeArgs,
              '-i',
              downloadedRawPath,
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
              finalOutPath,
            ],
            { timeout: 240000 }
          );
          }
        }
      }

      const outStat = await fs.stat(finalOutPath);
      if (!outStat.isFile() || outStat.size <= 0) {
        throw new Error('O arquivo de saída gerado está vazio.');
      }

      const cleanBase =
        (customTitle || resolvedTitle)
          .replace(/\.[^.]+$/, '')
          .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 110) || `YouTube_${videoId}`;
      const finalFileName = `${cleanBase}.${format}`;
      const asciiFileName =
        finalFileName
          .normalize('NFKD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^\x20-\x7E]/g, '_')
          .replace(/["\\;]/g, '')
          .replace(/\s+/g, ' ')
          .trim() || `YouTube_${videoId}.${format}`;
      const mimeType = needsClientMp3Encode
        ? rawMimeType
        : format === 'mp3'
          ? 'audio/mpeg'
          : rawMimeType.startsWith('video/')
            ? rawMimeType
            : 'video/mp4';

      log(
        'info',
        'Done',
        `Arquivo "${finalFileName}" pronto (${outStat.size} bytes, fonte=${downloadSource}, clientMp3=${needsClientMp3Encode}).`
      );
      onProgress?.(100, 'Conversão concluída! Preparando transferência...');

      return {
        finalOutPath,
        finalFileName,
        asciiFileName,
        mimeType,
        size: outStat.size,
        title: youtubeOriginalTitle || resolvedTitle,
        author: resolvedAuthor,
        source: downloadSource,
        needsClientMp3Encode,
        diagnostics,
      };
    } catch (err) {
      await fs.rm(finalOutPath, { force: true }).catch(() => {});
      if (err instanceof YouTubePipelineError) throw err;
      const msg = formatUnknownError(err, 'Falha desconhecida');
      const classified = classifyYouTubeError({
        code: lastErrorCode,
        detail: msg,
        oembedStatus,
        confirmedNotFound: oembedStatus === 404 && ytdlNotFound,
      });
      log('error', 'Exception', `${classified.errorCode}: ${msg}`);
      throw new YouTubePipelineError(
        classified.friendlyMessage,
        classified.httpStatus,
        classified.errorCode,
        diagnostics
      );
    } finally {
      if (downloadedRawPath) {
        await fs.rm(downloadedRawPath, { force: true }).catch(() => {});
      }
      if (downloadedSeparateAudioPath) {
        await fs.rm(downloadedSeparateAudioPath, { force: true }).catch(() => {});
      }
      try {
        const dirFiles = await fs.readdir(UPLOAD_TMP_ROOT);
        for (const f of dirFiles) {
          if (f.startsWith(`yt_raw_${jobId}`) || f.startsWith(`yt_thumb_${jobId}`)) {
            await fs.rm(path.join(UPLOAD_TMP_ROOT, f), { force: true }).catch(() => {});
          }
        }
      } catch {
        // ignore cleanup error
      }
    }
  }

  // Flvto-style asynchronous background conversion job store (prevents HTTP 504 on long videos)
  interface AsyncYouTubeJob {
    jobId: string;
    status: 'queued' | 'processing' | 'completed' | 'error';
    progressPct: number;
    stage: string;
    title: string;
    author: string;
    fileName: string;
    asciiFileName: string;
    mimeType: string;
    size: number;
    source?: string;
    needsClientMp3Encode?: boolean;
    outputPath?: string;
    error?: string;
    errorCode?: string;
    httpStatus?: number;
    diagnostics: string[];
    createdAt: number;
    updatedAt: number;
  }

  const youtubeJobs = new Map<string, AsyncYouTubeJob>();
  const YOUTUBE_JOB_TTL_MS = 15 * 60_000;
  const MAX_YOUTUBE_JOBS = 25;

  function cleanupExpiredYouTubeJobs(): void {
    const now = Date.now();
    for (const [id, job] of youtubeJobs.entries()) {
      if (now - job.updatedAt > YOUTUBE_JOB_TTL_MS) {
        if (job.outputPath) {
          void fs.rm(job.outputPath, { force: true }).catch(() => {});
        }
        youtubeJobs.delete(id);
      }
    }
    while (youtubeJobs.size > MAX_YOUTUBE_JOBS) {
      const oldestKey = youtubeJobs.keys().next().value;
      if (!oldestKey) break;
      const oldest = youtubeJobs.get(oldestKey);
      if (oldest?.outputPath) {
        void fs.rm(oldest.outputPath, { force: true }).catch(() => {});
      }
      youtubeJobs.delete(oldestKey);
    }
  }

  app.post('/api/media/youtube-jobs', heavyApiLimiter, express.json(), async (req, res) => {
    cleanupExpiredYouTubeJobs();
    const rawUrl = String(req.body?.url || '').trim();
    const videoId = extractYouTubeVideoId(rawUrl);
    if (!videoId) {
      res.status(400).json({
        error: 'Link do YouTube inválido. Verifique o endereço e tente novamente.',
        errorCode: 'INVALID_URL',
      });
      return;
    }

    const format = String(req.body?.format || 'mp3').toLowerCase() === 'mp4' ? 'mp4' : 'mp3';
    const bitrateRaw = String(req.body?.bitrate || '192');
    const bitrate = ['128', '192', '320'].includes(bitrateRaw) ? bitrateRaw : '192';
    const videoQualityRaw = Number(req.body?.videoQuality || 720);
    const maxVideoHeight = [360, 480, 720, 1080].includes(videoQualityRaw) ? videoQualityRaw : 720;
    const startSec = Math.max(0, Number.parseFloat(String(req.body?.startTime || '0')) || 0);
    const endSec = Math.max(0, Number.parseFloat(String(req.body?.endTime || '0')) || 0);
    const normalizeAudio = Boolean(req.body?.normalizeAudio);
    const customTitle = String(req.body?.customFileName || '').trim();
    const cookie = typeof req.body?.cookie === 'string' ? req.body.cookie.trim() : undefined;
    const uaAudit = resolveYouTubeUserAgent(req);

    const jobId = crypto.randomBytes(12).toString('hex');
    const now = Date.now();
    const job: AsyncYouTubeJob = {
      jobId,
      status: 'queued',
      progressPct: 3,
      stage: 'Na fila de extração e conversão...',
      title: customTitle || `YouTube_${videoId}`,
      author: 'YouTube',
      fileName: `YouTube_${videoId}.${format}`,
      asciiFileName: `YouTube_${videoId}.${format}`,
      mimeType: format === 'mp3' ? 'audio/mpeg' : 'video/mp4',
      size: 0,
      diagnostics: [],
      createdAt: now,
      updatedAt: now,
    };
    youtubeJobs.set(jobId, job);

    void (async () => {
      job.status = 'processing';
      job.updatedAt = Date.now();
      try {
        const result = await runYouTubeDownloadAndConvert({
          jobId,
          videoId,
          format,
          bitrate,
          maxVideoHeight,
          startSec,
          endSec,
          normalizeAudio,
          customTitle,
          cookie,
          uaAudit,
          onProgress: (pct, stage, meta) => {
            if (!youtubeJobs.has(jobId)) return;
            job.progressPct = Math.max(job.progressPct, Math.min(99, pct));
            job.stage = stage;
            if (meta?.title) job.title = meta.title;
            if (meta?.author) job.author = meta.author;
            job.updatedAt = Date.now();
          },
        });
        if (!youtubeJobs.has(jobId)) {
          await fs.rm(result.finalOutPath, { force: true }).catch(() => {});
          return;
        }
        job.status = 'completed';
        job.progressPct = 100;
        job.stage = 'Pronto para download!';
        job.title = result.title;
        job.author = result.author;
        job.fileName = result.finalFileName;
        job.asciiFileName = result.asciiFileName;
        job.mimeType = result.mimeType;
        job.size = result.size;
        job.source = result.source;
        job.needsClientMp3Encode = Boolean(result.needsClientMp3Encode);
        job.outputPath = result.finalOutPath;
        job.diagnostics = result.diagnostics;
        job.updatedAt = Date.now();
      } catch (err) {
        if (!youtubeJobs.has(jobId)) return;
        job.status = 'error';
        job.updatedAt = Date.now();
        if (err instanceof YouTubePipelineError) {
          job.error = err.message;
          job.errorCode = err.errorCode;
          job.httpStatus = err.httpStatus;
          job.diagnostics = err.diagnostics;
        } else {
          job.error = formatUnknownError(err, 'Erro interno ao processar vídeo do YouTube.');
          job.errorCode = 'JOB_FAILED';
          job.httpStatus = 502;
        }
      }
    })();

    res.status(202).json({
      jobId: job.jobId,
      status: job.status,
      progressPct: job.progressPct,
      stage: job.stage,
    });
  });

  app.get('/api/media/youtube-jobs/:jobId', (req, res) => {
    cleanupExpiredYouTubeJobs();
    const jobId = String(req.params.jobId || '').trim();
    if (!/^[a-f0-9]{16,32}$/.test(jobId)) {
      res.status(400).json({ error: 'Identificador de tarefa inválido.', errorCode: 'INVALID_JOB_ID' });
      return;
    }
    const job = youtubeJobs.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Tarefa de conversão não encontrada ou expirada.', errorCode: 'JOB_NOT_FOUND' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      jobId: job.jobId,
      status: job.status,
      progressPct: job.progressPct,
      stage: job.stage,
      title: job.title,
      author: job.author,
      fileName: job.fileName,
      mimeType: job.mimeType,
      size: job.size,
      source: job.source,
      needsClientMp3Encode: Boolean(job.needsClientMp3Encode),
      error: job.error,
      errorCode: job.errorCode,
      httpStatus: job.httpStatus,
      diagnostics: job.diagnostics,
    });
  });

  app.get('/api/media/youtube-jobs/:jobId/file', async (req, res) => {
    const jobId = String(req.params.jobId || '').trim();
    if (!/^[a-f0-9]{16,32}$/.test(jobId)) {
      res.status(400).json({ error: 'Identificador de tarefa inválido.', errorCode: 'INVALID_JOB_ID' });
      return;
    }
    const job = youtubeJobs.get(jobId);
    if (!job || job.status !== 'completed' || !job.outputPath) {
      res.status(404).json({ error: 'Arquivo convertido indisponível ou expirado.', errorCode: 'JOB_FILE_NOT_READY' });
      return;
    }
    const resolvedOut = path.resolve(job.outputPath);
    if (!resolvedOut.startsWith(UPLOAD_TMP_ROOT + path.sep)) {
      res.status(403).json({ error: 'Acesso negado ao arquivo temporário.' });
      return;
    }
    try {
      const st = await fs.stat(resolvedOut);
      res.setHeader('Content-Type', job.mimeType);
      res.setHeader('Content-Length', String(st.size));
      res.setHeader('X-Video-Title', encodeURIComponent(job.title));
      res.setHeader('X-Video-Author', encodeURIComponent(job.author));
      res.setHeader('X-Download-Source', job.source || 'innertube-direct');
      if (job.needsClientMp3Encode) {
        res.setHeader('X-Needs-Client-Mp3-Encode', '1');
      }
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${job.asciiFileName}"; filename*=UTF-8''${encodeURIComponent(job.fileName)}`
      );
      res.setHeader('Cache-Control', 'no-store');

      await new Promise<void>((resolveStream, rejectStream) => {
        const readStream = fsSync.createReadStream(resolvedOut);
        readStream.on('error', rejectStream);
        res.on('error', rejectStream);
        res.on('close', resolveStream);
        res.on('finish', resolveStream);
        readStream.pipe(res);
      });
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({
          error: formatUnknownError(err, 'Falha ao enviar arquivo convertido.'),
          errorCode: 'STREAM_SEND_ERROR',
        });
      }
    } finally {
      setTimeout(() => {
        const current = youtubeJobs.get(jobId);
        if (current?.outputPath) {
          void fs.rm(current.outputPath, { force: true }).catch(() => {});
        }
        youtubeJobs.delete(jobId);
      }, 30_000);
    }
  });

  app.delete('/api/media/youtube-jobs/:jobId', async (req, res) => {
    const jobId = String(req.params.jobId || '').trim();
    if (!/^[a-f0-9]{16,32}$/.test(jobId)) {
      res.status(400).json({ error: 'Identificador inválido.' });
      return;
    }
    const job = youtubeJobs.get(jobId);
    if (job?.outputPath) {
      await fs.rm(job.outputPath, { force: true }).catch(() => {});
    }
    youtubeJobs.delete(jobId);
    res.json({ ok: true });
  });

  app.post(
    '/api/media/youtube-download',
    heavyApiLimiter,
    express.json(),
    async (req, res) => {
      const jobId = crypto.randomBytes(6).toString('hex');
      const uaAudit = resolveYouTubeUserAgent(req);
      const rawUrl = String(req.body?.url || '').trim();
      const cookie = typeof req.body?.cookie === 'string' ? req.body.cookie.trim() : undefined;
      const videoId = extractYouTubeVideoId(rawUrl);
      if (!videoId) {
        res.status(400).json({
          error: 'Link do YouTube inválido. Verifique o endereço e tente novamente.',
          errorCode: 'INVALID_URL',
        });
        return;
      }

      const format = String(req.body?.format || 'mp3').toLowerCase() === 'mp4' ? 'mp4' : 'mp3';
      const bitrateRaw = String(req.body?.bitrate || '192');
      const bitrate = ['128', '192', '320'].includes(bitrateRaw) ? bitrateRaw : '192';
      const videoQualityRaw = Number(req.body?.videoQuality || 720);
      const maxVideoHeight = [360, 480, 720, 1080].includes(videoQualityRaw)
        ? videoQualityRaw
        : 720;
      const startSec = Math.max(0, Number.parseFloat(String(req.body?.startTime || '0')) || 0);
      const endSec = Math.max(0, Number.parseFloat(String(req.body?.endTime || '0')) || 0);
      const normalizeAudio = Boolean(req.body?.normalizeAudio);
      const customTitle = String(req.body?.customFileName || '').trim();

      let outputToClean: string | null = null;
      try {
        const result = await runYouTubeDownloadAndConvert({
          jobId,
          videoId,
          format,
          bitrate,
          maxVideoHeight,
          startSec,
          endSec,
          normalizeAudio,
          customTitle,
          cookie,
          uaAudit,
        });
        outputToClean = result.finalOutPath;

        res.setHeader('Content-Type', result.mimeType);
        res.setHeader('Content-Length', String(result.size));
        res.setHeader('X-Video-Title', encodeURIComponent(result.title));
        res.setHeader('X-Video-Author', encodeURIComponent(result.author));
        res.setHeader('X-Download-Source', result.source);
        if (result.needsClientMp3Encode) {
          res.setHeader('X-Needs-Client-Mp3-Encode', '1');
        }
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${result.asciiFileName}"; filename*=UTF-8''${encodeURIComponent(result.finalFileName)}`
        );

        await new Promise<void>((resolveStream, rejectStream) => {
          const readStream = fsSync.createReadStream(result.finalOutPath);
          readStream.on('error', rejectStream);
          res.on('error', rejectStream);
          res.on('close', resolveStream);
          res.on('finish', resolveStream);
          readStream.pipe(res);
        });
      } catch (err) {
        if (!res.headersSent) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          if (err instanceof YouTubePipelineError) {
            res.status(err.httpStatus).json({
              error: err.message,
              errorCode: err.errorCode,
              diagnostics: err.diagnostics,
            });
          } else {
            res.status(502).json({
              error: formatUnknownError(err, 'Falha ao baixar e converter vídeo do YouTube.'),
              errorCode: 'DOWNLOAD_ERROR',
            });
          }
        }
      } finally {
        if (outputToClean) {
          await fs.rm(outputToClean, { force: true }).catch(() => {});
        }
      }
    }
  );

  // Explicit JSON 404 handler for any unmatched /api/* route so it never falls through to HTML SPA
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
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LocalDrive Studio server listening on http://0.0.0.0:${PORT}`);
  });
}

void createApp();
