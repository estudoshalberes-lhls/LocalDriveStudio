import { useMemo, useState } from 'react';
import {
  Archive,
  Check,
  ImageDown,
  Layers,
  Loader2,
  Play,
  Tag,
  TextCursorInput,
  X,
} from 'lucide-react';
import type { FileTag, LocalEntry } from '../types/files';
import { isImageExtension } from '../utils/fileHelpers';

export interface BatchMacroConfig {
  entries: LocalEntry[];
  optimizeImages: boolean;
  imageFormat: 'webp' | 'jpeg' | 'png';
  imageQuality: number;
  imageMaxDim: number;
  renameFiles: boolean;
  renamePrefix: string;
  renameSuffix: string;
  renameStartSeq: number;
  applyTags: boolean;
  tagIds: string[];
  createZip: boolean;
  zipName: string;
}

interface BatchMacroModalProps {
  entries: LocalEntry[];
  tags: FileTag[];
  canMutate: boolean;
  onClose: () => void;
  onRun: (config: BatchMacroConfig) => Promise<void>;
}

export function BatchMacroModal({
  entries,
  tags,
  canMutate,
  onClose,
  onRun,
}: BatchMacroModalProps) {
  const fileEntries = useMemo(
    () => entries.filter((e) => e.kind === 'file'),
    [entries]
  );
  const imageCount = useMemo(
    () => fileEntries.filter((e) => isImageExtension(e.extension)).length,
    [fileEntries]
  );

  const [optimizeImages, setOptimizeImages] = useState(imageCount > 0 && canMutate);
  const [imageFormat, setImageFormat] = useState<'webp' | 'jpeg' | 'png'>('webp');
  const [imageQuality, setImageQuality] = useState(82);
  const [imageMaxDim, setImageMaxDim] = useState(1920);

  const [renameFiles, setRenameFiles] = useState(false);
  const [renamePrefix, setRenamePrefix] = useState('');
  const [renameSuffix, setRenameSuffix] = useState('');
  const [renameStartSeq, setRenameStartSeq] = useState(1);

  const [applyTags, setApplyTags] = useState(false);
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);

  const [createZip, setCreateZip] = useState(true);
  const [zipName, setZipName] = useState('Lote_Processado');

  const [running, setRunning] = useState(false);

  const hasAnyStep =
    (optimizeImages && imageCount > 0 && canMutate) ||
    (renameFiles && canMutate) ||
    (applyTags && selectedTagIds.length > 0) ||
    createZip;

  const handleToggleTag = (tagId: string) => {
    setSelectedTagIds((prev) =>
      prev.includes(tagId)
        ? prev.filter((id) => id !== tagId)
        : [...prev, tagId]
    );
  };

  const handleExecute = async () => {
    if (!hasAnyStep || running || fileEntries.length === 0) return;
    setRunning(true);
    try {
      await onRun({
        entries: fileEntries,
        optimizeImages: optimizeImages && imageCount > 0 && canMutate,
        imageFormat,
        imageQuality,
        imageMaxDim,
        renameFiles: renameFiles && canMutate,
        renamePrefix,
        renameSuffix,
        renameStartSeq,
        applyTags: applyTags && selectedTagIds.length > 0,
        tagIds: selectedTagIds,
        createZip,
        zipName: zipName.trim() || 'Lote_Processado',
      });
      onClose();
    } finally {
      setRunning(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Fluxo de ações em lote"
      onClick={running ? undefined : onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Layers className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Fluxo em lote (Macro local)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {fileEntries.length}{' '}
                {fileEntries.length === 1
                  ? 'arquivo selecionado'
                  : 'arquivos selecionados'}{' '}
                · execução sequencial no disco
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-40"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 overflow-y-auto flex-1">
          {/* Step 1: Optimize/Convert Images */}
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-3">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <ImageDown className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>1. Otimizar / Converter imagens ({imageCount})</span>
              </span>
              <input
                type="checkbox"
                checked={optimizeImages}
                disabled={running || imageCount === 0 || !canMutate}
                onChange={(e) => setOptimizeImages(e.target.checked)}
                className="w-4 h-4 rounded accent-blue-600"
              />
            </label>
            {optimizeImages && imageCount > 0 && canMutate && (
              <div className="grid grid-cols-3 gap-2 pt-1">
                <label className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                  <span>Formato</span>
                  <select
                    value={imageFormat}
                    disabled={running}
                    onChange={(e) =>
                      setImageFormat(e.target.value as 'webp' | 'jpeg' | 'png')
                    }
                    className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="webp">WebP</option>
                    <option value="jpeg">JPEG</option>
                    <option value="png">PNG</option>
                  </select>
                </label>
                <label className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                  <span>Qualidade ({imageQuality}%)</span>
                  <input
                    type="number"
                    min={30}
                    max={100}
                    value={imageQuality}
                    disabled={running || imageFormat === 'png'}
                    onChange={(e) =>
                      setImageQuality(
                        Math.max(30, Math.min(100, Number(e.target.value) || 82))
                      )
                    }
                    className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs tabular-nums"
                  />
                </label>
                <label className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                  <span>Máx. largura (px)</span>
                  <input
                    type="number"
                    min={0}
                    max={8000}
                    step={100}
                    value={imageMaxDim}
                    disabled={running}
                    onChange={(e) =>
                      setImageMaxDim(Math.max(0, Number(e.target.value) || 0))
                    }
                    className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs tabular-nums"
                  />
                </label>
              </div>
            )}
          </div>

          {/* Step 2: Batch Rename */}
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-3">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <TextCursorInput className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>2. Renomear arquivos em sequência</span>
              </span>
              <input
                type="checkbox"
                checked={renameFiles}
                disabled={running || !canMutate}
                onChange={(e) => setRenameFiles(e.target.checked)}
                className="w-4 h-4 rounded accent-blue-600"
              />
            </label>
            {renameFiles && canMutate && (
              <div className="grid grid-cols-3 gap-2 pt-1">
                <label className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                  <span>Prefixo</span>
                  <input
                    type="text"
                    value={renamePrefix}
                    disabled={running}
                    onChange={(e) => setRenamePrefix(e.target.value)}
                    placeholder="Ex: 2026_"
                    className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </label>
                <label className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                  <span>Sufixo</span>
                  <input
                    type="text"
                    value={renameSuffix}
                    disabled={running}
                    onChange={(e) => setRenameSuffix(e.target.value)}
                    placeholder="Ex: _final"
                    className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </label>
                <label className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                  <span>Início numeração</span>
                  <input
                    type="number"
                    min={1}
                    value={renameStartSeq}
                    disabled={running}
                    onChange={(e) =>
                      setRenameStartSeq(Math.max(1, Number(e.target.value) || 1))
                    }
                    className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs tabular-nums"
                  />
                </label>
              </div>
            )}
          </div>

          {/* Step 3: Apply Tags */}
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-3">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <Tag className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                <span>3. Aplicar etiquetas</span>
              </span>
              <input
                type="checkbox"
                checked={applyTags}
                disabled={running || tags.length === 0}
                onChange={(e) => setApplyTags(e.target.checked)}
                className="w-4 h-4 rounded accent-blue-600"
              />
            </label>
            {applyTags && tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {tags.map((tag) => {
                  const active = selectedTagIds.includes(tag.id);
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      disabled={running}
                      onClick={() => handleToggleTag(tag.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                        active
                          ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-200'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: tag.color }}
                      />
                      <span>{tag.name}</span>
                      {active && <Check className="w-3 h-3" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Step 4: Compress into .ZIP */}
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-3">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <Archive className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <span>4. Compactar resultado final em .ZIP</span>
              </span>
              <input
                type="checkbox"
                checked={createZip}
                disabled={running}
                onChange={(e) => setCreateZip(e.target.checked)}
                className="w-4 h-4 rounded accent-blue-600"
              />
            </label>
            {createZip && (
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  value={zipName}
                  disabled={running}
                  onChange={(e) => setZipName(e.target.value)}
                  placeholder="Nome do pacote"
                  className="flex-1 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                <span className="text-xs font-mono text-slate-400">.zip</span>
              </div>
            )}
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={running || !hasAnyStep || fileEntries.length === 0}
            onClick={() => void handleExecute()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white whitespace-nowrap"
          >
            {running ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            <span>{running ? 'Executando fluxo...' : 'Executar fluxo'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
