import { useEffect, useState } from 'react';
import mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import * as XLSX from 'xlsx';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Fingerprint,
  History,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Star,
  StickyNote,
  Tag,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  readEntryAsArrayBuffer,
  readEntryAsText,
  readEntryFile,
} from '../services/fileSystem';
import { loadFileSnapshots } from '../services/storage';
import type {
  FileAnnotationMeta,
  FileTag,
  LocalEntry,
} from '../types/files';
import {
  formatBytes,
  formatDate,
  getCategoryLabel,
  isAudioExtension,
  isImageExtension,
  isVideoExtension,
} from '../utils/fileHelpers';
import { FileTypeIcon } from './FileTypeIcon';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const TAG_SWATCHES = [
  '#2563eb',
  '#059669',
  '#d97706',
  '#dc2626',
  '#7c3aed',
  '#0891b2',
  '#db2777',
  '#475569',
];

interface SheetQuickPreview {
  sheetNames: string[];
  rows: string[][];
}

interface PdfQuickPreview {
  dataUrl: string;
  numPages: number;
}

interface DocxQuickPreview {
  excerpt: string;
  wordCount: number;
}

interface DetailsPanelProps {
  entry: LocalEntry;
  workspaceKey: string;
  isFavorite: boolean;
  canMutate: boolean;
  availableTags: FileTag[];
  entryMeta?: FileAnnotationMeta;
  onClose: () => void;
  onOpenEditor: (entry: LocalEntry) => void;
  onToggleFavorite: (entry: LocalEntry) => void;
  onDownload: (entry: LocalEntry) => void;
  onRename: (entry: LocalEntry) => void;
  onDelete: (entry: LocalEntry) => void;
  onToggleTag: (entryPath: string, tagId: string) => void;
  onCreateTag: (name: string, color: string) => void;
  onUpdateNote: (entryPath: string, note: string) => void;
  onEncryptOrDecrypt: (entry: LocalEntry) => void;
}

export function DetailsPanel({
  entry,
  workspaceKey,
  isFavorite,
  canMutate,
  availableTags,
  entryMeta,
  onClose,
  onOpenEditor,
  onToggleFavorite,
  onDownload,
  onRename,
  onDelete,
  onToggleTag,
  onCreateTag,
  onUpdateNote,
  onEncryptOrDecrypt,
}: DetailsPanelProps) {
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [pdfPreview, setPdfPreview] = useState<PdfQuickPreview | null>(null);
  const [docxPreview, setDocxPreview] = useState<DocxQuickPreview | null>(null);
  const [sheetPreview, setSheetPreview] = useState<SheetQuickPreview | null>(
    null
  );
  const [snapshotCount, setSnapshotCount] = useState(0);
  const [loadingPreview, setLoadingPreview] = useState(false);

  // On-demand SHA-256 fingerprint
  const [sha256, setSha256] = useState<string | null>(null);
  const [hashing, setHashing] = useState(false);
  const [copiedHash, setCopiedHash] = useState(false);

  // Local tag creation UI
  const [addingTag, setAddingTag] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState(TAG_SWATCHES[0]);

  // Local note draft synced to entry
  const [noteDraft, setNoteDraft] = useState(entryMeta?.note ?? '');

  useEffect(() => {
    setNoteDraft(entryMeta?.note ?? '');
  }, [entry.path, entryMeta?.note]);

  const ext = entry.extension.toLowerCase();
  const isEncryptedVault = entry.kind === 'file' && ext === 'ldenc';
  const isImage = entry.kind === 'file' && isImageExtension(ext);
  const isVideo = entry.kind === 'file' && isVideoExtension(ext);
  const isAudio = entry.kind === 'file' && isAudioExtension(ext);
  const isPdf = entry.kind === 'file' && ext === 'pdf';
  const isDocx = entry.kind === 'file' && ext === 'docx';
  const isSheet =
    entry.kind === 'file' &&
    (ext === 'xlsx' || ext === 'xls' || ext === 'xlsm' || ext === 'ods');
  const isTextPreviewable =
    entry.kind === 'file' && (entry.editorKind === 'text' || ext === 'csv');

  useEffect(() => {
    let cancelled = false;
    let activeObjectUrl: string | null = null;

    async function loadQuickPreview() {
      setMediaUrl(null);
      setTextPreview(null);
      setPdfPreview(null);
      setDocxPreview(null);
      setSheetPreview(null);
      setSnapshotCount(0);
      setSha256(null);
      setCopiedHash(false);

      if (entry.kind !== 'file') return;

      void loadFileSnapshots(workspaceKey, entry.path).then((snaps) => {
        if (!cancelled) setSnapshotCount(snaps.length);
      });

      const hasRichPreview =
        isImage ||
        isVideo ||
        isAudio ||
        isTextPreviewable ||
        isPdf ||
        isDocx ||
        isSheet;
      if (!hasRichPreview) return;

      setLoadingPreview(true);
      try {
        if (isImage || isVideo || isAudio) {
          const file = await readEntryFile(entry);
          if (cancelled) return;
          activeObjectUrl = URL.createObjectURL(file);
          setMediaUrl(activeObjectUrl);
        } else if (isTextPreviewable) {
          const raw = await readEntryAsText(entry);
          if (cancelled) return;
          const lines = raw.split('\n').slice(0, 32).join('\n');
          setTextPreview(lines.slice(0, 2400));
        } else if (isPdf && entry.size <= 25 * 1024 * 1024) {
          const buffer = await readEntryAsArrayBuffer(entry);
          if (cancelled) return;
          const proxy = await pdfjsLib.getDocument({
            data: new Uint8Array(buffer),
          }).promise;
          try {
            if (cancelled) return;
            const page = await proxy.getPage(1);
            const base = page.getViewport({ scale: 1 });
            const scale = Math.min(280 / base.width, 320 / base.height);
            const viewport = page.getViewport({ scale: Math.max(0.2, scale) });
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.floor(viewport.width));
            canvas.height = Math.max(1, Math.floor(viewport.height));
            const ctx = canvas.getContext('2d');
            if (ctx) {
              await page.render({ canvasContext: ctx, viewport, canvas })
                .promise;
              if (!cancelled) {
                setPdfPreview({
                  dataUrl: canvas.toDataURL('image/png'),
                  numPages: proxy.numPages,
                });
              }
            }
          } finally {
            await proxy.cleanup();
          }
        } else if (isDocx && entry.size <= 15 * 1024 * 1024) {
          const buffer = await readEntryAsArrayBuffer(entry);
          if (cancelled) return;
          const extracted = await mammoth.extractRawText({
            arrayBuffer: buffer,
          });
          if (cancelled) return;
          const clean = extracted.value.trim();
          const words = clean ? clean.split(/\s+/).length : 0;
          setDocxPreview({
            excerpt: clean.slice(0, 900) || '(Documento sem texto)',
            wordCount: words,
          });
        } else if (isSheet && entry.size <= 15 * 1024 * 1024) {
          const buffer = await readEntryAsArrayBuffer(entry);
          if (cancelled) return;
          const wb = XLSX.read(buffer, {
            type: 'array',
            sheetRows: 8,
            cellHTML: false,
            cellStyles: false,
          });
          if (cancelled) return;
          const firstName = wb.SheetNames[0];
          const firstSheet = firstName ? wb.Sheets[firstName] : null;
          const rawRows = firstSheet
            ? XLSX.utils.sheet_to_json<unknown[]>(firstSheet, {
                header: 1,
                raw: false,
              })
            : [];
          const previewRows = rawRows.slice(0, 7).map((r) =>
            (Array.isArray(r) ? r : [])
              .slice(0, 4)
              .map((cell) =>
                cell === null || cell === undefined ? '' : String(cell)
              )
          );
          setSheetPreview({
            sheetNames: wb.SheetNames,
            rows: previewRows,
          });
        }
      } catch {
        // Ignore quick preview errors gracefully
      } finally {
        if (!cancelled) setLoadingPreview(false);
      }
    }

    void loadQuickPreview();
    return () => {
      cancelled = true;
      if (activeObjectUrl) URL.revokeObjectURL(activeObjectUrl);
    };
  }, [
    entry,
    isAudio,
    isDocx,
    isImage,
    isPdf,
    isSheet,
    isTextPreviewable,
    isVideo,
    workspaceKey,
  ]);

  const handleComputeSha256 = async () => {
    if (entry.kind !== 'file' || hashing) return;
    setHashing(true);
    try {
      const buf = await readEntryAsArrayBuffer(entry);
      const digest = await crypto.subtle.digest('SHA-256', buf);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      setSha256(hex);
    } catch {
      setSha256('Indisponível');
    } finally {
      setHashing(false);
    }
  };

  const activeTagIds = new Set(entryMeta?.tags ?? []);

  const handleSubmitNewTag = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTagName.trim();
    if (!trimmed) return;
    onCreateTag(trimmed, newTagColor);
    setNewTagName('');
    setAddingTag(false);
  };

  return (
    <aside
      className="w-80 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 flex flex-col min-h-0"
      aria-label="Detalhes e pré-visualização rápida"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <FileTypeIcon
            category={entry.category}
            extension={entry.extension}
            className="w-4 h-4"
          />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
            {entry.name}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800"
          aria-label="Fechar painel de detalhes"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Scrollable body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Universal Quick Preview Box */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          {loadingPreview ? (
            <div className="h-44 flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400" />
              <span>Carregando prévia...</span>
            </div>
          ) : isImage && mediaUrl ? (
            <div className="ld-checkerboard flex items-center justify-center p-2 max-h-56 overflow-hidden">
              <img
                src={mediaUrl}
                alt={entry.name}
                className="max-h-52 w-auto object-contain rounded"
              />
            </div>
          ) : isVideo && mediaUrl ? (
            <video
              src={mediaUrl}
              controls
              preload="metadata"
              className="w-full max-h-48 bg-black"
            />
          ) : isAudio && mediaUrl ? (
            <div className="p-4 flex flex-col items-center gap-3">
              <FileTypeIcon
                category={entry.category}
                extension={entry.extension}
                className="w-8 h-8"
              />
              <audio src={mediaUrl} controls className="w-full h-9" />
            </div>
          ) : pdfPreview ? (
            <div className="p-2.5 bg-slate-100/70 dark:bg-slate-950/60 flex flex-col items-center gap-2">
              <img
                src={pdfPreview.dataUrl}
                alt={`Página 1 de ${entry.name}`}
                className="max-h-52 w-auto rounded border border-slate-200 dark:border-slate-700 bg-white shadow-xs"
              />
              <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                Página 1 de {pdfPreview.numPages}
              </span>
            </div>
          ) : docxPreview ? (
            <div className="p-3 space-y-2">
              <p className="text-[11px] leading-relaxed text-slate-700 dark:text-slate-300 max-h-48 overflow-hidden whitespace-pre-wrap break-words">
                {docxPreview.excerpt}
              </p>
              <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 text-[10px] text-slate-400 tabular-nums">
                Word (.docx) · ~{docxPreview.wordCount} palavras
              </div>
            </div>
          ) : sheetPreview ? (
            <div className="p-2.5 space-y-2">
              <div className="overflow-hidden rounded border border-slate-200 dark:border-slate-800">
                <table className="w-full border-collapse text-[10px] font-mono">
                  <tbody>
                    {sheetPreview.rows.length > 0 ? (
                      sheetPreview.rows.map((r, rIdx) => (
                        <tr
                          key={rIdx}
                          className={
                            rIdx === 0
                              ? 'bg-slate-100 dark:bg-slate-800 font-semibold'
                              : 'border-t border-slate-100 dark:border-slate-800'
                          }
                        >
                          {r.map((cell, cIdx) => (
                            <td
                              key={cIdx}
                              className="px-1.5 py-1 truncate max-w-[68px] text-slate-700 dark:text-slate-300 border-r last:border-r-0 border-slate-200/70 dark:border-slate-800"
                            >
                              {cell || '—'}
                            </td>
                          ))}
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td className="p-3 text-center text-slate-400">
                          Planilha vazia
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                {sheetPreview.sheetNames.length}{' '}
                {sheetPreview.sheetNames.length === 1 ? 'aba' : 'abas'}:{' '}
                {sheetPreview.sheetNames.slice(0, 3).join(', ')}
              </div>
            </div>
          ) : textPreview !== null ? (
            <pre className="p-3 text-[11px] leading-4 font-mono text-slate-700 dark:text-slate-300 max-h-52 overflow-hidden whitespace-pre-wrap break-words">
              {textPreview || '(Arquivo vazio)'}
            </pre>
          ) : (
            <div className="h-32 flex flex-col items-center justify-center gap-2 text-slate-400 dark:text-slate-500">
              {isEncryptedVault ? (
                <Lock className="w-9 h-9 text-amber-500" />
              ) : (
                <FileTypeIcon
                  category={entry.category}
                  extension={entry.extension}
                  className="w-10 h-10"
                />
              )}
              <span className="text-xs">
                {getCategoryLabel(entry.category, entry.extension)}
              </span>
            </div>
          )}
        </div>

        {/* Primary actions */}
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => onOpenEditor(entry)}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors"
          >
            {isEncryptedVault ? (
              <Unlock className="w-3.5 h-3.5" />
            ) : (
              <ExternalLink className="w-3.5 h-3.5" />
            )}
            <span>
              {entry.kind === 'directory'
                ? 'Abrir pasta'
                : isEncryptedVault
                  ? 'Descriptografar (.ldenc)'
                  : 'Abrir no Editor'}
            </span>
          </button>

          <div className="grid grid-cols-2 gap-1.5">
            {entry.kind === 'file' && (
              <button
                type="button"
                onClick={() => onToggleFavorite(entry)}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Star
                  className={`w-3.5 h-3.5 ${
                    isFavorite ? 'text-amber-500 fill-amber-500' : 'text-slate-400'
                  }`}
                />
                <span>{isFavorite ? 'Favorito' : 'Favoritar'}</span>
              </button>
            )}
            {entry.kind === 'file' && (
              <button
                type="button"
                onClick={() => onDownload(entry)}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Download className="w-3.5 h-3.5 text-slate-400" />
                <span>Baixar</span>
              </button>
            )}
            {entry.kind === 'file' && (
              <button
                type="button"
                onClick={() => onEncryptOrDecrypt(entry)}
                className="col-span-2 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {isEncryptedVault ? (
                  <>
                    <Unlock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Descriptografar Cofre AES-256</span>
                  </>
                ) : (
                  <>
                    <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    <span>Criptografar (AES-256 .ldenc)</span>
                  </>
                )}
              </button>
            )}
            {canMutate && (
              <button
                type="button"
                onClick={() => onRename(entry)}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Pencil className="w-3.5 h-3.5 text-slate-400" />
                <span>Renomear</span>
              </button>
            )}
            {canMutate && (
              <button
                type="button"
                onClick={() => onDelete(entry)}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Excluir</span>
              </button>
            )}
          </div>
        </div>

        {/* Tags section */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-slate-400" />
              <span>Etiquetas</span>
            </h3>
            <button
              type="button"
              onClick={() => setAddingTag((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              <Plus className="w-3 h-3" />
              <span>Nova</span>
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {availableTags.map((tag) => {
              const assigned = activeTagIds.has(tag.id);
              return (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => onToggleTag(entry.path, tag.id)}
                  className={`inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                    assigned
                      ? 'border-slate-900 dark:border-slate-200 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: tag.color }}
                  />
                  <span>{tag.name}</span>
                  {assigned && <Check className="w-3 h-3 shrink-0" />}
                </button>
              );
            })}
          </div>

          {addingTag && (
            <form
              onSubmit={handleSubmitNewTag}
              className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 space-y-2"
            >
              <input
                type="text"
                value={newTagName}
                onChange={(e) => setNewTagName(e.target.value)}
                placeholder="Nome da etiqueta..."
                maxLength={24}
                autoFocus
                className="w-full px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  {TAG_SWATCHES.map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      onClick={() => setNewTagColor(swatch)}
                      style={{ backgroundColor: swatch }}
                      className={`w-4 h-4 rounded-full ${
                        newTagColor === swatch
                          ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-white'
                          : ''
                      }`}
                      aria-label={`Cor ${swatch}`}
                    />
                  ))}
                </div>
                <button
                  type="submit"
                  className="px-2.5 py-1 text-[11px] font-medium rounded bg-blue-600 hover:bg-blue-700 text-white"
                >
                  Criar
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Local Notes section */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
            <StickyNote className="w-3.5 h-3.5 text-slate-400" />
            <span>Notas locais</span>
          </h3>
          <textarea
            rows={3}
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            onBlur={() => {
              if (noteDraft !== (entryMeta?.note ?? '')) {
                onUpdateNote(entry.path, noteDraft);
              }
            }}
            placeholder="Anote lembretes ou contexto sobre este item (salvo apenas no seu navegador)..."
            className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y"
          />
        </div>

        {/* Metadata list */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Propriedades
          </h3>
          <dl className="space-y-2.5 text-xs">
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Tipo</dt>
              <dd className="text-slate-900 dark:text-slate-100 font-medium mt-0.5">
                {getCategoryLabel(entry.category, entry.extension)}
              </dd>
            </div>
            {entry.kind === 'file' && (
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Tamanho</dt>
                <dd className="text-slate-900 dark:text-slate-100 font-mono tabular-nums mt-0.5">
                  {formatBytes(entry.size)}
                </dd>
              </div>
            )}
            {entry.kind === 'file' && entry.lastModified > 0 && (
              <div>
                <dt className="text-slate-500 dark:text-slate-400">
                  Última modificação
                </dt>
                <dd className="text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {formatDate(entry.lastModified)}
                </dd>
              </div>
            )}
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Caminho local</dt>
              <dd className="text-slate-700 dark:text-slate-300 font-mono text-[11px] break-all mt-0.5">
                /{entry.path}
              </dd>
            </div>
            {entry.kind === 'file' && entry.mimeType && (
              <div>
                <dt className="text-slate-500 dark:text-slate-400">MIME</dt>
                <dd className="text-slate-700 dark:text-slate-300 font-mono text-[11px] break-all mt-0.5">
                  {entry.mimeType}
                </dd>
              </div>
            )}
            {entry.kind === 'file' && (
              <div>
                <dt className="text-slate-500 dark:text-slate-400 flex items-center justify-between">
                  <span>Integridade (SHA-256)</span>
                  {sha256 && sha256 !== 'Indisponível' && (
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(sha256);
                        setCopiedHash(true);
                        setTimeout(() => setCopiedHash(false), 1800);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {copiedHash ? (
                        <Check className="w-3 h-3" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedHash ? 'Copiado' : 'Copiar'}</span>
                    </button>
                  )}
                </dt>
                <dd className="mt-1">
                  {sha256 ? (
                    <span className="font-mono text-[10px] break-all text-slate-600 dark:text-slate-300">
                      {sha256}
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={hashing}
                      onClick={() => void handleComputeSha256()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                    >
                      {hashing ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Fingerprint className="w-3 h-3 text-slate-400" />
                      )}
                      <span>
                        {hashing ? 'Calculando...' : 'Calcular SHA-256'}
                      </span>
                    </button>
                  )}
                </dd>
              </div>
            )}
            {entry.kind === 'file' && snapshotCount > 0 && (
              <div className="pt-1">
                <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                  <History className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span className="tabular-nums">
                    {snapshotCount}{' '}
                    {snapshotCount === 1
                      ? 'versão anterior salva'
                      : 'versões anteriores salvas'}
                  </span>
                </div>
              </div>
            )}
          </dl>
        </div>
      </div>
    </aside>
  );
}
