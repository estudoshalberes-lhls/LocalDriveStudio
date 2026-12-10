import { useEffect, useRef, useState } from 'react';
import { Check, ChevronsUpDown, FolderOpen, FolderPlus, HardDrive, SquarePlus, X } from 'lucide-react';
import type { PermissionMode, WorkspaceRecord } from '../types/files';

interface FolderSwitcherProps {
  rootName: string | null;
  permissionMode: PermissionMode;
  workspaces: WorkspaceRecord[];
  activeWorkspaceId: string | null;
  onSelectWorkspace: (workspace: WorkspaceRecord) => void;
  onOpenWorkspaceInNewTab?: (workspace: WorkspaceRecord) => void;
  onRemoveWorkspace: (workspaceId: string) => void;
  onConnectFolder: () => void;
  onFallbackFolder: () => void;
  onDone?: () => void;
}

/**
 * Current-folder switcher at the top of the sidebar: shows which folder is
 * open and holds every way to change it (saved folders, connect, copy mode).
 */
export function FolderSwitcher({
  rootName,
  permissionMode,
  workspaces,
  activeWorkspaceId,
  onSelectWorkspace,
  onOpenWorkspaceInNewTab,
  onRemoveWorkspace,
  onConnectFolder,
  onFallbackFolder,
  onDone,
}: FolderSwitcherProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const hasFolder = Boolean(rootName) && permissionMode !== 'disconnected';

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const run = (fn: () => void) => {
    setOpen(false);
    fn();
    onDone?.();
  };

  if (!hasFolder && workspaces.length === 0) {
    return (
      <button
        type="button"
        onClick={() => run(onConnectFolder)}
        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-xl ld-btn-primary"
      >
        <FolderPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
        Escolher pasta…
      </button>
    );
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl border border-slate-200/85 dark:border-white/[0.09] bg-white/75 dark:bg-white/[0.045] hover:bg-white/95 dark:hover:bg-white/[0.08] hover:border-blue-300/70 dark:hover:border-blue-400/35 text-left transition-all shadow-[inset_0_1px_0_rgba(255,255,255,0.75)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
      >
        <HardDrive className="w-4 h-4 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] text-slate-500 dark:text-slate-400">
            {hasFolder ? 'Pasta aberta' : 'Nenhuma pasta aberta'}
          </span>
          <span className="block font-mono text-[13px] font-medium text-slate-900 dark:text-slate-100 truncate">
            {hasFolder ? rootName : 'Escolher pasta…'}
          </span>
        </span>
        <ChevronsUpDown className="w-4 h-4 shrink-0 text-slate-400" aria-hidden="true" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Trocar de pasta"
          className="absolute left-0 right-0 mt-1.5 p-1.5 rounded-xl border ld-glass-popover ld-animate-pop z-50"
        >
          {workspaces.length > 0 && (
            <>
              <p className="px-2.5 pt-1 pb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Pastas salvas
              </p>
              <div className="max-h-64 overflow-y-auto space-y-0.5">
                {workspaces.map((ws) => {
                  const active = ws.id === activeWorkspaceId && permissionMode !== 'fallback';
                  return (
                    <div
                      key={ws.id}
                      className={`group flex items-center gap-1 pr-1.5 rounded-lg ld-nav-item ${
                        active ? 'ld-nav-item-active font-medium' : ''
                      }`}
                    >
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        onClick={() => run(() => onSelectWorkspace(ws))}
                        className="flex-1 min-w-0 flex items-center gap-2 px-2.5 py-1.5 text-left"
                      >
                        <Check className={`w-3.5 h-3.5 shrink-0 text-blue-600 dark:text-blue-400 ${active ? '' : 'invisible'}`} />
                        <span className="font-mono text-[13px] text-slate-800 dark:text-slate-100 truncate">{ws.name}</span>
                      </button>
                      {onOpenWorkspaceInNewTab && (
                        <button
                          type="button"
                          onClick={() => run(() => onOpenWorkspaceInNewTab(ws))}
                          className="p-1 rounded text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                          title={`Abrir "${ws.name}" em uma nova aba`}
                          aria-label={`Abrir ${ws.name} em nova aba`}
                        >
                          <SquarePlus className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onRemoveWorkspace(ws.id)}
                        className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                        title="Tirar da lista (a pasta continua no computador)"
                        aria-label={`Tirar ${ws.name} da lista`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
              <div className="my-1.5 border-t border-slate-100 dark:border-slate-800" />
            </>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => run(onConnectFolder)}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-[13px] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <FolderPlus className="w-3.5 h-3.5 shrink-0 text-slate-500" aria-hidden="true" />
            Conectar outra pasta…
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => run(onFallbackFolder)}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-[13px] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <FolderOpen className="w-3.5 h-3.5 shrink-0 text-slate-500" aria-hidden="true" />
            Abrir pasta em modo cópia…
          </button>
        </div>
      )}
    </div>
  );
}
