import { useEffect, useState } from 'react';
import {
  Check,
  Download,
  ExternalLink,
  History,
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
import { readEntryAsText, readEntryFile } from '../services/fileSystem';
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
  isImageExtension,
} from '../utils/fileHelpers';
import { FileTypeIcon } from './FileTypeIcon';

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
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [snapshotCount, setSnapshotCount] = useState(0);
  const [loadingPreview, setLoadingPreview] = useState(false);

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
  const isTextPreviewable =
    entry.kind === 'file' && (entry.editorKind === 'text' || ext === 'csv');

  useEffect(() => {
    let cancelled = false;
    let activeObjectUrl: string | null = null;

    async function loadQuickPreview() {
      setImageUrl(null);
      setTextPreview(null);
      setSnapshotCount(0);

      if (entry.kind !== 'file') return;

      void loadFileSnapshots(workspaceKey, entry.path).then((snaps) => {
        if (!cancelled) setSnapshotCount(snaps.length);
      });

      if (!isImage && !isTextPreviewable) return;
      setLoadingPreview(true);
      try {
        if (isImage) {
          const file = await readEntryFile(entry);
          if (cancelled) return;
          activeObjectUrl = URL.createObjectURL(file);
          setImageUrl(activeObjectUrl);
        } else if (isTextPreviewable) {
          const raw = await readEntryAsText(entry);
          if (cancelled) return;
          const lines = raw.split('\n').slice(0, 32).join('\n');
          setTextPreview(lines.slice(0, 2400));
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
  }, [entry, isImage, isTextPreviewable, workspaceKey]);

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
        {/* Quick preview box */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          {loadingPreview ? (
            <div className="h-44 animate-pulse bg-slate-100 dark:bg-slate-800" />
          ) : imageUrl ? (
            <div className="ld-checkerboard flex items-center justify-center p-2 max-h-56 overflow-hidden">
              <img
                src={imageUrl}
                alt={entry.name}
                className="max-h-52 w-auto object-contain rounded"
              />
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
