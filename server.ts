import express from 'express';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { marked } from 'marked';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MAX_BINARY_BYTES = 50 * 1024 * 1024; // 50 MB decoded cap

interface HostCapabilities {
  nodeConverters: boolean;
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
  'pptx',
  'ppt',
  'odp',
  'mp4',
  'webm',
  'mov',
  'avi',
  'mkv',
  'mp3',
  'wav',
  'm4a',
  'ogg',
  'flac',
  'png',
  'jpg',
  'jpeg',
  'webp',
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
  'mp4',
  'mp3',
  'wav',
  'webm',
]);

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

async function detectCapabilities(): Promise<{
  caps: HostCapabilities;
  bins: { libreoffice: string | null; pandoc: string | null; ffmpeg: string | null };
}> {
  const [libreoffice, pandoc, ffmpeg] = await Promise.all([
    checkCommand(['soffice', 'libreoffice'], ['--version']),
    checkCommand(['pandoc'], ['--version']),
    checkCommand(['ffmpeg'], ['-version']),
  ]);

  return {
    caps: {
      nodeConverters: true,
      libreoffice: Boolean(libreoffice),
      pandoc: Boolean(pandoc),
      ffmpeg: Boolean(ffmpeg),
      builtInFormats: [
        { from: ['md', 'markdown'], to: 'html' },
        { from: ['html', 'htm'], to: 'md' },
        { from: ['csv'], to: 'json' },
        { from: ['json'], to: 'csv' },
      ],
    },
    bins: { libreoffice, pandoc, ffmpeg },
  };
}

function sanitizeBasename(rawName: string): string {
  const base = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  return base.slice(0, 120) || 'arquivo.bin';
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
    .replace(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, text: string) => {
      const safeHref = /^(https?:|mailto:)/i.test(href.trim()) ? href.trim() : '#';
      return `[${text.trim()}](${safeHref})`;
    })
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

function csvToJsonText(csvText: string): string {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return '[]';
  const firstLine = lines[0];
  const delimiter =
    (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0)
      ? ';'
      : ',';
  const headers = parseCsvLine(firstLine, delimiter).map((h, idx) => h.trim() || `col_${idx + 1}`);
  const rows = lines.slice(1).map((line) => {
    const values = parseCsvLine(line, delimiter);
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h] = values[i] ?? '';
    });
    return obj;
  });
  return JSON.stringify(rows, null, 2);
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
    const s = val === null || val === undefined ? '' : typeof val === 'object' ? JSON.stringify(val) : String(val);
    return `"${s.replace(/"/g, '""')}"`;
  };
  const lines = [
    headers.map(escapeCell).join(';'),
    ...records.map((row) => headers.map((h) => escapeCell(row[h])).join(';')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '70mb' }));

  app.get('/api/capabilities', async (_req, res) => {
    try {
      const { caps } = await detectCapabilities();
      res.json(caps);
    } catch {
      res.status(500).json({ error: 'Falha ao consultar recursos do servidor.' });
    }
  });

  app.post('/api/convert', async (req, res) => {
    const body = req.body as {
      fileName?: unknown;
      contentBase64?: unknown;
      targetFormat?: unknown;
    } | undefined;

    if (
      !body ||
      typeof body.fileName !== 'string' ||
      typeof body.contentBase64 !== 'string' ||
      typeof body.targetFormat !== 'string'
    ) {
      res.status(400).json({ error: 'Parâmetros inválidos para conversão.' });
      return;
    }

    const safeFileName = sanitizeBasename(body.fileName);
    const sourceExt = path.extname(safeFileName).replace(/^\./, '').toLowerCase();
    const targetExt = body.targetFormat.trim().toLowerCase().replace(/^\./, '');

    if (!ALLOWED_SOURCE_EXTS.has(sourceExt) || !ALLOWED_TARGET_EXTS.has(targetExt)) {
      res.status(400).json({
        error: `Formato não suportado para conversão (${sourceExt || '?'} → ${targetExt || '?'}).`,
      });
      return;
    }

    let inputBuffer: Buffer;
    try {
      inputBuffer = Buffer.from(body.contentBase64, 'base64');
    } catch {
      res.status(400).json({ error: 'Conteúdo base64 inválido.' });
      return;
    }

    if (inputBuffer.length === 0 || inputBuffer.length > MAX_BINARY_BYTES) {
      res.status(413).json({ error: 'Arquivo vazio ou acima do limite de 50 MB para conversão.' });
      return;
    }

    const baseWithoutExt = safeFileName.slice(
      0,
      Math.max(1, safeFileName.length - (sourceExt ? sourceExt.length + 1 : 0))
    );
    const outputFileName = `${baseWithoutExt}.${targetExt}`;

    // Built-in pure Node converters (no external binaries required)
    if ((sourceExt === 'md' || sourceExt === 'markdown') && targetExt === 'html') {
      const rendered = await marked.parse(inputBuffer.toString('utf8'));
      const fullHtml = `<!doctype html>\n<html lang="pt-BR">\n<head>\n<meta charset="utf-8" />\n<title>${escapeHtml(baseWithoutExt)}</title>\n<style>body{font-family:system-ui,-apple-system,sans-serif;max-width:780px;margin:40px auto;padding:0 20px;line-height:1.6;color:#0f172a}pre,code{background:#f1f5f9;border-radius:4px;padding:2px 5px}pre{padding:14px;overflow:auto}</style>\n</head>\n<body>\n${rendered}\n</body>\n</html>\n`;
      res.json({
        fileName: outputFileName,
        mimeType: guessOutputMime('html'),
        contentBase64: Buffer.from(fullHtml, 'utf8').toString('base64'),
      });
      return;
    }

    if ((sourceExt === 'html' || sourceExt === 'htm') && targetExt === 'md') {
      const md = htmlToMarkdown(inputBuffer.toString('utf8'));
      res.json({
        fileName: outputFileName,
        mimeType: guessOutputMime('md'),
        contentBase64: Buffer.from(md, 'utf8').toString('base64'),
      });
      return;
    }

    if (sourceExt === 'csv' && targetExt === 'json') {
      const jsonOut = csvToJsonText(inputBuffer.toString('utf8'));
      res.json({
        fileName: outputFileName,
        mimeType: guessOutputMime('json'),
        contentBase64: Buffer.from(jsonOut, 'utf8').toString('base64'),
      });
      return;
    }

    if (sourceExt === 'json' && targetExt === 'csv') {
      try {
        const csvOut = jsonTextToCsv(inputBuffer.toString('utf8'));
        res.json({
          fileName: outputFileName,
          mimeType: guessOutputMime('csv'),
          contentBase64: Buffer.from(csvOut, 'utf8').toString('base64'),
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'JSON inválido para tabela CSV.',
        });
      }
      return;
    }

    // External CLI converters with strict temp-dir confinement and execFile (no shell)
    const { bins } = await detectCapabilities();
    const isMediaPair =
      ['mp4', 'webm', 'mov', 'avi', 'mkv', 'mp3', 'wav', 'm4a', 'ogg', 'flac'].includes(sourceExt) &&
      ['mp4', 'webm', 'mp3', 'wav'].includes(targetExt);
    const isOfficePair =
      ['docx', 'doc', 'odt', 'rtf', 'xlsx', 'xls', 'ods', 'pptx', 'ppt', 'odp', 'txt', 'html'].includes(sourceExt) &&
      ['pdf', 'docx', 'xlsx', 'html', 'txt'].includes(targetExt);

    if (!isMediaPair && !isOfficePair) {
      res.status(400).json({
        error: `Conversão de .${sourceExt} para .${targetExt} não está habilitada.`,
      });
      return;
    }

    if (isMediaPair && !bins.ffmpeg) {
      res.status(501).json({
        error: 'FFmpeg não está instalado no servidor para conversão de áudio/vídeo.',
        missingTool: 'ffmpeg',
      });
      return;
    }

    if (isOfficePair && !bins.libreoffice && !(bins.pandoc && ['docx', 'html', 'txt', 'md'].includes(targetExt))) {
      res.status(501).json({
        error: 'LibreOffice ou Pandoc não está instalado no servidor para conversão de documentos.',
        missingTool: 'libreoffice',
      });
      return;
    }

    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'localdrive-'));
    try {
      const inputPath = path.resolve(tempDir, safeFileName);
      if (!inputPath.startsWith(tempDir + path.sep)) {
        res.status(400).json({ error: 'Caminho de entrada inválido.' });
        return;
      }
      await fs.writeFile(inputPath, inputBuffer);

      const expectedOutPath = path.resolve(tempDir, outputFileName);
      if (!expectedOutPath.startsWith(tempDir + path.sep)) {
        res.status(400).json({ error: 'Caminho de saída inválido.' });
        return;
      }

      if (isMediaPair && bins.ffmpeg) {
        await execFileAsync(bins.ffmpeg, ['-y', '-i', inputPath, expectedOutPath], {
          cwd: tempDir,
          timeout: 30000,
        });
      } else if (bins.libreoffice) {
        await execFileAsync(
          bins.libreoffice,
          ['--headless', '--convert-to', targetExt, '--outdir', tempDir, inputPath],
          { cwd: tempDir, timeout: 30000 }
        );
      } else if (bins.pandoc) {
        await execFileAsync(bins.pandoc, [inputPath, '-o', expectedOutPath], {
          cwd: tempDir,
          timeout: 30000,
        });
      }

      const outBuf = await fs.readFile(expectedOutPath);
      res.json({
        fileName: outputFileName,
        mimeType: guessOutputMime(targetExt),
        contentBase64: outBuf.toString('base64'),
      });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? `Falha ao converter arquivo no servidor: ${err.message}`
            : 'Erro interno na conversão do arquivo.',
      });
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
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
