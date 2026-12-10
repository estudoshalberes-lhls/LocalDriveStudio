import { useEffect, useMemo, useRef, useState } from 'react';
import type { LocalEntry } from '../types/files';
import {
  getCachedLibraryTags,
  putCachedLibraryTags,
  readLibraryTags,
} from '../services/audioLibraryTags';
import { buildLibraryTrack, type LibraryTrack, type LibraryTrackTags } from '../utils/musicLibrary';

export interface MusicLibraryState {
  tracks: LibraryTrack[];
  scanned: number;
  total: number;
  scanning: boolean;
}

/**
 * Builds the music library for the connected folder. Tracks appear right away
 * (named from folders and file names), then tags from cache, then the rest is
 * read in the background a few files at a time.
 */
export function useMusicLibrary(
  entries: LocalEntry[],
  workspaceKey: string,
  enabled: boolean
): MusicLibraryState {
  const [tagMap, setTagMap] = useState<Map<string, LibraryTrackTags>>(() => new Map());
  const [progress, setProgress] = useState({ scanned: 0, total: 0, scanning: false });
  const runRef = useRef(0);

  // Stable identity for the set of files (paths + modification).
  const signature = useMemo(
    () => entries.map((e) => `${e.path}:${e.size}:${e.lastModified}`).join('\n'),
    [entries]
  );

  useEffect(() => {
    if (!enabled || entries.length === 0) {
      setProgress({ scanned: 0, total: entries.length, scanning: false });
      return;
    }
    const run = ++runRef.current;
    let cancelled = false;
    const alive = () => !cancelled && runRef.current === run;

    void (async () => {
      const cached = await getCachedLibraryTags(workspaceKey, entries);
      if (!alive()) return;
      setTagMap(new Map(cached));
      const pending = entries.filter(
        (e) => !cached.has(e.path) && !(e.externalFileLoader && !e.fallbackFile)
      );
      setProgress({ scanned: entries.length - pending.length, total: entries.length, scanning: pending.length > 0 });
      if (pending.length === 0) return;

      let cursor = 0;
      let buffer: { entry: LocalEntry; tags: LibraryTrackTags }[] = [];
      let scanned = entries.length - pending.length;
      const flush = () => {
        if (buffer.length === 0) return;
        const batch = buffer;
        buffer = [];
        void putCachedLibraryTags(workspaceKey, batch);
        setTagMap((prev) => {
          const next = new Map(prev);
          for (const { entry, tags } of batch) next.set(entry.path, tags);
          return next;
        });
        setProgress({ scanned, total: entries.length, scanning: scanned < entries.length });
      };
      const worker = async () => {
        while (alive() && cursor < pending.length) {
          const entry = pending[cursor++];
          let tags: LibraryTrackTags = {};
          try {
            tags = await readLibraryTags(entry);
          } catch {
            tags = {};
          }
          if (!alive()) return;
          scanned++;
          buffer.push({ entry, tags });
          if (buffer.length >= 20) flush();
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      if (!alive()) return;
      flush();
      setProgress({ scanned: entries.length, total: entries.length, scanning: false });
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, signature, workspaceKey]);

  const tracks = useMemo(
    () => entries.map((e) => buildLibraryTrack(e, tagMap.get(e.path))),
    [entries, tagMap]
  );

  return { tracks, ...progress };
}
