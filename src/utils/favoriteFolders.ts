import type { LocalEntry } from '../types/files';

/**
 * Favorite folders ("pastas preferidas") shown by the Acesso rápido star.
 *
 * They reuse the existing favorites store (a list of paths persisted in
 * IndexedDB via loadFavorites/saveFavorites): starring a folder adds its
 * path to that same list, so the Favoritos section and the Acesso rápido
 * panel always agree. This is independent from pinning a folder in the
 * sidebar (quickAccessFolders) and from pinning a tab.
 */

/** Toggle a path in the favorites list, newest first, without duplicates. */
export function toggleFavoritePath(favorites: string[], path: string): string[] {
  if (!path) return favorites;
  return favorites.includes(path)
    ? favorites.filter((p) => p !== path)
    : [path, ...favorites.filter((p) => p !== path)];
}

export interface FavoriteFolder {
  name: string;
  path: string;
}

/**
 * The favorite folders to list in Acesso rápido: favorites that resolve to
 * a directory in the known entries, in favorites order (newest first).
 * Favorite files stay out — the panel is for opening folders. A favorite
 * whose folder is not in the index yet (still indexing, or moved away)
 * is skipped rather than shown as a dead entry.
 */
export function favoriteFolders(
  favorites: string[],
  entries: Pick<LocalEntry, 'name' | 'path' | 'kind'>[]
): FavoriteFolder[] {
  const byPath = new Map(entries.map((e) => [e.path, e]));
  const seen = new Set<string>();
  const folders: FavoriteFolder[] = [];
  for (const path of favorites) {
    if (seen.has(path)) continue;
    seen.add(path);
    const entry = byPath.get(path);
    if (entry && entry.kind === 'directory') {
      folders.push({ name: entry.name, path: entry.path });
    }
  }
  return folders;
}
