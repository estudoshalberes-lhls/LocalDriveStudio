import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Disc3,
  Image as ImageIcon,
  Loader2,
  Music,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { readEntryFile } from '../services/fileSystem';
import {
  prepareCoverArtBytes,
  readMp3Tags,
  writeMp3Tags,
} from '../services/mp3Tags';
import type { LocalEntry, Mp3Id3Metadata } from '../types/files';

interface TrackTagRow {
  entry: LocalEntry;
  checked: boolean;
  meta: Mp3Id3Metadata;
  loading: boolean;
}

interface BatchAudioTagsModalProps {
  entries: LocalEntry[];
  canWriteDirect: boolean;
  onClose: () => void;
  onSaveAudioEntry: (entry: LocalEntry, updatedBlob: Blob) => Promise<void>;
  onNotify?: (toast: {
    type: 'success' | 'error' | 'info' | 'warning';
    title: string;
    description?: string;
  }) => void;
}

export function BatchAudioTagsModal({
  entries,
  canWriteDirect,
  onClose,
  onSaveAudioEntry,
  onNotify,
}: BatchAudioTagsModalProps) {
  const [rows, setRows] = useState<TrackTagRow[]>(() =>
    entries
      .filter((e) => e.kind === 'file' && e.extension.toLowerCase() === 'mp3')
      .map((entry) => ({
        entry,
        checked: true,
        loading: true,
        meta: {
          title: entry.name.replace(/\.mp3$/i, ''),
          artist: '',
          album: '',
          year: '',
          track: '',
          lyrics: '',
          coverDataUrl: null,
          coverMime: null,
          coverBytes: null,
        },
      }))
  );

  // Batch fields with opt-in checkboxes
  const [applyArtist, setApplyArtist] = useState(true);
  const [artist, setArtist] = useState('');
  const [applyAlbum, setApplyAlbum] = useState(true);
  const [album, setAlbum] = useState('');
  const [applyYear, setApplyYear] = useState(false);
  const [year, setYear] = useState('');
  const [autoNumberTracks, setAutoNumberTracks] = useState(false);
  const [coverMode, setCoverMode] = useState<'keep' | 'replace' | 'clear'>('keep');
  const [newCover, setNewCover] = useState<{
    bytes: Uint8Array;
    mime: string;
    dataUrl: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState('');
  const coverInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (entry.extension.toLowerCase() !== 'mp3') continue;
        try {
          const file = await readEntryFile(entry);
          const meta = await readMp3Tags(file);
          if (cancelled) return;
          setRows((prev) =>
            prev.map((row) =>
              row.entry.path === entry.path
                ? { ...row, meta, loading: false }
                : row
            )
          );
          // Prefill first detected artist/album/year
          if (i === 0) {
            if (meta.artist) setArtist((v) => v || meta.artist);
            if (meta.album) setAlbum((v) => v || meta.album);
            if (meta.year) setYear((v) => v || meta.year);
          }
        } catch {
          if (cancelled) return;
          setRows((prev) =>
            prev.map((row) =>
              row.entry.path === entry.path ? { ...row, loading: false } : row
            )
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [entries]);

  const handlePickCover = async (file: File) => {
    try {
      const prepared = await prepareCoverArtBytes(file);
      setNewCover(prepared);
      setCoverMode('replace');
    } catch (err) {
      onNotify?.({
        type: 'error',
        title: 'Capa inválida',
        description:
          err instanceof Error ? err.message : 'Escolha uma imagem JPG ou PNG.',
      });
    }
  };

  const checkedRows = rows.filter((r) => r.checked);

  const handleApplyAll = async () => {
    if (checkedRows.length === 0) return;
    setSaving(true);
    let updatedCount = 0;
    try {
      for (let i = 0; i < checkedRows.length; i++) {
        const row = checkedRows[i];
        setProgress(
          `Gravando ID3 (${i + 1}/${checkedRows.length}): ${row.entry.name}`
        );
        const file = await readEntryFile(row.entry);
        const nextMeta: Mp3Id3Metadata = {
          ...row.meta,
          title: row.meta.title || row.entry.name.replace(/\.mp3$/i, ''),
          artist: applyArtist ? artist.trim() : row.meta.artist,
          album: applyAlbum ? album.trim() : row.meta.album,
          year: applyYear ? year.trim() : row.meta.year,
          track: autoNumberTracks
            ? `${i + 1}/${checkedRows.length}`
            : row.meta.track,
          coverBytes:
            coverMode === 'replace' && newCover
              ? newCover.bytes
              : coverMode === 'clear'
                ? null
                : row.meta.coverBytes,
          coverMime:
            coverMode === 'replace' && newCover
              ? newCover.mime
              : coverMode === 'clear'
                ? null
                : row.meta.coverMime,
          coverDataUrl:
            coverMode === 'replace' && newCover
              ? newCover.dataUrl
              : coverMode === 'clear'
                ? null
                : row.meta.coverDataUrl,
        };
        const updatedBlob = await writeMp3Tags(file, nextMeta);
        await onSaveAudioEntry(row.entry, updatedBlob);
        updatedCount += 1;
      }

      onNotify?.({
        type: 'success',
        title: `Tags ID3 atualizadas em ${updatedCount} faixa(s)`,
        description: canWriteDirect
          ? 'Os arquivos MP3 foram salvos diretamente no HD local.'
          : 'As cópias atualizadas foram baixadas.',
      });
      onClose();
    } catch (err) {
      onNotify?.({
        type: 'error',
        title: 'Erro ao gravar tags MP3 em lote',
        description: err instanceof Error ? err.message : 'Tente novamente.',
      });
    } finally {
      setSaving(false);
      setProgress('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Tags MP3 em Lote"
    >
      <div className="w-full max-w-3xl max-h-[88vh] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <Disc3 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                Tags MP3 / Áudio em Lote
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Edite artista, álbum, ano, numeração e capa de um álbum inteiro
                simultaneamente
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Fechar Tags MP3 em Lote"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Batch fields grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800">
            <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={applyArtist}
                    onChange={(e) => setApplyArtist(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>Artista</span>
                </label>
                <input
                  type="text"
                  disabled={!applyArtist}
                  value={artist}
                  onChange={(e) => setArtist(e.target.value)}
                  placeholder="Ex.: Legião Urbana"
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 disabled:opacity-45 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="space-y-1">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={applyAlbum}
                    onChange={(e) => setApplyAlbum(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>Álbum</span>
                </label>
                <input
                  type="text"
                  disabled={!applyAlbum}
                  value={album}
                  onChange={(e) => setAlbum(e.target.value)}
                  placeholder="Ex.: Acústico MTV"
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 disabled:opacity-45 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="space-y-1">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={applyYear}
                    onChange={(e) => setApplyYear(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>Ano</span>
                </label>
                <input
                  type="text"
                  disabled={!applyYear}
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  placeholder="Ex.: 1999"
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-slate-100 disabled:opacity-45 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="flex items-end pb-1">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoNumberTracks}
                    onChange={(e) => setAutoNumberTracks(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>Auto-numerar faixas (1/N, 2/N...)</span>
                </label>
              </div>
            </div>

            {/* Album Cover box */}
            <div className="flex flex-col items-center justify-center gap-2 p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
              <div className="w-20 h-20 rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800 flex items-center justify-center border border-slate-200 dark:border-slate-700">
                {coverMode === 'replace' && newCover ? (
                  <img
                    src={newCover.dataUrl}
                    alt="Nova capa"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <ImageIcon className="w-7 h-7 text-slate-400" />
                )}
              </div>
              <input
                ref={coverInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void handlePickCover(f);
                }}
              />
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => coverInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-medium"
                >
                  <Upload className="w-3 h-3" />
                  <span>Capa</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewCover(null);
                    setCoverMode(coverMode === 'clear' ? 'keep' : 'clear');
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-medium ${
                    coverMode === 'clear'
                      ? 'border-red-400 bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Trash2 className="w-3 h-3" />
                  <span>{coverMode === 'clear' ? 'Remover capa' : 'Limpar'}</span>
                </button>
              </div>
              <span className="text-[10px] text-slate-400">
                {coverMode === 'keep'
                  ? 'Manter capas atuais'
                  : coverMode === 'replace'
                    ? 'Aplicar nova capa em todas'
                    : 'Remover capas existentes'}
              </span>
            </div>
          </div>

          {/* Tracks table */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
            {rows.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Nenhum arquivo .mp3 encontrado para edição de tags ID3 em lote.
              </div>
            ) : (
              rows.map((row, idx) => (
                <div
                  key={row.entry.path}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setRows((prev) =>
                        prev.map((r) =>
                          r.entry.path === row.entry.path
                            ? { ...r, checked: !r.checked }
                            : r
                        )
                      )
                    }
                    className="flex items-center gap-3 min-w-0 flex-1 text-left"
                  >
                    <span
                      className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                        row.checked
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'border-slate-300 dark:border-slate-600'
                      }`}
                    >
                      {row.checked && <Check className="w-3 h-3" />}
                    </span>
                    {row.meta.coverDataUrl ? (
                      <img
                        src={row.meta.coverDataUrl}
                        alt=""
                        className="w-8 h-8 rounded object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                      />
                    ) : (
                      <div className="w-8 h-8 rounded bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                        <Music className="w-4 h-4 text-slate-400" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {row.meta.title || row.entry.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                        {row.loading
                          ? 'Lendo tags ID3...'
                          : [
                              row.meta.artist || 'Sem artista',
                              row.meta.album || 'Sem álbum',
                              row.meta.year || '',
                              autoNumberTracks
                                ? `Faixa ${idx + 1}/${checkedRows.length}`
                                : row.meta.track
                                  ? `Faixa ${row.meta.track}`
                                  : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                      </div>
                    </div>
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
          <div className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
            {progress ||
              `${checkedRows.length} de ${rows.length} faixa(s) MP3 selecionada(s)`}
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
              disabled={saving || checkedRows.length === 0}
              onClick={() => void handleApplyAll()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white transition-colors"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>
                {saving ? 'Gravando...' : 'Aplicar Tags em Lote'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
