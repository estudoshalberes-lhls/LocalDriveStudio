import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  Cloud,
  Folder,
  FolderHeart,
  FolderOpen,
  HardDrive,
  Loader2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';

export interface MediaFolderOption {
  path: string;
  count: number;
}

interface MediaFolderPickerProps {
  kind: 'video' | 'music';
  /** Relative folder path inside the connected HD, or '' for whole HD */
  pinnedFolderPath: string;
  /** Optional dedicated external OS folder name when using a standalone folder */
  dedicatedFolderName?: string | null;
  /** Optional linked Google Drive folder name */
  driveFolderName?: string | null;
  /** True while indexing files inside the linked Google Drive folder */
  driveLoading?: boolean;
  /** Folders available in the connected HD with media item counts */
  folderOptions: MediaFolderOption[];
  /** Total media files across the connected HD */
  totalMediaCount: number;
  /** Label for the connected workspace root */
  rootName?: string | null;
  onSelectSubfolder: (folderPath: string) => void;
  onPickDedicatedOsFolder?: () => void;
  onClearDedicatedOsFolder?: () => void;
  onPickDriveFolder?: () => void;
  onClearDriveFolder?: () => void;
  onRefreshDriveFolder?: () => void;
  /** Visual accent theme */
  accent?: 'netflix' | 'spotify';
  /** Compact button style for topbar */
  compact?: boolean;
}

export function MediaFolderPicker({
  kind,
  pinnedFolderPath,
  dedicatedFolderName,
  driveFolderName,
  driveLoading = false,
  folderOptions,
  totalMediaCount,
  rootName,
  onSelectSubfolder,
  onPickDedicatedOsFolder,
  onClearDedicatedOsFolder,
  onPickDriveFolder,
  onClearDriveFolder,
  onRefreshDriveFolder,
  accent = 'netflix',
  compact = false,
}: MediaFolderPickerProps) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(
    null
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const updateMenuPosition = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const top = Math.min(rect.bottom + 8, window.innerHeight - 120);
    const right = Math.max(8, window.innerWidth - rect.right);
    setMenuPos({ top, right });
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setMenuPos(null);
      return;
    }
    updateMenuPosition();
    window.addEventListener('resize', updateMenuPosition);
    window.addEventListener('scroll', updateMenuPosition, true);
    return () => {
      window.removeEventListener('resize', updateMenuPosition);
      window.removeEventListener('scroll', updateMenuPosition, true);
    };
  }, [open, updateMenuPosition]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        !rootRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey, true);
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey, true);
      window.clearTimeout(id);
    };
  }, [open]);

  const filteredFolders = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const list = folderOptions.filter((f) => f.count > 0 || q.length > 0);
    if (!q) return list.slice(0, 60);
    return list.filter((f) => f.path.toLowerCase().includes(q)).slice(0, 60);
  }, [filter, folderOptions]);

  const isPinned = Boolean(driveFolderName || dedicatedFolderName || pinnedFolderPath);
  const shortLabel = driveFolderName
    ? `Drive: ${driveFolderName}`
    : dedicatedFolderName
      ? dedicatedFolderName
      : pinnedFolderPath
        ? pinnedFolderPath.split('/').pop() || pinnedFolderPath
        : 'Todo o HD';

  const mediaWord = kind === 'video' ? 'vídeos' : 'músicas';
  const accentText =
    accent === 'netflix' ? 'text-[#E50914]' : 'text-[#1DB954]';
  const accentBorder =
    accent === 'netflix'
      ? 'border-[#E50914]/50 bg-[#E50914]/15 text-white'
      : 'border-[#1DB954]/50 bg-[#1DB954]/15 text-white';

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={
          driveFolderName
            ? `Pasta do Google Drive associada: ${driveFolderName}`
            : dedicatedFolderName
              ? `Pasta fixa dedicada: ${dedicatedFolderName}`
              : pinnedFolderPath
                ? `Pasta fixa: /${pinnedFolderPath}`
                : `Lendo ${mediaWord} de todo o HD (${rootName || 'workspace'})`
        }
        className={`inline-flex items-center gap-1.5 rounded-full border text-xs font-medium transition-colors ${
          compact ? 'h-8 px-2.5' : 'h-9 px-3'
        } ${
          isPinned
            ? accentBorder
            : 'border-white/15 bg-black/45 hover:bg-white/10 text-zinc-200'
        }`}
      >
        {driveLoading ? (
          <Loader2 className={`w-3.5 h-3.5 shrink-0 animate-spin ${accentText}`} />
        ) : driveFolderName ? (
          <Cloud className={`w-3.5 h-3.5 shrink-0 ${accentText}`} />
        ) : (
          <FolderHeart
            className={`w-3.5 h-3.5 shrink-0 ${isPinned ? accentText : 'text-zinc-300'}`}
          />
        )}
        <span className="max-w-[130px] sm:max-w-[180px] truncate">
          {shortLabel}
        </span>
        <ChevronDown className="w-3.5 h-3.5 opacity-70 shrink-0" />
      </button>

      {open &&
        menuPos &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={`Selecionar pasta fixa de ${mediaWord}`}
            style={{ top: menuPos.top, right: menuPos.right }}
            className="fixed z-[120] w-80 max-w-[90vw] rounded-xl border border-white/15 bg-[#181818] shadow-[0_20px_60px_rgba(0,0,0,0.92)] overflow-hidden"
          >
          <div className="px-3.5 py-2.5 border-b border-white/10">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-white">
                Pasta fixa de {mediaWord}
              </span>
              {isPinned && (
                <button
                  type="button"
                  onClick={() => {
                    onClearDriveFolder?.();
                    onClearDedicatedOsFolder?.();
                    onSelectSubfolder('');
                    setOpen(false);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white"
                >
                  <X className="w-3 h-3" />
                  <span>Resetar</span>
                </button>
              )}
            </div>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              Escolha uma pasta do PC ou associe uma pasta do Google Drive.
            </p>
          </div>

          {/* Search box */}
          <div className="p-2.5 border-b border-white/10">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={inputRef}
                type="text"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Buscar pasta..."
                className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-white/5 border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
              />
            </div>
          </div>

          {/* Options list */}
          <div className="max-h-64 overflow-y-auto py-1.5">
            {driveFolderName && (
              <div className="mx-2 mb-1.5 px-2.5 py-2 rounded-lg bg-white/10 border border-white/15 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Cloud className={`w-4 h-4 shrink-0 ${accentText}`} />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">
                      {driveFolderName}
                    </div>
                    <div className="text-[10px] text-zinc-400">
                      {driveLoading
                        ? 'Sincronizando lista do Drive...'
                        : 'Pasta do Google Drive (ativa)'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {onRefreshDriveFolder && (
                    <button
                      type="button"
                      disabled={driveLoading}
                      onClick={() => onRefreshDriveFolder()}
                      title="Atualizar arquivos do Drive"
                      className="p-1 rounded bg-white/10 hover:bg-white/20 text-zinc-200 disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${driveLoading ? 'animate-spin' : ''}`}
                      />
                    </button>
                  )}
                  {onClearDriveFolder && (
                    <button
                      type="button"
                      onClick={() => {
                        onClearDriveFolder();
                        setOpen(false);
                      }}
                      className="text-[11px] px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-zinc-200"
                    >
                      Sair
                    </button>
                  )}
                </div>
              </div>
            )}

            {dedicatedFolderName && !driveFolderName && (
              <div className="mx-2 mb-1.5 px-2.5 py-2 rounded-lg bg-white/10 border border-white/15 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <FolderOpen className={`w-4 h-4 shrink-0 ${accentText}`} />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">
                      {dedicatedFolderName}
                    </div>
                    <div className="text-[10px] text-zinc-400">
                      Pasta dedicada do PC (ativa)
                    </div>
                  </div>
                </div>
                {onClearDedicatedOsFolder && (
                  <button
                    type="button"
                    onClick={() => {
                      onClearDedicatedOsFolder();
                      setOpen(false);
                    }}
                    className="text-[11px] px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-zinc-200 shrink-0"
                  >
                    Sair
                  </button>
                )}
              </div>
            )}

            {/* Whole HD option */}
            <button
              type="button"
              onClick={() => {
                onClearDriveFolder?.();
                onClearDedicatedOsFolder?.();
                onSelectSubfolder('');
                setOpen(false);
              }}
              className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-white/10 transition-colors"
            >
              <span className="flex items-center gap-2 min-w-0 text-zinc-200">
                <HardDrive className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                <span className="truncate font-medium">
                  Todo o HD {rootName ? `(${rootName})` : ''}
                </span>
              </span>
              <span className="flex items-center gap-1.5 shrink-0 tabular-nums text-[11px] text-zinc-400">
                <span>{totalMediaCount}</span>
                {!isPinned && <Check className={`w-3.5 h-3.5 ${accentText}`} />}
              </span>
            </button>

            {filteredFolders.length > 0 && (
              <div className="my-1 border-t border-white/10" />
            )}

            {filteredFolders.map((opt) => {
              const active =
                !driveFolderName &&
                !dedicatedFolderName &&
                pinnedFolderPath === opt.path;
              return (
                <button
                  key={opt.path}
                  type="button"
                  onClick={() => {
                    onClearDriveFolder?.();
                    onClearDedicatedOsFolder?.();
                    onSelectSubfolder(opt.path);
                    setOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors ${
                    active
                      ? 'bg-white/10 text-white font-semibold'
                      : 'text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Folder
                      className={`w-3.5 h-3.5 shrink-0 ${
                        active ? accentText : 'text-zinc-400'
                      }`}
                    />
                    <span className="truncate" title={opt.path}>
                      /{opt.path}
                    </span>
                  </span>
                  <span className="flex items-center gap-1.5 shrink-0 tabular-nums text-[11px] text-zinc-400">
                    <span>{opt.count}</span>
                    {active && <Check className={`w-3.5 h-3.5 ${accentText}`} />}
                  </span>
                </button>
              );
            })}

            {filteredFolders.length === 0 && (
              <p className="px-3 py-4 text-center text-xs text-zinc-500">
                Nenhuma pasta local com {mediaWord} encontrada.
              </p>
            )}
          </div>

          {(onPickDedicatedOsFolder || onPickDriveFolder) && (
            <div className="p-2 border-t border-white/10 bg-black/30 space-y-1.5">
              {onPickDriveFolder && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onPickDriveFolder();
                  }}
                  className="w-full h-8 px-3 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Cloud className={`w-3.5 h-3.5 ${accentText}`} />
                  <span>Associar pasta do Google Drive...</span>
                </button>
              )}
              {onPickDedicatedOsFolder && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onPickDedicatedOsFolder();
                  }}
                  className="w-full h-8 px-3 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <FolderOpen className={`w-3.5 h-3.5 ${accentText}`} />
                  <span>Escolher outra pasta fixa no PC...</span>
                </button>
              )}
            </div>
          )}
        </div>,
          document.body
        )}
    </div>
  );
}

