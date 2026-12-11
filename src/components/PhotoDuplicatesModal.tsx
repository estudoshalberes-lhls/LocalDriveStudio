import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Columns2,
  CopyCheck,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { LocalEntry } from '../types/files';
import { formatBytes, formatDate } from '../utils/fileHelpers';
import {
  computePhotoFingerprints,
  groupPhotoDuplicates,
  type DuplicateSensitivity,
  type PhotoFingerprint,
} from '../utils/photoDuplicates';
import type { PhotoThumbData } from '../utils/photoMedia';

interface PhotoDuplicatesModalProps {
  entries: LocalEntry[];
  thumbLookup: (path: string) => PhotoThumbData | undefined;
  canWriteDirect: boolean;
  onCompareGroup: (entries: LocalEntry[]) => void;
  onDeletePhotos?: (entries: LocalEntry[]) => Promise<void>;
  onClose: () => void;
}

export function PhotoDuplicatesModal({
  entries,
  thumbLookup,
  canWriteDirect,
  onCompareGroup,
  onDeletePhotos,
  onClose,
}: PhotoDuplicatesModalProps) {
  const [sensitivity, setSensitivity] = useState<DuplicateSensitivity>('high');
  const [scanning, setScanning] = useState(true);
  const [progress, setProgress] = useState({ done: 0, total: entries.length, name: '' });
  const [fingerprints, setFingerprints] = useState<PhotoFingerprint[]>([]);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [scanRunId, setScanRunId] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  // Start perceptual scan on open or manual re-scan
  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;
    setScanning(true);
    setProgress({ done: 0, total: entries.length, name: '' });

    void computePhotoFingerprints(entries, thumbLookup, {
      signal: controller.signal,
      onProgress: (done, total, name) => {
        if (!controller.signal.aborted) {
          setProgress({ done, total, name });
        }
      },
    }).then((result) => {
      if (!controller.signal.aborted) {
        setFingerprints(result);
        setScanning(false);
      }
    });

    return () => {
      controller.abort();
    };
    // Intentionally scan once per modal open / explicit re-scan
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanRunId]);

  // Keep fingerprints pruned if photos get deleted
  const validPathSet = useMemo(() => new Set(entries.map((e) => e.path)), [entries]);
  const liveFingerprints = useMemo(
    () => fingerprints.filter((fp) => validPathSet.has(fp.entry.path)),
    [fingerprints, validPathSet]
  );

  const groups = useMemo(
    () => groupPhotoDuplicates(liveFingerprints, sensitivity),
    [liveFingerprints, sensitivity]
  );

  // Prune selection when groups change
  useEffect(() => {
    const allGroupPaths = new Set<string>();
    for (const g of groups) {
      for (const item of g.items) allGroupPaths.add(item.entry.path);
    }
    setSelectedPaths((prev) => {
      const next = new Set<string>();
      for (const p of prev) {
        if (allGroupPaths.has(p)) next.add(p);
      }
      return next.size === prev.size ? prev : next;
    });
  }, [groups]);

  const selectedEntries = useMemo(() => {
    const list: LocalEntry[] = [];
    for (const g of groups) {
      for (const item of g.items) {
        if (selectedPaths.has(item.entry.path)) list.push(item.entry);
      }
    }
    return list;
  }, [groups, selectedPaths]);

  const reclaimableSelectedBytes = useMemo(
    () => selectedEntries.reduce((sum, item) => sum + (item.size || 0), 0),
    [selectedEntries]
  );

  const totalRedundantCopies = useMemo(
    () => groups.reduce((sum, g) => sum + Math.max(0, g.items.length - 1), 0),
    [groups]
  );

  const toggleSelect = (path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const selectAllRedundantCopies = () => {
    const next = new Set<string>();
    for (const g of groups) {
      for (let i = 1; i < g.items.length; i += 1) {
        next.add(g.items[i].entry.path);
      }
    }
    setSelectedPaths(next);
  };

  const pct =
    progress.total > 0
      ? Math.min(100, Math.round((progress.done / progress.total) * 100))
      : 100;

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Detectar fotos duplicadas ou parecidas"
      onClick={() => !deleting && onClose()}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[88vh] rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <header className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-bold tracking-tight">
              Fotos duplicadas e parecidas
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {scanning
                ? `Analisando ${progress.done} de ${progress.total} fotos...`
                : groups.length > 0
                  ? `${groups.length} ${
                      groups.length === 1 ? 'grupo encontrado' : 'grupos encontrados'
                    } · ${totalRedundantCopies} ${
                      totalRedundantCopies === 1 ? 'cópia redundante' : 'cópias redundantes'
                    }`
                  : `${liveFingerprints.length} fotos analisadas · Nenhuma duplicada encontrada`}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Sensitivity Segmented Control */}
            <div className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-900 p-0.5 border border-slate-200 dark:border-slate-800">
              {(
                [
                  ['exact', 'Exatas'],
                  ['high', 'Muito parecidas'],
                  ['medium', 'Semelhantes'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSensitivity(id)}
                  className={`h-7 px-2.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    sensitivity === id
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {!scanning && (
              <button
                type="button"
                onClick={() => setScanRunId((n) => n + 1)}
                title="Analisar novamente"
                aria-label="Analisar novamente"
                className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar detector de duplicadas"
              className="h-8 w-8 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-500"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5">
          {scanning ? (
            <div className="py-16 flex flex-col items-center justify-center text-center space-y-4">
              <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
              <div className="w-full max-w-md space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                  <span className="truncate max-w-[260px]">
                    {progress.name || 'Preparando varredura visual...'}
                  </span>
                  <span className="font-semibold">{pct}%</span>
                </div>
                <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-blue-600 transition-all duration-150"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  abortRef.current?.abort();
                  setScanning(false);
                }}
                className="h-8 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Parar análise
              </button>
            </div>
          ) : groups.length === 0 ? (
            <div className="py-16 flex flex-col items-center justify-center text-center space-y-2">
              <CheckCircle2 className="w-10 h-10 text-emerald-500" />
              <h3 className="text-sm font-semibold">Tudo limpo por aqui</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm">
                Nenhuma foto duplicada ou muito parecida foi detectada neste nível de
                sensibilidade. Você pode testar o filtro &ldquo;Semelhantes&rdquo; acima
                para incluir variações próximas.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {groups.map((group, gIdx) => (
                <section
                  key={group.id}
                  className="pb-6 border-b border-slate-200 dark:border-slate-800 last:border-b-0 last:pb-0 space-y-3"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        Grupo {gIdx + 1}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-600 dark:text-slate-300 tabular-nums">
                        {group.items.length} fotos
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-600 dark:text-slate-300 tabular-nums">
                        {group.kind === 'exact'
                          ? 'Cópias exatas'
                          : `${group.similarityPct}% parecidas`}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        onCompareGroup(group.items.slice(0, 4).map((i) => i.entry))
                      }
                      className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Columns2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                      <span>Comparar lado a lado</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                    {group.items.map((item, idx) => {
                      const thumb = thumbLookup(item.entry.path);
                      const isBest = idx === group.bestIndex;
                      const isSelected = selectedPaths.has(item.entry.path);

                      return (
                        <button
                          key={item.entry.path}
                          type="button"
                          onClick={() => toggleSelect(item.entry.path)}
                          className={`group text-left rounded-xl overflow-hidden border transition-all ${
                            isSelected
                              ? 'border-rose-500 ring-2 ring-rose-500/30 bg-rose-50/40 dark:bg-rose-950/20'
                              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-50/60 dark:bg-slate-900/50'
                          }`}
                        >
                          <div className="relative aspect-[4/3] bg-slate-200 dark:bg-slate-900 overflow-hidden">
                            {thumb?.url ? (
                              <img
                                src={thumb.url}
                                alt={item.entry.name}
                                loading="lazy"
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-[11px] font-mono text-slate-400 uppercase">
                                {item.entry.extension || 'IMG'}
                              </div>
                            )}

                            <span
                              className={`absolute top-2 left-2 w-5 h-5 rounded-md border flex items-center justify-center transition-colors ${
                                isSelected
                                  ? 'bg-rose-600 border-rose-600 text-white'
                                  : 'bg-black/45 border-white/70 text-transparent group-hover:border-white'
                              }`}
                            >
                              <Check className="w-3.5 h-3.5" />
                            </span>
                          </div>

                          <div className="p-2.5 space-y-0.5">
                            <p
                              title={item.entry.name}
                              className="text-xs font-medium truncate text-slate-900 dark:text-slate-100"
                            >
                              {item.entry.name}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                              {item.width}×{item.height} · {formatBytes(item.entry.size)}
                            </p>
                            <p className="text-[11px] truncate">
                              {isBest ? (
                                <span className="font-medium text-emerald-600 dark:text-emerald-400">
                                  Melhor qualidade
                                </span>
                              ) : (
                                <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                                  {item.entry.parentPath || 'Pasta raiz'} ·{' '}
                                  {formatDate(item.entry.lastModified)}
                                </span>
                              )}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>

        {/* Action Footer */}
        {!scanning && groups.length > 0 && (
          <footer className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={selectAllRedundantCopies}
                className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <CopyCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Selecionar cópias redundantes ({totalRedundantCopies})</span>
              </button>

              {selectedPaths.size > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedPaths(new Set())}
                  className="h-8 px-2.5 rounded-lg text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
                >
                  Limpar seleção
                </button>
              )}
            </div>

            <div className="flex items-center gap-3">
              {selectedEntries.length > 0 && (
                <span className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                  {selectedEntries.length} selecionadas · Liberar{' '}
                  <strong className="text-slate-900 dark:text-white">
                    {formatBytes(reclaimableSelectedBytes)}
                  </strong>
                </span>
              )}

              {onDeletePhotos && canWriteDirect ? (
                confirmDelete ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={async () => {
                        setDeleting(true);
                        try {
                          await onDeletePhotos(selectedEntries);
                          setSelectedPaths(new Set());
                          setConfirmDelete(false);
                        } finally {
                          setDeleting(false);
                        }
                      }}
                      className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Confirmar exclusão ({selectedEntries.length})</span>
                    </button>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => setConfirmDelete(false)}
                      className="h-8 px-2.5 rounded-lg bg-slate-200 dark:bg-slate-800 text-xs font-medium"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={selectedEntries.length === 0}
                    onClick={() => setConfirmDelete(true)}
                    className="h-8 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Excluir selecionadas</span>
                  </button>
                )
              ) : (
                <span className="text-xs text-slate-500">
                  Conecte uma pasta com escrita ou Google Drive para excluir.
                </span>
              )}
            </div>
          </footer>
        )}
      </div>
    </div>
  );
}
