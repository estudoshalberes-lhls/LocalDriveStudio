import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Folder, FolderOpen, Lock, Pin, Search, X } from 'lucide-react';

export interface FolderTreeNode {
  name: string;
  path: string;
  children: FolderTreeNode[];
}

interface FolderTreeProps {
  nodes: FolderTreeNode[];
  rootName: string;
  /** Path of the folder open in the explorer ('' = root), or null when another section is shown. */
  currentPath: string | null;
  expanded: Set<string>;
  onToggle: (path: string) => void;
  onSetExpanded: (paths: Set<string>) => void;
  onOpen: (path: string) => void;
  loading?: boolean;
  lockedPaths?: Set<string>;
  pinnedPaths?: Set<string>;
  onTogglePin?: (path: string) => void;
  dropTargetPath?: string | null;
  onDragOverFolder?: (e: React.DragEvent, path: string) => void;
  onDragLeaveFolder?: (path: string) => void;
  onDropOnFolder?: (e: React.DragEvent, path: string) => void;
}

interface VisibleRow {
  node: FolderTreeNode;
  depth: number;
  parentPath: string | null;
}

function flattenVisible(nodes: FolderTreeNode[], expanded: Set<string>, depth = 0, parent: string | null = null, out: VisibleRow[] = []) {
  for (const node of nodes) {
    out.push({ node, depth, parentPath: parent });
    if (node.children.length && expanded.has(node.path)) flattenVisible(node.children, expanded, depth + 1, node.path, out);
  }
  return out;
}

function collectAll(nodes: FolderTreeNode[], out: FolderTreeNode[] = []) {
  for (const n of nodes) {
    out.push(n);
    collectAll(n.children, out);
  }
  return out;
}

const normalize = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Folder tree for the connected folder, following the WAI-ARIA tree pattern:
 * one tab stop, arrows move/expand/collapse, Enter opens, Home/End jump.
 */
export function FolderTree({
  nodes,
  rootName,
  currentPath,
  expanded,
  onToggle,
  onSetExpanded,
  onOpen,
  loading,
  lockedPaths,
  pinnedPaths,
  onTogglePin,
  dropTargetPath,
  onDragOverFolder,
  onDragLeaveFolder,
  onDropOnFolder,
}: FolderTreeProps) {
  const [query, setQuery] = useState('');
  const [focusPath, setFocusPath] = useState<string | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);

  const all = useMemo(() => collectAll(nodes), [nodes]);
  const rows = useMemo(() => flattenVisible(nodes, expanded), [nodes, expanded]);
  const matches = useMemo(() => {
    const q = normalize(query.trim());
    if (!q) return null;
    return all.filter((n) => normalize(n.name).includes(q)).slice(0, 50);
  }, [all, query]);

  const activePath = focusPath && rows.some((r) => r.node.path === focusPath) ? focusPath : (rows.find((r) => r.node.path === currentPath)?.node.path ?? rows[0]?.node.path ?? null);

  // Keep the open folder visible when navigation changes it.
  useEffect(() => {
    if (currentPath == null) return;
    const el = treeRef.current?.querySelector<HTMLElement>(`[data-tree-path="${CSS.escape(currentPath)}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [currentPath, rows.length]);

  const focusRow = (path: string) => {
    setFocusPath(path);
    requestAnimationFrame(() => treeRef.current?.querySelector<HTMLElement>(`[data-tree-path="${CSS.escape(path)}"]`)?.focus());
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>, row: VisibleRow, index: number) => {
    const { node } = row;
    const hasChildren = node.children.length > 0;
    const isOpen = expanded.has(node.path);
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (rows[index + 1]) focusRow(rows[index + 1].node.path);
        break;
      case 'ArrowUp':
        e.preventDefault();
        if (rows[index - 1]) focusRow(rows[index - 1].node.path);
        break;
      case 'ArrowRight':
        e.preventDefault();
        if (hasChildren && !isOpen) onToggle(node.path);
        else if (hasChildren && isOpen) focusRow(node.children[0].path);
        break;
      case 'ArrowLeft':
        e.preventDefault();
        if (hasChildren && isOpen) onToggle(node.path);
        else if (row.parentPath) focusRow(row.parentPath);
        break;
      case 'Home':
        e.preventDefault();
        if (rows[0]) focusRow(rows[0].node.path);
        break;
      case 'End':
        e.preventDefault();
        if (rows.length) focusRow(rows[rows.length - 1].node.path);
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        onOpen(node.path);
        break;
    }
  };

  if (nodes.length === 0) {
    return (
      <p className="px-3 py-1.5 text-xs text-slate-500 dark:text-slate-400">
        {loading ? 'Lendo as pastas…' : 'Esta pasta não tem subpastas.'}
      </p>
    );
  }

  const anyExpandable = all.some((n) => n.children.length > 0);
  const allOpen = anyExpandable && all.every((n) => !n.children.length || expanded.has(n.path));

  return (
    <div className="mt-1">
      <div className="flex items-center gap-1 px-1 pb-1.5">
        {all.length > 6 && (
          <label className="relative flex-1 min-w-0">
            <span className="sr-only">Filtrar pastas</span>
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filtrar pastas"
              className="w-full h-8 pl-7 pr-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[13px] text-slate-800 dark:text-slate-100 placeholder:text-slate-400"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-1 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label="Limpar filtro"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </label>
        )}
        {anyExpandable && !matches && (
          <button
            type="button"
            onClick={() => onSetExpanded(allOpen ? new Set() : new Set(all.filter((n) => n.children.length).map((n) => n.path)))}
            className="ml-auto p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800/70"
            title={allOpen ? 'Recolher todas as pastas' : 'Expandir todas as pastas'}
            aria-label={allOpen ? 'Recolher todas as pastas' : 'Expandir todas as pastas'}
          >
            {allOpen ? <ChevronsDownUp className="w-3.5 h-3.5" /> : <ChevronsUpDown className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>

      {matches ? (
        <ul aria-label="Pastas encontradas" className="space-y-0.5">
          {matches.length === 0 && (
            <li className="px-3 py-1.5 text-xs text-slate-500 dark:text-slate-400">Nenhuma pasta com “{query}”.</li>
          )}
          {matches.map((n) => {
            const parent = n.path.includes('/') ? n.path.slice(0, n.path.lastIndexOf('/')) : rootName;
            return (
              <li key={n.path}>
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    onOpen(n.path);
                  }}
                  className="w-full flex items-start gap-2 px-2 py-1.5 rounded-lg text-left hover:bg-slate-200/60 dark:hover:bg-slate-800/70"
                >
                  <Folder className="w-4 h-4 mt-0.5 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block text-[13px] text-slate-800 dark:text-slate-100 truncate">{n.name}</span>
                    <span className="block font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">{parent}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div ref={treeRef} role="tree" aria-label={`Pastas de ${rootName}`}>
          {rows.map((row, index) => {
            const { node, depth } = row;
            const hasChildren = node.children.length > 0;
            const isOpen = hasChildren && expanded.has(node.path);
            const isCurrent = currentPath === node.path;
            const isDrop = dropTargetPath === node.path;
            const isPinned = pinnedPaths?.has(node.path) ?? false;
            return (
              <div
                key={node.path}
                role="treeitem"
                aria-level={depth + 1}
                aria-expanded={hasChildren ? isOpen : undefined}
                aria-selected={isCurrent}
                aria-label={node.name}
                tabIndex={activePath === node.path ? 0 : -1}
                data-tree-path={node.path}
                onFocus={() => setFocusPath(node.path)}
                onKeyDown={(e) => onKeyDown(e, row, index)}
                onClick={() => onOpen(node.path)}
                onDragOver={onDragOverFolder ? (e) => onDragOverFolder(e, node.path) : undefined}
                onDragLeave={onDragLeaveFolder ? () => onDragLeaveFolder(node.path) : undefined}
                onDrop={onDropOnFolder ? (e) => onDropOnFolder(e, node.path) : undefined}
                className={`group relative flex items-center gap-1.5 h-8 pr-1.5 rounded-lg text-[13px] cursor-pointer select-none ${
                  isDrop
                    ? 'bg-blue-100 dark:bg-blue-900/70 text-blue-800 dark:text-blue-200 ring-1 ring-blue-500'
                    : isCurrent
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-200 font-medium'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/70'
                }`}
                style={{ paddingLeft: 4 + depth * 16 }}
                title={node.path}
              >
                {/* Indent guides: one line per ancestor level */}
                {Array.from({ length: depth }, (_, i) => (
                  <span
                    key={i}
                    aria-hidden="true"
                    className="absolute top-0 bottom-0 w-px bg-slate-200 dark:bg-slate-800"
                    style={{ left: 13 + i * 16 }}
                  />
                ))}
                <span
                  aria-hidden="true"
                  onClick={(e) => {
                    if (!hasChildren) return;
                    e.stopPropagation();
                    onToggle(node.path);
                  }}
                  className={`relative z-10 w-5 h-5 shrink-0 flex items-center justify-center rounded ${hasChildren ? 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-300/50 dark:hover:bg-slate-700' : ''}`}
                >
                  {hasChildren ? isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" /> : null}
                </span>
                {isOpen || isCurrent ? (
                  <FolderOpen className="w-4 h-4 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                ) : (
                  <Folder className="w-4 h-4 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                )}
                <span className="truncate flex-1">{node.name}</span>
                {lockedPaths?.has(node.path) && <Lock className="w-3 h-3 shrink-0 text-amber-600 dark:text-amber-400" aria-label="Pasta bloqueada" />}
                {onTogglePin && (
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePin(node.path);
                    }}
                    className={`p-1 rounded shrink-0 ${
                      isPinned ? 'text-slate-600 dark:text-slate-300' : 'opacity-0 group-hover:opacity-100 text-slate-500 hover:text-blue-700 dark:hover:text-blue-300'
                    }`}
                    title={isPinned ? 'Desafixar das abas' : 'Fixar como aba'}
                    aria-label={isPinned ? `Desafixar ${node.name} das abas` : `Fixar ${node.name} como aba`}
                  >
                    <Pin className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
