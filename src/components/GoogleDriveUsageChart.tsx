import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Cloud,
  FileText,
  HardDrive,
  RefreshCw,
} from 'lucide-react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import {
  DriveAuthError,
  fetchDriveAbout,
  listDriveFilesForAudit,
  type DriveAbout,
  type DriveFile,
} from '../services/googleDriveApi';
import { useGoogleDriveSession } from '../services/googleDriveSession';
import { formatBytes, formatDate } from '../utils/fileHelpers';

interface GoogleDriveUsageChartProps {
  onOpenGoogleDrive?: () => void;
}

type DriveChartMode = 'quota' | 'categories';

interface DriveChartSlice {
  id: string;
  label: string;
  bytes: number;
  count?: number;
  color: string;
  detail?: string;
}

interface CachedDriveUsage {
  about: DriveAbout;
  files: DriveFile[];
  fetchedAt: number;
  userKey: string;
}

const CACHE_TTL_MS = 2 * 60_000;
let cachedDriveUsage: CachedDriveUsage | null = null;

type DriveCategoryKey =
  | 'video'
  | 'image'
  | 'pdf'
  | 'document'
  | 'spreadsheet'
  | 'audio'
  | 'other';

const DRIVE_CATEGORY_META: Array<{
  key: DriveCategoryKey;
  label: string;
  color: string;
}> = [
  { key: 'video', label: 'Vídeos', color: '#d97706' },
  { key: 'image', label: 'Imagens e fotos', color: '#0891b2' },
  { key: 'pdf', label: 'PDFs', color: '#d0392b' },
  { key: 'document', label: 'Documentos', color: '#2a5bd7' },
  { key: 'spreadsheet', label: 'Planilhas', color: '#1f8a4f' },
  { key: 'audio', label: 'Áudios e músicas', color: '#7c3aed' },
  { key: 'other', label: 'Outros arquivos', color: '#6b7a80' },
];

function classifyDriveFileCategory(file: DriveFile): DriveCategoryKey {
  const mime = (file.mimeType || '').toLowerCase();
  const ext = (
    file.fileExtension ||
    (file.name.includes('.') ? file.name.split('.').pop() : '') ||
    ''
  ).toLowerCase();

  if (
    mime.startsWith('video/') ||
    ['mp4', 'mkv', 'mov', 'avi', 'webm', 'm4v', 'wmv', 'flv'].includes(ext)
  ) {
    return 'video';
  }
  if (
    mime.startsWith('image/') ||
    ['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif', 'avif', 'bmp', 'svg', 'raw', 'cr2', 'nef'].includes(ext)
  ) {
    return 'image';
  }
  if (mime === 'application/pdf' || ext === 'pdf') {
    return 'pdf';
  }
  if (
    mime === 'application/vnd.google-apps.spreadsheet' ||
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    ['xlsx', 'xls', 'ods', 'csv', 'tsv'].includes(ext)
  ) {
    return 'spreadsheet';
  }
  if (
    mime === 'application/vnd.google-apps.document' ||
    mime === 'application/vnd.google-apps.presentation' ||
    mime.includes('wordprocessing') ||
    mime.includes('msword') ||
    mime.includes('presentation') ||
    ['doc', 'docx', 'odt', 'rtf', 'ppt', 'pptx', 'txt', 'md'].includes(ext)
  ) {
    return 'document';
  }
  if (
    mime.startsWith('audio/') ||
    ['mp3', 'wav', 'flac', 'm4a', 'ogg', 'aac', 'wma', 'opus'].includes(ext)
  ) {
    return 'audio';
  }
  return 'other';
}

function DriveDonutTooltip({
  active,
  payload,
  totalBytes,
}: {
  active?: boolean;
  payload?: Array<{ payload: DriveChartSlice }>;
  totalBytes: number;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0].payload;
  const pct =
    totalBytes > 0 ? Math.round((item.bytes / totalBytes) * 1000) / 10 : 0;

  return (
    <div className="rounded-xl border ld-glass-popover px-3 py-2 text-xs">
      <div className="font-semibold text-slate-900 dark:text-slate-100">
        {item.label}
      </div>
      <div className="text-slate-600 dark:text-slate-300 tabular-nums mt-0.5">
        {formatBytes(item.bytes)} · {pct}%
        {typeof item.count === 'number'
          ? ` · ${item.count} ${item.count === 1 ? 'arquivo' : 'arquivos'}`
          : ''}
      </div>
    </div>
  );
}

export const GoogleDriveUsageChart = memo(function GoogleDriveUsageChart({
  onOpenGoogleDrive,
}: GoogleDriveUsageChartProps) {
  const gdrive = useGoogleDriveSession();
  const [mode, setMode] = useState<DriveChartMode>('quota');
  const [about, setAbout] = useState<DriveAbout | null>(() =>
    cachedDriveUsage && gdrive.user?.email === cachedDriveUsage.userKey
      ? cachedDriveUsage.about
      : null
  );
  const [driveFiles, setDriveFiles] = useState<DriveFile[]>(() =>
    cachedDriveUsage && gdrive.user?.email === cachedDriveUsage.userKey
      ? cachedDriveUsage.files
      : []
  );
  const [loadingAbout, setLoadingAbout] = useState(false);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const loadDriveUsage = useCallback(
    async (forceRefresh = false) => {
      const token = gdrive.accessToken;
      if (!token) return;

      const userKey = gdrive.user?.email || token.slice(0, 16);
      if (
        !forceRefresh &&
        cachedDriveUsage &&
        cachedDriveUsage.userKey === userKey &&
        Date.now() - cachedDriveUsage.fetchedAt < CACHE_TTL_MS
      ) {
        setAbout(cachedDriveUsage.about);
        setDriveFiles(cachedDriveUsage.files);
        setErrorMsg(null);
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoadingAbout(true);
      setLoadingFiles(true);
      setErrorMsg(null);

      try {
        const aboutInfo = await fetchDriveAbout(token);
        if (controller.signal.aborted) return;
        setAbout(aboutInfo);
        setLoadingAbout(false);

        const files = await listDriveFilesForAudit(token, {
          maxFiles: 300,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setDriveFiles(files);
        cachedDriveUsage = {
          about: aboutInfo,
          files,
          fetchedAt: Date.now(),
          userKey,
        };
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof DriveAuthError) {
          gdrive.handleAuthExpired(err.message);
          setErrorMsg('Sessão do Google Drive expirada.');
        } else {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Não foi possível carregar o uso do Google Drive.'
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingAbout(false);
          setLoadingFiles(false);
        }
      }
    },
    [gdrive]
  );

  useEffect(() => {
    if (!gdrive.accessToken) {
      setAbout(null);
      setDriveFiles([]);
      setErrorMsg(null);
      return;
    }
    void loadDriveUsage(gdrive.driveRefreshTick > 0);
    return () => {
      abortRef.current?.abort();
    };
  }, [gdrive.accessToken, gdrive.driveRefreshTick, loadDriveUsage]);

  const quotaMetrics = useMemo(() => {
    if (!about) return null;
    const { limit, usage, usageInDrive, usageInDriveTrash } = about.storageQuota;
    const hasLimit = limit > 0;
    const safeUsage = Math.max(0, usage);
    const activeDrive = Math.max(0, usageInDrive);
    const trash = Math.max(0, usageInDriveTrash);
    const otherServices = Math.max(0, safeUsage - activeDrive - trash);
    const freeBytes = hasLimit ? Math.max(0, limit - safeUsage) : 0;
    const usedPct = hasLimit
      ? Math.min(100, Math.round((safeUsage / limit) * 1000) / 10)
      : 0;
    const totalForChart = hasLimit ? Math.max(limit, safeUsage) : Math.max(1, safeUsage);

    const slices: DriveChartSlice[] = [];
    if (activeDrive > 0) {
      slices.push({
        id: 'drive',
        label: 'Arquivos no Google Drive',
        bytes: activeDrive,
        color: '#2563eb',
      });
    }
    if (otherServices > 0) {
      slices.push({
        id: 'other-google',
        label: 'Gmail, Fotos e outros serviços',
        bytes: otherServices,
        color: '#7c3aed',
      });
    }
    if (trash > 0) {
      slices.push({
        id: 'trash',
        label: 'Lixeira do Drive',
        bytes: trash,
        color: '#d97706',
      });
    }
    if (hasLimit && freeBytes > 0) {
      slices.push({
        id: 'free',
        label: 'Espaço disponível',
        bytes: freeBytes,
        color: '#cbd5e1',
      });
    }

    const statusLevel: 'normal' | 'warning' | 'critical' = !hasLimit
      ? 'normal'
      : usedPct >= 92
        ? 'critical'
        : usedPct >= 80
          ? 'warning'
          : 'normal';

    return {
      limit,
      hasLimit,
      usage: safeUsage,
      activeDrive,
      trash,
      otherServices,
      freeBytes,
      usedPct,
      totalForChart,
      slices,
      statusLevel,
    };
  }, [about]);

  const categoryMetrics = useMemo(() => {
    const totals = new Map<DriveCategoryKey, { bytes: number; count: number }>();
    let analyzedBytes = 0;
    let analyzedFiles = 0;
    const sizedFiles: Array<{ file: DriveFile; bytes: number }> = [];

    for (const file of driveFiles) {
      const bytes = Number(file.size ?? 0);
      const safeBytes = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
      analyzedFiles += 1;
      analyzedBytes += safeBytes;
      if (safeBytes > 0) {
        sizedFiles.push({ file, bytes: safeBytes });
      }
      const cat = classifyDriveFileCategory(file);
      const prev = totals.get(cat) ?? { bytes: 0, count: 0 };
      prev.bytes += safeBytes;
      prev.count += 1;
      totals.set(cat, prev);
    }

    const slices: DriveChartSlice[] = DRIVE_CATEGORY_META.map((meta) => {
      const stat = totals.get(meta.key) ?? { bytes: 0, count: 0 };
      return {
        id: meta.key,
        label: meta.label,
        bytes: stat.bytes,
        count: stat.count,
        color: meta.color,
      };
    })
      .filter((s) => s.bytes > 0 || (s.count ?? 0) > 0)
      .sort((a, b) => b.bytes - a.bytes);

    const heaviestFiles = sizedFiles
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 4);

    return {
      analyzedBytes,
      analyzedFiles,
      slices,
      heaviestFiles,
    };
  }, [driveFiles]);

  // Disconnected state
  if (!gdrive.accessToken) {
    return (
      <section
        aria-label="Uso do Google Drive"
        className="rounded-xl border border-slate-200/75 dark:border-white/[0.08] bg-white/70 dark:bg-white/[0.03] backdrop-blur-sm p-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-blue-600/10 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Cloud className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Uso do Google Drive
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xl leading-relaxed">
                Conecte sua conta Google para acompanhar o gráfico de cota ocupada (Drive, Lixeira, Gmail/Fotos e espaço livre), a distribuição por tipo de arquivo e os maiores itens na nuvem.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={gdrive.authBusy}
              onClick={() => void gdrive.signIn()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg ld-btn-primary whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <Cloud className="w-3.5 h-3.5 shrink-0" />
              <span>
                {gdrive.authBusy ? 'Conectando...' : 'Conectar Google Drive'}
              </span>
            </button>
          </div>
        </div>
      </section>
    );
  }

  const activeSlices =
    mode === 'quota' ? (quotaMetrics?.slices ?? []) : categoryMetrics.slices;
  const activeTotalBytes =
    mode === 'quota'
      ? (quotaMetrics?.totalForChart ?? 0)
      : Math.max(1, categoryMetrics.analyzedBytes);

  return (
    <section
      aria-label="Uso do Google Drive"
      className="rounded-xl border border-slate-200/75 dark:border-white/[0.08] bg-white/70 dark:bg-white/[0.03] backdrop-blur-sm p-5"
    >
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-slate-200/60 dark:border-white/[0.06]">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Uso do Google Drive
            </h2>
            {quotaMetrics?.statusLevel === 'critical' && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-red-600 dark:text-red-400">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Espaço crítico</span>
              </span>
            )}
            {quotaMetrics?.statusLevel === 'warning' && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Quase cheio</span>
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
            {about?.user.displayName || gdrive.user?.displayName || 'Conta Google'}
            {(about?.user.emailAddress || gdrive.user?.email) && (
              <>
                <span aria-hidden="true"> · </span>
                <span>{about?.user.emailAddress || gdrive.user?.email}</span>
              </>
            )}
            {quotaMetrics && (
              <>
                <span aria-hidden="true"> · </span>
                <span className="tabular-nums">
                  {formatBytes(quotaMetrics.usage)}
                  {quotaMetrics.hasLimit
                    ? ` de ${formatBytes(quotaMetrics.limit)}`
                    : ' usados'}
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {/* Interactive segmented mode toggle */}
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80">
            <button
              type="button"
              onClick={() => setMode('quota')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === 'quota'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Cota da conta
            </button>
            <button
              type="button"
              onClick={() => setMode('categories')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === 'categories'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Por tipo de arquivo
            </button>
          </div>

          <button
            type="button"
            onClick={() => void loadDriveUsage(true)}
            disabled={loadingAbout || loadingFiles}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200/80 dark:border-white/[0.09] bg-white/75 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/[0.1] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            title="Atualizar uso do Google Drive"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${
                loadingAbout || loadingFiles ? 'animate-spin' : ''
              }`}
            />
            <span>Atualizar</span>
          </button>

          {onOpenGoogleDrive && (
            <button
              type="button"
              onClick={onOpenGoogleDrive}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors whitespace-nowrap shrink-0"
            >
              <span>Abrir Drive</span>
              <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
            </button>
          )}
        </div>
      </div>

      {/* Error State */}
      {errorMsg && !about ? (
        <div className="py-10 text-center">
          <p className="text-sm text-slate-700 dark:text-slate-300">
            {errorMsg}
          </p>
          <button
            type="button"
            onClick={() => void loadDriveUsage(true)}
            className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg ld-btn-primary whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Tentar novamente</span>
          </button>
        </div>
      ) : loadingAbout && !about ? (
        /* Loading skeleton matching populated geometry */
        <div className="mt-5 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-5 flex flex-col items-center justify-center py-6">
            <div className="w-36 h-36 rounded-full border-[14px] border-slate-200 dark:border-slate-800 animate-pulse" />
            <div className="mt-4 h-2.5 w-full max-w-xs rounded-full bg-slate-200 dark:bg-slate-800 animate-pulse" />
          </div>
          <div className="lg:col-span-7 space-y-3">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-9 rounded-lg bg-slate-100 dark:bg-slate-800/60 animate-pulse"
              />
            ))}
          </div>
        </div>
      ) : (
        /* Populated Chart + Breakdown */
        <div className="mt-5 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Donut Chart + Stacked Capacity Bar */}
          <div className="lg:col-span-5 flex flex-col">
            {mode === 'categories' && loadingFiles && categoryMetrics.slices.length === 0 ? (
              <div className="h-48 flex flex-col items-center justify-center gap-2">
                <div className="w-28 h-28 rounded-full border-8 border-slate-200 dark:border-slate-800 animate-pulse" />
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Analisando tipos de arquivo no Drive...
                </span>
              </div>
            ) : activeSlices.length === 0 ? (
              <div className="h-48 flex flex-col items-center justify-center text-center">
                <HardDrive className="w-7 h-7 text-slate-300 dark:text-slate-700 mb-2" />
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Nenhum arquivo contabilizado no Google Drive.
                </p>
              </div>
            ) : (
              <div className="relative h-48 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={activeSlices}
                      dataKey="bytes"
                      nameKey="label"
                      cx="50%"
                      cy="50%"
                      innerRadius={56}
                      outerRadius={82}
                      paddingAngle={activeSlices.length > 1 ? 2 : 0}
                      stroke="none"
                      isAnimationActive={false}
                    >
                      {activeSlices.map((slice) => (
                        <Cell key={slice.id} fill={slice.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      content={<DriveDonutTooltip totalBytes={activeTotalBytes} />}
                    />
                  </PieChart>
                </ResponsiveContainer>

                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-4">
                  {mode === 'quota' && quotaMetrics ? (
                    <>
                      <span
                        className={`text-lg font-semibold tracking-tight tabular-nums ${
                          quotaMetrics.statusLevel === 'critical'
                            ? 'text-red-600 dark:text-red-400'
                            : quotaMetrics.statusLevel === 'warning'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {quotaMetrics.hasLimit
                          ? `${quotaMetrics.usedPct}%`
                          : formatBytes(quotaMetrics.usage)}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                        {quotaMetrics.hasLimit
                          ? `${formatBytes(quotaMetrics.usage)} / ${formatBytes(
                              quotaMetrics.limit
                            )}`
                          : 'Armazenamento ilimitado'}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                        {formatBytes(categoryMetrics.analyzedBytes)}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                        {categoryMetrics.analyzedFiles}{' '}
                        {categoryMetrics.analyzedFiles === 1
                          ? 'arquivo'
                          : 'arquivos'}
                      </span>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Stacked total quota bar (always visible when quota is loaded) */}
            {quotaMetrics && quotaMetrics.hasLimit && (
              <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                  <span>Capacidade ocupada</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {formatBytes(quotaMetrics.freeBytes)} livres
                  </span>
                </div>
                <div className="mt-2 h-2 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden flex">
                  {quotaMetrics.activeDrive > 0 && (
                    <div
                      className="h-full"
                      style={{
                        width: `${Math.min(
                          100,
                          (quotaMetrics.activeDrive / quotaMetrics.totalForChart) * 100
                        )}%`,
                        backgroundColor: '#2563eb',
                      }}
                      title={`Google Drive: ${formatBytes(quotaMetrics.activeDrive)}`}
                    />
                  )}
                  {quotaMetrics.otherServices > 0 && (
                    <div
                      className="h-full"
                      style={{
                        width: `${Math.min(
                          100,
                          (quotaMetrics.otherServices / quotaMetrics.totalForChart) *
                            100
                        )}%`,
                        backgroundColor: '#7c3aed',
                      }}
                      title={`Gmail, Fotos e outros: ${formatBytes(
                        quotaMetrics.otherServices
                      )}`}
                    />
                  )}
                  {quotaMetrics.trash > 0 && (
                    <div
                      className="h-full"
                      style={{
                        width: `${Math.min(
                          100,
                          (quotaMetrics.trash / quotaMetrics.totalForChart) * 100
                        )}%`,
                        backgroundColor: '#d97706',
                      }}
                      title={`Lixeira do Drive: ${formatBytes(quotaMetrics.trash)}`}
                    />
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Right: Breakdown bars + Top Heaviest Drive Files */}
          <div className="lg:col-span-7 flex flex-col">
            <div className="space-y-2.5">
              {activeSlices.map((slice) => {
                const pct =
                  activeTotalBytes > 0
                    ? (slice.bytes / activeTotalBytes) * 100
                    : 0;
                const displayPct =
                  pct > 0 && pct < 1 ? '<1%' : `${Math.round(pct)}%`;

                return (
                  <div key={slice.id} className="px-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="flex items-center gap-2 min-w-0 font-medium text-slate-700 dark:text-slate-200">
                        <span
                          className="w-2.5 h-2.5 rounded-xs shrink-0"
                          style={{ backgroundColor: slice.color }}
                          aria-hidden="true"
                        />
                        <span className="truncate">{slice.label}</span>
                        {typeof slice.count === 'number' && (
                          <span className="text-slate-400 dark:text-slate-500 font-normal tabular-nums">
                            ({slice.count})
                          </span>
                        )}
                      </span>
                      <span className="text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                        {formatBytes(slice.bytes)} · {displayPct}
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${
                            slice.bytes > 0 ? Math.max(2, Math.min(100, pct)) : 0
                          }%`,
                          backgroundColor: slice.color,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Top Heaviest Files in Google Drive */}
            <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800/80">
              <div className="flex items-baseline justify-between gap-2 mb-2.5">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Maiores arquivos no Google Drive
                </span>
                <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                  {loadingFiles
                    ? 'Escaneando...'
                    : categoryMetrics.analyzedFiles > 0
                      ? `Top ${categoryMetrics.heaviestFiles.length} de ${categoryMetrics.analyzedFiles} analisados`
                      : ''}
                </span>
              </div>

              {loadingFiles && categoryMetrics.heaviestFiles.length === 0 ? (
                <div className="space-y-2">
                  {[0, 1, 2].map((idx) => (
                    <div
                      key={idx}
                      className="h-7 rounded-md bg-slate-100 dark:bg-slate-800/60 animate-pulse"
                    />
                  ))}
                </div>
              ) : categoryMetrics.heaviestFiles.length === 0 ? (
                <p className="text-xs text-slate-400 dark:text-slate-500">
                  Nenhum arquivo com tamanho contabilizado encontrado no Drive.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {categoryMetrics.heaviestFiles.map(({ file, bytes }) => {
                    const shareBase =
                      quotaMetrics && quotaMetrics.usage > 0
                        ? quotaMetrics.usage
                        : Math.max(1, categoryMetrics.analyzedBytes);
                    const pct = Math.round((bytes / shareBase) * 1000) / 10;
                    return (
                      <div
                        key={file.id}
                        className="py-2 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <FileText className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                          <span
                            className="font-medium text-slate-800 dark:text-slate-200 truncate"
                            title={file.name}
                          >
                            {file.name}
                          </span>
                          {file.modifiedTime && (
                            <span className="hidden sm:inline text-[11px] text-slate-400 dark:text-slate-500 whitespace-nowrap shrink-0">
                              · {formatDate(Date.parse(file.modifiedTime))}
                            </span>
                          )}
                        </div>
                        <span className="text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap shrink-0">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {formatBytes(bytes)}
                          </span>
                          <span className="text-slate-400 dark:text-slate-500">
                            {' '}
                            · {pct < 0.1 ? '<0.1' : pct}%
                          </span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
});
