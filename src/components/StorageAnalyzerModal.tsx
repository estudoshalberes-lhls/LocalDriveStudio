import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  HardDrive,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { readEntryAsArrayBuffer } from '../services/fileSystem';
import type { DuplicateGroup, LocalEntry } from '../types/files';
import { formatBytes, formatDate } from '../utils/fileHelpers';
import { FileTypeIcon } from './FileTypeIcon';

interface StorageAnalyzerModalProps {
  entries: LocalEntry[];
  canMutate: boolean;
  onClose: () => void;
  onOpenEntry: (entry: LocalEntry) => void;
  onDeleteEntries: (entries: LocalEntry[]) => Promise<void>;
}

const MAX_HASH_FILE_BYTES = 100 * 1024 * 1024; // 100 MB cap per file

export function StorageAnalyzerModal({
  entries,
  canMutate,
  onClose,
  onOpenEntry,
  onDeleteEntries,
}: StorageAnalyzerModalProps) {
  const [activeTab, setActiveTab] = useState<'duplicates' | 'largest'>(
    'duplicates'
  );
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [duplicateGroups, setDuplicateGroups] = useState<DuplicateGroup[]>([]);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const scanTokenRef = useRef(0);

  const fileEntries = useMemo(
    () => entries.filter((e) => e.kind === 'file'),
    [entries]
  );

  const largestFiles = useMemo(
    () => [...fileEntries].sort((a, b) => b.size - a.size).slice(0, 50),
    [fileEntries]
  );

  const totalBytes = useMemo(
    () => fileEntries.reduce((sum, e) => sum + e.size, 0),
    [fileEntries]
  );

  const reclaimableBytes = useMemo(
    () =>
      duplicateGroups.reduce(
        (sum, g) => sum + g.size * Math.max(0, g.entries.length - 1),
        0
      ),
    [duplicateGroups]
  );

  const runDuplicateScan = async () => {
    const token = ++scanTokenRef.current;
    setScanning(true);
    setDuplicateGroups([]);

    // Step 1: Group files by exact byte size (files with unique size cannot be duplicates)
    const bySize = new Map<number, LocalEntry[]>();
    for (const file of fileEntries) {
      if (file.size <= 0 || file.size > MAX_HASH_FILE_BYTES) continue;
      const bucket = bySize.get(file.size) ?? [];
      bucket.push(file);
      bySize.set(file.size, bucket);
    }

    const candidates: LocalEntry[] = [];
    for (const group of bySize.values()) {
      if (group.length > 1) candidates.push(...group);
    }

    setProgress({ done: 0, total: candidates.length });
    if (candidates.length === 0) {
      setScanning(false);
      return;
    }

    let worker: Worker | null = null;
    try {
      worker = new Worker(
        new URL('../workers/duplicateHasher.worker.ts', import.meta.url),
        { type: 'module' }
      );
    } catch {
      worker = null;
    }

    const hashWithWorker = (
      id: number,
      path: string,
      buffer: ArrayBuffer
    ): Promise<string | null> => {
      if (!worker) {
        return crypto.subtle
          .digest('SHA-256', buffer)
          .then((d) =>
            Array.from(new Uint8Array(d))
              .map((b) => b.toString(16).padStart(2, '0'))
              .join('')
          )
          .catch(() => null);
      }
      return new Promise((resolve) => {
        const handler = (
          e: MessageEvent<{ id: number; hash: string | null }>
        ) => {
          if (e.data.id === id) {
            worker!.removeEventListener('message', handler);
            resolve(e.data.hash);
          }
        };
        worker!.addEventListener('message', handler);
        worker!.postMessage({ id, path, buffer }, [buffer]);
      });
    };

    const byHash = new Map<string, LocalEntry[]>();
    try {
      for (let i = 0; i < candidates.length; i++) {
        if (scanTokenRef.current !== token) return;
        const candidate = candidates[i];
        try {
          const buf = await readEntryAsArrayBuffer(candidate);
          const hash = await hashWithWorker(i + 1, candidate.path, buf);
          if (hash) {
            const list = byHash.get(hash) ?? [];
            list.push(candidate);
            byHash.set(hash, list);
          }
        } catch {
          // Skip locked/unreadable file gracefully
        }
        setProgress({ done: i + 1, total: candidates.length });
      }

      if (scanTokenRef.current !== token) return;
      const groups: DuplicateGroup[] = [];
      for (const [hash, items] of byHash.entries()) {
        if (items.length > 1) {
          groups.push({ hash, size: items[0].size, entries: items });
        }
      }
      groups.sort(
        (a, b) =>
          b.size * (b.entries.length - 1) - a.size * (a.entries.length - 1)
      );
      setDuplicateGroups(groups);
    } finally {
      worker?.terminate();
      if (scanTokenRef.current === token) {
        setScanning(false);
      }
    }
  };

  useEffect(() => {
    void runDuplicateScan();
    return () => {
      scanTokenRef.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleDeleteRedundantInGroup = async (group: DuplicateGroup) => {
    if (!canMutate || group.entries.length < 2) return;
    setDeletingKey(group.hash);
    try {
      // Keep the first copy, remove the remaining identical copies
      await onDeleteEntries(group.entries.slice(1));
    } finally {
      setDeletingKey(null);
    }
  };

  const handleDeleteSingle = async (entry: LocalEntry) => {
    if (!canMutate) return;
    setDeletingKey(entry.path);
    try {
      await onDeleteEntries([entry]);
    } finally {
      setDeletingKey(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Analisador de armazenamento e duplicados"
    >
      <div className="w-full max-w-3xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[86vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <HardDrive className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Analisador de HD Local
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {fileEntries.length} arquivos · {formatBytes(totalBytes)} totais
                {reclaimableBytes > 0
                  ? ` · ${formatBytes(reclaimableBytes)} recuperáveis em duplicados`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={scanning}
              onClick={() => void runDuplicateScan()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`}
              />
              <span>Reanalisar</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              aria-label="Fechar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1 px-6 pt-3 border-b border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setActiveTab('duplicates')}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
              activeTab === 'duplicates'
                ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            Arquivos Duplicados ({duplicateGroups.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('largest')}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
              activeTab === 'largest'
                ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            Maiores Arquivos ({largestFiles.length})
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6">
          {activeTab === 'duplicates' ? (
            scanning ? (
              <div className="py-12 text-center space-y-3">
                <Loader2 className="w-7 h-7 text-blue-600 animate-spin mx-auto" />
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Calculando assinaturas SHA-256 em segundo plano...
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {progress.done} de {progress.total} candidatos verificados
                </p>
              </div>
            ) : duplicateGroups.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto" />
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Nenhum arquivo duplicado encontrado
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                  Todos os arquivos verificados nesta pasta possuem conteúdo SHA-256 distinto.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {duplicateGroups.map((group) => (
                  <div
                    key={group.hash}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden"
                  >
                    <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs">
                        <Copy className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                        <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                          {group.entries.length} cópias idênticas ·{' '}
                          {formatBytes(group.size)} cada
                        </span>
                        <span className="text-slate-400 font-mono text-[11px]">
                          SHA-256: {group.hash.slice(0, 12)}
                        </span>
                      </div>
                      {canMutate && (
                        <button
                          type="button"
                          disabled={deletingKey === group.hash}
                          onClick={() => void handleDeleteRedundantInGroup(group)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>
                            Manter 1ª e excluir {group.entries.length - 1}
                          </span>
                        </button>
                      )}
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {group.entries.map((item, idx) => (
                        <div
                          key={item.path}
                          className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <FileTypeIcon
                              category={item.category}
                              extension={item.extension}
                              className="w-4 h-4 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                {item.name}
                                {idx === 0 && (
                                  <span className="ml-2 text-[11px] font-normal text-emerald-600 dark:text-emerald-400">
                                    · Original mantido
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                                /{item.path}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onOpenEntry(item);
                              }}
                              className="p-1.5 rounded text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title="Abrir arquivo"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </button>
                            {canMutate && (
                              <button
                                type="button"
                                disabled={deletingKey === item.path}
                                onClick={() => void handleDeleteSingle(item)}
                                className="p-1.5 rounded text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50 disabled:opacity-40"
                                title="Excluir esta cópia do HD"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              {largestFiles.map((file) => {
                const pct =
                  totalBytes > 0 ? Math.min(100, (file.size / totalBytes) * 100) : 0;
                return (
                  <div
                    key={file.path}
                    className="px-4 py-3 flex items-center justify-between gap-4 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <FileTypeIcon
                        category={file.category}
                        extension={file.extension}
                        className="w-4 h-4 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {file.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          /{file.path} · {formatDate(file.lastModified)}
                        </div>
                        <div className="mt-1.5 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden max-w-xs">
                          <div
                            className="h-full bg-blue-600 dark:bg-blue-500 rounded-full"
                            style={{ width: `${Math.max(2, pct)}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                        {formatBytes(file.size)}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenEntry(file);
                        }}
                        className="p-1.5 rounded text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                        title="Abrir"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                      {canMutate && (
                        <button
                          type="button"
                          disabled={deletingKey === file.path}
                          onClick={() => void handleDeleteSingle(file)}
                          className="p-1.5 rounded text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50"
                          title="Excluir do HD"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
