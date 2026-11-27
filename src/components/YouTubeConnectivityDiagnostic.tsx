import { useCallback, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Globe,
  Loader2,
  RefreshCw,
  Server,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import {
  fetchYouTubeVideoInfo,
  YouTubeApiError,
} from '../services/serverApi';

const REFERENCE_VIDEO_ID = 'dQw4w9WgXcQ';

export function extractClientYouTubeVideoId(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }
  try {
    const withProto = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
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
    if (!allowedHosts.has(host)) return null;

    if (host === 'youtu.be' || host === 'www.youtu.be') {
      const seg = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return /^[a-zA-Z0-9_-]{11}$/.test(seg) ? seg : null;
    }

    const vParam =
      parsed.searchParams.get('v') || parsed.searchParams.get('vi');
    if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) {
      return vParam;
    }

    const parts = parsed.pathname.split('/').filter(Boolean);
    if (
      parts.length >= 2 &&
      ['shorts', 'embed', 'live', 'v', 'e'].includes(parts[0])
    ) {
      return /^[a-zA-Z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
    }
    return null;
  } catch {
    return null;
  }
}

export type ClientOEmbedStatus =
  | 'ok'
  | 'embed_disabled'
  | 'not_found'
  | 'ip_banned_or_rate_limited'
  | 'cors_blocked'
  | 'network_blocked';

export interface ClientOEmbedProbeResult {
  videoId: string;
  endpointUrl: string;
  status: ClientOEmbedStatus;
  httpStatus: number | null;
  latencyMs: number;
  title?: string;
  author?: string;
  noCorsReachable?: boolean;
  detail: string;
}

export interface DiagnosticVerdict {
  category:
    | 'healthy'
    | 'cors_block'
    | 'client_ip_ban'
    | 'video_not_found'
    | 'embed_disabled'
    | 'backend_route_404'
    | 'server_ip_bot_block'
    | 'network_blocked';
  title: string;
  summary: string;
  shouldRouteToBackend: boolean;
}

export interface FullConnectivityReport {
  testedAt: string;
  targetVideoId: string;
  usedReferenceVideo: boolean;
  targetProbe: ClientOEmbedProbeResult;
  referenceProbe: ClientOEmbedProbeResult | null;
  backendHealthOk: boolean;
  backendInfoStatus: number | null;
  backendErrorCode?: string;
  backendDetail: string;
  verdict: DiagnosticVerdict;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const ac = new AbortController();
  const timer = window.setTimeout(() => ac.abort(), timeoutMs);
  const onExternalAbort = () => ac.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      window.clearTimeout(timer);
      ac.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  try {
    return await fetch(url, { ...init, signal: ac.signal });
  } finally {
    window.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Performs a direct client-side fetch to YouTube's oEmbed endpoint to determine
 * whether a failure is caused by a genuine 404, a browser CORS block, or an IP ban.
 */
export async function probeYouTubeOEmbedClient(
  videoId: string,
  signal?: AbortSignal,
  timeoutMs = 4500
): Promise<ClientOEmbedProbeResult> {
  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const endpointUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
    canonicalUrl
  )}&format=json`;
  const startedAt = performance.now();

  try {
    const res = await fetchWithTimeout(
      endpointUrl,
      {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        credentials: 'omit',
      },
      timeoutMs,
      signal
    );
    const latencyMs = Math.round(performance.now() - startedAt);

    if (res.ok) {
      const data = (await res.json().catch(() => ({}))) as {
        title?: string;
        author_name?: string;
      };
      return {
        videoId,
        endpointUrl,
        status: 'ok',
        httpStatus: res.status,
        latencyMs,
        title: data.title,
        author: data.author_name,
        detail: `HTTP ${res.status} OK — oEmbed respondeu normalmente ao navegador (${latencyMs} ms).`,
      };
    }

    if (res.status === 404 || res.status === 400) {
      return {
        videoId,
        endpointUrl,
        status: 'not_found',
        httpStatus: res.status,
        latencyMs,
        detail: `HTTP ${res.status} — YouTube oEmbed respondeu sem bloqueio de CORS/IP informando que o vídeo não existe, foi removido ou é privado.`,
      };
    }

    if (res.status === 401) {
      return {
        videoId,
        endpointUrl,
        status: 'embed_disabled',
        httpStatus: res.status,
        latencyMs,
        detail: `HTTP 401 — Incorporação (oEmbed) desativada pelo dono do canal; o vídeo existe e pode ser consultado via backend.`,
      };
    }

    if (res.status === 403 || res.status === 429) {
      return {
        videoId,
        endpointUrl,
        status: 'ip_banned_or_rate_limited',
        httpStatus: res.status,
        latencyMs,
        detail: `HTTP ${res.status} — O YouTube bloqueou ou limitou o IP deste navegador (banimento/rate-limit direto).`,
      };
    }

    return {
      videoId,
      endpointUrl,
      status: 'network_blocked',
      httpStatus: res.status,
      latencyMs,
      detail: `HTTP ${res.status} inesperado retornado pelo oEmbed do YouTube.`,
    };
  } catch (err) {
    if (signal?.aborted) throw err;

    // Distinguish a CORS restriction from a full network / firewall / IP block using a no-cors opaque probe.
    let noCorsReachable = false;
    try {
      const opaqueRes = await fetchWithTimeout(
        endpointUrl,
        {
          method: 'GET',
          mode: 'no-cors',
          cache: 'no-store',
          credentials: 'omit',
        },
        3500,
        signal
      );
      noCorsReachable = opaqueRes.type === 'opaque' || opaqueRes.ok;
    } catch {
      noCorsReachable = false;
    }

    const latencyMs = Math.round(performance.now() - startedAt);
    if (noCorsReachable) {
      return {
        videoId,
        endpointUrl,
        status: 'cors_blocked',
        httpStatus: null,
        latencyMs,
        noCorsReachable: true,
        detail:
          'A requisição CORS foi bloqueada pelo navegador, mas o modo no-cors alcançou o YouTube. Confirma bloqueio de CORS no cliente (roteamento via backend é obrigatório).',
      };
    }

    return {
      videoId,
      endpointUrl,
      status: 'network_blocked',
      httpStatus: null,
      latencyMs,
      noCorsReachable: false,
      detail:
        'O navegador não conseguiu alcançar youtube.com/oembed nem em modo no-cors (possível bloqueio de rede, extensão anti-rastreador, firewall ou banimento direto do IP).',
    };
  }
}

/**
 * Lightweight pre-flight check executed before routing a YouTube URL to the backend.
 * Confirms whether an oEmbed 404 is genuinely a missing video vs CORS / IP ban.
 */
export async function preflightYouTubeOEmbedBeforeBackend(
  rawUrl: string,
  signal?: AbortSignal
): Promise<{
  videoId: string | null;
  targetProbe: ClientOEmbedProbeResult | null;
  referenceProbe: ClientOEmbedProbeResult | null;
  shouldRouteToBackend: boolean;
  blockingMessage?: string;
  diagnosticNote?: string;
}> {
  const videoId = extractClientYouTubeVideoId(rawUrl);
  if (!videoId) {
    return {
      videoId: null,
      targetProbe: null,
      referenceProbe: null,
      shouldRouteToBackend: true,
    };
  }

  const targetProbe = await probeYouTubeOEmbedClient(videoId, signal, 3200);

  if (targetProbe.status === 'ok') {
    return {
      videoId,
      targetProbe,
      referenceProbe: null,
      shouldRouteToBackend: true,
      diagnosticNote: `oEmbed cliente OK (${targetProbe.latencyMs} ms) — sem bloqueio de CORS ou banimento de IP.`,
    };
  }

  if (targetProbe.status === 'not_found') {
    // Verify with a known public reference video to prove this 404 is NOT an IP ban or endpoint outage
    const referenceProbe =
      videoId !== REFERENCE_VIDEO_ID
        ? await probeYouTubeOEmbedClient(REFERENCE_VIDEO_ID, signal, 3000)
        : null;

    if (!referenceProbe || referenceProbe.status === 'ok') {
      return {
        videoId,
        targetProbe,
        referenceProbe,
        shouldRouteToBackend: false,
        blockingMessage: `Vídeo não encontrado ou privado no YouTube (HTTP ${targetProbe.httpStatus ?? 404}). O teste oEmbed no navegador confirmou conectividade normal com o YouTube (sem bloqueio de CORS ou banimento de IP).`,
      };
    }

    if (referenceProbe.status === 'ip_banned_or_rate_limited') {
      return {
        videoId,
        targetProbe,
        referenceProbe,
        shouldRouteToBackend: true,
        diagnosticNote:
          'Possível limitação de IP no cliente; tentando consulta via servidor backend.',
      };
    }
  }

  // On CORS block, embed_disabled (401), or client network block, always route to backend proxy
  return {
    videoId,
    targetProbe,
    referenceProbe: null,
    shouldRouteToBackend: true,
    diagnosticNote: targetProbe.detail,
  };
}

interface YouTubeConnectivityDiagnosticProps {
  currentUrl: string;
  cookie?: string;
  autoExpanded?: boolean;
}

export function YouTubeConnectivityDiagnostic({
  currentUrl,
  cookie,
  autoExpanded = false,
}: YouTubeConnectivityDiagnosticProps) {
  const [expanded, setExpanded] = useState(autoExpanded);
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<FullConnectivityReport | null>(null);

  const runFullDiagnostic = useCallback(async () => {
    setExpanded(true);
    setRunning(true);
    try {
      const parsedId = extractClientYouTubeVideoId(currentUrl);
      const targetVideoId = parsedId || REFERENCE_VIDEO_ID;
      const usedReferenceVideo = !parsedId;

      // 1. Client-side oEmbed probe for the active video (or reference video)
      const targetProbe = await probeYouTubeOEmbedClient(targetVideoId);

      // 2. If a user video failed or returned 404, also probe the public reference video to separate video-404 from IP ban
      let referenceProbe: ClientOEmbedProbeResult | null = null;
      if (!usedReferenceVideo && targetProbe.status !== 'ok') {
        referenceProbe = await probeYouTubeOEmbedClient(REFERENCE_VIDEO_ID);
      }

      // 3. Probe local backend health + /api/media/youtube-info
      let backendHealthOk = false;
      try {
        const healthRes = await fetch('/api/health', { cache: 'no-store' });
        backendHealthOk = healthRes.ok;
      } catch {
        backendHealthOk = false;
      }

      let backendInfoStatus: number | null = null;
      let backendErrorCode: string | undefined;
      let backendDetail = '';
      try {
        const info = await fetchYouTubeVideoInfo(
          `https://www.youtube.com/watch?v=${targetVideoId}`,
          undefined,
          cookie?.trim() || undefined
        );
        backendInfoStatus = 200;
        backendDetail = `HTTP 200 OK — Backend extraiu "${info.title}" (${info.durationSeconds || 0}s).`;
      } catch (err) {
        if (err instanceof YouTubeApiError) {
          backendInfoStatus = err.status;
          backendErrorCode = err.errorCode;
          backendDetail = `HTTP ${err.status} (${err.errorCode || 'ERRO'}) — ${err.message}`;
        } else {
          backendInfoStatus = 0;
          backendDetail =
            err instanceof Error
              ? err.message
              : 'Falha de rede ao consultar o backend.';
        }
      }

      // 4. Compute clear root-cause verdict
      let verdict: DiagnosticVerdict;
      if (targetProbe.status === 'cors_blocked') {
        verdict = {
          category: 'cors_block',
          title: 'Bloqueio de CORS detectado no navegador',
          summary:
            'O navegador bloqueou a leitura direta do oEmbed por política CORS, embora o YouTube esteja acessível em modo no-cors. O roteamento pelo backend é necessário e não se trata de vídeo 404.',
          shouldRouteToBackend: true,
        };
      } else if (
        targetProbe.status === 'ip_banned_or_rate_limited' ||
        referenceProbe?.status === 'ip_banned_or_rate_limited'
      ) {
        verdict = {
          category: 'client_ip_ban',
          title: 'Possível banimento ou rate-limit de IP no YouTube',
          summary:
            'O endpoint oEmbed retornou HTTP 403/429 diretamente ao cliente. Isso indica limitação ou banimento do IP pelo YouTube, e não um link inválido.',
          shouldRouteToBackend: true,
        };
      } else if (
        targetProbe.status === 'not_found' &&
        (!referenceProbe || referenceProbe.status === 'ok')
      ) {
        verdict = {
          category: 'video_not_found',
          title: 'Vídeo realmente inexistente ou privado (HTTP 404 real)',
          summary:
            'A conectividade com o oEmbed do YouTube está normal (sem bloqueio de CORS nem banimento de IP). O vídeo informado retornou 404 genuíno — verifique o link ou se foi removido.',
          shouldRouteToBackend: false,
        };
      } else if (targetProbe.status === 'network_blocked') {
        verdict = {
          category: 'network_blocked',
          title: 'Bloqueio de rede ou firewall no cliente',
          summary:
            'O navegador não conseguiu alcançar o YouTube nem em modo no-cors (verifique bloqueadores de anúncios, VPN ou firewall). O servidor backend pode assumir a requisição.',
          shouldRouteToBackend: true,
        };
      } else if (
        (targetProbe.status === 'ok' || targetProbe.status === 'embed_disabled') &&
        backendInfoStatus === 404 &&
        backendErrorCode === 'ROUTE_NOT_FOUND'
      ) {
        verdict = {
          category: 'backend_route_404',
          title: '404 na rota do servidor backend (não no YouTube)',
          summary:
            'O YouTube oEmbed respondeu normalmente no navegador, mas a rota /api/media/youtube-info retornou 404 sem JSON. Atualize a página (Ctrl+F5) para sincronizar com o servidor.',
          shouldRouteToBackend: false,
        };
      } else if (
        (targetProbe.status === 'ok' || targetProbe.status === 'embed_disabled') &&
        (backendErrorCode === 'BOT_CHECK' ||
          backendInfoStatus === 429 ||
          backendInfoStatus === 403)
      ) {
        verdict = {
          category: 'server_ip_bot_block',
          title: 'Bloqueio anti-bot no IP do servidor (oEmbed cliente OK)',
          summary:
            'O vídeo existe e o oEmbed funcionou no seu navegador, mas o IP do servidor recebeu desafio anti-bot do YouTube. Use o fallback automático de áudio ou cole um cookie de sessão nas opções avançadas.',
          shouldRouteToBackend: true,
        };
      } else if (targetProbe.status === 'embed_disabled') {
        verdict = {
          category: 'embed_disabled',
          title: 'oEmbed desativado pelo canal (HTTP 401)',
          summary:
            'O proprietário desabilitou incorporação externa, mas não há bloqueio de CORS nem banimento de IP. O roteamento via backend continua apto a extrair o vídeo.',
          shouldRouteToBackend: true,
        };
      } else {
        verdict = {
          category: 'healthy',
          title: 'Conectividade validada (sem CORS ou banimento de IP)',
          summary:
            'Tanto o endpoint oEmbed do YouTube no navegador quanto a API do backend responderam com sucesso (HTTP 200).',
          shouldRouteToBackend: true,
        };
      }

      setReport({
        testedAt: new Date().toLocaleTimeString('pt-BR'),
        targetVideoId,
        usedReferenceVideo,
        targetProbe,
        referenceProbe,
        backendHealthOk,
        backendInfoStatus,
        backendErrorCode,
        backendDetail,
        verdict,
      });
    } finally {
      setRunning(false);
    }
  }, [cookie, currentUrl]);

  const statusBadge = (status: ClientOEmbedStatus) => {
    switch (status) {
      case 'ok':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold">
            <CheckCircle2 className="w-3 h-3" />
            OK (200)
          </span>
        );
      case 'not_found':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 font-semibold">
            <XCircle className="w-3 h-3" />
            404 Real
          </span>
        );
      case 'cors_blocked':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-semibold">
            <ShieldAlert className="w-3 h-3" />
            Bloqueio CORS
          </span>
        );
      case 'ip_banned_or_rate_limited':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 font-semibold">
            <ShieldAlert className="w-3 h-3" />
            Ban / Rate-Limit IP
          </span>
        );
      case 'embed_disabled':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 font-semibold">
            <AlertTriangle className="w-3 h-3" />
            Embed 401
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold">
            <XCircle className="w-3 h-3" />
            Sem Rede
          </span>
        );
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30">
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          <Activity className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
          <span>
            Diagnóstico oEmbed (CORS vs Banimento de IP vs 404)
          </span>
        </button>

        <button
          type="button"
          onClick={() => void runFullDiagnostic()}
          disabled={running}
          className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors"
        >
          {running ? (
            <>
              <Loader2 className="w-3 h-3 animate-spin text-red-600" />
              <span>Testando...</span>
            </>
          ) : (
            <>
              <RefreshCw className="w-3 h-3 text-red-600 dark:text-red-400" />
              <span>Testar conectividade</span>
            </>
          )}
        </button>
      </div>

      {expanded && (
        <div className="px-3 pb-3 pt-1 border-t border-slate-200/80 dark:border-slate-800 space-y-2.5 text-[11px]">
          {!report && !running && (
            <p className="text-slate-500 dark:text-slate-400">
              Executa um teste direto no navegador contra{' '}
              <code className="font-mono text-slate-700 dark:text-slate-300">
                youtube.com/oembed
              </code>{' '}
              (modo CORS e no-cors) e compara com o backend para identificar se
              um HTTP 404 vem de CORS, banimento de IP ou vídeo inexistente.
            </p>
          )}

          {report && (
            <div className="space-y-2">
              {/* Verdict Banner */}
              <div
                className={`p-2.5 rounded-lg border ${
                  report.verdict.category === 'healthy'
                    ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
                    : report.verdict.category === 'cors_block' ||
                        report.verdict.category === 'embed_disabled' ||
                        report.verdict.category === 'server_ip_bot_block'
                      ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                      : 'border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 text-red-800 dark:text-red-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-semibold">
                  <span>{report.verdict.title}</span>
                  <span className="font-mono text-[10px] opacity-75">
                    {report.testedAt}
                  </span>
                </div>
                <p className="mt-1 leading-relaxed opacity-90">
                  {report.verdict.summary}
                </p>
              </div>

              {/* Client oEmbed Probe Row */}
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/70 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                    <Globe className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>
                      Cliente → YouTube oEmbed (
                      {report.usedReferenceVideo
                        ? `referência: ${report.targetVideoId}`
                        : `vídeo: ${report.targetVideoId}`}
                      )
                    </span>
                  </span>
                  {statusBadge(report.targetProbe.status)}
                </div>
                <p className="text-slate-600 dark:text-slate-400">
                  {report.targetProbe.detail}
                </p>
                {report.targetProbe.title && (
                  <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate">
                    Título oEmbed: {report.targetProbe.title}
                  </p>
                )}
              </div>

              {/* Reference Video Cross-check Row (when target failed) */}
              {report.referenceProbe && (
                <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/70 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                      <Globe className="w-3.5 h-3.5 text-slate-500" />
                      <span>
                        Prova de controle oEmbed (vídeo público{' '}
                        {REFERENCE_VIDEO_ID})
                      </span>
                    </span>
                    {statusBadge(report.referenceProbe.status)}
                  </div>
                  <p className="text-slate-600 dark:text-slate-400">
                    {report.referenceProbe.detail}
                  </p>
                </div>
              )}

              {/* Backend Comparison Row */}
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/70 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                    <Server className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                    <span>Backend → /api/media/youtube-info</span>
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold ${
                      report.backendInfoStatus === 200
                        ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                        : 'bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                    }`}
                  >
                    {report.backendInfoStatus === 200
                      ? 'OK (200)'
                      : `HTTP ${report.backendInfoStatus ?? 'ERR'}`}
                  </span>
                </div>
                <p className="text-slate-600 dark:text-slate-400">
                  {report.backendDetail}
                </p>
                <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                  Saúde /api/health:{' '}
                  {report.backendHealthOk ? 'online' : 'indisponível'} · Ação
                  recomendada:{' '}
                  {report.verdict.shouldRouteToBackend
                    ? 'rotear para o backend'
                    : 'corrigir link/rota antes de enviar ao backend'}
                </p>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
