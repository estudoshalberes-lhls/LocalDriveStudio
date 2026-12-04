import { useEffect, useMemo, useRef, useState } from 'react';
import { Film, FolderTree, Sparkles, Tv, X } from 'lucide-react';
import { assignVideoFolder, removeVideoFolder, type VideoFolderMap, type VideoKind } from '../utils/videoLibrary';

const CATEGORIES: { kind: VideoKind; label: string; hint: string; icon: typeof Film }[] = [
  { kind: 'movie', label: 'Filmes', hint: 'Cada subpasta (ou arquivo) é um filme.', icon: Film },
  { kind: 'series', label: 'Séries', hint: 'Cada subpasta é uma série; cada pasta dentro dela, uma temporada.', icon: Tv },
  { kind: 'anime', label: 'Animes', hint: 'Cada subpasta é um anime; cada pasta dentro dela, uma temporada.', icon: Sparkles },
];

interface Props {
  open: boolean;
  onClose: () => void;
  value: VideoFolderMap;
  onChange: (next: VideoFolderMap) => void;
  /** Folders that contain videos (paths inside the connected folder). */
  folders: string[];
  rootName?: string | null;
}

export function VideoCategoryFolders({ open, onClose, value, onChange, folders, rootName }: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [picking, setPicking] = useState<Record<VideoKind, string>>({ movie: '', series: '', anime: '' });

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    dialogRef.current?.querySelector<HTMLElement>('select')?.focus();
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, open]);

  const owner = useMemo(() => {
    const m = new Map<string, VideoKind>();
    for (const c of CATEGORIES) for (const f of value[c.kind]) m.set(f.toLowerCase(), c.kind);
    return m;
  }, [value]);

  if (!open) return null;
  const labelOf = (kind: VideoKind) => CATEGORIES.find((c) => c.kind === kind)!.label;
  const display = (p: string) => `${rootName ? rootName + ' / ' : ''}${p.split('/').join(' / ')}`;

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ld-cat-title"
        className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-lg bg-[#181818] text-white shadow-2xl border border-white/10"
      >
        <div className="flex items-start justify-between gap-4 px-5 pt-5">
          <div>
            <h2 id="ld-cat-title" className="text-lg font-bold flex items-center gap-2">
              <FolderTree className="w-5 h-5 text-zinc-300" aria-hidden="true" /> Pastas de cada categoria
            </h2>
            <p className="mt-1 text-sm text-zinc-400">
              Indique onde ficam seus filmes, séries e animes para que não se misturem. O que estiver fora dessas
              pastas continua sendo reconhecido automaticamente.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/10">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4">
          {CATEGORIES.map(({ kind, label, hint, icon: Icon }) => {
            const selectId = `ld-cat-${kind}`;
            return (
              <section key={kind} aria-labelledby={`${selectId}-h`} className="rounded-md bg-white/[0.04] border border-white/10 p-3">
                <h3 id={`${selectId}-h`} className="text-sm font-semibold flex items-center gap-2">
                  <Icon className="w-4 h-4 text-zinc-300" aria-hidden="true" /> {label}
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">{hint}</p>
                {value[kind].length > 0 ? (
                  <ul className="mt-2 space-y-1">
                    {value[kind].map((f) => (
                      <li key={f} className="flex items-center justify-between gap-2 rounded bg-black/30 px-2.5 py-1.5 text-sm">
                        <span className="truncate" title={display(f)}>{display(f)}</span>
                        <button
                          type="button"
                          onClick={() => onChange(removeVideoFolder(value, kind, f))}
                          aria-label={`Remover ${f} de ${label}`}
                          className="shrink-0 w-6 h-6 rounded flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-xs text-zinc-400">Nenhuma pasta definida (reconhecimento automático).</p>
                )}
                <div className="mt-2 flex gap-2">
                  <label htmlFor={selectId} className="sr-only">Adicionar pasta em {label}</label>
                  <select
                    id={selectId}
                    value={picking[kind]}
                    onChange={(e) => setPicking((p) => ({ ...p, [kind]: e.target.value }))}
                    className="min-w-0 flex-1 h-9 rounded-md bg-[#242424] border border-white/20 px-2 text-sm text-white focus:outline-none focus:border-white"
                  >
                    <option value="">Escolher pasta…</option>
                    {folders.map((f) => {
                      const o = owner.get(f.toLowerCase());
                      return (
                        <option key={f} value={f}>
                          {'  '.repeat(f.split('/').length - 1)}
                          {f.split('/').pop()}
                          {o ? ` (em ${labelOf(o)})` : ''}
                        </option>
                      );
                    })}
                  </select>
                  <button
                    type="button"
                    disabled={!picking[kind]}
                    onClick={() => {
                      onChange(assignVideoFolder(value, kind, picking[kind]));
                      setPicking((p) => ({ ...p, [kind]: '' }));
                    }}
                    className="h-9 px-3 rounded-md bg-white text-black text-sm font-semibold disabled:opacity-40 hover:bg-zinc-200"
                  >
                    Adicionar
                  </button>
                </div>
              </section>
            );
          })}
          <p className="text-xs text-zinc-400">
            Exemplo: em <span className="text-zinc-300">Animes › Boruto › Two Blue Vortex</span>, “Boruto” vira um anime e
            cada pasta dentro dele, uma temporada. Uma pasta só pode estar em uma categoria.
          </p>
        </div>
        <div className="px-5 pb-5 flex justify-end">
          <button type="button" onClick={onClose} className="h-9 px-4 rounded-md bg-red-600 hover:bg-red-700 text-sm font-semibold">
            Concluir
          </button>
        </div>
      </div>
    </div>
  );
}
