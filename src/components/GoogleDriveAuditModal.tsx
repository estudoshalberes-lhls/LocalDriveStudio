import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckSquare,
  Copy,
  Database,
  Download,
  ExternalLink,
  HardDrive,
  Loader2,
  PieChart,
  RefreshCw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { DriveFile, DriveQuota } from '../services/googleDriveApi';
import {
  clearDriveMediaCache,
  getDriveMediaCacheStats,
} from '../services/driveMediaCache';
import {
  computeDriveStorageBreakdown,
  findDriveDuplicates,
} from '../services/googleDriveOrganizer';
import { formatBytes } from '../utils/fileHelpers';

interface GoogleDriveAuditModalProps {
  scopeLabel: string;
  files: DriveFile[];
  scanning: boolean;
  scannedCount?: number;
  scanScope: 'folder' | 'all-drive';
  quota?: DriveQuota | null;
  onChangeScanScope: (scope: 'folder' | 'all-drive') => void;
  onRescan: () => void;
  onCancelScan?: () => void;
  onTrashFiles: (files: DriveFile[]) => void;
  onEmptyTrash?: () => void;
  onOpenFile?: (file: DriveFile) => void;
  onDownloadFile?: (file: DriveFile) => void;
  onClose: () => void;
}

export function GoogleDriveAuditModal({
  scopeLabel,
  files,
  scanning,
  scannedCount = 0,
  scanScope,
  quota,
  onChangeScanScope,
  onRescan,
  onCancelScan,
  onTrashFiles,
  onEmptyTrash,
  onOpenFile,
  onDownloadFile,
  onClose,
}: GoogleDriveAuditModalProps) {
  const [tab, setTab] = useState<'duplicates' | 'storage'>('duplicates');
  const [keepStrategy, setKeepStrategy] = useState<'newest' | 'oldest'>('newest');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [mediaCacheStats, setMediaCacheStats] = useState<{
    count: number;
    totalBytes: number;
  } | null>(null);
  const [clearingCache, setClearingCache] = useState(false);

  useEffect(() => {
    void getDriveMediaCacheStats().then(setMediaCacheStats);
  }, []);

  const duplicateGroups = useMemo(() => {
    const raw = findDriveDuplicates(files);
    if (keepStrategy === 'newest') return raw;
    return raw.map((g) => ({
      ...g,
      files: [...g.files].reverse(),
    }));
  }, [files, keepStrategy]);

  const storageBuckets = useMemo(() => computeDriveStorageBreakdown(files), [files]);

  const totalReclaimable = useMemo(
    () => duplicateGroups.reduce((sum, g) => sum + g.reclaimableBytes, 0),
    [duplicateGroups]
  );

  const largestFiles = useMemo(
    () =>
      [...files]
        .filter((f) => Number(f.size ?? 0) > 0)
        .sort((a, b) => (Number(b.size ?? 0) || 0) - (Number(a.size ?? 0) || 0))
        .slice(0, 25),
    [files]
  );

  const totalScannedBytes = useMemo(
    () => files.reduce((sum, f) => sum + (Number(f.size ?? 0) || 0), 0),
    [files]
  );

  const redundantFiles = useMemo(() => {
    const list: DriveFile[] = [];
    for (const group of duplicateGroups) {
      for (let i = 1; i < group.files.length; i += 1) {
        list.push(group.files[i]);
      }
    }
    return list;
  }, [duplicateGroups]);

  const selectedFiles = useMemo(
    () => files.filter((f) => selectedIds.has(f.id)),
    [files, selectedIds]
  );

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllRedundant = () => {
    setSelectedIds(new Set(redundantFiles.map((f) => f.id)));
  };

  const quotaPercent =
    quota && quota.limit > 0
      ? Math.min(100, Math.round((quota.usage / quota.limit) * 1000) / 10)
      : null;

  const handleClearLocalMediaCache = async () => {
    setClearingCache(true);
    try {
      await clearDriveMediaCache();
      setMediaCacheStats({ count: 0, totalBytes: 0 });
    } finally {
      setClearingCache(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Duplicados e análise de espaço do Google Drive"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Analisador de Espaço e Duplicados — Google Drive
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {scopeLabel} · {files.length} arquivos analisados ·{' '}
              {formatBytes(totalScannedBytes)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            aria-label="Fechar análise"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scope & Tabs */}
        <div className="px-5 py-2.5 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTab('duplicates')}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                tab === 'duplicates'
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent'
              }`}
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Duplicados ({duplicateGroups.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('storage')}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                tab === 'storage'
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent'
              }`}
            >
              <PieChart className="w-3.5 h-3.5" />
              <span>Cota, Maiores e Cache</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => onChangeScanScope('folder')}
                className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap ${
                  scanScope === 'folder'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                Pasta atual
              </button>
              <button
                type="button"
                onClick={() => onChangeScanScope('all-drive')}
                className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap ${
                  scanScope === 'all-drive'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                Todo o Drive (até 1.200)
              </button>
            </div>
            <button
              type="button"
              onClick={onRescan}
              disabled={scanning}
              className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 inline-flex items-center justify-center text-slate-600 dark:text-slate-300 disabled:opacity-50"
              title="Reanalisar"
              aria-label="Reanalisar"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5">
          {scanning ? (
            <div className="py-14 flex flex-col items-center justify-center gap-3 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="w-6 h-6 animate-spin text-blue-600 dark:text-blue-400" />
              <span className="tabular-nums">
                Verificando assinaturas MD5 e tamanhos no Google Drive
                {scannedCount > 0 ? ` (${scannedCount} arquivos lidos...)` : '...'}
              </span>
              {onCancelScan && (
                <button
                  type="button"
                  onClick={onCancelScan}
                  className="mt-1 h-7 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Parar e mostrar resultados parciais
                </button>
              )}
            </div>
          ) : tab === 'duplicates' ? (
            duplicateGroups.length === 0 ? (
              <div className="py-14 text-center space-y-2">
                <div className="w-11 h-11 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 flex items-center justify-center mx-auto">
                  <Check className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                </div>
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                  Nenhum arquivo duplicado encontrado
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                  {scanScope === 'folder'
                    ? 'Experimente alternar para "Todo o Drive" para procurar cópias repetidas em pastas diferentes.'
                    : 'Os arquivos analisados não possuem cópias idênticas.'}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200/80 dark:border-amber-900/60 text-xs">
                  <div className="flex items-center gap-2 text-amber-800 dark:text-amber-200">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span className="tabular-nums">
                      <strong>{duplicateGroups.length}</strong> grupos duplicados ·{' '}
                      <strong>{formatBytes(totalReclaimable)}</strong> recuperáveis
                    </span>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="inline-flex rounded-md border border-amber-300/80 dark:border-amber-800 bg-white/80 dark:bg-slate-900/70 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setKeepStrategy('newest')}
                        className={`px-2 py-0.5 rounded font-medium ${
                          keepStrategy === 'newest'
                            ? 'bg-amber-600 text-white'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Manter recente
                      </button>
                      <button
                        type="button"
                        onClick={() => setKeepStrategy('oldest')}
                        className={`px-2 py-0.5 rounded font-medium ${
                          keepStrategy === 'oldest'
                            ? 'bg-amber-600 text-white'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Manter antigo
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={selectAllRedundant}
                      className="text-xs font-semibold text-blue-700 dark:text-blue-300 hover:underline whitespace-nowrap"
                    >
                      Selecionar cópias extras ({redundantFiles.length})
                    </button>
                  </div>
                </div>

                <div className="space-y-3">
                  {duplicateGroups.map((group) => (
                    <div
                      key={group.key}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden"
                    >
                      <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                          {group.label}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                          {group.files.length} cópias ·{' '}
                          {group.matchType === 'md5' ? 'MD5 idêntico' : 'Nome e tamanho'} ·{' '}
                          {formatBytes(group.sizeBytes)} cada
                        </span>
                      </div>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {group.files.map((item, idx) => {
                          const checked = selectedIds.has(item.id);
                          const isPrimary = idx === 0;
                          return (
                            <div
                              key={item.id}
                              className="px-3.5 py-2 flex items-center justify-between gap-2.5 text-xs hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                            >
                              <button
                                type="button"
                                onClick={() => toggleId(item.id)}
                                className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                              >
                                {checked ? (
                                  <CheckSquare className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                                ) : (
                                  <Square className="w-4 h-4 text-slate-400 shrink-0" />
                                )}
                                <span className="truncate text-slate-800 dark:text-slate-100 font-medium">
                                  {item.name}
                                </span>
                                {isPrimary && (
                                  <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
                                    {keepStrategy === 'newest'
                                      ? 'Mais recente (manter)'
                                      : 'Mais antigo (manter)'}
                                  </span>
                                )}
                              </button>
                              <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                                {item.modifiedTime
                                  ? new Date(item.modifiedTime).toLocaleDateString('pt-BR')
                                  : '—'}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          ) : (
            <div className="space-y-5">
              {/* Drive Account Quota Overview */}
              {quota && (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        Armazenamento da conta Google
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                        {formatBytes(quota.usage)} usados
                        {quota.limit > 0
                          ? ` de ${formatBytes(quota.limit)} (${quotaPercent}%)`
                          : ' (sem limite definido)'}
                      </p>
                    </div>
                    {quota.usageInDriveTrash > 0 && onEmptyTrash && (
                      <button
                        type="button"
                        onClick={onEmptyTrash}
                        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950 text-xs font-medium shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>
                          Esvaziar lixeira ({formatBytes(quota.usageInDriveTrash)})
                        </span>
                      </button>
                    )}
                  </div>
                  {quotaPercent !== null && (
                    <div className="h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          quotaPercent >= 90
                            ? 'bg-red-500'
                            : quotaPercent >= 75
                              ? 'bg-amber-500'
                              : 'bg-blue-600 dark:bg-blue-400'
                        }`}
                        style={{ width: `${Math.max(2, quotaPercent)}%` }}
                      />
                    </div>
                  )}
                  <div className="grid grid-cols-3 gap-2 text-[11px] tabular-nums">
                    <div className="px-2.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                      <div className="text-slate-400">No Drive</div>
                      <div className="font-semibold text-slate-800 dark:text-slate-100">
                        {formatBytes(quota.usageInDrive)}
                      </div>
                    </div>
                    <div className="px-2.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                      <div className="text-slate-400">Na Lixeira</div>
                      <div className="font-semibold text-slate-800 dark:text-slate-100">
                        {formatBytes(quota.usageInDriveTrash)}
                      </div>
                    </div>
                    <div className="px-2.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                      <div className="text-slate-400">Livre</div>
                      <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                        {quota.limit > 0
                          ? formatBytes(Math.max(0, quota.limit - quota.usage))
                          : 'Ilimitado'}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Local Smart Media Cache for Drive */}
              {mediaCacheStats && (
                <div className="px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Database className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        Cache inteligente de mídia do Drive (neste navegador)
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {mediaCacheStats.count}{' '}
                        {mediaCacheStats.count === 1 ? 'arquivo em cache' : 'arquivos em cache'} ·{' '}
                        {formatBytes(mediaCacheStats.totalBytes)}
                      </div>
                    </div>
                  </div>
                  {mediaCacheStats.count > 0 && (
                    <button
                      type="button"
                      disabled={clearingCache}
                      onClick={() => void handleClearLocalMediaCache()}
                      className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 shrink-0"
                    >
                      {clearingCache ? 'Limpando...' : 'Limpar cache'}
                    </button>
                  )}
                </div>
              )}

              {/* Storage by type */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Distribuição por tipo de arquivo
                </h3>
                {storageBuckets.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    Nenhum arquivo com tamanho registrado neste escopo.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {storageBuckets.map((bucket) => (
                      <div key={bucket.kind} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-700 dark:text-slate-200">
                            {bucket.label}{' '}
                            <span className="text-slate-400 tabular-nums">
                              ({bucket.count})
                            </span>
                          </span>
                          <span className="text-slate-600 dark:text-slate-300 tabular-nums">
                            {formatBytes(bucket.bytes)} · {bucket.percent}%
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-blue-600 dark:bg-blue-400"
                            style={{ width: `${Math.max(2, bucket.percent)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Largest files */}
              {largestFiles.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Maiores arquivos encontrados ({largestFiles.length})
                  </h3>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                    {largestFiles.map((file) => {
                      const checked = selectedIds.has(file.id);
                      return (
                        <div
                          key={file.id}
                          className="px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40"
                        >
                          <button
                            type="button"
                            onClick={() => toggleId(file.id)}
                            className="flex items-center gap-2 min-w-0 flex-1 text-left"
                          >
                            {checked ? (
                              <CheckSquare className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                            ) : (
                              <Square className="w-4 h-4 text-slate-400 shrink-0" />
                            )}
                            <HardDrive className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate text-slate-800 dark:text-slate-100 font-medium">
                              {file.name}
                            </span>
                          </button>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {onOpenFile && (
                              <button
                                type="button"
                                onClick={() => onOpenFile(file)}
                                className="p-1 rounded text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="Abrir no programa"
                                aria-label={`Abrir ${file.name}`}
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {onDownloadFile && (
                              <button
                                type="button"
                                onClick={() => onDownloadFile(file)}
                                className="p-1 rounded text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="Baixar arquivo"
                                aria-label={`Baixar ${file.name}`}
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <span className="text-slate-600 dark:text-slate-300 tabular-nums font-medium min-w-[66px] text-right">
                              {formatBytes(Number(file.size ?? 0))}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex items-center justify-between gap-3 shrink-0">
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {selectedFiles.length > 0
              ? `${selectedFiles.length} selecionado(s) · ${formatBytes(
                  selectedFiles.reduce((s, f) => s + (Number(f.size ?? 0) || 0), 0)
                )}`
              : 'Selecione arquivos para enviar à lixeira do Google Drive'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Fechar
            </button>
            {selectedFiles.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  onTrashFiles(selectedFiles);
                  setSelectedIds(new Set());
                }}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Mover selecionados para a lixeira</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
