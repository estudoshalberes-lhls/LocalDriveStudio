import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileSearch,
  Globe,
  Loader2,
  RefreshCw,
  Server,
  Terminal,
  XCircle,
} from 'lucide-react';
import { extractClientYouTubeVideoId } from './YouTubeConnectivityDiagnostic';
import {
  getMediaApiBaseUrl,
  type YouTubeMetadataStrategy,
  type YouTubeVideoInfo,
} from '../services/serverApi';

export interface PageTitleProbeItem {
  id: 'cors-proxy-html' | 'oembed-lightweight' | 'noembed-lightweight';
  label: string;
  method: string;
  status: 'ok' | 'generic_or_unavailable' | 'error';
  httpStatus: number | null;
  latencyMs: number;
  pageTitle?: string;
  author?: string;
  detail: string;
}

export interface YouTubePageTitleDiagnosticResult {
  testedAt: string;
  videoId: string;
  canonicalUrl: string;
  resolvedPageTitle: string | null;
  resolvedVia: string | null;
  endpointSpecificIssue: boolean;
  verdictLevel: 'ok' | 'endpoint_specific' | 'unavailable' | 'inconclusive';
  verdictTitle: string;
  verdictSummary: string;
  probes: PageTitleProbeItem[];
}

const GENERIC_YOUTUBE_TITLES = new Set([
  'youtube',
  'before you continue to youtube',
  'antes de continuar para o youtube',
  'sign in',
  'fazer login',
  'video unavailable',
  'vídeo indisponível',
  '404 not found',
  'error',
]);

function normalizeExtractedTitle(raw: string | null | undefined): {
  cleaned: string | null;
  isGeneric: boolean;
} {
  if (!raw) return { cleaned: null, isGeneric: true };
  const stripped = raw
    .replace(/\s*-\s*YouTube\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped) return { cleaned: null, isGeneric: true };
  const lower = stripped.toLowerCase();
  if (
    GENERIC_YOUTUBE_TITLES.has(lower) ||
    lower.startsWith('before you continue') ||
    lower.startsWith('antes de continuar')
  ) {
    return { cleaned: stripped, isGeneric: true };
  }
  return { cleaned: stripped, isGeneric: false };
}

function decodeBasicHtmlEntities(raw: string): string {
  try {
    const parser = new DOMParser();
    const safeFragment = `<title>${raw.replace(/<\/title>/gi, '')}</title>`;
    const doc = parser.parseFromString(safeFragment, 'text/html');
    return doc.querySelector('title')?.textContent?.trim() || raw;
  } catch {
    return raw;
  }
}

/**
 * Safely parses an HTML fragment in-memory using DOMParser (no script execution,
 * no DOM injection) and reads the plain text of the <title> element.
 */
function safelyExtractHtmlTitle(htmlSnippet: string): string | null {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(htmlSnippet, 'text/html');
    const titleText = doc.querySelector('title')?.textContent?.trim();
    if (titleText) return titleText;
    const ogTitle = doc
      .querySelector('meta[property="og:title"], meta[name="title"]')
      ?.getAttribute('content')
      ?.trim();
    return ogTitle || null;
  } catch {
    return null;
  }
}

async function fetchResponseWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const ac = new AbortController();
  const timer = window.setTimeout(() => ac.abort(), timeoutMs);
  const onAbort = () => ac.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      window.clearTimeout(timer);
      ac.abort();
    } else {
      externalSignal.addEventListener('abort', onAbort, { once: true });
    }
  }
  try {
    return await fetch(url, { ...init, signal: ac.signal });
  } finally {
    window.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onAbort);
  }
}

/**
 * Reads an HTTP HTML response incrementally up to maxBytes and stops early as soon
 * as </title> is received so YouTube's large watch HTML resolves in ~1-2s.
 */
async function readHtmlUntilTitle(
  res: Response,
  maxBytes = 260_000
): Promise<string> {
  if (!res.body || typeof res.body.getReader !== 'function') {
    const full = await res.text();
    return full.slice(0, maxBytes);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let collected = '';
  let bytesRead = 0;

  try {
    while (bytesRead < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        bytesRead += value.byteLength;
        collected += decoder.decode(value, { stream: true });
        if (/<\/title>/i.test(collected)) {
          await reader.cancel().catch(() => {});
          break;
        }
      }
    }
    collected += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  return collected;
}

async function probeWatchPageTitleViaCorsProxy(
  canonicalUrl: string,
  signal?: AbortSignal
): Promise<PageTitleProbeItem> {
  const startedAt = performance.now();
  const failures: string[] = [];

  // 1. Try local same-origin backend watch-page title fetcher first (avoids unreliable third-party CORS proxies)
  try {
    const apiBase = getMediaApiBaseUrl();
    const localStart = performance.now();
    const localRes = await fetchResponseWithTimeout(
      `${apiBase}/api/media/youtube-watch-title`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: canonicalUrl }),
        cache: 'no-store',
      },
      8000,
      signal
    );
    const localLatency = Math.round(performance.now() - localStart);
    if (localRes.ok) {
      const payload = (await localRes.json().catch(() => null)) as {
        ok?: boolean;
        httpStatus?: number | null;
        title?: string | null;
        botShell?: boolean;
      } | null;
      if (payload && typeof payload.title === 'string' && payload.title.trim()) {
        const decoded = decodeBasicHtmlEntities(payload.title);
        const { cleaned, isGeneric } = normalizeExtractedTitle(decoded);
        if (cleaned && !isGeneric) {
          return {
            id: 'cors-proxy-html',
            label: 'Página Watch (<title> HTML Direto)',
            method: 'Backend Local (/api/media/youtube-watch-title)',
            status: 'ok',
            httpStatus: payload.httpStatus ?? 200,
            latencyMs: localLatency,
            pageTitle: cleaned,
            detail: `Título extraído diretamente do HTML da página Watch via servidor local em ${localLatency} ms.`,
          };
        }
      }
      if (payload?.botShell || payload?.httpStatus === 200) {
        return {
          id: 'cors-proxy-html',
          label: 'Página Watch (<title> HTML Direto)',
          method: 'Backend Local (/api/media/youtube-watch-title)',
          status: 'error',
          httpStatus: payload.httpStatus ?? 200,
          latencyMs: localLatency,
          detail:
            'Página Watch respondeu HTTP 200 em modo anti-bot/SPA no servidor (título omitido no HTML inicial — utilize oEmbed / Noembed / mirror automático).',
        };
      }
      failures.push(`Servidor Local: HTTP ${payload?.httpStatus ?? localRes.status}`);
    } else {
      failures.push(`Servidor Local: HTTP ${localRes.status}`);
    }
  } catch (err) {
    if (signal?.aborted) throw err;
    failures.push('Servidor Local: indisponível');
  }

  // 2. Fallback to third-party CORS proxies only if local backend was unreachable
  const proxies: Array<{ name: string; buildUrl: (target: string) => string }> = [
    {
      name: 'AllOrigins CORS Proxy',
      buildUrl: (t) => `https://api.allorigins.win/raw?url=${encodeURIComponent(t)}`,
    },
    {
      name: 'CodeTabs CORS Proxy',
      buildUrl: (t) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(t)}`,
    },
    {
      name: 'CorsProxy.io',
      buildUrl: (t) => `https://corsproxy.io/?url=${encodeURIComponent(t)}`,
    },
  ];

  for (const proxy of proxies) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const proxyStart = performance.now();
    try {
      const res = await fetchResponseWithTimeout(
        proxy.buildUrl(canonicalUrl),
        {
          method: 'GET',
          mode: 'cors',
          cache: 'no-store',
          credentials: 'omit',
        },
        7500,
        signal
      );
      const latencyMs = Math.round(performance.now() - proxyStart);
      if (!res.ok) {
        failures.push(`${proxy.name}: HTTP ${res.status}`);
        continue;
      }

      const htmlSnippet = await readHtmlUntilTitle(res);
      const rawTitle = safelyExtractHtmlTitle(htmlSnippet);
      const { cleaned, isGeneric } = normalizeExtractedTitle(rawTitle);

      if (cleaned && !isGeneric) {
        return {
          id: 'cors-proxy-html',
          label: 'Página Watch (<title> via CORS Proxy)',
          method: proxy.name,
          status: 'ok',
          httpStatus: res.status,
          latencyMs,
          pageTitle: cleaned,
          detail: `Título extraído diretamente do HTML da página via ${proxy.name} em ${latencyMs} ms.`,
        };
      }

      return {
        id: 'cors-proxy-html',
        label: 'Página Watch (<title> via CORS Proxy)',
        method: proxy.name,
        status: 'generic_or_unavailable',
        httpStatus: res.status,
        latencyMs,
        pageTitle: cleaned || '(sem tag <title>)',
        detail:
          'A página do YouTube respondeu sem título específico do vídeo (vídeo indisponível/privado ou tela de consentimento).',
      };
    } catch (err) {
      if (signal?.aborted) throw err;
      failures.push(`${proxy.name}: timeout/bloqueio`);
    }
  }

  return {
    id: 'cors-proxy-html',
    label: 'Página Watch (<title> HTML)',
    method: 'Servidor Local + CORS Proxies',
    status: 'error',
    httpStatus: null,
    latencyMs: Math.round(performance.now() - startedAt),
    detail: `Não foi possível ler o HTML da página (${failures.join(' | ')}).`,
  };
}

async function probeOEmbedLightweight(
  canonicalUrl: string,
  signal?: AbortSignal
): Promise<PageTitleProbeItem> {
  const startedAt = performance.now();
  try {
    const res = await fetchResponseWithTimeout(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`,
      {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        credentials: 'omit',
      },
      4500,
      signal
    );
    const latencyMs = Math.round(performance.now() - startedAt);
    if (res.ok) {
      const data = (await res.json().catch(() => ({}))) as {
        title?: string;
        author_name?: string;
      };
      const { cleaned, isGeneric } = normalizeExtractedTitle(data.title);
      if (cleaned && !isGeneric) {
        return {
          id: 'oembed-lightweight',
          label: 'Fetch Leve (YouTube oEmbed)',
          method: 'GET youtube.com/oembed',
          status: 'ok',
          httpStatus: res.status,
          latencyMs,
          pageTitle: cleaned,
          author: data.author_name,
          detail: `HTTP ${res.status} OK (${latencyMs} ms) — título confirmado diretamente pelo oEmbed oficial.`,
        };
      }
    }

    if (res.status === 404 || res.status === 400) {
      return {
        id: 'oembed-lightweight',
        label: 'Fetch Leve (YouTube oEmbed)',
        method: 'GET youtube.com/oembed',
        status: 'generic_or_unavailable',
        httpStatus: res.status,
        latencyMs,
        detail: `HTTP ${res.status} — oEmbed oficial indicou vídeo inexistente ou privado.`,
      };
    }

    return {
      id: 'oembed-lightweight',
      label: 'Fetch Leve (YouTube oEmbed)',
      method: 'GET youtube.com/oembed',
      status: 'error',
      httpStatus: res.status,
      latencyMs,
      detail: `HTTP ${res.status} retornado pelo endpoint oEmbed.`,
    };
  } catch (err) {
    if (signal?.aborted) throw err;
    return {
      id: 'oembed-lightweight',
      label: 'Fetch Leve (YouTube oEmbed)',
      method: 'GET youtube.com/oembed',
      status: 'error',
      httpStatus: null,
      latencyMs: Math.round(performance.now() - startedAt),
      detail: 'Falha de rede ou CORS ao acessar youtube.com/oembed diretamente.',
    };
  }
}

async function probeNoembedLightweight(
  canonicalUrl: string,
  signal?: AbortSignal
): Promise<PageTitleProbeItem> {
  const startedAt = performance.now();
  try {
    const res = await fetchResponseWithTimeout(
      `https://noembed.com/embed?url=${encodeURIComponent(canonicalUrl)}`,
      {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        credentials: 'omit',
      },
      4500,
      signal
    );
    const latencyMs = Math.round(performance.now() - startedAt);
    const data = (await res.json().catch(() => ({}))) as {
      title?: string;
      author_name?: string;
      error?: string;
    };
    if (res.ok && !data.error) {
      const { cleaned, isGeneric } = normalizeExtractedTitle(data.title);
      if (cleaned && !isGeneric) {
        return {
          id: 'noembed-lightweight',
          label: 'API Pública Externa (Noembed)',
          method: 'GET noembed.com/embed',
          status: 'ok',
          httpStatus: res.status,
          latencyMs,
          pageTitle: cleaned,
          author: data.author_name,
          detail: `HTTP ${res.status} OK (${latencyMs} ms) — título confirmado fora do domínio youtube.com.`,
        };
      }
    }

    return {
      id: 'noembed-lightweight',
      label: 'API Pública Externa (Noembed)',
      method: 'GET noembed.com/embed',
      status: data.error ? 'generic_or_unavailable' : 'error',
      httpStatus: res.status,
      latencyMs,
      detail: data.error
        ? `Noembed informou: ${data.error}`
        : `HTTP ${res.status} inesperado no Noembed.`,
    };
  } catch (err) {
    if (signal?.aborted) throw err;
    return {
      id: 'noembed-lightweight',
      label: 'API Pública Externa (Noembed)',
      method: 'GET noembed.com/embed',
      status: 'error',
      httpStatus: null,
      latencyMs: Math.round(performance.now() - startedAt),
      detail: 'Não foi possível consultar noembed.com a partir do navegador.',
    };
  }
}

export async function fetchYouTubePageTitleClient(
  rawUrl: string,
  options?: {
    hasBackendError?: boolean;
    backendMetadataSource?: string;
    signal?: AbortSignal;
  }
): Promise<YouTubePageTitleDiagnosticResult | null> {
  const videoId = extractClientYouTubeVideoId(rawUrl);
  if (!videoId) return null;

  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;

  const [oembedProbe, noembedProbe, corsHtmlProbe] = await Promise.all([
    probeOEmbedLightweight(canonicalUrl, options?.signal),
    probeNoembedLightweight(canonicalUrl, options?.signal),
    probeWatchPageTitleViaCorsProxy(canonicalUrl, options?.signal),
  ]);

  const probes: PageTitleProbeItem[] = [corsHtmlProbe, oembedProbe, noembedProbe];
  const winningProbe =
    (corsHtmlProbe.status === 'ok' ? corsHtmlProbe : null) ||
    (oembedProbe.status === 'ok' ? oembedProbe : null) ||
    (noembedProbe.status === 'ok' ? noembedProbe : null);

  const unavailableCount = probes.filter(
    (p) => p.status === 'generic_or_unavailable'
  ).length;

  let verdictLevel: YouTubePageTitleDiagnosticResult['verdictLevel'] = 'inconclusive';
  let verdictTitle = 'Diagnóstico inconclusivo';
  let verdictSummary =
    'Os testes leves no navegador não obtiveram resposta definitiva (possível bloqueio de rede local ou proxy CORS temporariamente lento).';
  let endpointSpecificIssue = false;

  if (winningProbe) {
    if (options?.hasBackendError) {
      verdictLevel = 'endpoint_specific';
      endpointSpecificIssue = true;
      verdictTitle = 'Falha específica do endpoint primário (ytdl-core / InnerTube)';
      verdictSummary = `O título da página ("${winningProbe.pageTitle}") foi recuperado com sucesso via ${winningProbe.method}, provando que o vídeo é válido e acessível. O bloqueio ocorre apenas no endpoint primário — utilize Invidious/Piped ou yt-dlp.`;
    } else if (
      options?.backendMetadataSource &&
      options.backendMetadataSource !== 'ytdl-core'
    ) {
      verdictLevel = 'endpoint_specific';
      endpointSpecificIssue = true;
      verdictTitle = `Endpoint primário contornado automaticamente via ${options.backendMetadataSource}`;
      verdictSummary = `O título da página ("${winningProbe.pageTitle}") coincide com os metadados alternativos obtidos fora do fluxo padrão do ytdl-core.`;
    } else {
      verdictLevel = 'ok';
      verdictTitle = 'Título da página confirmado — endpoints acessíveis';
      verdictSummary = `A página pública do YouTube retornou "${winningProbe.pageTitle}" via ${winningProbe.method}. Não há indício de bloqueio específico neste link.`;
    }
  } else if (unavailableCount >= 2 || oembedProbe.status === 'generic_or_unavailable') {
    verdictLevel = 'unavailable';
    verdictTitle = 'Vídeo indisponível em múltiplos endpoints (não é falha isolada)';
    verdictSummary =
      'Tanto a leitura da página quanto os endpoints leves indicaram que o vídeo não existe, foi removido ou está definido como privado.';
  }

  return {
    testedAt: new Date().toLocaleTimeString('pt-BR'),
    videoId,
    canonicalUrl,
    resolvedPageTitle: winningProbe?.pageTitle ?? null,
    resolvedVia: winningProbe?.method ?? null,
    endpointSpecificIssue,
    verdictLevel,
    verdictTitle,
    verdictSummary,
    probes,
  };
}

interface YouTubeDiagnosticProps {
  currentUrl: string;
  backendError: string | null;
  videoInfo: YouTubeVideoInfo | null;
  activeStrategy: YouTubeMetadataStrategy;
  onSelectAlternativeStrategy: (strategy: YouTubeMetadataStrategy) => void;
}

export function YouTubeDiagnostic({
  currentUrl,
  backendError,
  videoInfo,
  activeStrategy,
  onSelectAlternativeStrategy,
}: YouTubeDiagnosticProps) {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<YouTubePageTitleDiagnosticResult | null>(null);
  const [invalidUrlNotice, setInvalidUrlNotice] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const runPageTitleDiagnostic = useCallback(
    async (targetUrl: string) => {
      const videoId = extractClientYouTubeVideoId(targetUrl);
      if (!videoId) {
        setResult(null);
        setInvalidUrlNotice(
          'Cole um link válido do YouTube acima para inspecionar o <title> da página.'
        );
        return;
      }

      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;

      setInvalidUrlNotice(null);
      setRunning(true);
      try {
        const res = await fetchYouTubePageTitleClient(targetUrl, {
          hasBackendError: Boolean(backendError),
          backendMetadataSource: videoInfo?.metadataSource,
          signal: ac.signal,
        });
        if (!ac.signal.aborted) {
          setResult(res);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      } finally {
        if (!ac.signal.aborted) {
          setRunning(false);
        }
      }
    },
    [backendError, videoInfo?.metadataSource]
  );

  // Automatically trigger lightweight page-title diagnostic whenever the backend reports an error on a valid URL
  useEffect(() => {
    const vid = extractClientYouTubeVideoId(currentUrl);
    if (!vid) {
      setResult(null);
      setInvalidUrlNotice(null);
      return;
    }
    if (backendError) {
      void runPageTitleDiagnostic(currentUrl);
    }
  }, [backendError, currentUrl, runPageTitleDiagnostic]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const badgeTone =
    result?.verdictLevel === 'ok'
      ? 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
      : result?.verdictLevel === 'endpoint_specific'
        ? 'border-amber-200 dark:border-amber-900/70 bg-amber-50/80 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
        : result?.verdictLevel === 'unavailable'
          ? 'border-red-200 dark:border-red-900/70 bg-red-50/80 dark:bg-red-950/30 text-red-800 dark:text-red-200'
          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 text-slate-700 dark:text-slate-300';

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-100/70 dark:bg-slate-800/50">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 min-w-0">
          <FileSearch className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <span className="truncate">
            YouTube Diagnostic — Verificação de Título da Página (CORS Proxy / Fetch Leve)
          </span>
        </div>

        <button
          type="button"
          onClick={() => void runPageTitleDiagnostic(currentUrl)}
          disabled={running || !currentUrl.trim()}
          className="h-7 px-2.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-900 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 disabled:opacity-50 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1.5 shrink-0 transition-colors"
        >
          {running ? (
            <>
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>Buscando título...</span>
            </>
          ) : (
            <>
              <RefreshCw className="w-3 h-3" />
              <span>Verificar título</span>
            </>
          )}
        </button>
      </div>

      {(invalidUrlNotice || result || running) && (
        <div className="p-3.5 space-y-3 border-t border-slate-200 dark:border-slate-800 text-xs">
          {invalidUrlNotice && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {invalidUrlNotice}
            </p>
          )}

          {running && !result && (
            <div className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />
              <span>
                Consultando &lt;title&gt; da página via CORS proxy e endpoints leves (oEmbed / Noembed)...
              </span>
            </div>
          )}

          {result && (
            <>
              {/* Extracted Page Title Highlight + Endpoint-Specific Verdict */}
              <div className={`p-3 rounded-lg border space-y-2 ${badgeTone}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    {result.verdictLevel === 'ok' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    ) : result.verdictLevel === 'unavailable' ? (
                      <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-semibold leading-snug">
                        {result.verdictTitle}
                      </div>
                      <p className="text-[11px] opacity-90 leading-relaxed">
                        {result.verdictSummary}
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] font-mono opacity-75 shrink-0">
                    {result.testedAt}
                  </span>
                </div>

                {/* Fetched Page Title Box */}
                <div className="px-2.5 py-2 rounded-md bg-white/80 dark:bg-slate-950/60 border border-black/5 dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[10px] font-semibold uppercase tracking-wider opacity-70 block">
                      Título retornado pela página do YouTube
                    </span>
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 break-words">
                      {result.resolvedPageTitle || 'Nenhum título de vídeo identificado'}
                    </span>
                  </div>
                  {result.resolvedVia && (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                      via {result.resolvedVia}
                    </span>
                  )}
                </div>

                {/* Quick 1-click bypass actions if primary endpoint failed */}
                {result.endpointSpecificIssue && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onSelectAlternativeStrategy('invidious')}
                      className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border transition-colors ${
                        activeStrategy === 'invidious'
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-amber-100/70 dark:hover:bg-amber-900/40'
                      }`}
                    >
                      <Globe className="w-3 h-3" />
                      <span>Usar API Pública (Invidious / Piped)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectAlternativeStrategy('yt-dlp')}
                      className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border transition-colors ${
                        activeStrategy === 'yt-dlp'
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-amber-100/70 dark:hover:bg-amber-900/40'
                      }`}
                    >
                      <Terminal className="w-3 h-3" />
                      <span>Usar Comando Secundário (yt-dlp)</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Per-endpoint comparison rows */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {result.probes.map((probe) => (
                  <div
                    key={probe.id}
                    className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 truncate">
                        {probe.label}
                      </span>
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded shrink-0 ${
                          probe.status === 'ok'
                            ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                            : probe.status === 'generic_or_unavailable'
                              ? 'bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {probe.httpStatus ? `HTTP ${probe.httpStatus}` : probe.status}
                      </span>
                    </div>
                    {probe.pageTitle && (
                      <div className="text-[11px] font-medium text-slate-900 dark:text-slate-100 line-clamp-2">
                        “{probe.pageTitle}”
                      </div>
                    )}
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
                      {probe.detail}
                    </p>
                  </div>
                ))}
              </div>

              {/* Backend metadata source comparison footnote */}
              {videoInfo && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-100/80 dark:bg-slate-800/60 text-[11px] text-slate-600 dark:text-slate-300">
                  <span className="inline-flex items-center gap-1.5">
                    <Server className="w-3.5 h-3.5 text-slate-500" />
                    <span>
                      Backend ativo:{' '}
                      <strong className="text-slate-800 dark:text-slate-100">
                        {videoInfo.metadataProvider || videoInfo.metadataSource || 'ytdl-core'}
                      </strong>
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                    <ExternalLink className="w-3 h-3" />
                    ID: {result.videoId}
                  </span>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
