import { formatBytes } from './fileHelpers';
import type { LocalEntry } from '../types/files';

/** Windows Explorer-style status bar text: "N itens" / "N de M itens selecionados · tamanho". */
export function explorerStatusText(
  entries: Pick<LocalEntry, 'path' | 'kind' | 'size'>[],
  selectedPaths: Set<string>
): string {
  const total = entries.length;
  const selected = entries.filter((e) => selectedPaths.has(e.path));
  if (selected.length === 0) {
    return `${total} ${total === 1 ? 'item' : 'itens'}`;
  }
  const bytes = selected.reduce(
    (acc, e) => acc + (e.kind === 'file' ? e.size || 0 : 0),
    0
  );
  const base = `${selected.length} de ${total} ${total === 1 ? 'item selecionado' : 'itens selecionados'}`;
  return bytes > 0 ? `${base} · ${formatBytes(bytes)}` : base;
}
