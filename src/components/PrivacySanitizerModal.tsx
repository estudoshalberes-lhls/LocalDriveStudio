import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  classifySanitizerKind,
  inspectFileMetadata,
  sanitizeFileMetadata,
  type InspectedFileMetadata,
} from '../services/privacySanitizer';
import type { LocalEntry } from '../types/files';
import { formatBytes } from '../utils/fileHelpers';
import { FileTypeIcon } from './FileTypeIcon';

interface PrivacySanitizerModalProps {
  entries: LocalEntry[];
  canWriteDirect: boolean;
  onClose: () => void;
  onSaveSanitized: (
    entry: LocalEntry,
    blob: Blob,
    mode: 'overwrite' | 'copy'
  ) => Promise<void>;
  onNotify?: (toast: {
    type: 'success' | 'error' | 'info' | 'warning';
    title: string;
    description?: string;
  }) => void;
}

export function PrivacySanitizerModal({
  entries,
  canWriteDirect,
  onClose,
  onSaveSanitized,
  onNotify,
}: PrivacySanitizerModalProps) {
  const supportedEntries = useMemo(
    () =>
      entries
        .filter(
          (e) =>
            e.kind === 'file' &&
            classifySanitizerKind(e.extension) !== 'unsupported'
        )
        .slice(0, 80),
    [entries]
  );

  const [inspected, setInspected] = useState<InspectedFileMetadata[]>([]);
  const [scanning, setScanning] = useState(true);
  const [checkedPaths, setCheckedPaths] = useState<Set<string>>(
    () => new Set(supportedEntries.map((e) => e.path))
  );
  const [mode, setMode] = useState<'strip-all' | 'custom-edit'>('strip-all');
  const [outputMode, setOutputMode] = useState<'copy' | 'overwrite'>('copy');
  const [editTitle, setEditTitle] = useState('');
  const [editAuthor, setEditAuthor] = useState('');
  const [editSubject, setEditSubject] = useState('');
  const [editKeywords, setEditKeywords] = useState('');
  const [editCompany, setEditCompany] = useState('');
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState('');

  useEffect(() => {
    let cancelled = false;
    setScanning(true);
    void (async () => {
      const results: InspectedFileMetadata[] = [];
      for (const item of supportedEntries) {
        if (cancelled) return;
        try {
          const meta = await inspectFileMetadata(item);
          results.push(meta);
        } catch {
          results.push({
            entry: item,
            kind: classifySanitizerKind(item.extension),
            hasSensitiveMetadata: false,
            summary: ['Não foi possível ler metadados'],
            fields: {},
          });
        }
      }
      if (!cancelled) {
        setInspected(results);
        if (results.length === 1) {
          const f = results[0].fields;
          setEditTitle(f.title || '');
          setEditAuthor(f.author || '');
          setEditSubject(f.subject || '');
          setEditKeywords(f.keywords || '');
          setEditCompany(f.company || '');
        }
        setScanning(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [supportedEntries]);

  const activeItems = inspected.filter((item) =>
    checkedPaths.has(item.entry.path)
  );
  const sensitiveCount = inspected.filter((i) => i.hasSensitiveMetadata).length;

  const handleSanitize = async () => {
    if (activeItems.length === 0) return;
    setProcessing(true);
    let okCount = 0;
    try {
      for (let i = 0; i < activeItems.length; i++) {
        const item = activeItems[i];
        setProgress(
          `Sanitizando (${i + 1}/${activeItems.length}): ${item.entry.name}`
        );
        const res = await sanitizeFileMetadata(item.entry, {
          stripAll: mode === 'strip-all',
          title: editTitle,
          author: editAuthor,
          subject: editSubject,
          keywords: editKeywords,
          company: editCompany,
        });
        await onSaveSanitized(
          item.entry,
          res.blob,
          canWriteDirect ? outputMode : 'copy'
        );
        okCount += 1;
      }

      onNotify?.({
        type: 'success',
        title: `${okCount} arquivo(s) sanitizado(s) com sucesso`,
        description:
          outputMode === 'overwrite' && canWriteDirect
            ? 'Os metadados ocultos foram removidos diretamente nos arquivos.'
            : 'Cópias limpas (_limpo) foram geradas mantendo os originais intactos.',
      });
      onClose();
    } catch (err) {
      onNotify?.({
        type: 'error',
        title: 'Erro ao sanitizar metadados',
        description: err instanceof Error ? err.message : 'Tente novamente.',
      });
    } finally {
      setProcessing(false);
      setProgress('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Sanitizador de Privacidade e Metadados"
    >
      <div className="w-full max-w-3xl max-h-[88vh] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                Editor de Metadados e Sanitizador de Privacidade
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Remova GPS, câmera EXIF, autor, empresa e histórico de imagens,
                PDFs e Word (.docx)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Fechar Sanitizador"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Strategy bar */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800">
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Ação nos metadados
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setMode('strip-all')}
                  className={`flex-1 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    mode === 'strip-all'
                      ? 'border-emerald-500 bg-emerald-600 text-white'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Limpar Tudo
                </button>
                <button
                  type="button"
                  onClick={() => setMode('custom-edit')}
                  className={`flex-1 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    mode === 'custom-edit'
                      ? 'border-blue-500 bg-blue-600 text-white'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Editar Campos (PDF/Word)
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Destino da gravação
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setOutputMode('copy')}
                  className={`flex-1 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    outputMode === 'copy'
                      ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Cópia limpa (_limpo)
                </button>
                <button
                  type="button"
                  disabled={!canWriteDirect}
                  onClick={() => setOutputMode('overwrite')}
                  className={`flex-1 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors disabled:opacity-40 ${
                    outputMode === 'overwrite'
                      ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Sobrescrever original
                </button>
              </div>
            </div>

            {mode === 'custom-edit' && (
              <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  placeholder="Título (deixe vazio para remover)"
                  className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                <input
                  type="text"
                  value={editAuthor}
                  onChange={(e) => setEditAuthor(e.target.value)}
                  placeholder="Autor (deixe vazio para remover)"
                  className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                <input
                  type="text"
                  value={editSubject}
                  onChange={(e) => setEditSubject(e.target.value)}
                  placeholder="Assunto"
                  className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                <input
                  type="text"
                  value={editCompany}
                  onChange={(e) => setEditCompany(e.target.value)}
                  placeholder="Empresa (.docx)"
                  className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                <input
                  type="text"
                  value={editKeywords}
                  onChange={(e) => setEditKeywords(e.target.value)}
                  placeholder="Palavras-chave separadas por vírgula"
                  className="sm:col-span-2 h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            )}
          </div>

          {/* Scan summary */}
          <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 tabular-nums">
            <span>
              {scanning
                ? 'Inspecionando metadados ocultos...'
                : `${inspected.length} arquivo(s) compatível(is) · ${sensitiveCount} com metadados detectados`}
            </span>
          </div>

          {/* Inspected list */}
          {scanning ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
              <span>Lendo cabeçalhos EXIF, PDF e XML...</span>
            </div>
          ) : inspected.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
              Nenhum arquivo compatível (.jpg, .png, .webp, .pdf, .docx)
              encontrado.
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
              {inspected.map((item) => {
                const isChecked = checkedPaths.has(item.entry.path);
                return (
                  <div
                    key={item.entry.path}
                    className="flex items-start justify-between gap-3 px-3.5 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setCheckedPaths((prev) => {
                          const next = new Set(prev);
                          if (next.has(item.entry.path))
                            next.delete(item.entry.path);
                          else next.add(item.entry.path);
                          return next;
                        })
                      }
                      className="flex items-start gap-3 min-w-0 flex-1 text-left"
                    >
                      <span
                        className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                          isChecked
                            ? 'bg-blue-600 border-blue-600 text-white'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        {isChecked && <Check className="w-3 h-3" />}
                      </span>
                      <FileTypeIcon
                        category={item.entry.category}
                        extension={item.entry.extension}
                        className="w-4 h-4 shrink-0 mt-0.5"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                            {item.entry.name}
                          </span>
                          <span className="text-[10px] font-mono text-slate-400 tabular-nums shrink-0">
                            {formatBytes(item.entry.size)}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {item.summary.length > 0
                            ? item.summary.join(' · ')
                            : 'Sem metadados sensíveis identificados'}
                        </div>
                      </div>
                    </button>
                    {item.hasSensitiveMetadata ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400 shrink-0">
                        <ShieldAlert className="w-3.5 h-3.5" />
                        <span>Metadados</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Limpo</span>
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
          <div className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
            {progress || `${activeItems.length} arquivo(s) selecionado(s)`}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={processing || scanning || activeItems.length === 0}
              onClick={() => void handleSanitize()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white transition-colors"
            >
              {processing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>
                {processing ? 'Sanitizando...' : 'Sanitizar Arquivos'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
