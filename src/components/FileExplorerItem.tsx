import {
  forgetHoverPreview,
  getHoverPreview,
  rememberHoverPreview,
  type HoverPreviewMedia,
} from '../services/hoverPreviewCache';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BookOpen,
  Check,
  ChevronRight,
  Disc3,
  Eye,
  Film,
  Image as ImageIcon,
  Loader2,
  Lock,
  LockOpen,
  MoreVertical,
  Star,
  StickyNote,
} from 'lucide-react';
import { readEntryFile } from '../services/fileSystem';
import { fetchNativeStill } from '../services/nativeVideo';
import { readMp3Tags } from '../services/mp3Tags';
import {
  loadCachedThumbnail,
  saveCachedThumbnail,
} from '../services/storage';
import type {
  ContentSearchHit,
  FileAnnotationMeta,
  FileTag,
  ListDensity,
  LocalEntry,
} from '../types/files';
import {
  formatBytes,
  formatDate,
  getCategoryLabel,
  isAudioExtension,
  isImageExtension,
  isTranscodeRecommendedVideoExtension,
  isVideoExtension,
} from '../utils/fileHelpers';
import {
  enqueueThumbnailTask,
  generateImageThumbnailInWorker,
} from '../services/thumbnailQueue';
import { FileTypeIcon } from './FileTypeIcon';
import { loadPdfjs } from '../services/pdfjsLoader';
import { resolveRenderableImageBlob } from '../utils/heicHelper';
import { isHeicExtension } from '../utils/fileHelpers';
import {
  getFolderColorPreset,
  type ExplorerZoomLevel,
  type FolderColorId,
} from '../utils/folderVisuals';
import {
  formatFolderItemCount,
  type FolderSizeInfo,
} from '../utils/folderSizeCalc';

const THUMB_MAX_DIM = 240;

/** 1 when the item is actually on screen, 0 when only inside the prefetch margin. */
function thumbPriority(obsEntries: IntersectionObserverEntry[]): number {
  return obsEntries.some((oe) => {
    if (!oe.isIntersecting) return false;
    const root = oe.rootBounds;
    if (!root) return true;
    const r = oe.boundingClientRect;
    return r.bottom > root.top && r.top < root.bottom && r.right > root.left && r.left < root.right;
  })
    ? 1
    : 0;
}
const MAX_IMAGE_THUMB_BYTES = 40 * 1024 * 1024;
const MAX_PDF_THUMB_BYTES = 50 * 1024 * 1024;
const MAX_EPUB_THUMB_BYTES = 30 * 1024 * 1024;
const MEMORY_THUMB_CACHE_MAX = 400;

const memoryThumbCache = new Map<string, string>();

function makeMemoryThumbKey(
  workspaceKey: string | undefined,
  prefix: string,
  path: string,
  size: number,
  lastModified: number
): string {
  return `${workspaceKey ?? '_'}|${prefix}|${path}|${size}|${lastModified}`;
}

function getMemoryThumb(key: string): string | null {
  const hit = memoryThumbCache.get(key);
  if (!hit) return null;
  memoryThumbCache.delete(key);
  memoryThumbCache.set(key, hit);
  return hit;
}

function setMemoryThumb(key: string, dataUrl: string): void {
  if (memoryThumbCache.has(key)) {
    memoryThumbCache.delete(key);
  } else if (memoryThumbCache.size >= MEMORY_THUMB_CACHE_MAX) {
    const oldest = memoryThumbCache.keys().next().value;
    if (oldest !== undefined) memoryThumbCache.delete(oldest);
  }
  memoryThumbCache.set(key, dataUrl);
}

/** Videos FFmpeg could not read: not asked again while the program is open. */
const unreadableVideos = new Set<string>();
/** Busy/slow stills: placeholder now, ask again after a short pause. */
const stillRetryAfter = new Map<string, number>();
/** Grid, hover and details asking for the same still share one FFmpeg run. */
const stillInFlight = new Map<string, Promise<string>>();

/** The grid's picture of a video made by the installed app's FFmpeg; '' when there is none. */
export async function getNativeVideoStill(
  workspaceKey: string | undefined,
  entry: LocalEntry
): Promise<string> {
  const memKey = makeMemoryThumbKey(workspaceKey, 'vid', entry.path, entry.size, entry.lastModified);
  const ready = getMemoryThumb(memKey);
  if (ready) return ready;
  if (unreadableVideos.has(memKey)) return '';
  if ((stillRetryAfter.get(memKey) ?? 0) > Date.now()) return '';
  const flying = stillInFlight.get(memKey);
  if (flying) return flying;
  const work = (async () => {
    const cached = workspaceKey
      ? await loadCachedThumbnail(workspaceKey, `vid:${entry.path}`, entry.size, entry.lastModified)
      : null;
    const still = cached ?? (await fetchNativeStill(entry));
    if (still === 'unreadable') unreadableVideos.add(memKey);
    if (!still || still === 'unreadable') {
      if (still !== 'unreadable') stillRetryAfter.set(memKey, Date.now() + 30_000);
      return '';
    }
    setMemoryThumb(memKey, still);
    if (!cached && workspaceKey) {
      void saveCachedThumbnail(workspaceKey, `vid:${entry.path}`, entry.size, entry.lastModified, still);
    }
    return still;
  })();
  stillInFlight.set(memKey, work);
  try {
    return await work;
  } finally {
    stillInFlight.delete(memKey);
  }
}

function getGridThumbHeightClass(
  zoomLevel: ExplorerZoomLevel,
  compact: boolean
): string {
  switch (zoomLevel) {
    case 1:
      return 'mt-1.5 h-20';
    case 2:
      return 'mt-2 h-24';
    case 3:
      return compact ? 'mt-2 h-24' : 'mt-2.5 h-28';
    case 4:
      return 'mt-2.5 h-36';
    case 5:
      return 'mt-3 h-44';
  }
}

async function blobToDataUrl(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onloadend = () =>
      resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

async function buildDownscaledThumbnailDataUrl(
  file: File,
  signal?: AbortSignal
): Promise<string | null> {
  if (signal?.aborted) return null;

  // Prefer off-main-thread OffscreenCanvas + createImageBitmap worker
  const workerBlob = await generateImageThumbnailInWorker(
    file,
    THUMB_MAX_DIM,
    0.78,
    signal
  );
  if (signal?.aborted) return null;
  if (workerBlob) {
    return await blobToDataUrl(workerBlob);
  }

  if (typeof document === 'undefined') return null;
  const tempUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Falha ao decodificar imagem'));
      el.src = tempUrl;
    });
    if (signal?.aborted) return null;
    const natW = img.naturalWidth || 0;
    const natH = img.naturalHeight || 0;
    if (natW <= 0 || natH <= 0) return null;

    const scale = Math.min(1, THUMB_MAX_DIM / Math.max(natW, natH));
    const w = Math.max(1, Math.round(natW * scale));
    const h = Math.max(1, Math.round(natH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);

    const webpUrl = canvas.toDataURL('image/webp', 0.78);
    if (webpUrl.startsWith('data:image/webp')) {
      return webpUrl;
    }
    return canvas.toDataURL('image/jpeg', 0.8);
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(tempUrl);
  }
}

const GridImageThumbnail = memo(function GridImageThumbnail({
  entry,
  workspaceKey,
  compact,
  zoomLevel = 3,
}: {
  entry: LocalEntry;
  workspaceKey?: string;
  compact: boolean;
  zoomLevel?: ExplorerZoomLevel;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const entryRef = useRef(entry);
  entryRef.current = entry;
  const memKey = makeMemoryThumbKey(
    workspaceKey,
    'img',
    entry.path,
    entry.size,
    entry.lastModified
  );
  const [thumbUrl, setThumbUrl] = useState<string | null>(() =>
    getMemoryThumb(memKey)
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const memHit = getMemoryThumb(memKey);
    if (memHit) {
      setFailed(false);
      setThumbUrl(memHit);
      return;
    }
    const el = containerRef.current;
    if (!el) return;
    const ac = new AbortController();
    let cancelled = false;
    let objectUrl: string | null = null;
    let loaded = false;
    setFailed(false);
    setThumbUrl(null);

    const loadThumb = async (priority = 0) => {
      if (loaded || cancelled) return;
      loaded = true;
      const current = entryRef.current;
      try {
        if (current.externalFileLoader && current.externalThumbnailUrl) {
          setMemoryThumb(memKey, current.externalThumbnailUrl);
          setThumbUrl(current.externalThumbnailUrl);
          return;
        }
        if (workspaceKey) {
          const cached = await loadCachedThumbnail(
            workspaceKey,
            current.path,
            current.size,
            current.lastModified
          );
          if (cancelled) return;
          if (cached) {
            setMemoryThumb(memKey, cached);
            setThumbUrl(cached);
            return;
          }
        }

        if (current.size > MAX_IMAGE_THUMB_BYTES) return;

        await enqueueThumbnailTask(async () => {
          if (cancelled || ac.signal.aborted) return;
          const file = await readEntryFile(current);
          if (cancelled || ac.signal.aborted) return;
          if (file.size > MAX_IMAGE_THUMB_BYTES) return;

          if (current.extension.toLowerCase() !== 'svg') {
            // HEIC/HEIF (iPhone photos) do not decode in Chromium: convert
            // first, then downscale — cached like every other thumbnail.
            const source = isHeicExtension(current.extension)
              ? new File(
                  [(await resolveRenderableImageBlob(current)).blob],
                  current.name,
                  { type: 'image/jpeg' }
                )
              : file;
            if (cancelled || ac.signal.aborted) return;
            const compactDataUrl = await buildDownscaledThumbnailDataUrl(source, ac.signal);
            if (cancelled || ac.signal.aborted) return;
            if (compactDataUrl) {
              setMemoryThumb(memKey, compactDataUrl);
              setThumbUrl(compactDataUrl);
              if (workspaceKey) {
                void saveCachedThumbnail(
                  workspaceKey,
                  current.path,
                  current.size,
                  current.lastModified,
                  compactDataUrl
                );
              }
              return;
            }
          }

          objectUrl = URL.createObjectURL(file);
          if (!cancelled) setThumbUrl(objectUrl);
        }, ac.signal, priority);
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (!cancelled) setFailed(true);
      }
    };

    if (typeof IntersectionObserver === 'undefined') {
      void loadThumb();
      return () => {
        cancelled = true;
        ac.abort();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      };
    }

    const observer = new IntersectionObserver(
      (obsEntries) => {
        if (obsEntries.some((oe) => oe.isIntersecting)) {
          void loadThumb(thumbPriority(obsEntries));
          observer.disconnect();
        }
      },
      { rootMargin: '140px' }
    );
    observer.observe(el);

    return () => {
      cancelled = true;
      ac.abort();
      observer.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [memKey, workspaceKey]);

  return (
    <div
      ref={containerRef}
      className={`${getGridThumbHeightClass(zoomLevel, compact)} w-full rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700/60 flex items-center justify-center shrink-0`}
    >
      {thumbUrl && !failed ? (
        <img
          src={thumbUrl}
          alt={entry.name}
          loading="lazy"
          className="w-full h-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <FileTypeIcon
          category={entry.category}
          extension={entry.extension}
          className="w-7 h-7 opacity-60"
        />
      )}
    </div>
  );
});

export interface VideoProgressBadge {
  ratio: number;
  watched: boolean;
}

/** Thin progress bar (and "Assistido" mark) over a video thumbnail. */
export function VideoProgressOverlay({ progress }: { progress: VideoProgressBadge | null | undefined }) {
  if (!progress || (!progress.watched && progress.ratio <= 0.01)) return null;
  return (
    <>
      {progress.watched && (
        <span className="absolute top-1.5 left-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/75 text-[11px] font-semibold text-white">
          <Check className="w-3 h-3" aria-hidden="true" /> Assistido
        </span>
      )}
      <span className="absolute left-0 right-0 bottom-0 h-1 bg-white/30" aria-hidden="true">
        <span className="block h-full bg-blue-600" style={{ width: `${Math.round((progress.watched ? 1 : progress.ratio) * 100)}%` }} />
      </span>
    </>
  );
}

export const GridVideoThumbnail = memo(function GridVideoThumbnail({
  entry,
  workspaceKey,
  compact,
  zoomLevel = 3,
  progress,
  className,
}: {
  entry: LocalEntry;
  workspaceKey?: string;
  compact: boolean;
  zoomLevel?: ExplorerZoomLevel;
  progress?: VideoProgressBadge | null;
  /** Replaces the default size/margin classes (used by the video library). */
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const entryRef = useRef(entry);
  entryRef.current = entry;
  const memKey = makeMemoryThumbKey(
    workspaceKey,
    'vid',
    entry.path,
    entry.size,
    entry.lastModified
  );
  const [thumbUrl, setThumbUrl] = useState<string | null>(() =>
    getMemoryThumb(memKey)
  );
  const [durationSec, setDurationSec] = useState<number | null>(null);

  useEffect(() => {
    const memHit = getMemoryThumb(memKey);
    if (memHit) {
      setThumbUrl(memHit);
      return;
    }
    const el = containerRef.current;
    if (!el) return;
    const ac = new AbortController();
    let cancelled = false;
    let loaded = false;
    setThumbUrl(null);

    const loadVideoThumb = async (priority = 0) => {
      if (loaded || cancelled) return;
      loaded = true;
      const current = entryRef.current;
      try {
        if (current.externalFileLoader && !current.fallbackFile) {
          if (current.externalThumbnailUrl && !cancelled) {
            setThumbUrl(current.externalThumbnailUrl);
          }
          return;
        }
        if (workspaceKey) {
          const cached = await loadCachedThumbnail(
            workspaceKey,
            `vid:${current.path}`,
            current.size,
            current.lastModified
          );
          if (cancelled) return;
          if (cached) {
            setMemoryThumb(memKey, cached);
            setThumbUrl(cached);
            return;
          }
        }
        await enqueueThumbnailTask(async () => {
          if (cancelled || ac.signal.aborted) return;
          if (unreadableVideos.has(memKey)) return;
          // AVI/WMV/FLV/TS/VOB... have no picture in Chromium: waiting for
          // the browser attempt to time out (3.5s each) held the whole
          // thumbnail queue behind videos that could never draw. The app's
          // FFmpeg makes the still straight away.
          if (isTranscodeRecommendedVideoExtension(current.extension)) {
            const still = await getNativeVideoStill(workspaceKey, current);
            if (still && !cancelled) setThumbUrl(still);
            return;
          }
          const file = await readEntryFile(current);
          if (cancelled || ac.signal.aborted) return;
          let drawn = false;
          const tempUrl = URL.createObjectURL(file);
          const vid = document.createElement('video');
          try {
            vid.muted = true;
            vid.playsInline = true;
            vid.preload = 'metadata';
            vid.src = tempUrl;
          await new Promise<void>((resolve, reject) => {
            const timeout = window.setTimeout(() => reject(new Error('timeout')), 3500);
            vid.onloadedmetadata = () => {
              if (Number.isFinite(vid.duration) && vid.duration > 0) {
                setDurationSec(vid.duration);
              }
              vid.currentTime = Math.min(1.5, Math.max(0.1, (vid.duration || 2) * 0.15));
            };
            vid.onseeked = () => {
              window.clearTimeout(timeout);
              resolve();
            };
            vid.onerror = () => {
              window.clearTimeout(timeout);
              reject(new Error('video decode err'));
            };
          });
          if (cancelled) return;
          if (vid.videoWidth > 0 && vid.videoHeight > 0) {
            const scale = Math.min(1, THUMB_MAX_DIM / Math.max(vid.videoWidth, vid.videoHeight));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(vid.videoWidth * scale));
            canvas.height = Math.max(1, Math.round(vid.videoHeight * scale));
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
              const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
              drawn = true;
              setMemoryThumb(memKey, dataUrl);
              setThumbUrl(dataUrl);
              if (workspaceKey) {
                void saveCachedThumbnail(
                  workspaceKey,
                  `vid:${current.path}`,
                  current.size,
                  current.lastModified,
                  dataUrl
                );
              }
            }
          }
          } catch {
            // The player cannot read it: the installed app's FFmpeg may.
          } finally {
            // Stop the element from reading before the temporary URL goes away.
            vid.onerror = null;
            vid.removeAttribute('src');
            vid.load();
            URL.revokeObjectURL(tempUrl);
          }
          if (drawn || cancelled) return;
          const still = await getNativeVideoStill(workspaceKey, current);
          if (still && !cancelled) setThumbUrl(still);
        }, ac.signal, priority);
      } catch {
        // Fallback to icon
      }
    };

    const observer = new IntersectionObserver(
      (obsEntries) => {
        if (obsEntries.some((oe) => oe.isIntersecting)) {
          void loadVideoThumb(thumbPriority(obsEntries));
          observer.disconnect();
        }
      },
      { rootMargin: '120px' }
    );
    observer.observe(el);
    return () => {
      cancelled = true;
      ac.abort();
      observer.disconnect();
    };
  }, [memKey, workspaceKey]);

  return (
    <div
      ref={containerRef}
      className={`relative ${className ?? `${getGridThumbHeightClass(zoomLevel, compact)} border border-slate-200/70 dark:border-slate-700/60`} w-full rounded-lg overflow-hidden bg-slate-900/90 flex items-center justify-center shrink-0`}
    >
      {thumbUrl ? (
        <img
          src={thumbUrl}
          alt={entry.name}
          loading="lazy"
          className="w-full h-full object-cover"
        />
      ) : (
        <Film className="w-7 h-7 text-blue-400 opacity-75" />
      )}
      {durationSec !== null && durationSec > 0 && (
        <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[11px] tabular-nums text-white">
          {Math.floor(durationSec / 60)}:
          {String(Math.floor(durationSec % 60)).padStart(2, '0')}
        </span>
      )}
      <VideoProgressOverlay progress={progress} />
    </div>
  );
});

const GridPdfThumbnail = memo(function GridPdfThumbnail({
  entry,
  workspaceKey,
  compact,
  zoomLevel = 3,
}: {
  entry: LocalEntry;
  workspaceKey?: string;
  compact: boolean;
  zoomLevel?: ExplorerZoomLevel;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const entryRef = useRef(entry);
  entryRef.current = entry;
  const memKey = makeMemoryThumbKey(
    workspaceKey,
    'pdf',
    entry.path,
    entry.size,
    entry.lastModified
  );
  const [thumbUrl, setThumbUrl] = useState<string | null>(() =>
    getMemoryThumb(memKey)
  );
  const [pageCount, setPageCount] = useState<number | null>(null);

  useEffect(() => {
    const memHit = getMemoryThumb(memKey);
    if (memHit) {
      setThumbUrl(memHit);
      return;
    }
    const el = containerRef.current;
    if (!el) return;
    const ac = new AbortController();
    let cancelled = false;
    let loaded = false;
    setThumbUrl(null);
    setPageCount(null);

    const loadPdfThumb = async (priority = 0) => {
      if (loaded || cancelled) return;
      loaded = true;
      const current = entryRef.current;
      try {
        if (workspaceKey) {
          const cached = await loadCachedThumbnail(
            workspaceKey,
            `pdf:${current.path}`,
            current.size,
            current.lastModified
          );
          if (cancelled) return;
          if (cached) {
            setMemoryThumb(memKey, cached);
            setThumbUrl(cached);
            return;
          }
        }
        if (current.size > MAX_PDF_THUMB_BYTES) return;
        await enqueueThumbnailTask(async () => {
          if (cancelled || ac.signal.aborted) return;
          const file = await readEntryFile(current);
          if (cancelled || ac.signal.aborted) return;
          if (file.size > MAX_PDF_THUMB_BYTES) return;
          const pdfjsLib = await loadPdfjs();
          if (cancelled || ac.signal.aborted) return;
          const objectUrl = URL.createObjectURL(file);
          let pdf: Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']> | null = null;
          try {
            const loadingTask = pdfjsLib.getDocument({
              url: objectUrl,
              rangeChunkSize: 65536,
              disableAutoFetch: true,
              disableStream: false,
            });
            // A damaged/huge PDF must not hold a queue slot: 10s, then the
            // placeholder stays and the previews behind it move on.
            pdf = await Promise.race([
              loadingTask.promise,
              new Promise<never>((_, reject) =>
                setTimeout(() => reject(new Error('pdf timeout')), 10_000)
              ),
            ]).catch((err) => {
              void loadingTask.destroy().catch(() => {});
              throw err;
            });
            if (cancelled || ac.signal.aborted) return;
            setPageCount(pdf.numPages);
            const page = await pdf.getPage(1);
            if (cancelled || ac.signal.aborted) return;
            // Fit the thumbnail box whatever the page size (poster/A3 pages
            // rendered at a fixed scale made megapixel canvases).
            const base = page.getViewport({ scale: 1 });
            const scale = Math.min(
              0.45,
              THUMB_MAX_DIM / Math.max(base.width, base.height)
            );
            const viewport = page.getViewport({ scale });
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.floor(viewport.width));
            canvas.height = Math.max(1, Math.floor(viewport.height));
            const ctx = canvas.getContext('2d');
            if (ctx) {
              const renderTask = page.render({ canvasContext: ctx, viewport, canvas });
              await Promise.race([
                renderTask.promise,
                new Promise<never>((_, reject) =>
                  setTimeout(() => {
                    renderTask.cancel();
                    reject(new Error('pdf render timeout'));
                  }, 10_000)
                ),
              ]);
              const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
              if (!cancelled && !ac.signal.aborted) {
                setMemoryThumb(memKey, dataUrl);
                setThumbUrl(dataUrl);
                if (workspaceKey) {
                  void saveCachedThumbnail(
                    workspaceKey,
                    `pdf:${current.path}`,
                    current.size,
                    current.lastModified,
                    dataUrl
                  );
                }
              }
            }
          } finally {
            if (pdf) {
              void (pdf as unknown as { destroy?: () => Promise<void> }).destroy?.();
            }
            URL.revokeObjectURL(objectUrl);
          }
        }, ac.signal, priority);
      } catch {
        // Fallback to icon
      }
    };

    const observer = new IntersectionObserver(
      (obsEntries) => {
        if (obsEntries.some((oe) => oe.isIntersecting)) {
          void loadPdfThumb(thumbPriority(obsEntries));
          observer.disconnect();
        }
      },
      { rootMargin: '120px' }
    );
    observer.observe(el);
    return () => {
      cancelled = true;
      ac.abort();
      observer.disconnect();
    };
  }, [memKey, workspaceKey]);

  return (
    <div
      ref={containerRef}
      className={`relative ${getGridThumbHeightClass(zoomLevel, compact)} w-full rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700/60 flex items-center justify-center shrink-0`}
    >
      {thumbUrl ? (
        <img
          src={thumbUrl}
          alt={entry.name}
          loading="lazy"
          className="w-full h-full object-contain bg-white"
        />
      ) : (
        <FileTypeIcon
          category={entry.category}
          extension={entry.extension}
          className="w-7 h-7 opacity-60"
        />
      )}
      {pageCount !== null && pageCount > 0 && (
        <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-slate-900/80 text-[11px] tabular-nums text-white">
          {pageCount} pág.
        </span>
      )}
    </div>
  );
});

const GridAudioThumbnail = memo(function GridAudioThumbnail({
  entry,
  workspaceKey,
  compact,
  zoomLevel = 3,
}: {
  entry: LocalEntry;
  workspaceKey?: string;
  compact: boolean;
  zoomLevel?: ExplorerZoomLevel;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const entryRef = useRef(entry);
  entryRef.current = entry;
  const memKey = makeMemoryThumbKey(
    workspaceKey,
    'aud',
    entry.path,
    entry.size,
    entry.lastModified
  );
  const [coverUrl, setCoverUrl] = useState<string | null>(() =>
    getMemoryThumb(memKey)
  );

  useEffect(() => {
    const memHit = getMemoryThumb(memKey);
    if (memHit) {
      setCoverUrl(memHit);
      return;
    }
    const el = containerRef.current;
    if (!el) return;
    const ac = new AbortController();
    let cancelled = false;
    let loaded = false;
    setCoverUrl(null);

    const loadAudioCover = async (priority = 0) => {
      if (loaded || cancelled) return;
      loaded = true;
      const current = entryRef.current;
      try {
        if (workspaceKey) {
          const cached = await loadCachedThumbnail(
            workspaceKey,
            `aud:${current.path}`,
            current.size,
            current.lastModified
          );
          if (cancelled) return;
          if (cached) {
            setMemoryThumb(memKey, cached);
            setCoverUrl(cached);
            return;
          }
        }
        if (current.extension.toLowerCase() !== 'mp3') return;
        await enqueueThumbnailTask(async () => {
          if (cancelled || ac.signal.aborted) return;
          const file = await readEntryFile(current);
          if (cancelled || ac.signal.aborted) return;
          const tags = await readMp3Tags(file);
          if (cancelled || ac.signal.aborted || !tags.coverBytes) return;
          const coverBlob = new Blob([tags.coverBytes.slice()], {
            type: tags.coverMime || 'image/jpeg',
          });
          const downscaled =
            (await buildDownscaledThumbnailDataUrl(
              new File([coverBlob], 'cover.jpg', { type: coverBlob.type }),
              ac.signal
            )) || tags.coverDataUrl;
          if (!cancelled && downscaled) {
            setMemoryThumb(memKey, downscaled);
            setCoverUrl(downscaled);
            if (workspaceKey) {
              void saveCachedThumbnail(
                workspaceKey,
                `aud:${current.path}`,
                current.size,
                current.lastModified,
                downscaled
              );
            }
          }
        }, ac.signal, priority);
      } catch {
        // fallback disc UI
      }
    };

    const observer = new IntersectionObserver(
      (obsEntries) => {
        if (obsEntries.some((oe) => oe.isIntersecting)) {
          void loadAudioCover(thumbPriority(obsEntries));
          observer.disconnect();
        }
      },
      { rootMargin: '120px' }
    );
    observer.observe(el);
    return () => {
      cancelled = true;
      ac.abort();
      observer.disconnect();
    };
  }, [memKey, workspaceKey]);

  return (
    <div
      ref={containerRef}
      className={`relative ${getGridThumbHeightClass(zoomLevel, compact)} w-full rounded-lg overflow-hidden bg-gradient-to-br from-emerald-50 via-blue-50 to-slate-100 dark:from-emerald-950/60 dark:via-slate-900 dark:to-slate-800 border border-slate-200/70 dark:border-slate-700/60 flex items-center justify-center shrink-0`}
    >
      {coverUrl ? (
        <img
          src={coverUrl}
          alt={entry.name}
          loading="lazy"
          className="w-full h-full object-cover"
        />
      ) : (
        <div className="flex flex-col items-center gap-1.5">
          <div className="w-11 h-11 rounded-full bg-white/80 dark:bg-slate-800/90 border border-emerald-200/80 dark:border-emerald-800/50 flex items-center justify-center shadow-2xs">
            <Disc3 className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
          </div>
          <span className="text-[11px] font-mono uppercase tracking-wider text-emerald-700/80 dark:text-emerald-300/80">
            {entry.extension || 'ÁUDIO'}
          </span>
        </div>
      )}
    </div>
  );
});

const GridEpubThumbnail = memo(function GridEpubThumbnail({
  entry,
  workspaceKey,
  compact,
  zoomLevel = 3,
}: {
  entry: LocalEntry;
  workspaceKey?: string;
  compact: boolean;
  zoomLevel?: ExplorerZoomLevel;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const entryRef = useRef(entry);
  entryRef.current = entry;
  const memKey = makeMemoryThumbKey(
    workspaceKey,
    'epub',
    entry.path,
    entry.size,
    entry.lastModified
  );
  const [coverUrl, setCoverUrl] = useState<string | null>(() =>
    getMemoryThumb(memKey)
  );

  useEffect(() => {
    const memHit = getMemoryThumb(memKey);
    if (memHit) {
      setCoverUrl(memHit);
      return;
    }
    const el = containerRef.current;
    if (!el) return;
    const ac = new AbortController();
    let cancelled = false;
    let loaded = false;
    setCoverUrl(null);

    const loadEpubCover = async (priority = 0) => {
      if (loaded || cancelled) return;
      loaded = true;
      const current = entryRef.current;
      try {
        if (workspaceKey) {
          const cached = await loadCachedThumbnail(
            workspaceKey,
            `epub:${current.path}`,
            current.size,
            current.lastModified
          );
          if (cancelled) return;
          if (cached) {
            setMemoryThumb(memKey, cached);
            setCoverUrl(cached);
            return;
          }
        }
        if (current.size > MAX_EPUB_THUMB_BYTES) return;
        await enqueueThumbnailTask(async () => {
          if (cancelled || ac.signal.aborted) return;
          const file = await readEntryFile(current);
          if (cancelled || ac.signal.aborted) return;
          if (file.size > MAX_EPUB_THUMB_BYTES) return;
          const JSZip = (await import('jszip')).default;
          const zip = await JSZip.loadAsync(await file.arrayBuffer());
          const containerXml = await zip
            .file('META-INF/container.xml')
            ?.async('text');
          if (!containerXml) return;
          const opfMatch = containerXml.match(/full-path=["']([^"']+)["']/i);
          const opfPath = opfMatch?.[1];
          if (!opfPath) return;
          const opfText = await zip.file(opfPath)?.async('text');
          if (!opfText) return;
          const doc = new DOMParser().parseFromString(opfText, 'application/xml');
          const opfDir = opfPath.includes('/')
            ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1)
            : '';

          let coverHref: string | null = null;
          const items = Array.from(doc.getElementsByTagName('item'));
          const propItem = items.find((item) =>
            (item.getAttribute('properties') || '').split(/\s+/).includes('cover-image')
          );
          if (propItem) {
            coverHref = propItem.getAttribute('href');
          } else {
            const metas = Array.from(doc.getElementsByTagName('meta'));
            const coverMeta = metas.find(
              (m) => m.getAttribute('name') === 'cover'
            );
            const coverId = coverMeta?.getAttribute('content');
            if (coverId) {
              const matched = items.find((i) => i.getAttribute('id') === coverId);
              coverHref = matched?.getAttribute('href') ?? null;
            }
          }
          if (!coverHref) return;
          const cleanHref = decodeURIComponent(coverHref).replace(/^\.\//, '');
          const zipEntry =
            zip.file(`${opfDir}${cleanHref}`) || zip.file(cleanHref);
          if (!zipEntry) return;
          const coverBlob = await zipEntry.async('blob');
          const downscaled = await buildDownscaledThumbnailDataUrl(
            new File([coverBlob], 'cover.jpg', {
              type: coverBlob.type || 'image/jpeg',
            }),
            ac.signal
          );
          if (!cancelled && downscaled) {
            setMemoryThumb(memKey, downscaled);
            setCoverUrl(downscaled);
            if (workspaceKey) {
              void saveCachedThumbnail(
                workspaceKey,
                `epub:${current.path}`,
                current.size,
                current.lastModified,
                downscaled
              );
            }
          }
        }, ac.signal, priority);
      } catch {
        // fallback icon UI
      }
    };

    const observer = new IntersectionObserver(
      (obsEntries) => {
        if (obsEntries.some((oe) => oe.isIntersecting)) {
          void loadEpubCover(thumbPriority(obsEntries));
          observer.disconnect();
        }
      },
      { rootMargin: '120px' }
    );
    observer.observe(el);
    return () => {
      cancelled = true;
      ac.abort();
      observer.disconnect();
    };
  }, [memKey, workspaceKey]);

  return (
    <div
      ref={containerRef}
      className={`relative ${getGridThumbHeightClass(zoomLevel, compact)} w-full rounded-lg overflow-hidden bg-gradient-to-br from-blue-50 to-slate-100 dark:from-blue-950/60 dark:to-slate-900 border border-slate-200/70 dark:border-slate-700/60 flex items-center justify-center shrink-0`}
    >
      {coverUrl ? (
        <img
          src={coverUrl}
          alt={entry.name}
          loading="lazy"
          className="w-full h-full object-contain bg-white dark:bg-slate-950"
        />
      ) : (
        <div className="flex flex-col items-center gap-1">
          <BookOpen className="w-7 h-7 text-blue-600 dark:text-blue-400 opacity-80" />
          <span className="text-[11px] font-mono uppercase tracking-wider text-blue-700/80 dark:text-blue-300/80">
            EPUB
          </span>
        </div>
      )}
    </div>
  );
});

function renderHighlightedSnippet(snippet: string, query?: string) {
  const q = query?.trim();
  if (!q || q.length < 2) return snippet;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = snippet.split(regex);
  if (parts.length <= 1) return snippet;
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark
        key={idx}
        className="px-0.5 rounded bg-amber-200/80 dark:bg-amber-700/60 text-slate-900 dark:text-amber-100 font-medium"
      >
        {part}
      </mark>
    ) : (
      part
    )
  );
}

const HOVER_PREVIEW_DELAY_MS = 280;
const VIDEO_PREVIEW_MAX_SEC = 10;

interface HoverPreviewAnchor {
  top: number;
  left: number;
  width: number;
}

function computeHoverAnchor(rect: DOMRect): HoverPreviewAnchor {
  const cardWidth = 376;
  const estimatedHeight = 320;
  let left = rect.right + 12;
  if (left + cardWidth > window.innerWidth - 12) {
    const leftSide = rect.left - cardWidth - 12;
    if (leftSide >= 12) {
      left = leftSide;
    } else {
      left = Math.max(
        12,
        Math.min(
          rect.left + rect.width / 2 - cardWidth / 2,
          window.innerWidth - cardWidth - 12
        )
      );
    }
  }
  const top = Math.max(
    12,
    Math.min(rect.top - 16, window.innerHeight - estimatedHeight - 12)
  );
  return { top, left, width: cardWidth };
}

function HoverMediaPreviewPortal({
  entry,
  kind,
  anchor,
  workspaceKey,
}: {
  workspaceKey?: string;
  entry: LocalEntry;
  kind: 'image' | 'video';
  anchor: HoverPreviewAnchor;
}) {
  // Size and date are part of the key: a changed file is read again.
  const cacheKey = `${workspaceKey ?? ''}|${entry.path}|${entry.size}|${entry.lastModified}`;
  const [cached] = useState(() => getHoverPreview(cacheKey));
  const [objectUrl, setObjectUrl] = useState<string | null>(cached?.url ?? null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(cached?.dims ?? null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [totalDuration, setTotalDuration] = useState<number | null>(cached?.duration ?? null);
  const videoRef = useRef<HTMLVideoElement>(null);
  // A format the player has no picture for plays black: show a still instead.
  const [noPicture, setNoPicture] = useState(false);
  const [still, setStill] = useState('');

  const requiresUniversalDecode =
    kind === 'video' && isTranscodeRecommendedVideoExtension(entry.extension);
  const needsStill = kind === 'video' && (requiresUniversalDecode || noPicture || loadFailed);

  useEffect(() => {
    if (!needsStill) return;
    let cancelled = false;
    void getNativeVideoStill(workspaceKey, entry)
      .then((url) => {
        if (!cancelled) setStill(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [needsStill, workspaceKey, entry]);

  useEffect(() => {
    if (requiresUniversalDecode || cached) return;
    let cancelled = false;

    async function loadMedia() {
      try {
        const file = await readEntryFile(entry);
        if (cancelled) return;
        const url = URL.createObjectURL(file);
        rememberHoverPreview(cacheKey, { url });
        setObjectUrl(url);
      } catch {
        if (!cancelled) setLoadFailed(true);
      }
    }
    void loadMedia();

    return () => {
      cancelled = true;
    };
  }, [cacheKey, cached, entry, requiresUniversalDecode]);

  const keep = (patch: Partial<HoverPreviewMedia>) => {
    const hit = getHoverPreview(cacheKey);
    if (hit) rememberHoverPreview(cacheKey, { ...hit, ...patch });
  };
  const fail = () => {
    forgetHoverPreview(cacheKey);
    setLoadFailed(true);
  };
  const keepPoster = (video: HTMLVideoElement) => {
    if (getHoverPreview(cacheKey)?.poster || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = 360;
    canvas.height = Math.round((360 * video.videoHeight) / video.videoWidth);
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
    keep({ poster: canvas.toDataURL('image/jpeg', 0.7) });
  };

  if (typeof document === 'undefined') return null;

  const capSec =
    totalDuration && totalDuration > 0
      ? Math.min(VIDEO_PREVIEW_MAX_SEC, totalDuration)
      : VIDEO_PREVIEW_MAX_SEC;
  const progressPct =
    capSec > 0 ? Math.min(100, Math.round((elapsedSec / capSec) * 100)) : 0;

  return createPortal(
    <div
      className="pointer-events-none fixed z-50 rounded-xl border ld-glass-popover ld-animate-pop p-2.5 select-none"
      style={{ top: anchor.top, left: anchor.left, width: anchor.width }}
      role="tooltip"
    >
      <div className="relative rounded-lg overflow-hidden bg-slate-950/95 dark:bg-black flex items-center justify-center min-h-[180px] max-h-[260px]">
        {needsStill && still ? (
          <div className="w-full">
            <img src={still} alt={entry.name} className="max-h-[220px] w-full object-contain" />
            <p className="py-1.5 px-3 text-center text-[11px] text-slate-300">
              Este formato não roda na prévia. Clique para abrir o vídeo.
            </p>
          </div>
        ) : requiresUniversalDecode ? (
          <div className="py-10 px-4 flex flex-col items-center gap-2 text-center text-xs text-slate-300">
            <Film className="w-6 h-6 text-blue-400" />
            <span className="font-medium text-white">
              Formato .{entry.extension.toUpperCase()} — Leitor Universal
            </span>
            <span className="text-[11px] text-slate-400">
              Clique para abrir e reproduzir com decodificação FFmpeg automática.
            </span>
          </div>
        ) : loadFailed || noPicture ? (
          <div className="py-10 px-4 text-center text-xs text-slate-400">
            Prévia indisponível para este arquivo.
          </div>
        ) : !objectUrl ? (
          <div className="py-10 flex items-center gap-2 text-xs text-slate-300">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Carregando prévia...</span>
          </div>
        ) : kind === 'image' ? (
          <img
            src={objectUrl}
            alt={entry.name}
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                const size = { w: img.naturalWidth, h: img.naturalHeight };
                setDims(size);
                keep({ dims: size });
              }
            }}
            onError={fail}
            className="max-w-full max-h-[256px] w-auto h-auto object-contain"
          />
        ) : (
          <video
            ref={videoRef}
            src={objectUrl}
            muted
            autoPlay
            playsInline
            preload="metadata"
            poster={cached?.poster}
            onLoadedData={(e) => keepPoster(e.currentTarget)}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              if (v.videoWidth > 0 && v.videoHeight > 0) {
                const size = { w: v.videoWidth, h: v.videoHeight };
                setDims(size);
                keep({ dims: size });
              } else {
                setNoPicture(true);
                return;
              }
              if (Number.isFinite(v.duration) && v.duration > 0) {
                setTotalDuration(v.duration);
                keep({ duration: v.duration });
              }
              v.currentTime = 0;
              void v.play().catch(() => {});
            }}
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              if (v.currentTime >= VIDEO_PREVIEW_MAX_SEC) {
                v.currentTime = 0;
                setElapsedSec(0);
                void v.play().catch(() => {});
                return;
              }
              setElapsedSec(v.currentTime);
            }}
            onEnded={(e) => {
              const v = e.currentTarget;
              v.currentTime = 0;
              setElapsedSec(0);
              void v.play().catch(() => {});
            }}
            onError={fail}
            className="max-w-full max-h-[256px] w-full object-contain"
          />
        )}
      </div>

      {kind === 'video' && objectUrl && !loadFailed && !noPicture && (
        <div className="mt-2 space-y-1">
          <div className="h-1 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-blue-600 dark:bg-blue-400 transition-[width] duration-100"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Film className="w-3 h-3 text-blue-600 dark:text-blue-400" />
              <span>Prévia dos primeiros {Math.round(capSec)}s (sem áudio)</span>
            </span>
            <span>
              0:{String(Math.floor(Math.min(capSec, elapsedSec))).padStart(2, '0')} / 0:
              {String(Math.round(capSec)).padStart(2, '0')}
            </span>
          </div>
        </div>
      )}

      <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
        <span className="inline-flex items-center gap-1.5 min-w-0 font-medium text-slate-900 dark:text-slate-100 truncate">
          {kind === 'image' ? (
            <ImageIcon className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          ) : (
            <Film className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
          )}
          <span className="truncate">{entry.name}</span>
        </span>
        <span className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
          {dims ? `${dims.w}×${dims.h} · ` : ''}
          {formatBytes(entry.size)}
        </span>
      </div>
    </div>,
    document.body
  );
}

export interface FileExplorerItemProps {
  entry: LocalEntry;
  workspaceKey?: string;
  variant: 'list' | 'grid-folder' | 'grid-file';
  density: ListDensity;
  isFavorite: boolean;
  isSelected: boolean;
  isFocused: boolean;
  isDragging: boolean;
  isTransferring: boolean;
  isDropTarget: boolean;
  isCopyDrag: boolean;
  canMutate: boolean;
  isGlobalQuery: boolean;
  isMenuOpen: boolean;
  folderLockState?: 'locked' | 'unlocked' | null;
  entryMeta?: FileAnnotationMeta;
  tagById: Map<string, FileTag>;
  contentHit?: ContentSearchHit;
  searchQuery?: string;
  onItemClick: (e: React.MouseEvent, entry: LocalEntry) => void;
  onContextMenu: (e: React.MouseEvent, entry: LocalEntry) => void;
  onOpenEntry: (entry: LocalEntry) => void;
  onToggleSelect: (
    entry: LocalEntry,
    opts: { shiftKey: boolean; ctrlOrMeta: boolean }
  ) => void;
  onFocusEntry: (entry: LocalEntry, openPanel?: boolean) => void;
  onToggleFavorite: (entry: LocalEntry) => void;
  onOpenMenu: (entry: LocalEntry, buttonEl: HTMLButtonElement) => void;
  onDragStart: (e: React.DragEvent<HTMLElement>, entry: LocalEntry) => void;
  onDragEnd: () => void;
  onTargetDragOver: (
    e: React.DragEvent<HTMLElement>,
    targetDirPath: string,
    targetLabel: string
  ) => void;
  onTargetDragLeave: (
    e: React.DragEvent<HTMLElement>,
    targetDirPath: string
  ) => void;
  onTargetDrop: (e: React.DragEvent<HTMLElement>, targetDirPath: string) => void;
  /** Watch progress for video files. */
  videoProgress?: VideoProgressBadge | null;
  /** Explorer zoom level (1..5, controlled via Ctrl+Scroll or Exibir menu). */
  zoomLevel?: ExplorerZoomLevel;
  /** Optional custom folder color preset. */
  folderColor?: FolderColorId | null;
  /** Alternating zebra stripe hint for list rows. */
  isEvenRow?: boolean;
  /** Optional calculated recursive folder size & item count. */
  folderSizeInfo?: FolderSizeInfo;
  /** Largest sibling folder size in bytes for subtle proportional bar in list view. */
  maxSiblingFolderBytes?: number;
  /** Optional hover pre-warmer for instant 0ms folder opening. */
  onPrefetchFolder?: (entry: LocalEntry) => void;
}

export const FileExplorerItem = memo(function FileExplorerItem({
  entry,
  videoProgress,
  workspaceKey,
  variant,
  density,
  zoomLevel = 3,
  folderColor = null,
  isEvenRow = false,
  folderSizeInfo,
  maxSiblingFolderBytes = 0,
  isFavorite,
  isSelected,
  isFocused,
  isDragging,
  isTransferring,
  isDropTarget,
  isCopyDrag,
  canMutate,
  isGlobalQuery,
  isMenuOpen,
  folderLockState = null,
  entryMeta,
  tagById,
  contentHit,
  searchQuery,
  onItemClick,
  onContextMenu,
  onOpenEntry,
  onToggleSelect,
  onFocusEntry,
  onToggleFavorite,
  onOpenMenu,
  onDragStart,
  onDragEnd,
  onTargetDragOver,
  onTargetDragLeave,
  onTargetDrop,
  onPrefetchFolder,
}: FileExplorerItemProps) {
  const isCompact = density === 'compact' || zoomLevel <= 2;
  const isDirectory = entry.kind === 'directory';
  const folderPreset = useMemo(
    () => getFolderColorPreset(folderColor),
    [folderColor]
  );

  const entryTags = useMemo(() => {
    const tagIds = entryMeta?.tags;
    if (!tagIds || tagIds.length === 0) return [];
    const resolved: FileTag[] = [];
    for (const id of tagIds) {
      const found = tagById.get(id);
      if (found) resolved.push(found);
    }
    return resolved;
  }, [entryMeta?.tags, tagById]);

  const lowerExt = useMemo(() => entry.extension.toLowerCase(), [entry.extension]);
  const isEncrypted = lowerExt === 'ldenc';
  const isImgFile = useMemo(() => isImageExtension(lowerExt), [lowerExt]);
  const isVidFile = useMemo(() => isVideoExtension(lowerExt), [lowerExt]);
  const isAudFile = useMemo(() => isAudioExtension(lowerExt), [lowerExt]);
  const isEpubFile = lowerExt === 'epub';
  const supportsHoverPreview =
    entry.kind === 'file' && (isImgFile || isVidFile) && !isMenuOpen && !isDragging;

  const hoverTimerRef = useRef<number | null>(null);
  const prefetchTimerRef = useRef<number | null>(null);
  const [hoverAnchor, setHoverAnchor] = useState<HoverPreviewAnchor | null>(null);

  const clearHoverPreview = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setHoverAnchor(null);
  }, []);

  const clearFolderPrefetch = useCallback(() => {
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }
  }, []);

  const handleFolderMouseEnter = useCallback(() => {
    if (!isDirectory || !onPrefetchFolder || folderLockState === 'locked') return;
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
    }
    prefetchTimerRef.current = window.setTimeout(() => {
      prefetchTimerRef.current = null;
      onPrefetchFolder(entry);
    }, 150);
  }, [entry, folderLockState, isDirectory, onPrefetchFolder]);

  useEffect(() => {
    if (!supportsHoverPreview) {
      clearHoverPreview();
    }
  }, [clearHoverPreview, supportsHoverPreview]);

  useEffect(() => {
    return () => {
      clearHoverPreview();
      clearFolderPrefetch();
    };
  }, [clearFolderPrefetch, clearHoverPreview]);

  const handlePreviewMouseEnter = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      if (!supportsHoverPreview) return;
      const targetEl = e.currentTarget;
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
      }
      hoverTimerRef.current = window.setTimeout(() => {
        hoverTimerRef.current = null;
        if (!targetEl.isConnected) return;
        const rect = targetEl.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return;
        setHoverAnchor(computeHoverAnchor(rect));
      }, HOVER_PREVIEW_DELAY_MS);
    },
    [supportsHoverPreview]
  );

  const categoryLabel = useMemo(
    () => getCategoryLabel(entry.category, entry.extension),
    [entry.category, entry.extension]
  );
  const formattedDate = useMemo(
    () => (entry.kind === 'directory' ? '—' : formatDate(entry.lastModified)),
    [entry.kind, entry.lastModified]
  );
  const formattedSize = useMemo(() => {
    if (entry.kind === 'directory') {
      return folderSizeInfo ? formatBytes(folderSizeInfo.bytes) : '—';
    }
    return formatBytes(entry.size);
  }, [entry.kind, entry.size, folderSizeInfo]);
  const folderSizeRatio = useMemo(() => {
    if (entry.kind !== 'directory' || !folderSizeInfo || maxSiblingFolderBytes <= 0) {
      return 0;
    }
    return Math.min(100, Math.round((folderSizeInfo.bytes / maxSiblingFolderBytes) * 100));
  }, [entry.kind, folderSizeInfo, maxSiblingFolderBytes]);

  const hasNote = Boolean(entryMeta?.note?.trim());

  const hoverPortal =
    hoverAnchor && supportsHoverPreview ? (
      <HoverMediaPreviewPortal
        entry={entry}
        kind={isVidFile ? 'video' : 'image'}
        anchor={hoverAnchor}
        workspaceKey={workspaceKey}
      />
    ) : null;

  const menuButton = (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpenMenu(entry, e.currentTarget);
      }}
      className={`${isCompact ? 'p-1' : 'p-1.5'} rounded-md transition-colors ${
        isMenuOpen
          ? 'text-slate-900 dark:text-slate-100 bg-slate-200/80 dark:bg-slate-700'
          : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
      }`}
      aria-label={`Ações para ${entry.name}`}
      aria-expanded={isMenuOpen}
    >
      <MoreVertical className="w-4 h-4" />
    </button>
  );

  if (variant === 'list') {
    const listIconTileClass =
      zoomLevel >= 5
        ? 'w-10 h-10 rounded-lg'
        : zoomLevel === 4
          ? 'w-9 h-9 rounded-lg'
          : zoomLevel === 1
            ? 'w-6 h-6 rounded-md'
            : isCompact
              ? 'w-7 h-7 rounded-md'
              : 'w-8 h-8 rounded-lg';
    const listIconSizeClass =
      zoomLevel >= 5
        ? 'w-6 h-6'
        : zoomLevel === 4
          ? 'w-5 h-5'
          : zoomLevel === 1
            ? 'w-4 h-4'
            : isCompact
              ? 'w-4 h-4'
              : 'w-5 h-5';
    const listNameTextClass =
      zoomLevel >= 5
        ? 'text-[15px]'
        : zoomLevel === 4
          ? 'text-sm'
          : zoomLevel === 1
            ? 'text-xs'
            : isCompact
              ? 'text-[13px]'
              : 'text-sm';

    return (
      <>
      <div
        data-entry-path={entry.path}
        draggable={canMutate && !isTransferring}
        onMouseEnter={
          isDirectory
            ? handleFolderMouseEnter
            : supportsHoverPreview
              ? handlePreviewMouseEnter
              : undefined
        }
        onMouseLeave={
          isDirectory
            ? clearFolderPrefetch
            : supportsHoverPreview
              ? clearHoverPreview
              : undefined
        }
        onMouseDown={
          isDirectory
            ? clearFolderPrefetch
            : supportsHoverPreview
              ? clearHoverPreview
              : undefined
        }
        onDragStart={(e) => {
          clearHoverPreview();
          onDragStart(e, entry);
        }}
        onDragEnd={onDragEnd}
        onDragOver={
          isDirectory
            ? (e) => onTargetDragOver(e, entry.path, entry.name)
            : undefined
        }
        onDragLeave={
          isDirectory
            ? (e) => onTargetDragLeave(e, entry.path)
            : undefined
        }
        onDrop={
          isDirectory
            ? (e) => onTargetDrop(e, entry.path)
            : undefined
        }
        onClick={(e) => onItemClick(e, entry)}
        onContextMenu={(e) => {
          clearHoverPreview();
          onContextMenu(e, entry);
        }}
        onDoubleClick={() => onOpenEntry(entry)}
        className={`@container group flex items-center h-full w-full border-b border-slate-200/60 dark:border-white/[0.05] cursor-pointer ld-row-base select-none rounded-lg ${
          isDropTarget
            ? 'bg-blue-50/90 dark:bg-blue-950/70 ring-2 ring-inset ring-blue-500'
            : isSelected
              ? 'ld-row-selected border-b-transparent'
              : isFocused
                ? 'ld-row-focused'
                : isEvenRow
                  ? 'bg-slate-50/55 dark:bg-white/[0.018] ld-row-hover'
                  : 'ld-row-hover'
        } ${isDragging || isTransferring ? 'opacity-45' : ''}`}
      >
        {/* Checkbox */}
        <div
          className="pl-2 pr-1 w-9 shrink-0 flex items-center"
          onClick={(e) => {
            e.stopPropagation();
            onToggleSelect(entry, {
              shiftKey: e.shiftKey,
              ctrlOrMeta: true,
            });
          }}
        >
          <button
            type="button"
            className={`w-4 h-4 rounded-[5px] border flex items-center justify-center transition-all ${
              isSelected
                ? 'ld-checkbox-checked'
                : 'border-slate-300/90 dark:border-slate-600 bg-white/70 dark:bg-slate-900/50 opacity-0 group-hover:opacity-100 hover:border-blue-500'
            }`}
            aria-label={`Selecionar ${entry.name}`}
          >
            {isSelected && <Check className="w-3 h-3 stroke-[2.5]" />}
          </button>
        </div>

        {/* Name + Icon + Tags + Snippet */}
        <div className="flex-1 min-w-0 pl-1.5 pr-1 @md:pr-4 flex items-center gap-2.5">
          {isTransferring ? (
            <div className={`${listIconTileClass} flex items-center justify-center shrink-0`}>
              <Loader2
                className={`${listIconSizeClass} text-blue-600 dark:text-blue-400 animate-spin shrink-0`}
              />
            </div>
          ) : isDirectory ? (
            <div
              className={`${listIconTileClass} border ${folderPreset.tileClass} flex items-center justify-center shrink-0 transition-transform group-hover:scale-[1.03]`}
            >
              <FileTypeIcon
                category="folder"
                name={entry.name}
                folderColor={folderColor}
                className={listIconSizeClass}
              />
            </div>
          ) : isEncrypted ? (
            <div className={`${listIconTileClass} flex items-center justify-center shrink-0`}>
              <Lock
                className={`${listIconSizeClass} text-amber-500 shrink-0`}
              />
            </div>
          ) : (
            <div className={`${listIconTileClass} flex items-center justify-center shrink-0`}>
              <FileTypeIcon
                category={entry.category}
                extension={entry.extension}
                className={listIconSizeClass}
              />
            </div>
          )}
          <div className={isSelected ? 'min-w-0 flex-1' : 'min-w-0'}>
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`${listNameTextClass} ${isDirectory ? 'font-semibold' : 'font-medium'} truncate ${
                  isSelected
                    ? 'text-blue-950 dark:text-blue-100'
                    : 'text-slate-900 dark:text-slate-100'
                }`}
                title={entry.name}
              >
                {entry.name}
              </span>
              {isDirectory && (
                <ChevronRight
                  className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                  aria-hidden="true"
                />
              )}
              {isDirectory && folderLockState === 'locked' && (
                <span
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-300 shrink-0"
                  title="Pasta protegida por senha"
                >
                  <Lock className="w-3 h-3" />
                  <span className="hidden sm:inline">Protegida</span>
                </span>
              )}
              {entry.kind === 'directory' && folderLockState === 'unlocked' && (
                <span
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold shrink-0"
                  title="Pasta protegida (desbloqueada nesta sessão)"
                >
                  <LockOpen className="w-2.5 h-2.5" />
                  <span className="hidden sm:inline">Desbloqueada</span>
                </span>
              )}
              {entryTags.length > 0 && (
                <span className="inline-flex items-center gap-1 shrink-0">
                  {entryTags.map((t) => (
                    <span
                      key={t.id}
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: t.color }}
                      title={`Etiqueta: ${t.name}`}
                    />
                  ))}
                </span>
              )}
              {hasNote && (
                <span
                  title={`Nota: ${entryMeta?.note}`}
                  className="text-amber-500 shrink-0"
                >
                  <StickyNote className="w-3.5 h-3.5" />
                </span>
              )}
              {isDropTarget && (
                <span className="text-xs font-medium text-blue-600 dark:text-blue-400 whitespace-nowrap shrink-0">
                  · {isCopyDrag ? 'Copiar aqui' : 'Mover aqui'}
                </span>
              )}
              {videoProgress && (videoProgress.watched || videoProgress.ratio > 0.01) && (
                <span
                  className="inline-flex items-center gap-1.5 shrink-0 text-[11px] font-medium text-slate-600 dark:text-slate-300"
                  title={videoProgress.watched ? 'Assistido' : `Assistido até ${Math.round(videoProgress.ratio * 100)}%`}
                >
                  {videoProgress.watched ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                      <span className="hidden sm:inline">Assistido</span>
                    </>
                  ) : (
                    <>
                      <span className="w-10 h-1 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden" aria-hidden="true">
                        <span className="block h-full bg-blue-600" style={{ width: `${Math.round(videoProgress.ratio * 100)}%` }} />
                      </span>
                      <span className="tabular-nums">{Math.round(videoProgress.ratio * 100)}%</span>
                    </>
                  )}
                </span>
              )}
            </div>
            {contentHit ? (
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                <span className="text-blue-600 dark:text-blue-400 font-medium tabular-nums">
                  {contentHit.matchCount}{' '}
                  {contentHit.matchCount === 1 ? 'ocorrência' : 'ocorrências'}
                </span>
                {' · '}
                <span>{renderHighlightedSnippet(contentHit.snippet, searchQuery)}</span>
              </div>
            ) : (
              isGlobalQuery &&
              entry.parentPath && (
                <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                  {entry.parentPath}
                </div>
              )
            )}
          </div>
          {!isSelected && (
            <div
              data-marquee-blank=""
              className="hidden @md:block flex-1 self-stretch min-w-[24px]"
              aria-hidden="true"
            />
          )}
        </div>

        {/* Category */}
        <div className="w-36 px-3 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap truncate hidden @4xl:block shrink-0">
          {categoryLabel}
        </div>

        {/* Last Modified */}
        <div className="w-40 px-3 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums hidden @2xl:block shrink-0">
          {formattedDate}
        </div>

        {/* Size */}
        <div
          className="w-24 px-3 text-xs text-slate-500 dark:text-slate-400 text-right whitespace-nowrap tabular-nums hidden @md:flex flex-col items-end justify-center shrink-0"
          title={
            isDirectory && folderSizeInfo
              ? `${formatBytes(folderSizeInfo.bytes)} · ${formatFolderItemCount(folderSizeInfo)}`
              : undefined
          }
        >
          <span>{formattedSize}</span>
          {isDirectory && folderSizeInfo && folderSizeRatio > 0 && (
            <span className="mt-0.5 w-14 h-[2px] rounded-full bg-slate-200/80 dark:bg-white/[0.08] overflow-hidden">
              <span
                className="block h-full bg-blue-500/75 dark:bg-blue-400/75 rounded-full"
                style={{ width: `${Math.max(8, folderSizeRatio)}%` }}
              />
            </span>
          )}
        </div>

        {/* Actions */}
        <div className="pl-1 @md:pl-2 pr-1 w-auto @md:w-28 shrink-0">
          <div className="flex items-center justify-end gap-0.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onFocusEntry(entry, true);
              }}
              className={`${isCompact ? 'p-1' : 'p-1.5'} hidden @md:inline-flex rounded-md text-slate-300 dark:text-slate-600 opacity-0 group-hover:opacity-100 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors`}
              title="Prévia rápida e detalhes"
              aria-label={`Ver detalhes de ${entry.name}`}
            >
              <Eye className="w-4 h-4" />
            </button>
            {(
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleFavorite(entry);
                }}
                className={`${isCompact ? 'p-1' : 'p-1.5'} rounded-md transition-colors ${
                  isFavorite
                    ? 'text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/50'
                    : 'hidden @md:inline-flex text-slate-300 dark:text-slate-600 opacity-0 group-hover:opacity-100 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
                title={
                  isFavorite
                    ? 'Remover dos favoritos'
                    : 'Adicionar aos favoritos'
                }
                aria-label={
                  isFavorite
                    ? `Remover ${entry.name} dos favoritos`
                    : `Favoritar ${entry.name}`
                }
              >
                <Star
                  className={`w-4 h-4 ${isFavorite ? 'fill-amber-500 ld-star-pop' : ''}`}
                />
              </button>
            )}
            {menuButton}
          </div>
        </div>
      </div>
      {hoverPortal}
      </>
    );
  }

  if (variant === 'grid-folder') {
    // Mockup: folders are vertical icon-over-name from medium zoom up.
    const isLargeVertical = zoomLevel >= 3;
    const isExtraLarge = zoomLevel >= 5;

    if (isLargeVertical) {
      return (
        <div
          data-entry-path={entry.path}
          draggable={canMutate && !isTransferring}
          onMouseEnter={handleFolderMouseEnter}
          onMouseLeave={clearFolderPrefetch}
          onMouseDown={clearFolderPrefetch}
          onDragStart={(e) => onDragStart(e, entry)}
          onDragEnd={onDragEnd}
          onDragOver={(e) => onTargetDragOver(e, entry.path, entry.name)}
          onDragLeave={(e) => onTargetDragLeave(e, entry.path)}
          onDrop={(e) => onTargetDrop(e, entry.path)}
          onClick={(e) => onItemClick(e, entry)}
          onContextMenu={(e) => onContextMenu(e, entry)}
          onDoubleClick={() => onOpenEntry(entry)}
          className={`ld-grid-item group relative flex flex-col justify-between ${isExtraLarge ? 'p-4' : 'p-3.5'} rounded-xl border cursor-pointer h-full select-none transition-colors ${
            isDropTarget
              ? 'border-blue-500 bg-blue-50/90 dark:bg-blue-950/70 ring-2 ring-blue-500/40'
              : isSelected
                ? 'ld-card-selected'
                : isFocused
                  ? 'ld-card-surface ring-1 ring-blue-500/45 border-blue-400/60 dark:border-blue-400/50'
                  : `ld-card-surface ${folderPreset.cardAccentClass}`
          } ${isDragging || isTransferring ? 'opacity-45' : ''}`}
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleSelect(entry, {
                  shiftKey: e.shiftKey,
                  ctrlOrMeta: true,
                });
              }}
              className={`w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 transition-all ${
                isSelected
                  ? 'ld-checkbox-checked'
                  : 'border-slate-300/90 dark:border-slate-600 bg-white/70 dark:bg-slate-900/50 opacity-0 group-hover:opacity-100 hover:border-blue-500'
              }`}
              aria-label={`Selecionar ${entry.name}`}
            >
              {isSelected && <Check className="w-3 h-3 stroke-[2.5]" />}
            </button>
            <div className="flex items-center gap-1">
              {folderLockState === 'locked' && (
                <span
                  className="text-amber-600 dark:text-amber-400"
                  title="Pasta protegida por senha"
                >
                  <Lock className="w-3.5 h-3.5" />
                </span>
              )}
              {folderLockState === 'unlocked' && (
                <span
                  className="text-emerald-600 dark:text-emerald-400"
                  title="Pasta protegida (desbloqueada nesta sessão)"
                >
                  <LockOpen className="w-3.5 h-3.5" />
                </span>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleFavorite(entry);
                }}
                className={`p-1 rounded-md transition-colors ${
                  isFavorite
                    ? 'text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/50'
                    : 'text-slate-300 dark:text-slate-600 opacity-0 group-hover:opacity-100 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
                title={
                  isFavorite
                    ? 'Remover das preferidas do Acesso rápido'
                    : 'Marcar como preferida no Acesso rápido'
                }
                aria-label={
                  isFavorite
                    ? `Remover ${entry.name} das preferidas`
                    : `Favoritar ${entry.name}`
                }
              >
                <Star className={`w-4 h-4 ${isFavorite ? 'fill-amber-500 ld-star-pop' : ''}`} />
              </button>
              {menuButton}
            </div>
          </div>

          <div className="flex-1 flex items-center justify-center py-1.5">
            <div
              className={`${isExtraLarge ? 'w-24 h-20' : 'w-20 h-16'} border ${folderPreset.tileClass} flex items-center justify-center transition-transform group-hover:scale-105`}
            >
              {isTransferring ? (
                <Loader2
                  className={`${isExtraLarge ? 'w-9 h-9' : 'w-7 h-7'} text-blue-600 dark:text-blue-400 animate-spin`}
                />
              ) : (
                <FileTypeIcon
                  category="folder"
                  name={entry.name}
                  folderColor={folderColor}
                  className={isExtraLarge ? 'w-24 h-20' : 'w-20 h-16'}
                />
              )}
            </div>
          </div>

          <div className="min-w-0 text-center">
            <span
              className={`${isExtraLarge ? 'text-[15px]' : 'text-sm'} font-semibold text-slate-900 dark:text-slate-100 line-clamp-2 leading-snug break-words`}
              title={entry.name}
            >
              {entry.name}
            </span>
            <div className="mt-1 flex items-center justify-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              <span className="truncate">
                {isDropTarget
                  ? isCopyDrag
                    ? 'Solte para copiar'
                    : 'Solte para mover'
                  : folderSizeInfo
                    ? `${formatBytes(folderSizeInfo.bytes)} · ${formatFolderItemCount(folderSizeInfo)}`
                    : 'Pasta'}
              </span>
              {hasNote && (
                <StickyNote className="w-3 h-3 text-amber-500 shrink-0" />
              )}
              {entryTags.length > 0 && (
                <span className="inline-flex items-center gap-1">
                  {entryTags.map((t) => (
                    <span
                      key={t.id}
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: t.color }}
                      title={`Etiqueta: ${t.name}`}
                    />
                  ))}
                </span>
              )}
            </div>
          </div>
        </div>
      );
    }

    const tileSizeClass =
      zoomLevel === 1
        ? 'w-7 h-7 rounded-md'
        : zoomLevel === 2
          ? 'w-9 h-9 rounded-lg'
          : 'w-11 h-11 rounded-xl';
    const iconSizeClass =
      zoomLevel === 1
        ? 'w-4 h-4'
        : zoomLevel === 2
          ? 'w-5 h-5'
          : 'w-6 h-6';

    return (
      <div
        data-entry-path={entry.path}
        draggable={canMutate && !isTransferring}
        onMouseEnter={handleFolderMouseEnter}
        onMouseLeave={clearFolderPrefetch}
        onMouseDown={clearFolderPrefetch}
        onDragStart={(e) => onDragStart(e, entry)}
        onDragEnd={onDragEnd}
        onDragOver={(e) => onTargetDragOver(e, entry.path, entry.name)}
        onDragLeave={(e) => onTargetDragLeave(e, entry.path)}
        onDrop={(e) => onTargetDrop(e, entry.path)}
        onClick={(e) => onItemClick(e, entry)}
        onContextMenu={(e) => onContextMenu(e, entry)}
        onDoubleClick={() => onOpenEntry(entry)}
        className={`group relative flex items-center justify-between gap-2 ${zoomLevel === 1 ? 'px-2.5 py-1.5' : zoomLevel === 2 ? 'px-3 py-2' : 'px-3.5 py-2.5'} rounded-xl border cursor-pointer h-full select-none transition-colors ${
          isDropTarget
            ? 'border-blue-500 bg-blue-50/90 dark:bg-blue-950/70 ring-2 ring-blue-500/40'
            : isSelected
              ? 'ld-card-selected'
              : isFocused
                ? 'ld-card-surface ring-1 ring-blue-500/45 border-blue-400/60 dark:border-blue-400/50'
                : `ld-card-surface ${folderPreset.cardAccentClass}`
        } ${isDragging || isTransferring ? 'opacity-45' : ''}`}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleSelect(entry, {
                  shiftKey: e.shiftKey,
                  ctrlOrMeta: true,
                });
              }}
              className={`w-4 h-4 shrink-0 rounded-[5px] border flex items-center justify-center transition-all ${
                isSelected
                  ? 'ld-checkbox-checked opacity-100'
                  : 'border-slate-300/90 dark:border-slate-600 bg-white dark:bg-slate-900 opacity-0 group-hover:opacity-100 hover:border-blue-500'
              }`}
              aria-label={`Selecionar ${entry.name}`}
            >
              {isSelected && <Check className="w-3 h-3 stroke-[2.5]" />}
            </button>
          <div className="relative shrink-0">
            <div
              className={`${tileSizeClass} border ${folderPreset.tileClass} flex items-center justify-center transition-transform group-hover:scale-[1.04]`}
            >
              {isTransferring ? (
                <Loader2 className={`${iconSizeClass} text-blue-600 dark:text-blue-400 animate-spin shrink-0`} />
              ) : (
                <FileTypeIcon
                  category="folder"
                  name={entry.name}
                  folderColor={folderColor}
                  className={iconSizeClass}
                />
              )}
            </div>
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`${zoomLevel === 1 ? 'text-xs truncate' : zoomLevel === 2 ? 'text-[13px] line-clamp-2 leading-snug' : 'text-sm line-clamp-2 leading-snug'} font-semibold text-slate-900 dark:text-slate-100 break-words`}
                title={entry.name}
              >
                {entry.name}
              </span>
              {folderLockState === 'locked' && (
                <Lock
                  className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0"
                  aria-label="Pasta protegida por senha"
                />
              )}
              {folderLockState === 'unlocked' && (
                <LockOpen
                  className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0"
                  aria-label="Pasta desbloqueada"
                />
              )}
            </div>
            {isDropTarget ? (
              <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400 block mt-0.5">
                {isCopyDrag ? 'Solte para copiar' : 'Solte para mover'}
              </span>
            ) : (
              zoomLevel >= 3 && (
                <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  <span className="truncate">
                    {folderSizeInfo
                      ? `${formatBytes(folderSizeInfo.bytes)} · ${formatFolderItemCount(folderSizeInfo)}`
                      : 'Pasta'}
                  </span>
                  {hasNote && (
                    <StickyNote className="w-3 h-3 text-amber-500 shrink-0" />
                  )}
                  {entryTags.length > 0 && (
                    <span className="inline-flex items-center gap-1 shrink-0">
                      {entryTags.map((t) => (
                        <span
                          key={t.id}
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: t.color }}
                          title={`Etiqueta: ${t.name}`}
                        />
                      ))}
                    </span>
                  )}
                </div>
              )
            )}
          </div>
        </div>
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleFavorite(entry);
            }}
            className={`p-1 rounded-md transition-colors ${
              isFavorite
                ? 'text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/50'
                : 'text-slate-300 dark:text-slate-600 opacity-0 group-hover:opacity-100 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
            title={
              isFavorite
                ? 'Remover das preferidas do Acesso rápido'
                : 'Marcar como preferida no Acesso rápido'
            }
            aria-label={
              isFavorite
                ? `Remover ${entry.name} das preferidas`
                : `Favoritar ${entry.name}`
            }
          >
            <Star className={`w-4 h-4 ${isFavorite ? 'fill-amber-500 ld-star-pop' : ''}`} />
          </button>
          <ChevronRight
            className="w-4 h-4 text-slate-400 dark:text-slate-500 opacity-0 group-hover:opacity-100 transition-opacity hidden sm:block"
            aria-hidden="true"
          />
          {menuButton}
        </div>
      </div>
    );
  }

  // variant === 'grid-file'
  return (
    <>
    <div
      data-entry-path={entry.path}
      draggable={canMutate && !isTransferring}
      onMouseEnter={supportsHoverPreview ? handlePreviewMouseEnter : undefined}
      onMouseLeave={supportsHoverPreview ? clearHoverPreview : undefined}
      onMouseDown={supportsHoverPreview ? clearHoverPreview : undefined}
      onDragStart={(e) => {
        clearHoverPreview();
        onDragStart(e, entry);
      }}
      onDragEnd={onDragEnd}
      onClick={(e) => onItemClick(e, entry)}
      onContextMenu={(e) => {
        clearHoverPreview();
        onContextMenu(e, entry);
      }}
      onDoubleClick={() => onOpenEntry(entry)}
      className={`ld-grid-item group flex flex-col justify-between ${isCompact ? 'p-3' : 'p-3.5'} rounded-xl border cursor-pointer h-full select-none ${
        isSelected
          ? 'ld-card-selected'
          : isFocused
            ? 'ld-card-surface ring-1 ring-blue-500/45 border-blue-400/60 dark:border-blue-400/50'
            : 'ld-card-surface'
      } ${isDragging || isTransferring ? 'opacity-45' : ''}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSelect(entry, {
                shiftKey: e.shiftKey,
                ctrlOrMeta: true,
              });
            }}
            className={`w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 transition-all ${
              isSelected
                ? 'ld-checkbox-checked'
                : 'border-slate-300/90 dark:border-slate-600 bg-white/70 dark:bg-slate-900/50 opacity-0 group-hover:opacity-100 hover:border-blue-500'
            }`}
            aria-label={`Selecionar ${entry.name}`}
          >
            {isSelected && <Check className="w-3 h-3 stroke-[2.5]" />}
          </button>
          <div
            className={`${isCompact ? 'w-8 h-8' : 'w-9 h-9'} rounded-lg bg-slate-100/80 dark:bg-white/[0.06] flex items-center justify-center shrink-0`}
          >
            {isTransferring ? (
              <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin" />
            ) : isEncrypted ? (
              <Lock className="w-4 h-4 text-amber-500" />
            ) : (
              <FileTypeIcon
                category={entry.category}
                extension={entry.extension}
                className="w-4 h-4"
              />
            )}
          </div>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onFocusEntry(entry, true);
            }}
            className="p-1.5 rounded-md text-slate-300 dark:text-slate-600 opacity-0 group-hover:opacity-100 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
            title="Detalhes e prévia"
            aria-label={`Ver detalhes de ${entry.name}`}
          >
            <Eye className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleFavorite(entry);
            }}
            className={`p-1.5 rounded-md transition-colors ${
              isFavorite
                ? 'text-amber-500'
                : 'text-slate-300 dark:text-slate-600 opacity-0 group-hover:opacity-100 hover:text-amber-500'
            }`}
            aria-label={`Favoritar ${entry.name}`}
          >
            <Star
              className={`w-4 h-4 ${isFavorite ? 'fill-amber-500 ld-star-pop' : ''}`}
            />
          </button>
          {menuButton}
        </div>
      </div>

      {isImgFile && !isEncrypted && (
        <GridImageThumbnail
          entry={entry}
          workspaceKey={workspaceKey}
          compact={isCompact}
          zoomLevel={zoomLevel}
        />
      )}
      {isVidFile && !isEncrypted && (
        <GridVideoThumbnail
          entry={entry}
          workspaceKey={workspaceKey}
          compact={isCompact}
          zoomLevel={zoomLevel}
          progress={videoProgress}
        />
      )}
      {entry.kind === 'file' &&
        entry.extension.toLowerCase() === 'pdf' &&
        !isEncrypted && (
          <GridPdfThumbnail
            entry={entry}
            workspaceKey={workspaceKey}
            compact={isCompact}
            zoomLevel={zoomLevel}
          />
        )}
      {entry.kind === 'file' && isAudFile && !isEncrypted && (
        <GridAudioThumbnail
          entry={entry}
          workspaceKey={workspaceKey}
          compact={isCompact}
          zoomLevel={zoomLevel}
        />
      )}
      {entry.kind === 'file' && isEpubFile && !isEncrypted && (
        <GridEpubThumbnail
          entry={entry}
          workspaceKey={workspaceKey}
          compact={isCompact}
          zoomLevel={zoomLevel}
        />
      )}
      {/* No thumbnail: fill the card's spare height with the type icon, scaled to fit (never clipped). */}
      {(isEncrypted ||
        !(isImgFile || isVidFile || isAudFile || isEpubFile || entry.extension.toLowerCase() === 'pdf')) && (
        <div className="flex-1 min-h-0 my-2 flex items-center justify-center overflow-hidden" aria-hidden="true">
          <FileTypeIcon
            category={entry.category}
            extension={entry.extension}
            className={`${zoomLevel >= 5 ? 'max-h-16' : zoomLevel === 4 ? 'max-h-14' : 'max-h-12'} h-full w-auto aspect-square opacity-85`}
          />
        </div>
      )}

      <div className={`${isCompact ? 'mt-2' : 'mt-2.5'} min-w-0`}>
        <div className="flex items-start gap-1.5 min-w-0">
          <span
            className={`${zoomLevel >= 5 ? 'text-[15px] line-clamp-2 leading-snug' : zoomLevel >= 3 ? 'text-sm line-clamp-2 leading-snug' : 'text-[13px] truncate'} font-medium text-slate-900 dark:text-slate-100 break-words`}
            title={entry.name}
          >
            {entry.name}
          </span>
          {hasNote && (
            <span
              title={`Nota: ${entryMeta?.note}`}
              className="text-amber-500 shrink-0 mt-0.5"
            >
              <StickyNote className="w-3.5 h-3.5" />
            </span>
          )}
        </div>
        <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          <span className="truncate">
            {entry.extension ? entry.extension.toUpperCase() : 'ARQ'} ·{' '}
            {formattedSize}
          </span>
          {entryTags.length > 0 && (
            <span className="inline-flex items-center gap-1 shrink-0">
              {entryTags.map((t) => (
                <span
                  key={t.id}
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: t.color }}
                  title={`Etiqueta: ${t.name}`}
                />
              ))}
            </span>
          )}
        </div>
        {contentHit && (
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
            <span className="text-blue-600 dark:text-blue-400 font-medium tabular-nums">
              {contentHit.matchCount}x
            </span>{' '}
            {renderHighlightedSnippet(contentHit.snippet, searchQuery)}
          </p>
        )}
      </div>
    </div>
    {hoverPortal}
    </>
  );
});
