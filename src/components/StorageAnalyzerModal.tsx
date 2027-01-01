import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileSearch,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Layers,
  Loader2,
  PieChart,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  downloadBlobAsFile,
  readEntryFile,
} from '../services/fileSystem';
import { loadCachedHashes, saveCachedHashes } from '../services/storage';
import {
  computeStreamingDeepFingerprint,
  sizeDuplicateCandidates,
} from '../services/universalDuplicates';
import type {
  CachedFileHashRecord,
  FileCategory,
  LocalEntry,
} from '../types/files';
import {
  formatBytes,
  formatDate,
  isArchiveExtension,
  isImageExtension,
  isVideoExtension,
} from '../utils/fileHelpers';
import { FileTypeIcon } from './FileTypeIcon';

interface StorageAnalyzerModalProps {
  entries: LocalEntry[];
  /** Folder being analysed, including every subfolder ('' = connected root). */
  scopePath?: string;
  /** The recursive folder scan is still running; results refresh when it ends. */
  treeScanning?: boolean;
  recentPaths?: Set<string>;
  workspaceKey: string;
  canMutate: boolean;
  onClose: () => void;
  onOpenEntry: (entry: LocalEntry) => void;
  onDeleteEntries: (entries: LocalEntry[]) => Promise<void>;
}

type AnalyzerTab = 'duplicates' | 'health' | 'largest' | 'breakdown';
type DuplicateMode = 'exact' | 'similar-name' | 'visual';
type KeepStrategy = 'newest' | 'oldest' | 'shortest-path';

interface UnifiedDupGroup {
  id: string;
  label: string;
  badge: string;
  reclaimableBytes: number;
  entries: LocalEntry[];
  isImageGroup?: boolean;
}

const FULL_ARRAYBUFFER_HASH_LIMIT = 32 * 1024 * 1024; // <= 32 MB full buffer; > 32 MB uses bounded-RAM 16-zone deep SHA-256
const PARTIAL_SLICE_BYTES = 64 * 1024; // 64 KB head + mid + tail
const MAX_VISUAL_IMAGES = 350;
const MAX_VISUAL_IMAGE_BYTES = 25 * 1024 * 1024;
const DHASH_THRESHOLD = 6; // Hamming distance out of 64 bits

const CATEGORY_LABELS: Record<FileCategory, string> = {
  folder: 'Pastas',
  document: 'Documentos Word',
  spreadsheet: 'Planilhas',
  pdf: 'PDFs',
  text: 'Texto e Código',
  media: 'Imagens e Mídia',
  other: 'Outros',
};

const CATEGORY_COLORS: Record<FileCategory, string> = {
  folder: 'bg-sky-500',
  document: 'bg-blue-500',
  spreadsheet: 'bg-emerald-500',
  pdf: 'bg-red-500',
  text: 'bg-indigo-500',
  media: 'bg-amber-500',
  other: 'bg-slate-400',
};

function normalizeSimilarBaseName(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  const rawBase = dot > 0 ? fileName.slice(0, dot) : fileName;
  const ext = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : '';
  const cleaned = rawBase
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s*[-–_]?\s*(copia|copy)(\s*\d+)?$/gi, '')
    .replace(/\s*\(\d+\)\s*$/g, '')
    .replace(/[\s_-]+v?\d+$/g, '')
    .replace(/[\s_-]+(final|novo|new|editado|edited|backup|bak)$/gi, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (cleaned.length < 2) return '';
  return `${cleaned}::${ext}`;
}

async function readPartialFingerprintBuffer(file: File): Promise<ArrayBuffer> {
  if (file.size <= PARTIAL_SLICE_BYTES * 3) {
    return await file.arrayBuffer();
  }
  const head = await file.slice(0, PARTIAL_SLICE_BYTES).arrayBuffer();
  const midStart = Math.floor(file.size / 2 - PARTIAL_SLICE_BYTES / 2);
  const mid = await file
    .slice(midStart, midStart + PARTIAL_SLICE_BYTES)
    .arrayBuffer();
  const tail = await file
    .slice(file.size - PARTIAL_SLICE_BYTES, file.size)
    .arrayBuffer();

  const merged = new Uint8Array(
    head.byteLength + mid.byteLength + tail.byteLength
  );
  merged.set(new Uint8Array(head), 0);
  merged.set(new Uint8Array(mid), head.byteLength);
  merged.set(new Uint8Array(tail), head.byteLength + mid.byteLength);
  return merged.buffer;
}

async function computeImageDHash(file: File): Promise<bigint | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode'));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = 9;
    canvas.height = 8;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, 9, 8);
    const data = ctx.getImageData(0, 0, 9, 8).data;

    let hash = 0n;
    let bit = 0n;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const iLeft = (y * 9 + x) * 4;
        const iRight = (y * 9 + x + 1) * 4;
        const lumLeft =
          0.299 * data[iLeft] + 0.587 * data[iLeft + 1] + 0.114 * data[iLeft + 2];
        const lumRight =
          0.299 * data[iRight] +
          0.587 * data[iRight + 1] +
          0.114 * data[iRight + 2];
        if (lumLeft > lumRight) {
          hash |= 1n << bit;
        }
        bit += 1n;
      }
    }
    return hash;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function hammingDistance64(a: bigint, b: bigint): number {
  let xor = a ^ b;
  let dist = 0;
  while (xor > 0n) {
    xor &= xor - 1n;
    dist += 1;
  }
  return dist;
}

function DuplicateThumb({ entry }: { entry: LocalEntry }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let active: string | null = null;
    let cancelled = false;
    if (!isImageExtension(entry.extension.toLowerCase())) return;
    void readEntryFile(entry)
      .then((file) => {
        if (cancelled) return;
        active = URL.createObjectURL(file);
        setUrl(active);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (active) URL.revokeObjectURL(active);
    };
  }, [entry]);

  if (url) {
    return (
      <img
        src={url}
        alt={entry.name}
        className="w-10 h-10 rounded-md object-cover border border-slate-200 dark:border-slate-700 shrink-0 bg-slate-100 dark:bg-slate-800"
      />
    );
  }
  return (
    <FileTypeIcon
      category={entry.category}
      extension={entry.extension}
      className="w-5 h-5 shrink-0"
    />
  );
}

export function StorageAnalyzerModal({
  entries,
  scopePath = '',
  treeScanning = false,
  recentPaths,
  workspaceKey,
  canMutate,
  onClose,
  onOpenEntry,
  onDeleteEntries,
}: StorageAnalyzerModalProps) {
  const [activeTab, setActiveTab] = useState<AnalyzerTab>('duplicates');
  const [staleDaysThreshold, setStaleDaysThreshold] = useState<90 | 180 | 365>(180);
  const [selectedHealthPaths, setSelectedHealthPaths] = useState<Set<string>>(
    () => new Set()
  );
  const [dupMode, setDupMode] = useState<DuplicateMode>('exact');
  const [scanning, setScanning] = useState(false);
  const [scanStage, setScanStage] = useState('');
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [groups, setGroups] = useState<UnifiedDupGroup[]>([]);
  const [selectedToDelete, setSelectedToDelete] = useState<Set<string>>(
    new Set()
  );
  const [dupSearch, setDupSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<
    FileCategory | 'all' | 'video' | 'archive'
  >('all');
  const [confirmBulkOpen, setConfirmBulkOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [treemapPath, setTreemapPath] = useState('');
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const scanTokenRef = useRef(0);

  const fileEntries = useMemo(
    () => entries.filter((e) => e.kind === 'file'),
    [entries]
  );
  const fileEntriesRef = useRef<LocalEntry[]>(fileEntries);
  fileEntriesRef.current = fileEntries;

  const entryByPath = useMemo(() => {
    const map = new Map<string, LocalEntry>();
    for (const f of fileEntries) map.set(f.path, f);
    return map;
  }, [fileEntries]);

  const largestFiles = useMemo(
    () => [...fileEntries].sort((a, b) => b.size - a.size).slice(0, 100),
    [fileEntries]
  );

  const healthFindings = useMemo(() => {
    const emptyFiles: LocalEntry[] = [];
    const junkFiles: LocalEntry[] = [];
    const staleFiles: LocalEntry[] = [];
    const now = Date.now();
    const staleCutoff = now - staleDaysThreshold * 86_400_000;

    const junkPattern =
      /^(~\$.*|\..*\.swp|thumbs\.db|\.ds_store|desktop\.ini)$/i;
    const junkExtSet = new Set(['tmp', 'temp', 'bak', 'crdownload', 'part', 'dmp']);

    const nonEmptyDirPrefixes = new Set<string>();
    for (const f of fileEntries) {
      let cur = f.parentPath || '';
      while (cur) {
        nonEmptyDirPrefixes.add(cur);
        const idx = cur.lastIndexOf('/');
        cur = idx >= 0 ? cur.slice(0, idx) : '';
      }

      if (f.size === 0) {
        emptyFiles.push(f);
      }
      if (junkPattern.test(f.name) || junkExtSet.has(f.extension.toLowerCase())) {
        junkFiles.push(f);
      }
      if (
        f.lastModified > 0 &&
        f.lastModified < staleCutoff &&
        !(recentPaths && recentPaths.has(f.path))
      ) {
        staleFiles.push(f);
      }
    }

    const emptyFolders = entries.filter(
      (e) =>
        e.kind === 'directory' &&
        !e.name.startsWith('.') &&
        !nonEmptyDirPrefixes.has(e.path)
    );

    staleFiles.sort((a, b) => b.size - a.size);

    return {
      emptyFiles,
      emptyFolders,
      junkFiles,
      staleFiles: staleFiles.slice(0, 150),
      totalJunkBytes: junkFiles.reduce((s, f) => s + f.size, 0),
      totalStaleBytes: staleFiles.reduce((s, f) => s + f.size, 0),
      totalIssues:
        emptyFiles.length + emptyFolders.length + junkFiles.length,
    };
  }, [entries, fileEntries, recentPaths, staleDaysThreshold]);

  const handleCleanSelectedHealth = async () => {
    if (!canMutate || selectedHealthPaths.size === 0) return;
    const targets = entries.filter((e) => selectedHealthPaths.has(e.path));
    if (targets.length === 0) return;
    setDeleting(true);
    try {
      await onDeleteEntries(targets);
      setSelectedHealthPaths(new Set());
    } finally {
      setDeleting(false);
    }
  };

  const totalBytes = useMemo(
    () => fileEntries.reduce((sum, e) => sum + e.size, 0),
    [fileEntries]
  );

  // Storage breakdown by category and top folders
  const { categoryStats, folderStats } = useMemo(() => {
    const catMap: Record<FileCategory, { count: number; bytes: number }> = {
      folder: { count: 0, bytes: 0 },
      document: { count: 0, bytes: 0 },
      spreadsheet: { count: 0, bytes: 0 },
      pdf: { count: 0, bytes: 0 },
      text: { count: 0, bytes: 0 },
      media: { count: 0, bytes: 0 },
      other: { count: 0, bytes: 0 },
    };
    const dirMap = new Map<string, { count: number; bytes: number }>();

    for (const f of fileEntries) {
      catMap[f.category].count += 1;
      catMap[f.category].bytes += f.size;

      const folderKey = f.parentPath || '(Pasta raiz)';
      const curr = dirMap.get(folderKey) ?? { count: 0, bytes: 0 };
      curr.count += 1;
      curr.bytes += f.size;
      dirMap.set(folderKey, curr);
    }

    const cats = (Object.keys(catMap) as FileCategory[])
      .map((cat) => ({ category: cat, ...catMap[cat] }))
      .filter((c) => c.count > 0)
      .sort((a, b) => b.bytes - a.bytes);

    const dirs = Array.from(dirMap.entries())
      .map(([folder, stats]) => ({ folder, ...stats }))
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 20);

    return { categoryStats: cats, folderStats: dirs };
  }, [fileEntries]);

  // Interactive squarified/binary-split Treemap nodes for active `treemapPath`
  const treemapData = useMemo(() => {
    const prefix = treemapPath ? `${treemapPath}/` : '';
    const folderAgg = new Map<
      string,
      { name: string; path: string; bytes: number; count: number }
    >();
    const directFiles: {
      id: string;
      name: string;
      kind: 'file';
      path: string;
      bytes: number;
      entry: LocalEntry;
    }[] = [];
    let scopeBytes = 0;

    for (const f of fileEntries) {
      if (prefix && !f.path.startsWith(prefix)) continue;
      const rel = prefix ? f.path.slice(prefix.length) : f.path;
      const slashIdx = rel.indexOf('/');
      scopeBytes += f.size;
      if (slashIdx >= 0) {
        const subName = rel.slice(0, slashIdx);
        const subPath = prefix ? `${prefix}${subName}` : subName;
        const curr = folderAgg.get(subPath) ?? {
          name: subName,
          path: subPath,
          bytes: 0,
          count: 0,
        };
        curr.bytes += f.size;
        curr.count += 1;
        folderAgg.set(subPath, curr);
      } else {
        directFiles.push({
          id: `file:${f.path}`,
          name: f.name,
          kind: 'file',
          path: f.path,
          bytes: f.size,
          entry: f,
        });
      }
    }

    type RawNode = {
      id: string;
      name: string;
      kind: 'folder' | 'file';
      path: string;
      bytes: number;
      count?: number;
      entry?: LocalEntry;
    };

    const rawNodes: RawNode[] = [
      ...Array.from(folderAgg.values()).map((d) => ({
        id: `dir:${d.path}`,
        name: d.name,
        kind: 'folder' as const,
        path: d.path,
        bytes: d.bytes,
        count: d.count,
      })),
      ...directFiles,
    ]
      .filter((n) => n.bytes > 0)
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 32);

    type RectNode = RawNode & {
      x: number;
      y: number;
      w: number;
      h: number;
      pct: number;
    };

    const rects: RectNode[] = [];
    const layoutSlice = (
      items: RawNode[],
      x: number,
      y: number,
      w: number,
      h: number
    ) => {
      if (items.length === 0 || w <= 0 || h <= 0) return;
      if (items.length === 1) {
        const it = items[0];
        rects.push({
          ...it,
          x,
          y,
          w,
          h,
          pct: scopeBytes > 0 ? (it.bytes / scopeBytes) * 100 : 0,
        });
        return;
      }
      const total = items.reduce((s, i) => s + i.bytes, 0);
      if (total <= 0) return;
      let acc = 0;
      let splitIdx = 1;
      for (let i = 0; i < items.length - 1; i++) {
        acc += items[i].bytes;
        splitIdx = i + 1;
        if (acc >= total * 0.45) break;
      }
      const left = items.slice(0, splitIdx);
      const right = items.slice(splitIdx);
      const ratio = left.reduce((s, i) => s + i.bytes, 0) / total;
      if (w >= h) {
        const lw = w * ratio;
        layoutSlice(left, x, y, lw, h);
        layoutSlice(right, x + lw, y, w - lw, h);
      } else {
        const lh = h * ratio;
        layoutSlice(left, x, y, w, lh);
        layoutSlice(right, x, y + lh, w, h - lh);
      }
    };

    layoutSlice(rawNodes, 0, 0, 100, 100);
    return { rects, scopeBytes };
  }, [fileEntries, treemapPath]);

  const applyKeepStrategy = useCallback(
    (targetGroups: UnifiedDupGroup[], strategy: KeepStrategy) => {
      const toDel = new Set<string>();
      for (const g of targetGroups) {
        if (g.entries.length < 2) continue;
        const sorted = [...g.entries].sort((a, b) => {
          if (strategy === 'newest') return b.lastModified - a.lastModified;
          if (strategy === 'oldest') return a.lastModified - b.lastModified;
          return (
            a.path.split('/').length - b.path.split('/').length ||
            a.path.length - b.path.length
          );
        });
        for (let i = 1; i < sorted.length; i++) {
          toDel.add(sorted[i].path);
        }
      }
      setSelectedToDelete(toDel);
      setConfirmBulkOpen(false);
    },
    []
  );

  const runScan = useCallback(
    async (mode: DuplicateMode) => {
      const token = ++scanTokenRef.current;
      const snapshotFiles = fileEntriesRef.current;
      setScanning(true);
      setGroups([]);
      setSelectedToDelete(new Set());
      setConfirmBulkOpen(false);
      setProgress({ done: 0, total: 0 });

      try {
        if (mode === 'similar-name') {
          setScanStage('Analisando nomes e versões similares...');
          const buckets = new Map<string, LocalEntry[]>();
          for (const f of snapshotFiles) {
            const key = normalizeSimilarBaseName(f.name);
            if (!key) continue;
            const list = buckets.get(key) ?? [];
            list.push(f);
            buckets.set(key, list);
          }

          const built: UnifiedDupGroup[] = [];
          for (const [key, items] of buckets.entries()) {
            if (items.length < 2) continue;
            const sorted = [...items].sort(
              (a, b) => b.lastModified - a.lastModified
            );
            const reclaim = sorted
              .slice(1)
              .reduce((sum, item) => sum + item.size, 0);
            const [baseName, ext] = key.split('::');
            built.push({
              id: `sim-${key}`,
              label: `${baseName}${ext ? `.${ext}` : ''}`,
              badge: `${items.length} versões/cópias similares`,
              reclaimableBytes: reclaim,
              entries: sorted,
              isImageGroup: isImageExtension(ext),
            });
          }
          built.sort((a, b) => b.reclaimableBytes - a.reclaimableBytes);
          if (scanTokenRef.current === token) {
            setGroups(built);
          }
          return;
        }

        if (mode === 'visual') {
          setScanStage('Calculando impressão visual (dHash 64-bit) de imagens...');
          const images = snapshotFiles
            .filter(
              (f) =>
                isImageExtension(f.extension.toLowerCase()) &&
                f.size > 0 &&
                f.size <= MAX_VISUAL_IMAGE_BYTES
            )
            .slice(0, MAX_VISUAL_IMAGES);

          setProgress({ done: 0, total: images.length });
          const hashed: { entry: LocalEntry; hash: bigint }[] = [];

          for (let i = 0; i < images.length; i++) {
            if (scanTokenRef.current !== token) return;
            try {
              const file = await readEntryFile(images[i]);
              const dhash = await computeImageDHash(file);
              if (dhash !== null) {
                hashed.push({ entry: images[i], hash: dhash });
              }
            } catch {
              // Skip unreadable image
            }
            setProgress({ done: i + 1, total: images.length });
            if (i % 6 === 5) {
              await new Promise((r) => setTimeout(r, 0));
            }
          }

          if (scanTokenRef.current !== token) return;
          setScanStage('Agrupando imagens visualmente semelhantes...');
          const visited = new Set<number>();
          const built: UnifiedDupGroup[] = [];

          for (let i = 0; i < hashed.length; i++) {
            if (visited.has(i)) continue;
            const cluster = [hashed[i]];
            visited.add(i);
            for (let j = i + 1; j < hashed.length; j++) {
              if (visited.has(j)) continue;
              if (hammingDistance64(hashed[i].hash, hashed[j].hash) <= DHASH_THRESHOLD) {
                cluster.push(hashed[j]);
                visited.add(j);
              }
            }
            if (cluster.length >= 2) {
              const sortedEntries = cluster
                .map((c) => c.entry)
                .sort((a, b) => b.size - a.size);
              const reclaim = sortedEntries
                .slice(1)
                .reduce((sum, item) => sum + item.size, 0);
              built.push({
                id: `vis-${hashed[i].hash.toString(16)}-${i}`,
                label: sortedEntries[0].name,
                badge: `${sortedEntries.length} fotos semelhantes`,
                reclaimableBytes: reclaim,
                entries: sortedEntries,
                isImageGroup: true,
              });
            }
          }
          built.sort((a, b) => b.reclaimableBytes - a.reclaimableBytes);
          if (scanTokenRef.current === token) {
            setGroups(built);
          }
          return;
        }

        // Exact SHA-256 3-stage pipeline (supports ALL file sizes including multi-GB videos & ISOs)
        setScanStage('Etapa 1/3: Agrupando por tamanho exato...');
        const sizeCandidates = sizeDuplicateCandidates(snapshotFiles);

        if (sizeCandidates.length === 0) {
          return;
        }

        let worker: Worker | null = null;
        try {
          worker = new Worker(
            new URL('../workers/duplicateHasher.worker.ts', import.meta.url),
            { type: 'module' }
          );
        } catch {
          worker = null;
        }

        const hashBuffer = (
          id: number,
          path: string,
          buffer: ArrayBuffer
        ): Promise<string | null> => {
          if (!worker) {
            return crypto.subtle
              .digest('SHA-256', buffer)
              .then((d) =>
                Array.from(new Uint8Array(d))
                  .map((b) => b.toString(16).padStart(2, '0'))
                  .join('')
              )
              .catch(() => null);
          }
          return new Promise((resolve) => {
            const handler = (
              e: MessageEvent<{ id: number; hash: string | null }>
            ) => {
              if (e.data.id === id) {
                worker!.removeEventListener('message', handler);
                resolve(e.data.hash);
              }
            };
            worker!.addEventListener('message', handler);
            worker!.postMessage({ id, path, buffer }, [buffer]);
          });
        };

        try {
          const cachedMap = await loadCachedHashes(workspaceKey);
          const pendingCacheUpdates = new Map<string, CachedFileHashRecord>();

          // Stage 2: Fast 64KB Head+Mid+Tail Partial Fingerprint (with IDB cache check)
          setScanStage('Etapa 2/3: Pré-triagem rápida (cache + amostra 64 KB)...');
          setProgress({ done: 0, total: sizeCandidates.length });
          const byPartial = new Map<string, LocalEntry[]>();
          let reqId = 1;

          for (let i = 0; i < sizeCandidates.length; i++) {
            if (scanTokenRef.current !== token) return;
            const entry = sizeCandidates[i];
            try {
              const cached = cachedMap.get(entry.path);
              let partialHash: string | null = null;
              if (
                cached &&
                cached.size === entry.size &&
                cached.lastModified === entry.lastModified &&
                cached.partialHash
              ) {
                partialHash = cached.partialHash;
              } else {
                const file = await readEntryFile(entry);
                const partialBuf = await readPartialFingerprintBuffer(file);
                partialHash = await hashBuffer(
                  reqId++,
                  entry.path,
                  partialBuf
                );
                if (partialHash) {
                  const rec: CachedFileHashRecord = {
                    key: `${workspaceKey}::${entry.path}`,
                    workspaceKey,
                    path: entry.path,
                    size: entry.size,
                    lastModified: entry.lastModified,
                    partialHash,
                    fullHash:
                      entry.size <= PARTIAL_SLICE_BYTES * 3
                        ? partialHash
                        : undefined,
                    updatedAt: Date.now(),
                  };
                  pendingCacheUpdates.set(entry.path, rec);
                  cachedMap.set(entry.path, rec);
                }
              }

              if (partialHash) {
                const key = `${entry.size}:${partialHash}`;
                const list = byPartial.get(key) ?? [];
                list.push(entry);
                byPartial.set(key, list);
              }
            } catch {
              // Skip unreadable file
            }
            setProgress({ done: i + 1, total: sizeCandidates.length });
          }

          const fullCandidates: LocalEntry[] = [];
          const confirmedSmallGroups: UnifiedDupGroup[] = [];

          for (const [key, items] of byPartial.entries()) {
            if (items.length < 2) continue;
            // If file <= 192KB, partial buffer WAS the entire file! No need to hash twice!
            if (items[0].size <= PARTIAL_SLICE_BYTES * 3) {
              const sorted = [...items].sort(
                (a, b) => b.lastModified - a.lastModified
              );
              const hashHex = key.split(':')[1];
              confirmedSmallGroups.push({
                id: hashHex,
                label: `SHA-256: ${hashHex.slice(0, 12)}`,
                badge: `${sorted.length} cópias idênticas · ${formatBytes(sorted[0].size)} cada`,
                reclaimableBytes: sorted[0].size * (sorted.length - 1),
                entries: sorted,
                isImageGroup: isImageExtension(
                  sorted[0].extension.toLowerCase()
                ),
              });
            } else {
              fullCandidates.push(...items);
            }
          }

          // Stage 3: Full SHA-256 verification on remaining large candidates
          const byFullHash = new Map<string, LocalEntry[]>();
          if (fullCandidates.length > 0) {
            setScanStage(
              'Etapa 3/3: Verificação criptográfica SHA-256 completa...'
            );
            setProgress({ done: 0, total: fullCandidates.length });

            for (let i = 0; i < fullCandidates.length; i++) {
              if (scanTokenRef.current !== token) return;
              const entry = fullCandidates[i];
              try {
                const cached = cachedMap.get(entry.path);
                let fullHash: string | null = null;
                if (
                  cached &&
                  cached.size === entry.size &&
                  cached.lastModified === entry.lastModified &&
                  cached.fullHash
                ) {
                  fullHash = cached.fullHash;
                } else {
                  const file = await readEntryFile(entry);
                  if (file.size <= FULL_ARRAYBUFFER_HASH_LIMIT) {
                    const fullBuf = await file.arrayBuffer();
                    fullHash = await hashBuffer(reqId++, entry.path, fullBuf);
                  } else {
                    fullHash = await computeStreamingDeepFingerprint(file);
                  }
                  if (fullHash) {
                    const prevRec = pendingCacheUpdates.get(entry.path) ?? cached;
                    pendingCacheUpdates.set(entry.path, {
                      key: `${workspaceKey}::${entry.path}`,
                      workspaceKey,
                      path: entry.path,
                      size: entry.size,
                      lastModified: entry.lastModified,
                      partialHash: prevRec?.partialHash,
                      fullHash,
                      updatedAt: Date.now(),
                    });
                  }
                }
                if (fullHash) {
                  const list = byFullHash.get(fullHash) ?? [];
                  list.push(entry);
                  byFullHash.set(fullHash, list);
                }
              } catch {
                // Skip locked file
              }
              setProgress({ done: i + 1, total: fullCandidates.length });
            }
          }

          if (pendingCacheUpdates.size > 0) {
            void saveCachedHashes(
              workspaceKey,
              Array.from(pendingCacheUpdates.values())
            );
          }

          if (scanTokenRef.current !== token) return;

          const allBuilt: UnifiedDupGroup[] = [...confirmedSmallGroups];
          for (const [hashHex, items] of byFullHash.entries()) {
            if (items.length < 2) continue;
            const sorted = [...items].sort(
              (a, b) => b.lastModified - a.lastModified
            );
            allBuilt.push({
              id: hashHex,
              label: `SHA-256: ${hashHex.slice(0, 12)}`,
              badge: `${sorted.length} cópias idênticas · ${formatBytes(sorted[0].size)} cada`,
              reclaimableBytes: sorted[0].size * (sorted.length - 1),
              entries: sorted,
              isImageGroup: isImageExtension(sorted[0].extension.toLowerCase()),
            });
          }

          allBuilt.sort((a, b) => b.reclaimableBytes - a.reclaimableBytes);
          setGroups(allBuilt);
        } finally {
          worker?.terminate();
        }
      } finally {
        if (scanTokenRef.current === token) {
          setScanning(false);
        }
      }
    },
    [workspaceKey]
  );

  useEffect(() => {
    void runScan(dupMode);
    return () => {
      scanTokenRef.current += 1;
    };
  }, [dupMode, runScan]);

  // The recursive scan of folder + subfolders may finish after the modal
  // opened: re-analyse with the complete tree instead of only what was
  // already indexed.
  const wasTreeScanningRef = useRef(treeScanning);
  useEffect(() => {
    const was = wasTreeScanningRef.current;
    wasTreeScanningRef.current = treeScanning;
    if (was && !treeScanning) void runScan(dupMode);
  }, [treeScanning, dupMode, runScan]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const filteredGroups = useMemo(() => {
    const q = dupSearch.trim().toLowerCase();
    return groups.filter((g) => {
      if (categoryFilter === 'video') {
        if (!g.entries.some((e) => isVideoExtension(e.extension))) return false;
      } else if (categoryFilter === 'archive') {
        if (!g.entries.some((e) => isArchiveExtension(e.extension))) return false;
      } else if (
        categoryFilter !== 'all' &&
        !g.entries.some((e) => e.category === categoryFilter)
      ) {
        return false;
      }
      if (
        q &&
        !g.entries.some(
          (e) =>
            e.name.toLowerCase().includes(q) || e.path.toLowerCase().includes(q)
        )
      ) {
        return false;
      }
      return true;
    });
  }, [categoryFilter, dupSearch, groups]);

  const totalReclaimableBytes = useMemo(
    () => groups.reduce((sum, g) => sum + g.reclaimableBytes, 0),
    [groups]
  );

  const selectedEntriesList = useMemo(
    () =>
      Array.from(selectedToDelete)
        .map((p) => entryByPath.get(p))
        .filter((e): e is LocalEntry => Boolean(e)),
    [entryByPath, selectedToDelete]
  );

  const selectedBytes = useMemo(
    () => selectedEntriesList.reduce((sum, e) => sum + e.size, 0),
    [selectedEntriesList]
  );

  // Detect if user selected ALL copies in any group (safety warning)
  const fullySelectedGroupCount = useMemo(
    () =>
      groups.filter(
        (g) =>
          g.entries.length > 0 &&
          g.entries.every((item) => selectedToDelete.has(item.path))
      ).length,
    [groups, selectedToDelete]
  );

  const toggleSelectPath = (path: string) => {
    setSelectedToDelete((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
    setConfirmBulkOpen(false);
  };

  const pruneDeletedPathsFromGroups = useCallback(
    (deletedPaths: Set<string>) => {
      setGroups((prev) =>
        prev
          .map((g) => {
            const remaining = g.entries.filter(
              (item) => !deletedPaths.has(item.path)
            );
            if (remaining.length < 2) return null;
            const reclaim = remaining
              .slice(1)
              .reduce((sum, item) => sum + item.size, 0);
            const badge =
              dupMode === 'exact'
                ? `${remaining.length} cópias idênticas · ${formatBytes(remaining[0].size)} cada`
                : dupMode === 'visual'
                  ? `${remaining.length} fotos semelhantes`
                  : `${remaining.length} versões/cópias similares`;
            return {
              ...g,
              entries: remaining,
              reclaimableBytes: reclaim,
              badge,
            };
          })
          .filter((g): g is UnifiedDupGroup => g !== null)
      );
      setSelectedToDelete((prev) => {
        const next = new Set(prev);
        for (const p of deletedPaths) next.delete(p);
        return next;
      });
    },
    [dupMode]
  );

  const handleBulkDeleteConfirmed = async () => {
    if (!canMutate || selectedEntriesList.length === 0 || deleting) return;
    setDeleting(true);
    try {
      const deletedSet = new Set(selectedEntriesList.map((e) => e.path));
      await onDeleteEntries(selectedEntriesList);
      pruneDeletedPathsFromGroups(deletedSet);
      setConfirmBulkOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  const handleDeleteSingle = async (entry: LocalEntry) => {
    if (!canMutate || deleting) return;
    setDeleting(true);
    try {
      await onDeleteEntries([entry]);
      pruneDeletedPathsFromGroups(new Set([entry.path]));
    } finally {
      setDeleting(false);
    }
  };

  const handleExportReportCsv = () => {
    const lines = ['Grupo;Modo;Arquivo;Caminho;Tamanho (bytes);Modificado'];
    for (const g of filteredGroups) {
      for (const item of g.entries) {
        const row = [
          g.label,
          dupMode,
          item.name,
          `/${item.path}`,
          String(item.size),
          new Date(item.lastModified).toISOString(),
        ]
          .map((v) => `"${v.replace(/"/g, '""')}"`)
          .join(';');
        lines.push(row);
      }
    }
    downloadBlobAsFile(
      `\uFEFF${lines.join('\r\n')}`,
      `relatorio_duplicados_${dupMode}.csv`,
      'text/csv;charset=utf-8'
    );
  };

  const progressPct =
    progress.total > 0
      ? Math.min(100, Math.round((progress.done / progress.total) * 100))
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Analisador de armazenamento e duplicados"
    >
      <div className="w-full max-w-4xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <HardDrive className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Analisador de HD e detector de duplicados
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
                {scopePath ? `Pasta /${scopePath} e subpastas` : 'Pasta conectada e subpastas'}
                {treeScanning ? ' · varrendo subpastas...' : ''} · {fileEntries.length}{' '}
                arquivos · {formatBytes(totalBytes)} totais
                {totalReclaimableBytes > 0
                  ? ` · ${formatBytes(totalReclaimableBytes)} potencialmente recuperáveis`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {activeTab === 'duplicates' && groups.length > 0 && (
              <button
                type="button"
                onClick={handleExportReportCsv}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Exportar lista de duplicados em CSV"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Relatório CSV</span>
              </button>
            )}
            <button
              type="button"
              disabled={scanning}
              onClick={() => void runScan(dupMode)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`}
              />
              <span>Reanalisar</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              aria-label="Fechar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Main Navigation Tabs */}
        <div className="flex items-center gap-1 px-6 pt-2.5 border-b border-slate-200 dark:border-slate-800 shrink-0 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('duplicates')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'duplicates'
                ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Duplicados ({groups.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('health')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'health'
                ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Saúde do HD ({healthFindings.totalIssues})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('breakdown')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'breakdown'
                ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <PieChart className="w-3.5 h-3.5" />
            <span>Uso por tipo e pasta</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('largest')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'largest'
                ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Maiores Arquivos ({largestFiles.length})</span>
          </button>
        </div>

        {/* Duplicates Controls Sub-bar */}
        {activeTab === 'duplicates' && (
          <div className="px-6 py-3 bg-slate-50/80 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 space-y-2.5 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* Detection Engine Selector */}
              <div
                className="inline-flex items-center p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800"
                role="group"
                aria-label="Modo de detecção de duplicados"
              >
                <button
                  type="button"
                  onClick={() => setDupMode('exact')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                    dupMode === 'exact'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Exatos (SHA-256)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDupMode('similar-name')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                    dupMode === 'similar-name'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <FileSearch className="w-3.5 h-3.5" />
                  <span>Nomes / versões</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDupMode('visual')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                    dupMode === 'visual'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>Imagens semelhantes</span>
                </button>
              </div>

              {/* Search & Category filter */}
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={dupSearch}
                    onChange={(e) => setDupSearch(e.target.value)}
                    placeholder="Filtrar duplicados..."
                    className="w-44 pl-8 pr-2 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                {dupMode !== 'visual' && (
                  <select
                    value={categoryFilter}
                    onChange={(e) =>
                      setCategoryFilter(
                        e.target.value as FileCategory | 'all' | 'video' | 'archive'
                      )
                    }
                    className="h-7 px-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
                    aria-label="Filtrar por tipo"
                  >
                    <option value="all">Todos os tipos</option>
                    <option value="video">Vídeos (todos os tamanhos)</option>
                    <option value="archive">Compactados (ZIP/RAR/7Z/TAR)</option>
                    <option value="pdf">PDFs</option>
                    <option value="document">Word</option>
                    <option value="spreadsheet">Planilhas</option>
                    <option value="media">Imagens e mídia</option>
                    <option value="text">Texto e código</option>
                    <option value="other">Outros</option>
                  </select>
                )}
              </div>
            </div>

            {/* Smart Auto-Select Rules */}
            {!scanning && filteredGroups.length > 0 && canMutate && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80 dark:border-slate-800 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
                    <Sparkles className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                    Auto-selecionar cópias:
                  </span>
                  <button
                    type="button"
                    onClick={() => applyKeepStrategy(filteredGroups, 'newest')}
                    className="px-2 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Manter mais recente
                  </button>
                  <button
                    type="button"
                    onClick={() => applyKeepStrategy(filteredGroups, 'oldest')}
                    className="px-2 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Manter mais antigo
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      applyKeepStrategy(filteredGroups, 'shortest-path')
                    }
                    className="px-2 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Manter pasta mais curta
                  </button>
                  {selectedToDelete.size > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedToDelete(new Set());
                        setConfirmBulkOpen(false);
                      }}
                      className="px-2 py-1 text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      Limpar ({selectedToDelete.size})
                    </button>
                  )}
                </div>

                {selectedEntriesList.length > 0 && (
                  <div className="flex items-center gap-2">
                    {!confirmBulkOpen ? (
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => setConfirmBulkOpen(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white disabled:opacity-50 whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>
                          Excluir {selectedEntriesList.length} (liberar{' '}
                          {formatBytes(selectedBytes)})
                        </span>
                      </button>
                    ) : (
                      <div className="flex items-center gap-1.5 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 rounded-lg px-2.5 py-1">
                        <span className="text-[11px] font-medium text-red-700 dark:text-red-300">
                          Confirmar exclusão permanente?
                        </span>
                        <button
                          type="button"
                          disabled={deleting}
                          onClick={() => void handleBulkDeleteConfirmed()}
                          className="px-2 py-0.5 text-[11px] font-semibold rounded bg-red-600 hover:bg-red-700 text-white disabled:opacity-50"
                        >
                          {deleting ? 'Excluindo...' : 'Sim, excluir'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmBulkOpen(false)}
                          className="px-2 py-0.5 text-[11px] rounded text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800"
                        >
                          Cancelar
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {fullySelectedGroupCount > 0 && (
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-900 text-[11px] text-amber-800 dark:text-amber-300">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Atenção: você selecionou todas as cópias de{' '}
                  {fullySelectedGroupCount}{' '}
                  {fullySelectedGroupCount === 1 ? 'grupo' : 'grupos'}. Desmarque
                  pelo menos um item se desejar preservar o arquivo.
                </span>
              </div>
            )}
          </div>
        )}

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-6">
          {activeTab === 'duplicates' ? (
            scanning ? (
              <div className="py-12 max-w-md mx-auto text-center space-y-3">
                <Loader2 className="w-7 h-7 text-blue-600 animate-spin mx-auto" />
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {scanStage || 'Analisando arquivos locais...'}
                </div>
                {progress.total > 0 && (
                  <>
                    <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-blue-600 dark:bg-blue-500 transition-all duration-150"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {progress.done} de {progress.total} ({progressPct}%)
                    </p>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    scanTokenRef.current += 1;
                    setScanning(false);
                  }}
                  className="mt-2 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancelar varredura
                </button>
              </div>
            ) : filteredGroups.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto" />
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {groups.length > 0
                    ? 'Nenhum grupo corresponde ao filtro atual'
                    : dupMode === 'exact'
                      ? 'Nenhum arquivo duplicado exato encontrado'
                      : dupMode === 'similar-name'
                        ? 'Nenhum arquivo com nome/versão semelhante encontrado'
                        : 'Nenhuma imagem visualmente semelhante encontrada'}
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  {dupMode === 'exact'
                    ? 'Todos os arquivos verificados nesta pasta (até 500 MB) possuem conteúdo SHA-256 distinto.'
                    : dupMode === 'similar-name'
                      ? 'Não foram detectadas cópias numeradas como "(1)", "- Cópia" ou versões "_v2".'
                      : 'As imagens verificadas possuem assinaturas visuais dHash distintas.'}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {filteredGroups.map((group) => (
                  <div
                    key={group.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden"
                  >
                    <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs min-w-0">
                        <Copy className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                          {group.badge}
                        </span>
                        <span className="text-slate-400 font-mono text-[11px] truncate">
                          · {group.label}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        Recuperável: {formatBytes(group.reclaimableBytes)}
                      </span>
                    </div>

                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {group.entries.map((item, idx) => {
                        const checked = selectedToDelete.has(item.path);
                        return (
                          <div
                            key={item.path}
                            className={`px-4 py-2.5 flex items-center justify-between gap-3 text-xs transition-colors ${
                              checked
                                ? 'bg-red-50/50 dark:bg-red-950/25'
                                : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              {canMutate && (
                                <button
                                  type="button"
                                  onClick={() => toggleSelectPath(item.path)}
                                  className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                                    checked
                                      ? 'bg-red-600 border-red-600 text-white'
                                      : 'border-slate-300 dark:border-slate-600 hover:border-red-500'
                                  }`}
                                  aria-label={`Marcar ${item.name} para exclusão`}
                                >
                                  {checked && <Check className="w-3 h-3" />}
                                </button>
                              )}

                              {group.isImageGroup ? (
                                <DuplicateThumb entry={item} />
                              ) : (
                                <FileTypeIcon
                                  category={item.category}
                                  extension={item.extension}
                                  className="w-4 h-4 shrink-0"
                                />
                              )}

                              <div className="min-w-0">
                                <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                  {item.name}
                                  {idx === 0 && !checked && (
                                    <span className="ml-2 text-[11px] font-normal text-emerald-600 dark:text-emerald-400">
                                      · Mais recente
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                                  /{item.path} · {formatBytes(item.size)} ·{' '}
                                  {formatDate(item.lastModified)}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onOpenEntry(item);
                                }}
                                className="p-1.5 rounded text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="Abrir arquivo"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </button>
                              {canMutate && (
                                <button
                                  type="button"
                                  disabled={deleting}
                                  onClick={() => void handleDeleteSingle(item)}
                                  className="p-1.5 rounded text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50 disabled:opacity-40"
                                  title="Excluir esta cópia do HD"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : activeTab === 'breakdown' ? (
            <div className="space-y-6">
              {/* Stacked proportional bar */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Distribuição por tipo de arquivo
                  </span>
                  <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                    {formatBytes(totalBytes)}
                  </span>
                </div>
                <div className="h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                  {categoryStats.map((stat) => {
                    const pct =
                      totalBytes > 0 ? (stat.bytes / totalBytes) * 100 : 0;
                    if (pct < 0.5) return null;
                    return (
                      <div
                        key={stat.category}
                        className={`${CATEGORY_COLORS[stat.category]} h-full`}
                        style={{ width: `${pct}%` }}
                        title={`${CATEGORY_LABELS[stat.category]}: ${formatBytes(stat.bytes)} (${pct.toFixed(1)}%)`}
                      />
                    );
                  })}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1">
                  {categoryStats.map((stat) => {
                    const pct =
                      totalBytes > 0 ? (stat.bytes / totalBytes) * 100 : 0;
                    return (
                      <div
                        key={stat.category}
                        className="flex items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 dark:border-slate-800 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-2.5 h-2.5 rounded-full shrink-0 ${CATEGORY_COLORS[stat.category]}`}
                          />
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                              {CATEGORY_LABELS[stat.category]}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              {stat.count}{' '}
                              {stat.count === 1 ? 'arquivo' : 'arquivos'} ·{' '}
                              {pct.toFixed(1)}%
                            </p>
                          </div>
                        </div>
                        <span className="font-semibold text-slate-800 dark:text-slate-200 tabular-nums shrink-0">
                          {formatBytes(stat.bytes)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Interactive Treemap Explorer */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      Mapa Treemap interativo:
                    </span>
                    <button
                      type="button"
                      onClick={() => setTreemapPath('')}
                      className={`px-2 py-0.5 rounded font-medium ${
                        treemapPath === ''
                          ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      Raiz
                    </button>
                    {treemapPath
                      .split('/')
                      .filter(Boolean)
                      .map((seg, idx, arr) => {
                        const segPath = arr.slice(0, idx + 1).join('/');
                        return (
                          <span key={segPath} className="inline-flex items-center gap-1">
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                            <button
                              type="button"
                              onClick={() => setTreemapPath(segPath)}
                              className={`px-2 py-0.5 rounded font-medium ${
                                idx === arr.length - 1
                                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              {seg}
                            </button>
                          </span>
                        );
                      })}
                  </div>
                  <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                    {formatBytes(treemapData.scopeBytes)}
                  </span>
                </div>

                <div className="relative w-full h-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 overflow-hidden">
                  {treemapData.rects.length === 0 ? (
                    <div className="flex items-center justify-center h-full text-xs text-slate-400">
                      Nenhum arquivo com tamanho neste diretório.
                    </div>
                  ) : (
                    treemapData.rects.map((node, idx) => {
                      const bgPalette =
                        node.kind === 'folder'
                          ? [
                              'bg-blue-600/90 hover:bg-blue-600',
                              'bg-indigo-600/90 hover:bg-indigo-600',
                              'bg-sky-600/90 hover:bg-sky-600',
                              'bg-teal-600/90 hover:bg-teal-600',
                            ][idx % 4]
                          : [
                              'bg-emerald-600/85 hover:bg-emerald-600',
                              'bg-amber-600/85 hover:bg-amber-600',
                              'bg-slate-600/85 hover:bg-slate-600',
                              'bg-rose-600/85 hover:bg-rose-600',
                            ][idx % 4];
                      const showText = node.w >= 9 && node.h >= 12;
                      return (
                        <button
                          key={node.id}
                          type="button"
                          onMouseEnter={() => setHoveredNodeId(node.id)}
                          onMouseLeave={() => setHoveredNodeId(null)}
                          onClick={() => {
                            if (node.kind === 'folder') {
                              setTreemapPath(node.path);
                            } else if (node.entry) {
                              onClose();
                              onOpenEntry(node.entry);
                            }
                          }}
                          style={{
                            left: `${node.x}%`,
                            top: `${node.y}%`,
                            width: `${node.w}%`,
                            height: `${node.h}%`,
                          }}
                          title={`${node.kind === 'folder' ? 'Pasta' : 'Arquivo'}: ${node.name} · ${formatBytes(node.bytes)} (${node.pct.toFixed(1)}%)`}
                          className={`absolute border border-white/80 dark:border-slate-900 p-1.5 text-left text-white transition-colors overflow-hidden flex flex-col justify-between ${bgPalette}`}
                        >
                          {showText && (
                            <>
                              <span className="text-[11px] font-semibold leading-tight truncate w-full">
                                {node.kind === 'folder' ? `${node.name}` : node.name}
                              </span>
                              <span className="text-[11px] opacity-90 tabular-nums truncate w-full">
                                {formatBytes(node.bytes)} · {node.pct.toFixed(1)}%
                              </span>
                            </>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>

                {(() => {
                  const hovered = treemapData.rects.find((r) => r.id === hoveredNodeId);
                  return (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between h-4">
                      {hovered ? (
                        <span className="truncate font-medium text-slate-700 dark:text-slate-200 tabular-nums">
                          {hovered.kind === 'folder'
                            ? `Pasta "${hovered.name}" (${hovered.count ?? 0} arquivos) — clique para abrir`
                            : `Arquivo "${hovered.name}" — clique para visualizar`}{' '}
                          · {formatBytes(hovered.bytes)} ({hovered.pct.toFixed(1)}%)
                        </span>
                      ) : (
                        <span>
                          Clique em uma pasta para ampliar o mapa ou em um arquivo para abri-lo diretamente.
                        </span>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* Largest folders */}
              <div className="space-y-2.5">
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Pastas com maior volume de dados (Top {folderStats.length})
                </h4>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  {folderStats.map((dir) => {
                    const pct =
                      totalBytes > 0
                        ? Math.min(100, (dir.bytes / totalBytes) * 100)
                        : 0;
                    return (
                      <div
                        key={dir.folder}
                        className="px-4 py-2.5 flex items-center justify-between gap-4 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <FolderOpen className="w-4 h-4 text-amber-500 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="font-mono text-slate-800 dark:text-slate-200 truncate">
                              {dir.folder}
                            </div>
                            <div className="mt-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden max-w-xs">
                              <div
                                className="h-full bg-blue-600 dark:bg-blue-500 rounded-full"
                                style={{ width: `${Math.max(2, pct)}%` }}
                              />
                            </div>
                          </div>
                        </div>
                        <div className="text-right shrink-0 tabular-nums">
                          <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {formatBytes(dir.bytes)}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {dir.count} itens · {pct.toFixed(1)}%
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : activeTab === 'health' ? (
            <div className="space-y-5">
              {/* Summary Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Temporários / lixo
                  </div>
                  <div className="text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                    {healthFindings.junkFiles.length}
                  </div>
                  <div className="text-[11px] text-amber-600 dark:text-amber-400 tabular-nums">
                    {formatBytes(healthFindings.totalJunkBytes)}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Arquivos Vazios (0 B)
                  </div>
                  <div className="text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                    {healthFindings.emptyFiles.length}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Sem conteúdo
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Pastas vazias
                  </div>
                  <div className="text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                    {healthFindings.emptyFolders.length}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Sem arquivos internos
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Antigos (&gt;{staleDaysThreshold}d)
                  </div>
                  <div className="text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                    {healthFindings.staleFiles.length}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {formatBytes(healthFindings.totalStaleBytes)}
                  </div>
                </div>
              </div>

              {/* Action bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedHealthPaths(
                        new Set([
                          ...healthFindings.junkFiles.map((e) => e.path),
                          ...healthFindings.emptyFiles.map((e) => e.path),
                          ...healthFindings.emptyFolders.map((e) => e.path),
                        ])
                      )
                    }
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Selecionar lixo + vazios
                  </button>
                  {selectedHealthPaths.size > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedHealthPaths(new Set())}
                      className="px-2.5 py-1.5 rounded-lg text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      Limpar seleção
                    </button>
                  )}
                  <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 ml-2">
                    <span>Antigos acima de:</span>
                    {([90, 180, 365] as const).map((days) => (
                      <button
                        key={days}
                        type="button"
                        onClick={() => setStaleDaysThreshold(days)}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium tabular-nums ${
                          staleDaysThreshold === days
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {days}d
                      </button>
                    ))}
                  </div>
                </div>
                {canMutate && (
                  <button
                    type="button"
                    disabled={deleting || selectedHealthPaths.size === 0}
                    onClick={() => void handleCleanSelectedHealth()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-45 text-white text-xs font-medium transition-colors"
                  >
                    {deleting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                    <span>
                      Limpeza segura ({selectedHealthPaths.size} para Lixeira)
                    </span>
                  </button>
                )}
              </div>

              {/* Health Category Lists */}
              {(
                [
                  {
                    id: 'junk',
                    title:
                      'Arquivos temporários e lixo (~$*, .tmp, .bak, Thumbs.db, .DS_Store)',
                    items: healthFindings.junkFiles,
                  },
                  {
                    id: 'empty-files',
                    title: 'Arquivos vazios (0 bytes)',
                    items: healthFindings.emptyFiles,
                  },
                  {
                    id: 'empty-folders',
                    title: 'Pastas vazias',
                    items: healthFindings.emptyFolders,
                  },
                  {
                    id: 'stale',
                    title: `Arquivos antigos não abertos recentemente (> ${staleDaysThreshold} dias)`,
                    items: healthFindings.staleFiles,
                  },
                ] as const
              ).map((section) => (
                <div
                  key={section.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden"
                >
                  <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                      {section.title} ({section.items.length})
                    </span>
                    {section.items.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedHealthPaths((prev) => {
                            const next = new Set(prev);
                            const allSelected = section.items.every((i) =>
                              next.has(i.path)
                            );
                            for (const item of section.items) {
                              if (allSelected) next.delete(item.path);
                              else next.add(item.path);
                            }
                            return next;
                          })
                        }
                        className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        Alternar grupo
                      </button>
                    )}
                  </div>
                  {section.items.length === 0 ? (
                    <div className="px-4 py-4 text-xs text-slate-500 dark:text-slate-400">
                      Nenhum item encontrado nesta categoria.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-52 overflow-y-auto">
                      {section.items.slice(0, 60).map((item) => {
                        const checked = selectedHealthPaths.has(item.path);
                        return (
                          <div
                            key={item.path}
                            className="px-4 py-2 flex items-center justify-between gap-3 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedHealthPaths((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(item.path))
                                    next.delete(item.path);
                                  else next.add(item.path);
                                  return next;
                                })
                              }
                              className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                            >
                              <span
                                className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                  checked
                                    ? 'bg-blue-600 border-blue-600 text-white'
                                    : 'border-slate-300 dark:border-slate-600'
                                }`}
                              >
                                {checked && <Check className="w-3 h-3" />}
                              </span>
                              <FileTypeIcon
                                category={item.category}
                                extension={item.extension}
                                className="w-4 h-4 shrink-0"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                  {item.name}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                                  /{item.path}
                                  {item.lastModified
                                    ? ` · ${formatDate(item.lastModified)}`
                                    : ''}
                                </div>
                              </div>
                            </button>
                            <span className="text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                              {item.kind === 'directory'
                                ? 'Pasta'
                                : formatBytes(item.size)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              {largestFiles.map((file) => {
                const pct =
                  totalBytes > 0
                    ? Math.min(100, (file.size / totalBytes) * 100)
                    : 0;
                return (
                  <div
                    key={file.path}
                    className="px-4 py-3 flex items-center justify-between gap-4 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <FileTypeIcon
                        category={file.category}
                        extension={file.extension}
                        className="w-4 h-4 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {file.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          /{file.path} · {formatDate(file.lastModified)}
                        </div>
                        <div className="mt-1.5 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden max-w-xs">
                          <div
                            className="h-full bg-blue-600 dark:bg-blue-500 rounded-full"
                            style={{ width: `${Math.max(2, pct)}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                        {formatBytes(file.size)}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenEntry(file);
                        }}
                        className="p-1.5 rounded text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                        title="Abrir"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                      {canMutate && (
                        <button
                          type="button"
                          disabled={deleting}
                          onClick={() => void handleDeleteSingle(file)}
                          className="p-1.5 rounded text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50"
                          title="Excluir do HD"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
