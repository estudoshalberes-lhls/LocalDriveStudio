import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AudioLines,
  BookmarkPlus,
  Camera,
  Captions,
  Check,
  ChevronDown,
  ClipboardCopy,
  Clock,
  Columns2,
  Copy,
  Cpu,
  Crop,
  Disc3,
  Expand,
  Eye,
  FastForward,
  Film,
  FlipHorizontal2,
  FlipVertical2,
  GripVertical,
  ImageDown,
  ImagePlus,
  Info,
  ListMusic,
  ListVideo,
  Loader2,
  Lock,
  Maximize2,
  Mic,
  Minimize2,
  MonitorUp,
  Music2,
  Pause,
  PictureInPicture2,
  Pipette,
  Play,
  Plus,
  Repeat,
  Rewind,
  RotateCcw,
  RotateCw,
  Save,
  Scaling,
  Scissors,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  SlidersHorizontal,
  StepBack,
  StepForward,
  SunMedium,
  Tag,
  Trash2,
  Undo2,
  Unlock,
  Upload,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  decodeMediaAudioBuffer,
  encodeAudioBufferToMp3Blob,
  encodeAudioBufferToWavBlob,
  trimVideoToWebmBlob,
} from '../../services/audioTools';
import {
  downloadBlobAsFile,
  readEntryAsText,
  readEntryFile,
  writeEntryToDisk,
} from '../../services/fileSystem';
import {
  prepareCoverArtBytes,
  readMp3Tags,
  writeMp3Tags,
} from '../../services/mp3Tags';
import {
  releaseUniversalVideoStream,
  requestUniversalVideoStream,
  runVideoToolOnServer,
  type UniversalVideoStreamResult,
} from '../../services/serverApi';
import {
  attachMpegtsPlayer,
  extractAudioWithBrowserWasm,
  getMpegtsKindForExtension,
  getVideoEngineLabel,
  probeFlvCodecs,
  transcodeVideoInBrowserWasm,
  trimVideoWithBrowserWasm,
  VIDEO_DECODER_OPTIONS,
  type FlvProbeInfo,
  type MpegtsKind,
  type VideoDecoderMode,
  type VideoPlaybackEngine,
  type WasmTranscodeResult,
} from '../../services/videoPlayerEngine';
import {
  buildOpfsVideoCacheKey,
  clearOpfsVideoCache,
  getCachedTranscodedVideoFromOpfs,
  getOpfsVideoCacheStats,
  saveTranscodedVideoToOpfs,
} from '../../services/videoCacheOpfs';
import {
  formatBytes,
  formatDate,
  isAudioExtension,
  isImageExtension,
  isTranscodeRecommendedVideoExtension,
  isVideoExtension,
} from '../../utils/fileHelpers';
import {
  findActiveLrcIndex,
  formatLrcTimestamp,
  parseLrcText,
  serializeLrcText,
  type LrcLine,
} from '../../utils/lrc';
import {
  findActiveSubtitleCue,
  parseSubtitleText,
  type SubtitleCue,
} from '../../utils/subtitles';
import {
  EQ_BANDS,
  EQ_PRESETS,
  formatPlayerTime,
} from '../PersistentMediaPlayer';
import {
  loadCachedThumbnail,
  saveCachedThumbnail,
} from '../../services/storage';
import { enqueueThumbnailTask } from '../../services/thumbnailQueue';
import type { LocalEntry } from '../../types/files';
import type { EditorHandle, MediaViewerProps } from './types';

interface CropBox {
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
}

interface ImageFilters {
  brightness: number; // 20 - 200 (default 100)
  contrast: number; // 20 - 200 (default 100)
  saturate: number; // 0 - 250 (default 100)
  grayscale: number; // 0 - 100 (default 0)
  sepia: number; // 0 - 100 (default 0)
  blur: number; // 0 - 8 (default 0)
  invert: boolean;
}

interface ExifMetadata {
  make?: string;
  model?: string;
  software?: string;
  dateTime?: string;
  orientation?: number;
}

type BackdropMode = 'checker' | 'light' | 'dark' | 'black';

const DEFAULT_FILTERS: ImageFilters = {
  brightness: 100,
  contrast: 100,
  saturate: 100,
  grayscale: 0,
  sepia: 0,
  blur: 0,
  invert: false,
};

const FILTER_PRESETS: { name: string; filters: ImageFilters }[] = [
  { name: 'Original', filters: DEFAULT_FILTERS },
  {
    name: 'Vívido',
    filters: { ...DEFAULT_FILTERS, contrast: 112, saturate: 132, brightness: 104 },
  },
  {
    name: 'P&B',
    filters: { ...DEFAULT_FILTERS, grayscale: 100, contrast: 115 },
  },
  {
    name: 'Documento',
    filters: { ...DEFAULT_FILTERS, grayscale: 100, contrast: 160, brightness: 112 },
  },
  {
    name: 'Quente',
    filters: { ...DEFAULT_FILTERS, sepia: 32, saturate: 118, brightness: 103 },
  },
  {
    name: 'Suave',
    filters: { ...DEFAULT_FILTERS, contrast: 92, saturate: 88, brightness: 106 },
  },
];

const CROP_RATIOS: { label: string; ratio: number | null }[] = [
  { label: 'Livre', ratio: null },
  { label: '1:1', ratio: 1 },
  { label: '4:3', ratio: 4 / 3 },
  { label: '16:9', ratio: 16 / 9 },
  { label: 'A4', ratio: 210 / 297 },
];

const VIDEO_SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

const EDITABLE_IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp']);

function formatMediaTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function buildCssFilterString(f: ImageFilters): string {
  const parts: string[] = [];
  if (f.brightness !== 100) parts.push(`brightness(${f.brightness}%)`);
  if (f.contrast !== 100) parts.push(`contrast(${f.contrast}%)`);
  if (f.saturate !== 100) parts.push(`saturate(${f.saturate}%)`);
  if (f.grayscale > 0) parts.push(`grayscale(${f.grayscale}%)`);
  if (f.sepia > 0) parts.push(`sepia(${f.sepia}%)`);
  if (f.blur > 0) parts.push(`blur(${f.blur}px)`);
  if (f.invert) parts.push('invert(100%)');
  return parts.length > 0 ? parts.join(' ') : 'none';
}

function areFiltersDefault(f: ImageFilters): boolean {
  return (
    f.brightness === 100 &&
    f.contrast === 100 &&
    f.saturate === 100 &&
    f.grayscale === 0 &&
    f.sepia === 0 &&
    f.blur === 0 &&
    !f.invert
  );
}

// Lightweight zero-dependency JPEG EXIF parser (reads IFD0 Make, Model, Software, DateTime, Orientation)
function parseJpegExif(buffer: ArrayBuffer): ExifMetadata | null {
  try {
    const view = new DataView(buffer);
    if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) {
      return null;
    }
    let offset = 2;
    while (offset + 4 < view.byteLength) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xffe1) {
        const segLen = view.getUint16(offset, false);
        if (offset + segLen > view.byteLength) return null;
        if (
          view.getUint32(offset + 2, false) !== 0x45786966 ||
          view.getUint16(offset + 6, false) !== 0x0000
        ) {
          return null;
        }
        const tiffStart = offset + 8;
        const littleEndian = view.getUint16(tiffStart, false) === 0x4949;
        const firstIfdOffset = view.getUint32(tiffStart + 4, littleEndian);
        const ifdStart = tiffStart + firstIfdOffset;
        if (ifdStart + 2 > view.byteLength) return null;

        const entriesCount = view.getUint16(ifdStart, littleEndian);
        const meta: ExifMetadata = {};

        const readAscii = (valOffset: number, count: number): string => {
          const start =
            count <= 4
              ? valOffset
              : tiffStart + view.getUint32(valOffset, littleEndian);
          if (start < 0 || start + count > view.byteLength) return '';
          let str = '';
          for (let i = 0; i < count; i++) {
            const code = view.getUint8(start + i);
            if (code === 0) break;
            str += String.fromCharCode(code);
          }
          return str.trim();
        };

        for (let i = 0; i < entriesCount; i++) {
          const entryOff = ifdStart + 2 + i * 12;
          if (entryOff + 12 > view.byteLength) break;
          const tag = view.getUint16(entryOff, littleEndian);
          const count = view.getUint32(entryOff + 4, littleEndian);
          if (tag === 0x010f) meta.make = readAscii(entryOff + 8, count);
          else if (tag === 0x0110) meta.model = readAscii(entryOff + 8, count);
          else if (tag === 0x0131) meta.software = readAscii(entryOff + 8, count);
          else if (tag === 0x0132) meta.dateTime = readAscii(entryOff + 8, count);
          else if (tag === 0x0112) {
            meta.orientation = view.getUint16(entryOff + 8, littleEndian);
          }
        }
        return Object.keys(meta).length > 0 ? meta : null;
      } else if ((marker & 0xff00) !== 0xff00) {
        break;
      } else {
        const size = view.getUint16(offset, false);
        if (size < 2) break;
        offset += size;
      }
    }
    return null;
  } catch {
    return null;
  }
}

const QUEUE_THUMB_MAX_DIM = 220;

const VideoQueueThumbnail = memo(function VideoQueueThumbnail({
  item,
  workspaceKey,
  isCurrent,
  progressPct,
}: {
  item: LocalEntry;
  workspaceKey?: string;
  isCurrent?: boolean;
  progressPct?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const itemRef = useRef(item);
  itemRef.current = item;
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [durationSec, setDurationSec] = useState<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ac = new AbortController();
    let cancelled = false;
    let loaded = false;
    setThumbUrl(null);
    setDurationSec(null);

    const loadThumb = async () => {
      if (loaded || cancelled) return;
      loaded = true;
      const current = itemRef.current;
      try {
        if (workspaceKey) {
          const cached = await loadCachedThumbnail(
            workspaceKey,
            `vid:${current.path}`,
            current.size,
            current.lastModified
          );
          if (cancelled) return;
          if (cached) {
            setThumbUrl(cached);
            return;
          }
        }

        // Evita decodificação pesada (FFmpeg/WASM) para gerar miniaturas de formatos legados (.flv, .mkv, .avi)
        if (isTranscodeRecommendedVideoExtension(current.extension)) {
          return;
        }

        await enqueueThumbnailTask(async () => {
          if (cancelled || ac.signal.aborted) return;
          const file = await readEntryFile(current);
          if (cancelled || ac.signal.aborted) return;
          const tempUrl = URL.createObjectURL(file);
          try {
            const vid = document.createElement('video');
            vid.muted = true;
            vid.playsInline = true;
            vid.preload = 'metadata';
            vid.src = tempUrl;

            await new Promise<void>((resolve, reject) => {
              const timeout = window.setTimeout(
                () => reject(new Error('timeout')),
                3200
              );
              vid.onloadedmetadata = () => {
                if (Number.isFinite(vid.duration) && vid.duration > 0) {
                  setDurationSec(vid.duration);
                }
                vid.currentTime = Math.min(
                  1.5,
                  Math.max(0.1, (vid.duration || 2) * 0.15)
                );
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
              const scale = Math.min(
                1,
                QUEUE_THUMB_MAX_DIM / Math.max(vid.videoWidth, vid.videoHeight)
              );
              const canvas = document.createElement('canvas');
              canvas.width = Math.max(1, Math.round(vid.videoWidth * scale));
              canvas.height = Math.max(1, Math.round(vid.videoHeight * scale));
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
                const dataUrl = canvas.toDataURL('image/jpeg', 0.76);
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
          } finally {
            URL.revokeObjectURL(tempUrl);
          }
        }, ac.signal);
      } catch {
        // Mantém fallback visual com ícone de vídeo + extensão
      }
    };

    if (typeof IntersectionObserver === 'undefined') {
      void loadThumb();
      return () => {
        cancelled = true;
        ac.abort();
      };
    }

    const observer = new IntersectionObserver(
      (obsEntries) => {
        if (obsEntries.some((oe) => oe.isIntersecting)) {
          void loadThumb();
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
  }, [item.path, item.size, item.lastModified, workspaceKey]);

  const extLabel = item.extension.toUpperCase();

  return (
    <div
      ref={containerRef}
      className="relative w-24 aspect-video rounded-md overflow-hidden bg-slate-900 border border-slate-200/70 dark:border-slate-700/80 flex items-center justify-center shrink-0"
    >
      {thumbUrl ? (
        <img
          src={thumbUrl}
          alt=""
          loading="lazy"
          className="w-full h-full object-cover"
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-0.5 text-slate-400">
          <Film className="w-4 h-4 text-blue-400/90" />
          {extLabel && (
            <span className="text-[9px] font-mono font-semibold uppercase tracking-wide text-slate-300">
              {extLabel}
            </span>
          )}
        </div>
      )}

      {isCurrent ? (
        <span className="absolute inset-0 bg-blue-950/35 flex items-center justify-center">
          <span className="w-6 h-6 rounded-full bg-blue-600/95 text-white flex items-center justify-center shadow">
            <Play className="w-3 h-3 fill-current ml-0.5" />
          </span>
        </span>
      ) : (
        <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute inset-0 bg-black/35 flex items-center justify-center">
          <span className="w-6 h-6 rounded-full bg-white/90 text-slate-900 flex items-center justify-center shadow">
            <Play className="w-3 h-3 fill-current ml-0.5" />
          </span>
        </span>
      )}

      {durationSec !== null && durationSec > 0 && (
        <span className="absolute bottom-1 right-1 px-1 py-px rounded bg-black/80 text-[9px] font-mono tabular-nums text-white leading-tight">
          {formatMediaTime(durationSec)}
        </span>
      )}

      {typeof progressPct === 'number' && progressPct > 1 && (
        <span className="absolute bottom-0 inset-x-0 h-0.5 bg-black/50">
          <span
            className="block h-full bg-blue-500"
            style={{ width: `${Math.min(100, Math.max(2, progressPct))}%` }}
          />
        </span>
      )}
    </div>
  );
});

export const MediaViewer = forwardRef<EditorHandle, MediaViewerProps>(
  function MediaViewer(
    {
      entry,
      workspaceKey,
      onDirtyChange,
      onError,
      onSaveCompanionFile,
      videoQueue = [],
      subtitleSiblings = [],
      mediaResumeRecord = null,
      mediaResumeMap = {},
      onSaveMediaResume,
      autoPlayNextVideo = false,
      onToggleAutoPlayNextVideo,
      autoPlayOnLoad = false,
      initialSeekTime = null,
      onNavigateMediaEntry,
      onEnterVideoPip,
      musicState,
      musicControls,
      onMinimizeMusicEditor,
      canMutate = false,
      lrcSiblings = [],
      onRequestDeleteEntry,
      onEntryModified,
    },
    ref
  ) {
    const [sourceUrl, setSourceUrl] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);

    // Image state
    const [zoom, setZoom] = useState(100);
    const [fitMode, setFitMode] = useState(true);
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [isPanning, setIsPanning] = useState(false);
    const [backdrop, setBackdrop] = useState<BackdropMode>('checker');
    const [rotation, setRotation] = useState(0);
    const [flipH, setFlipH] = useState(false);
    const [flipV, setFlipV] = useState(false);
    const [dimensions, setDimensions] = useState<{ w: number; h: number } | null>(
      null
    );
    const [exif, setExif] = useState<ExifMetadata | null>(null);

    // Non-destructive filters & compare
    const [filters, setFilters] = useState<ImageFilters>(DEFAULT_FILTERS);
    const [showAdjustPanel, setShowAdjustPanel] = useState(false);
    const [comparingOriginal, setComparingOriginal] = useState(false);
    const [splitCompare, setSplitCompare] = useState(false);
    const [splitPct, setSplitPct] = useState(50);
    const [showInfoPanel, setShowInfoPanel] = useState(false);
    const [copiedImage, setCopiedImage] = useState(false);

    // Quality & Export controls
    const [exportQuality, setExportQuality] = useState(0.9);
    const [estimatedSize, setEstimatedSize] = useState<number | null>(null);
    const [showExportPanel, setShowExportPanel] = useState(false);

    // Eyedropper color sampling
    const [eyedropperMode, setEyedropperMode] = useState(false);
    const [sampledColor, setSampledColor] = useState<{
      hex: string;
      rgb: string;
    } | null>(null);
    const [copiedColor, setCopiedColor] = useState(false);

    // Resize state
    const [showResize, setShowResize] = useState(false);
    const [targetW, setTargetW] = useState(0);
    const [targetH, setTargetH] = useState(0);
    const [lockAspect, setLockAspect] = useState(true);

    // Interactive crop state
    const [cropMode, setCropMode] = useState(false);
    const [cropRatio, setCropRatio] = useState<number | null>(null);
    const [cropBox, setCropBox] = useState<CropBox>({
      xPct: 0.1,
      yPct: 0.1,
      wPct: 0.8,
      hPct: 0.8,
    });
    const [appliedCrop, setAppliedCrop] = useState<CropBox | null>(null);

    // Pro Video & Audio player state
    const videoRef = useRef<HTMLVideoElement>(null);
    const videoStageRef = useRef<HTMLDivElement>(null);
    const imageStageRef = useRef<HTMLDivElement>(null);
    const audioRef = useRef<HTMLAudioElement>(null);
    const timelineRef = useRef<HTMLDivElement>(null);
    const hudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const [playbackRate, setPlaybackRate] = useState(1);
    const [loopMedia, setLoopMedia] = useState(false);
    const [isPlaying, setIsPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [bufferedEnd, setBufferedEnd] = useState(0);
    const [volume, setVolume] = useState(1);
    const [muted, setMuted] = useState(false);
    const [showRemaining, setShowRemaining] = useState(false);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [hudVisible, setHudVisible] = useState(true);
    const [hoverTime, setHoverTime] = useState<{ pct: number; time: number } | null>(
      null
    );
    const [isScrubbing, setIsScrubbing] = useState(false);
    const [videoDims, setVideoDims] = useState<{ w: number; h: number } | null>(
      null
    );
    const [videoRotation, setVideoRotation] = useState(0);
    const [videoBrightness, setVideoBrightness] = useState(100);
    const [videoContrast, setVideoContrast] = useState(100);
    const [showVideoTune, setShowVideoTune] = useState(false);
    const [loopA, setLoopA] = useState<number | null>(null);
    const [loopB, setLoopB] = useState<number | null>(null);

    // Interactive edge/corner player resizing
    type PlayerResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
    const playerShellRef = useRef<HTMLDivElement>(null);
    const [playerCustomSize, setPlayerCustomSize] = useState<{
      width: number;
      height: number;
    } | null>(() => {
      try {
        const raw = localStorage.getItem('localdrive_video_player_size');
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { width?: number; height?: number };
        if (
          typeof parsed.width === 'number' &&
          typeof parsed.height === 'number' &&
          parsed.width >= 320 &&
          parsed.height >= 180
        ) {
          return {
            width: Math.round(parsed.width),
            height: Math.round(parsed.height),
          };
        }
      } catch {
        // ignore storage errors
      }
      return null;
    });
    const [isResizingPlayer, setIsResizingPlayer] = useState(false);
    const playerResizeDragRef = useRef<{
      edge: PlayerResizeEdge;
      startX: number;
      startY: number;
      startW: number;
      startH: number;
      symmetricX: boolean;
      aspect: number;
    } | null>(null);
    const latestPlayerSizeRef = useRef<{ width: number; height: number } | null>(
      playerCustomSize
    );
    latestPlayerSizeRef.current = playerCustomSize;

    // Subtitles (.srt / .vtt) & video auto-resume
    const [subtitleCues, setSubtitleCues] = useState<SubtitleCue[]>([]);
    const [subtitleSourceLabel, setSubtitleSourceLabel] = useState<string | null>(
      null
    );
    const [subtitleOffsetSec, setSubtitleOffsetSec] = useState<number>(0);
    const [wasmFromOpfsCache, setWasmFromOpfsCache] = useState(false);
    const [opfsCacheStats, setOpfsCacheStats] = useState<{
      count: number;
      totalBytes: number;
    }>(() => getOpfsVideoCacheStats());
    const [showSubtitleMenu, setShowSubtitleMenu] = useState(false);
    const subtitleInputRef = useRef<HTMLInputElement>(null);
    const [resumedVideoFromSec, setResumedVideoFromSec] = useState<number | null>(
      null
    );
    const lastResumeSavedAtRef = useRef<number>(0);

    // Music Studio controls (EQ, Sleep Timer, Playlists, Spectrum)
    const spectrumCanvasRef = useRef<HTMLCanvasElement>(null);
    const [showEqPanel, setShowEqPanel] = useState(false);
    const [showPlaylistsPanel, setShowPlaylistsPanel] = useState(false);
    const [newPlaylistName, setNewPlaylistName] = useState('');
    const [draggedQueueIdx, setDraggedQueueIdx] = useState<number | null>(null);
    const [queueDropTarget, setQueueDropTarget] = useState<{
      index: number;
      position: 'before' | 'after';
    } | null>(null);

    // Media Trim & Audio/MP3 Extraction Studio
    const [showMediaTrimPanel, setShowMediaTrimPanel] = useState(false);
    const [trimStartSec, setTrimStartSec] = useState(0);
    const [trimEndSec, setTrimEndSec] = useState(0);
    const [trimBitrate, setTrimBitrate] = useState<128 | 192 | 320>(192);
    const [mediaExportBusy, setMediaExportBusy] = useState(false);
    const [mediaExportPct, setMediaExportPct] = useState(0);
    const [mediaExportLabel, setMediaExportLabel] = useState('');
    const [mediaExportDoneMsg, setMediaExportDoneMsg] = useState<string | null>(null);
    const mediaExportAbortRef = useRef<AbortController | null>(null);

    // Video Storyboard (Tira de Cenas)
    const [showStoryboard, setShowStoryboard] = useState(false);
    const [storyboardLoading, setStoryboardLoading] = useState(false);
    const [storyboardFrames, setStoryboardFrames] = useState<
      { timeSec: number; dataUrl: string }[]
    >([]);

    // Side Video Queue Panel ("Próximos vídeos na pasta")
    const [showVideoQueuePanel, setShowVideoQueuePanel] = useState<boolean>(() => {
      try {
        return localStorage.getItem('localdrive_show_video_queue') !== 'false';
      } catch {
        return true;
      }
    });
    const [queueSearchQuery, setQueueSearchQuery] = useState('');
    const toggleVideoQueuePanel = useCallback(() => {
      setShowVideoQueuePanel((prev) => {
        const next = !prev;
        try {
          localStorage.setItem('localdrive_show_video_queue', String(next));
        } catch {
          // ignore storage errors
        }
        return next;
      });
    }, []);

    // Universal Video Reader (Selectable Multi-Engine: Auto, mpegts.js MSE, Server FFmpeg, Browser FFmpeg.wasm H.264/WebM)
    const [decoderMode, setDecoderMode] = useState<VideoDecoderMode>(() => {
      try {
        const stored = localStorage.getItem('localdrive_video_decoder_mode');
        if (
          stored === 'auto' ||
          stored === 'wasm-transcode' ||
          stored === 'wasm-remux' ||
          stored === 'mpegts' ||
          stored === 'server' ||
          stored === 'native'
        ) {
          return stored;
        }
      } catch {
        // ignore storage errors
      }
      return 'auto';
    });
    const decoderModeRef = useRef<VideoDecoderMode>(decoderMode);
    decoderModeRef.current = decoderMode;
    const [showDecoderMenu, setShowDecoderMenu] = useState(false);
    const decoderMenuRef = useRef<HTMLDivElement>(null);
    const [flvProbeInfo, setFlvProbeInfo] = useState<FlvProbeInfo | null>(null);
    const activeVideoFileRef = useRef<File | null>(null);
    const mpegtsBlobUrlRef = useRef<string | null>(null);
    const nativeBlobUrlRef = useRef<string | null>(null);

    const [universalStream, setUniversalStream] =
      useState<UniversalVideoStreamResult | null>(null);
    const [wasmVideoResult, setWasmVideoResult] =
      useState<WasmTranscodeResult | null>(null);
    const [mpegtsSource, setMpegtsSource] = useState<{
      blobUrl: string;
      kind: MpegtsKind;
      file: File;
    } | null>(null);
    const [videoEngine, setVideoEngine] = useState<VideoPlaybackEngine | null>(
      null
    );
    const [universalDecoding, setUniversalDecoding] = useState(false);
    const [decodeProgress, setDecodeProgress] = useState<{
      pct: number;
      stage: string;
    } | null>(null);
    const [universalError, setUniversalError] = useState<string | null>(null);
    const [savingMp4Copy, setSavingMp4Copy] = useState(false);
    const universalAbortRef = useRef<AbortController | null>(null);
    const universalSessionIdRef = useRef<string | null>(null);
    const wasmBlobUrlRef = useRef<string | null>(null);

    // Music Studio: Synchronized .lrc Lyrics + MP3 ID3v2 Cover & Tags
    const [showLyricsPanel, setShowLyricsPanel] = useState(false);
    const [lrcLines, setLrcLines] = useState<LrcLine[]>([]);
    const [lrcSourceName, setLrcSourceName] = useState<string | null>(null);
    const [lrcDraftText, setLrcDraftText] = useState('');
    const [lrcEditMode, setLrcEditMode] = useState(false);
    const [lrcSaving, setLrcSaving] = useState(false);
    const [lrcStatusMsg, setLrcStatusMsg] = useState<string | null>(null);
    const lrcFileInputRef = useRef<HTMLInputElement>(null);
    const lrcDraftTextareaRef = useRef<HTMLTextAreaElement>(null);
    const lrcActiveLineRef = useRef<HTMLButtonElement | null>(null);

    const [showTagEditorPanel, setShowTagEditorPanel] = useState(false);
    const [tagTitle, setTagTitle] = useState('');
    const [tagArtist, setTagArtist] = useState('');
    const [tagAlbum, setTagAlbum] = useState('');
    const [tagYear, setTagYear] = useState('');
    const [tagTrackNum, setTagTrackNum] = useState('');
    const [tagCoverPreviewUrl, setTagCoverPreviewUrl] = useState<string | null>(null);
    const [existingTagCoverBytes, setExistingTagCoverBytes] =
      useState<Uint8Array | null>(null);
    const [existingTagCoverMime, setExistingTagCoverMime] = useState<string | null>(null);
    const [tagCoverDraft, setTagCoverDraft] = useState<
      { bytes: Uint8Array; mimeType: string } | null | 'remove'
    >(null);
    const [tagSaving, setTagSaving] = useState(false);
    const [tagStatusMsg, setTagStatusMsg] = useState<string | null>(null);
    const coverImageInputRef = useRef<HTMLInputElement>(null);

    const imgRef = useRef<HTMLImageElement>(null);
    const cropContainerRef = useRef<HTMLDivElement>(null);
    const panDragRef = useRef<{
      startX: number;
      startY: number;
      origX: number;
      origY: number;
    } | null>(null);
    const splitDraggingRef = useRef(false);
    const cropDragRef = useRef<{
      mode: 'move' | 'resize';
      startX: number;
      startY: number;
      orig: CropBox;
    } | null>(null);

    const ext = entry.extension.toLowerCase();
    const isImage = isImageExtension(ext);
    const isEditableImage = EDITABLE_IMAGE_EXTENSIONS.has(ext);
    const isVideo = isVideoExtension(ext);
    const isAudio = isAudioExtension(ext);

    const initialSeekAppliedRef = useRef(false);
    const hasPersistentMusic = Boolean(musicState && musicControls);

    // Auto-load matching sibling subtitle (.srt / .vtt) for videos
    useEffect(() => {
      if (!isVideo) {
        setSubtitleCues([]);
        setSubtitleSourceLabel(null);
        return;
      }
      let cancelled = false;
      const base = entry.name.replace(/\.[^.]+$/, '').toLowerCase();
      const matching = subtitleSiblings.find((sub) => {
        const subBase = sub.name.replace(/\.[^.]+$/, '').toLowerCase();
        return subBase === base || subBase.startsWith(`${base}.`);
      });

      if (!matching) {
        setSubtitleCues([]);
        setSubtitleSourceLabel(null);
        return;
      }

      void readEntryAsText(matching)
        .then((raw) => {
          if (cancelled) return;
          const cues = parseSubtitleText(raw, matching.extension);
          setSubtitleCues(cues);
          setSubtitleSourceLabel(matching.name);
        })
        .catch(() => {
          if (!cancelled) {
            setSubtitleCues([]);
            setSubtitleSourceLabel(null);
          }
        });

      return () => {
        cancelled = true;
      };
    }, [entry.name, isVideo, subtitleSiblings]);

    // Auto-load matching sibling .lrc lyrics for active audio track
    const activeAudioEntry =
      isAudio && musicState?.activeTrack ? musicState.activeTrack : entry;
    const isActiveAudioMp3 =
      isAudio && activeAudioEntry.extension.toLowerCase() === 'mp3';

    useEffect(() => {
      if (!isAudio) {
        setLrcLines([]);
        setLrcSourceName(null);
        setLrcDraftText('');
        return;
      }
      const base = activeAudioEntry.name.replace(/\.[^.]+$/, '').toLowerCase();
      const match = lrcSiblings.find(
        (s) => s.name.replace(/\.[^.]+$/, '').toLowerCase() === base
      );
      if (!match) {
        setLrcLines([]);
        setLrcSourceName(null);
        setLrcDraftText('');
        setLrcStatusMsg(null);
        return;
      }
      let cancelled = false;
      void readEntryAsText(match)
        .then((txt) => {
          if (cancelled) return;
          const parsed = parseLrcText(txt);
          setLrcLines(parsed.lines);
          setLrcDraftText(txt);
          setLrcSourceName(match.name);
          setLrcStatusMsg(null);
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }, [activeAudioEntry.name, activeAudioEntry.path, isAudio, lrcSiblings]);

    // Hydrate MP3 ID3 tag editor fields when opening tag editor or switching track
    useEffect(() => {
      if (!isActiveAudioMp3) {
        setTagTitle('');
        setTagArtist('');
        setTagAlbum('');
        setTagYear('');
        setTagTrackNum('');
        setTagCoverPreviewUrl(null);
        setExistingTagCoverBytes(null);
        setExistingTagCoverMime(null);
        setTagCoverDraft(null);
        setTagStatusMsg(null);
        return;
      }
      let cancelled = false;
      void readEntryFile(activeAudioEntry)
        .then((file) => readMp3Tags(file))
        .then((meta) => {
          if (cancelled) return;
          setTagTitle(meta.title || '');
          setTagArtist(meta.artist || '');
          setTagAlbum(meta.album || '');
          setTagYear(meta.year || '');
          setTagTrackNum(meta.track || '');
          setTagCoverPreviewUrl(meta.coverDataUrl || null);
          setExistingTagCoverBytes(meta.coverBytes || null);
          setExistingTagCoverMime(meta.coverMime || null);
          setTagCoverDraft(null);
          setTagStatusMsg(null);
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }, [activeAudioEntry, isActiveAudioMp3]);

    // Reset video storyboard when entry changes
    useEffect(() => {
      setShowStoryboard(false);
      setStoryboardLoading(false);
      setStoryboardFrames([]);
    }, [entry.path]);

    // Reset per-video resume state when switching entry
    useEffect(() => {
      setResumedVideoFromSec(null);
      setShowSubtitleMenu(false);
      lastResumeSavedAtRef.current = 0;
    }, [entry.path]);

    // Real-time Web Audio spectrum canvas (runs RAF only while playing)
    useEffect(() => {
      const canvas = spectrumCanvasRef.current;
      if (!canvas || !isAudio || !musicState || !musicControls) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const drawBars = (bins: Uint8Array | null) => {
        const w = canvas.width;
        const h = canvas.height;
        ctx.clearRect(0, 0, w, h);
        const barCount = 28;
        const gap = 3;
        const barW = Math.max(2, (w - gap * (barCount - 1)) / barCount);

        for (let i = 0; i < barCount; i++) {
          const val = bins && bins.length > i ? bins[i] / 255 : 0;
          const barH = Math.max(3, Math.round(val * (h - 6)));
          const x = i * (barW + gap);
          const y = h - barH;
          ctx.fillStyle =
            bins && val > 0.04 ? 'rgba(37, 99, 235, 0.85)' : 'rgba(148, 163, 184, 0.35)';
          ctx.beginPath();
          ctx.roundRect(x, y, barW, barH, 2);
          ctx.fill();
        }
      };

      if (!musicState.isPlaying) {
        drawBars(null);
        return;
      }

      let rafId = 0;
      const render = () => {
        drawBars(musicControls.getFrequencyBins());
        rafId = requestAnimationFrame(render);
      };
      rafId = requestAnimationFrame(render);
      return () => cancelAnimationFrame(rafId);
    }, [isAudio, musicControls, musicState, musicState?.isPlaying]);

    const activeSubtitleCue = useMemo(
      () =>
        isVideo
          ? findActiveSubtitleCue(
              subtitleCues,
              Math.max(0, currentTime + subtitleOffsetSec)
            )
          : null,
      [currentTime, isVideo, subtitleCues, subtitleOffsetSec]
    );

    const activeAudioTime =
      isAudio && musicState ? musicState.currentTime : currentTime;
    const activeLrcIndex = useMemo(
      () => (isAudio ? findActiveLrcIndex(lrcLines, activeAudioTime) : -1),
      [activeAudioTime, isAudio, lrcLines]
    );

    useEffect(() => {
      if (showLyricsPanel && !lrcEditMode && activeLrcIndex >= 0) {
        lrcActiveLineRef.current?.scrollIntoView({
          block: 'nearest',
          behavior: 'smooth',
        });
      }
    }, [activeLrcIndex, lrcEditMode, showLyricsPanel]);

    const handleLoadSubtitleEntry = async (subEntry: LocalEntry) => {
      try {
        const raw = await readEntryAsText(subEntry);
        const cues = parseSubtitleText(raw, subEntry.extension);
        setSubtitleCues(cues);
        setSubtitleSourceLabel(subEntry.name);
        setShowSubtitleMenu(false);
      } catch (err) {
        onError(
          err instanceof Error
            ? `Não foi possível ler a legenda: ${err.message}`
            : 'Falha ao ler arquivo de legenda.'
        );
      }
    };

    const handleUploadSubtitleFile = async (file: File) => {
      try {
        const raw = await file.text();
        const extName = file.name.split('.').pop() || 'srt';
        const cues = parseSubtitleText(raw, extName);
        setSubtitleCues(cues);
        setSubtitleSourceLabel(file.name);
        setShowSubtitleMenu(false);
      } catch {
        onError('Não foi possível interpretar o arquivo de legenda.');
      }
    };

    const activateUniversalDecoder = useCallback(
      async (
        existingFile?: File,
        opts?: {
          skipServer?: boolean;
          serverOnly?: boolean;
          wasmStrategy?: 'auto' | 'remux-first' | 'force-transcode';
          allowRemux?: boolean;
        }
      ) => {
        if (!isVideo) return;
        universalAbortRef.current?.abort();
        if (universalSessionIdRef.current) {
          releaseUniversalVideoStream(universalSessionIdRef.current);
          universalSessionIdRef.current = null;
        }
        if (wasmBlobUrlRef.current) {
          URL.revokeObjectURL(wasmBlobUrlRef.current);
          wasmBlobUrlRef.current = null;
        }
        if (mpegtsBlobUrlRef.current) {
          URL.revokeObjectURL(mpegtsBlobUrlRef.current);
          mpegtsBlobUrlRef.current = null;
        }
        const controller = new AbortController();
        universalAbortRef.current = controller;
        setMpegtsSource(null);
        setSourceUrl(null);
        setUniversalDecoding(true);
        setDecodeProgress({
          pct: 6,
          stage: opts?.skipServer
            ? `Iniciando FFmpeg.wasm local para .${ext.toUpperCase()}...`
            : `Preparando decodificação de .${ext.toUpperCase()}...`,
        });
        setUniversalError(null);
        setUniversalStream(null);
        setWasmVideoResult(null);
        setWasmFromOpfsCache(false);

        try {
          const file =
            existingFile ?? activeVideoFileRef.current ?? (await readEntryFile(entry));
          activeVideoFileRef.current = file;
          if (controller.signal.aborted) return;

          const opfsCacheKey = buildOpfsVideoCacheKey({
            path: entry.path,
            size: entry.size,
            lastModified: entry.lastModified,
            strategy: opts?.wasmStrategy ?? 'auto',
          });

          // Tier 1.5: Instant local OPFS disk cache lookup for previously WASM-decoded videos
          if (!opts?.serverOnly) {
            const opfsCached = await getCachedTranscodedVideoFromOpfs(opfsCacheKey);
            if (controller.signal.aborted) {
              if (opfsCached) URL.revokeObjectURL(opfsCached.blobUrl);
              return;
            }
            if (opfsCached) {
              wasmBlobUrlRef.current = opfsCached.blobUrl;
              setWasmVideoResult(opfsCached);
              setWasmFromOpfsCache(true);
              setVideoEngine(opfsCached.mode);
              setDecodeProgress(null);
              return;
            }
          }

          // Tier 2: Try fast native FFmpeg server route when available and not skipped
          if (!opts?.skipServer) {
            try {
              setDecodeProgress({
                pct: 14,
                stage: `Solicitando decodificação FFmpeg no servidor (.${ext.toUpperCase()})...`,
              });
              const result = await requestUniversalVideoStream(
                file,
                entry.name,
                controller.signal
              );
              if (controller.signal.aborted) {
                releaseUniversalVideoStream(result.sessionId);
                return;
              }
              universalSessionIdRef.current = result.sessionId;
              setUniversalStream(result);
              setVideoEngine(
                result.mode === 'remux' ? 'server-remux' : 'server-transcode'
              );
              setDecodeProgress(null);
              return;
            } catch (serverErr) {
              if (
                serverErr instanceof DOMException &&
                serverErr.name === 'AbortError'
              ) {
                return;
              }
              if (opts?.serverOnly) {
                throw serverErr;
              }
              // Fall through automatically to Tier 3 (100% in-browser FFmpeg WebAssembly)
            }
          }

          // Tier 3: 100% Client-Side FFmpeg WebAssembly (works offline / static deploys / legacy FLV1, VP6, AVI, WMV, MKV, VOB, 3GP, etc.)
          const wasmResult = await transcodeVideoInBrowserWasm(file, entry.name, {
            signal: controller.signal,
            strategy: opts?.wasmStrategy ?? 'auto',
            allowRemux: opts?.allowRemux,
            onProgress: (pct, stage) => {
              if (!controller.signal.aborted) {
                setDecodeProgress({ pct, stage });
              }
            },
          });
          if (controller.signal.aborted) {
            URL.revokeObjectURL(wasmResult.blobUrl);
            return;
          }
          wasmBlobUrlRef.current = wasmResult.blobUrl;
          setWasmVideoResult(wasmResult);
          setWasmFromOpfsCache(false);
          setVideoEngine(wasmResult.mode);
          setDecodeProgress(null);
          // Persist decoded copy in OPFS asynchronously so next open is instant (<100ms)
          void saveTranscodedVideoToOpfs(opfsCacheKey, wasmResult).then(() => {
            setOpfsCacheStats(getOpfsVideoCacheStats());
          });
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          setDecodeProgress(null);
          setUniversalError(
            err instanceof Error
              ? err.message
              : 'Não foi possível decodificar este formato de vídeo.'
          );
        } finally {
          if (!controller.signal.aborted) {
            setUniversalDecoding(false);
          }
        }
      },
      [entry, ext, isVideo]
    );

    const startVideoWithMode = useCallback(
      async (
        mode: VideoDecoderMode,
        fileOverride?: File,
        probeOverride?: FlvProbeInfo | null
      ) => {
        if (!isVideo) return;
        const file =
          fileOverride ?? activeVideoFileRef.current ?? (await readEntryFile(entry));
        activeVideoFileRef.current = file;

        universalAbortRef.current?.abort();
        if (universalSessionIdRef.current) {
          releaseUniversalVideoStream(universalSessionIdRef.current);
          universalSessionIdRef.current = null;
        }
        if (wasmBlobUrlRef.current) {
          URL.revokeObjectURL(wasmBlobUrlRef.current);
          wasmBlobUrlRef.current = null;
        }
        if (mpegtsBlobUrlRef.current) {
          URL.revokeObjectURL(mpegtsBlobUrlRef.current);
          mpegtsBlobUrlRef.current = null;
        }
        if (nativeBlobUrlRef.current) {
          URL.revokeObjectURL(nativeBlobUrlRef.current);
          nativeBlobUrlRef.current = null;
        }

        setUniversalStream(null);
        setWasmVideoResult(null);
        setMpegtsSource(null);
        setUniversalError(null);
        setUniversalDecoding(false);
        setDecodeProgress(null);

        const mpegtsKind = getMpegtsKindForExtension(ext);
        let probe = probeOverride !== undefined ? probeOverride : flvProbeInfo;
        if (probe === null && mpegtsKind === 'flv') {
          probe = await probeFlvCodecs(file);
          setFlvProbeInfo(probe);
        }

        if (mode === 'native') {
          const url = URL.createObjectURL(file);
          nativeBlobUrlRef.current = url;
          setSourceUrl(url);
          setVideoEngine('native');
          return;
        }

        if (mode === 'mpegts') {
          const url = URL.createObjectURL(file);
          mpegtsBlobUrlRef.current = url;
          const kind: MpegtsKind = mpegtsKind ?? 'flv';
          setSourceUrl(null);
          setMpegtsSource({ blobUrl: url, kind, file });
          setVideoEngine(kind === 'flv' ? 'mpegts-flv' : 'mpegts-ts');
          return;
        }

        if (mode === 'wasm-remux') {
          void activateUniversalDecoder(file, {
            skipServer: true,
            wasmStrategy: 'remux-first',
            allowRemux: true,
          });
          return;
        }

        if (mode === 'wasm-transcode') {
          void activateUniversalDecoder(file, {
            skipServer: true,
            wasmStrategy: 'force-transcode',
            allowRemux: false,
          });
          return;
        }

        if (mode === 'server') {
          void activateUniversalDecoder(file, {
            skipServer: false,
            serverOnly: true,
          });
          return;
        }

        // mode === 'auto' (Intelligent Routing)
        if (mpegtsKind === 'flv') {
          if (probe && !probe.mseCompatible) {
            // Legacy FLV codec (e.g. Sorenson FLV1 / On2 VP6 / Nellymoser / ADPCM / HEVC)
            // Skip mpegts.js MSE immediately so there is no black screen or timeout delay
            void activateUniversalDecoder(file, {
              allowRemux: probe.remuxCompatible,
              wasmStrategy: probe.remuxCompatible ? 'auto' : 'force-transcode',
            });
            return;
          }
          const url = URL.createObjectURL(file);
          mpegtsBlobUrlRef.current = url;
          setSourceUrl(null);
          setMpegtsSource({ blobUrl: url, kind: 'flv', file });
          setVideoEngine('mpegts-flv');
          return;
        }

        if (mpegtsKind === 'mpegts') {
          const url = URL.createObjectURL(file);
          mpegtsBlobUrlRef.current = url;
          setSourceUrl(null);
          setMpegtsSource({ blobUrl: url, kind: 'mpegts', file });
          setVideoEngine('mpegts-ts');
          return;
        }

        if (isTranscodeRecommendedVideoExtension(ext)) {
          void activateUniversalDecoder(file);
          return;
        }

        const url = URL.createObjectURL(file);
        nativeBlobUrlRef.current = url;
        setSourceUrl(url);
        setVideoEngine('native');
      },
      [activateUniversalDecoder, entry, ext, flvProbeInfo, isVideo]
    );

    const handleSelectDecoderMode = useCallback(
      (nextMode: VideoDecoderMode) => {
        setDecoderMode(nextMode);
        decoderModeRef.current = nextMode;
        setShowDecoderMenu(false);
        try {
          localStorage.setItem('localdrive_video_decoder_mode', nextMode);
        } catch {
          // ignore
        }
        void startVideoWithMode(nextMode);
      },
      [startVideoWithMode]
    );

    // Dismiss decoder selector popover on outside click / Escape
    useEffect(() => {
      if (!showDecoderMenu) return;
      const onDown = (e: MouseEvent) => {
        if (
          decoderMenuRef.current &&
          !decoderMenuRef.current.contains(e.target as Node)
        ) {
          setShowDecoderMenu(false);
        }
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setShowDecoderMenu(false);
      };
      window.addEventListener('mousedown', onDown);
      window.addEventListener('keydown', onKey);
      return () => {
        window.removeEventListener('mousedown', onDown);
        window.removeEventListener('keydown', onKey);
      };
    }, [showDecoderMenu]);

    // Attach Tier 1 client-side mpegts.js MSE player for .flv / .f4v / .ts / .mts / .m2ts
    useEffect(() => {
      if (!isVideo || !mpegtsSource) return;
      const videoEl = videoRef.current;
      if (!videoEl) return;

      let cancelled = false;
      let disposePlayer: (() => void) | null = null;

      void attachMpegtsPlayer(videoEl, mpegtsSource.blobUrl, mpegtsSource.kind, {
        onReady: () => {
          if (cancelled) return;
          setVideoEngine(
            mpegtsSource.kind === 'flv' ? 'mpegts-flv' : 'mpegts-ts'
          );
          if (autoPlayOnLoad) {
            void videoEl.play().catch(() => {});
          }
        },
        onFatalError: () => {
          if (cancelled) return;
          // Legacy codec (e.g. Sorenson FLV1 / VP6 / Nellymoser) not playable in MSE -> escalate to FFmpeg (Server or WASM)
          setMpegtsSource(null);
          void activateUniversalDecoder(mpegtsSource.file, {
            allowRemux: flvProbeInfo?.remuxCompatible ?? false,
            wasmStrategy:
              flvProbeInfo && !flvProbeInfo.remuxCompatible
                ? 'force-transcode'
                : 'auto',
          });
        },
      }).then((cleanup) => {
        if (cancelled) {
          cleanup();
        } else {
          disposePlayer = cleanup;
        }
      });

      return () => {
        cancelled = true;
        disposePlayer?.();
      };
    }, [
      activateUniversalDecoder,
      autoPlayOnLoad,
      flvProbeInfo,
      isVideo,
      mpegtsSource,
    ]);

    useEffect(() => {
      let activeUrl: string | null = null;
      let cancelled = false;
      initialSeekAppliedRef.current = false;

      async function loadMedia() {
        setZoom(100);
        setFitMode(true);
        setPan({ x: 0, y: 0 });
        setRotation(0);
        setFlipH(false);
        setFlipV(false);
        setFilters(DEFAULT_FILTERS);
        setDimensions(null);
        setExif(null);
        setAppliedCrop(null);
        setCropMode(false);
        setSplitCompare(false);
        setShowResize(false);
        setShowAdjustPanel(false);
        setShowExportPanel(false);
        setShowInfoPanel(false);
        setEyedropperMode(false);
        setSampledColor(null);
        setEstimatedSize(null);
        setIsPlaying(false);
        setCurrentTime(0);
        setDuration(0);
        setBufferedEnd(0);
        setVideoDims(null);
        setVideoRotation(0);
        setVideoBrightness(100);
        setVideoContrast(100);
        setShowVideoTune(false);
        setShowDecoderMenu(false);
        setFlvProbeInfo(null);
        activeVideoFileRef.current = null;
        setLoopA(null);
        setLoopB(null);
        setShowMediaTrimPanel(false);
        setTrimStartSec(0);
        setTrimEndSec(0);
        setMediaExportDoneMsg(null);
        mediaExportAbortRef.current?.abort();

        universalAbortRef.current?.abort();
        if (universalSessionIdRef.current) {
          releaseUniversalVideoStream(universalSessionIdRef.current);
          universalSessionIdRef.current = null;
        }
        if (wasmBlobUrlRef.current) {
          URL.revokeObjectURL(wasmBlobUrlRef.current);
          wasmBlobUrlRef.current = null;
        }
        if (mpegtsBlobUrlRef.current) {
          URL.revokeObjectURL(mpegtsBlobUrlRef.current);
          mpegtsBlobUrlRef.current = null;
        }
        if (nativeBlobUrlRef.current) {
          URL.revokeObjectURL(nativeBlobUrlRef.current);
          nativeBlobUrlRef.current = null;
        }
        setUniversalStream(null);
        setWasmVideoResult(null);
        setMpegtsSource(null);
        setVideoEngine(null);
        setUniversalDecoding(false);
        setDecodeProgress(null);
        setUniversalError(null);

        onDirtyChange(false);

        if (isAudio && hasPersistentMusic) {
          setSourceUrl(null);
          setLoading(false);
          return;
        }

        setLoading(true);
        try {
          const file = await readEntryFile(entry);
          if (cancelled) return;

          if (isVideo) {
            activeVideoFileRef.current = file;
            let probe: FlvProbeInfo | null = null;
            if (getMpegtsKindForExtension(ext) === 'flv') {
              probe = await probeFlvCodecs(file);
              if (cancelled) return;
              setFlvProbeInfo(probe);
            }
            setLoading(false);
            await startVideoWithMode(decoderModeRef.current, file, probe);
            return;
          }

          activeUrl = URL.createObjectURL(file);
          setSourceUrl(activeUrl);

          if (ext === 'jpg' || ext === 'jpeg') {
            const headBuf = await file.slice(0, 128 * 1024).arrayBuffer();
            if (!cancelled) {
              setExif(parseJpegExif(headBuf));
            }
          }
        } catch (err) {
          if (!cancelled) {
            onError(
              err instanceof Error
                ? `Erro ao carregar mídia: ${err.message}`
                : 'Não foi possível carregar o arquivo de mídia.'
            );
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
      }

      void loadMedia();
      return () => {
        cancelled = true;
        if (activeUrl) URL.revokeObjectURL(activeUrl);
        universalAbortRef.current?.abort();
        if (universalSessionIdRef.current) {
          releaseUniversalVideoStream(universalSessionIdRef.current);
          universalSessionIdRef.current = null;
        }
        if (wasmBlobUrlRef.current) {
          URL.revokeObjectURL(wasmBlobUrlRef.current);
          wasmBlobUrlRef.current = null;
        }
        if (mpegtsBlobUrlRef.current) {
          URL.revokeObjectURL(mpegtsBlobUrlRef.current);
          mpegtsBlobUrlRef.current = null;
        }
        if (nativeBlobUrlRef.current) {
          URL.revokeObjectURL(nativeBlobUrlRef.current);
          nativeBlobUrlRef.current = null;
        }
      };
    }, [
      entry,
      ext,
      hasPersistentMusic,
      isAudio,
      isVideo,
      onDirtyChange,
      onError,
      startVideoWithMode,
    ]);

    const currentVideoIndex = useMemo(() => {
      if (!isVideo || videoQueue.length === 0) return -1;
      return videoQueue.findIndex((item) => item.path === entry.path);
    }, [entry.path, isVideo, videoQueue]);

    const prevVideoEntry = useMemo(() => {
      if (videoQueue.length <= 1) return null;
      const idx = currentVideoIndex < 0 ? 0 : currentVideoIndex;
      return videoQueue[(idx - 1 + videoQueue.length) % videoQueue.length] ?? null;
    }, [currentVideoIndex, videoQueue]);

    const nextVideoEntry = useMemo(() => {
      if (videoQueue.length <= 1) return null;
      const idx = currentVideoIndex < 0 ? 0 : currentVideoIndex;
      return videoQueue[(idx + 1) % videoQueue.length] ?? null;
    }, [currentVideoIndex, videoQueue]);

    const handleStepVideoQueue = useCallback(
      (direction: -1 | 1) => {
        const target = direction === -1 ? prevVideoEntry : nextVideoEntry;
        if (!target || !onNavigateMediaEntry) return;
        onNavigateMediaEntry(target, { autoPlay: true });
      },
      [nextVideoEntry, onNavigateMediaEntry, prevVideoEntry]
    );

    const { upcomingVideos, previousVideos } = useMemo(() => {
      if (!isVideo || videoQueue.length <= 1) {
        return {
          upcomingVideos: [] as { item: LocalEntry; folderIndex: number }[],
          previousVideos: [] as { item: LocalEntry; folderIndex: number }[],
        };
      }
      const normalizedQuery = queueSearchQuery.trim().toLowerCase();
      const idx = currentVideoIndex >= 0 ? currentVideoIndex : 0;
      const upcoming: { item: LocalEntry; folderIndex: number }[] = [];
      const previous: { item: LocalEntry; folderIndex: number }[] = [];

      for (let i = idx + 1; i < videoQueue.length; i++) {
        const item = videoQueue[i];
        if (!normalizedQuery || item.name.toLowerCase().includes(normalizedQuery)) {
          upcoming.push({ item, folderIndex: i });
        }
      }
      for (let i = 0; i < idx; i++) {
        const item = videoQueue[i];
        if (!normalizedQuery || item.name.toLowerCase().includes(normalizedQuery)) {
          previous.push({ item, folderIndex: i });
        }
      }
      return { upcomingVideos: upcoming, previousVideos: previous };
    }, [currentVideoIndex, isVideo, queueSearchQuery, videoQueue]);

    // Sync video/audio speed & loop & volume
    useEffect(() => {
      if (videoRef.current) {
        videoRef.current.playbackRate = playbackRate;
        videoRef.current.loop = loopMedia;
        videoRef.current.volume = volume;
        videoRef.current.muted = muted;
      }
      if (audioRef.current) {
        audioRef.current.playbackRate = playbackRate;
        audioRef.current.loop = loopMedia;
      }
    }, [loopMedia, muted, playbackRate, volume]);

    // Track browser fullscreen state
    useEffect(() => {
      const onFsChange = () => {
        setIsFullscreen(Boolean(document.fullscreenElement));
      };
      document.addEventListener('fullscreenchange', onFsChange);
      return () => document.removeEventListener('fullscreenchange', onFsChange);
    }, []);

    // Edge/corner drag-to-resize for the main video player stage
    useEffect(() => {
      if (!isResizingPlayer) return;
      const onMove = (e: PointerEvent) => {
        const drag = playerResizeDragRef.current;
        if (!drag) return;
        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;
        const multX = drag.symmetricX ? 2 : 1;

        const maxW = Math.max(420, window.innerWidth - 48);
        const maxH = Math.max(240, window.innerHeight - 130);
        const minW = 320;
        const minH = 180;

        let nextW = drag.startW;
        let nextH = drag.startH;

        const hasE = drag.edge.includes('e');
        const hasW = drag.edge.includes('w');
        const hasS = drag.edge.includes('s');
        const hasN = drag.edge.includes('n');

        if (hasE) {
          nextW = drag.startW + dx * multX;
        } else if (hasW) {
          nextW = drag.startW - dx * multX;
        }
        nextW = Math.max(minW, Math.min(maxW, Math.round(nextW)));

        if (hasS) {
          nextH = drag.startH + dy;
        } else if (hasN) {
          nextH = drag.startH - dy;
        } else if (hasE || hasW) {
          // Pure horizontal edge drag scales height proportionally
          nextH = nextW / drag.aspect;
        }
        nextH = Math.max(minH, Math.min(maxH, Math.round(nextH)));

        const updated = { width: nextW, height: nextH };
        latestPlayerSizeRef.current = updated;
        setPlayerCustomSize(updated);
      };
      const onUp = () => {
        playerResizeDragRef.current = null;
        setIsResizingPlayer(false);
        const latest = latestPlayerSizeRef.current;
        if (latest) {
          try {
            localStorage.setItem(
              'localdrive_video_player_size',
              JSON.stringify(latest)
            );
          } catch {
            // ignore storage errors
          }
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
      return () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
    }, [isResizingPlayer]);

    const resetPlayerSize = useCallback(() => {
      setPlayerCustomSize(null);
      latestPlayerSizeRef.current = null;
      try {
        localStorage.removeItem('localdrive_video_player_size');
      } catch {
        // ignore storage errors
      }
    }, []);

    const startPlayerResize = useCallback(
      (edge: PlayerResizeEdge, e: React.PointerEvent) => {
        if (isFullscreen) return;
        e.preventDefault();
        e.stopPropagation();
        const rect = playerShellRef.current?.getBoundingClientRect();
        const startW = Math.round(rect?.width || 800);
        const startH = Math.round(rect?.height || 450);
        const hasSideQueue =
          isVideo && videoQueue.length > 1 && showVideoQueuePanel && !isFullscreen;
        const aspect =
          videoDims && videoDims.w > 0 && videoDims.h > 0
            ? videoDims.w / videoDims.h
            : startW / Math.max(1, startH);
        playerResizeDragRef.current = {
          edge,
          startX: e.clientX,
          startY: e.clientY,
          startW,
          startH,
          symmetricX: !hasSideQueue,
          aspect: aspect > 0.2 ? aspect : 16 / 9,
        };
        setIsResizingPlayer(true);
      },
      [isFullscreen, isVideo, showVideoQueuePanel, videoDims, videoQueue.length]
    );

    // Pointer listeners for interactive crop box move/resize
    useEffect(() => {
      if (!cropMode) return;
      const handleMove = (e: PointerEvent) => {
        const drag = cropDragRef.current;
        const container = cropContainerRef.current;
        if (!drag || !container) return;
        const rect = container.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        const dx = (e.clientX - drag.startX) / rect.width;
        const dy = (e.clientY - drag.startY) / rect.height;

        if (drag.mode === 'move') {
          setCropBox({
            ...drag.orig,
            xPct: Math.max(0, Math.min(1 - drag.orig.wPct, drag.orig.xPct + dx)),
            yPct: Math.max(0, Math.min(1 - drag.orig.hPct, drag.orig.yPct + dy)),
          });
        } else {
          let nextW = Math.max(
            0.08,
            Math.min(1 - drag.orig.xPct, drag.orig.wPct + dx)
          );
          let nextH = Math.max(
            0.08,
            Math.min(1 - drag.orig.yPct, drag.orig.hPct + dy)
          );
          if (cropRatio && rect.height > 0) {
            const desiredPxH = (nextW * rect.width) / cropRatio;
            nextH = Math.max(0.08, desiredPxH / rect.height);
            if (drag.orig.yPct + nextH > 1) {
              nextH = 1 - drag.orig.yPct;
              nextW = Math.min(
                1 - drag.orig.xPct,
                (nextH * rect.height * cropRatio) / rect.width
              );
            }
          }
          setCropBox({
            ...drag.orig,
            wPct: nextW,
            hPct: nextH,
          });
        }
      };
      const handleUp = () => {
        cropDragRef.current = null;
      };
      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
      return () => {
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
      };
    }, [cropMode, cropRatio]);

    // Pointer listeners for zoomed image drag-to-pan and split comparison slider
    useEffect(() => {
      const onPointerMove = (e: PointerEvent) => {
        if (panDragRef.current) {
          setPan({
            x: panDragRef.current.origX + (e.clientX - panDragRef.current.startX),
            y: panDragRef.current.origY + (e.clientY - panDragRef.current.startY),
          });
        } else if (splitDraggingRef.current && cropContainerRef.current) {
          const rect = cropContainerRef.current.getBoundingClientRect();
          if (rect.width > 0) {
            const pct = Math.max(
              0,
              Math.min(100, ((e.clientX - rect.left) / rect.width) * 100)
            );
            setSplitPct(pct);
          }
        }
      };
      const onPointerUp = () => {
        if (panDragRef.current) {
          panDragRef.current = null;
          setIsPanning(false);
        }
        splitDraggingRef.current = false;
      };
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      return () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
      };
    }, []);

    const revealVideoHud = useCallback(() => {
      setHudVisible(true);
      if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
      hudTimerRef.current = setTimeout(() => {
        if (videoRef.current && !videoRef.current.paused) {
          setHudVisible(false);
        }
      }, 2800);
    }, []);

    useEffect(() => {
      return () => {
        if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
      };
    }, []);

    const toggleVideoPlay = useCallback(() => {
      const v = videoRef.current;
      if (!v) return;
      if (v.paused) {
        void v.play().catch(() => {});
      } else {
        v.pause();
      }
      revealVideoHud();
    }, [revealVideoHud]);

    const seekVideoRelative = useCallback(
      (deltaSec: number) => {
        const v = videoRef.current;
        if (!v || !Number.isFinite(v.duration)) return;
        const next = Math.max(0, Math.min(v.duration, v.currentTime + deltaSec));
        v.currentTime = next;
        setCurrentTime(next);
        revealVideoHud();
      },
      [revealVideoHud]
    );

    const stepVideoFrame = useCallback(
      (direction: -1 | 1) => {
        const v = videoRef.current;
        if (!v || !Number.isFinite(v.duration)) return;
        v.pause();
        const frameDuration = 1 / 30;
        const next = Math.max(
          0,
          Math.min(v.duration, v.currentTime + direction * frameDuration)
        );
        v.currentTime = next;
        setCurrentTime(next);
        setHudVisible(true);
      },
      []
    );

    const toggleFullscreen = useCallback(async () => {
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        } else {
          const target = isVideo ? videoStageRef.current : imageStageRef.current;
          await target?.requestFullscreen();
        }
      } catch {
        // Ignore fullscreen restriction
      }
    }, [isVideo]);

    const togglePictureInPicture = useCallback(async () => {
      const v = videoRef.current;
      if (!v) return;
      try {
        if (document.pictureInPictureElement) {
          await document.exitPictureInPicture();
        } else if (document.pictureInPictureEnabled) {
          await v.requestPictureInPicture();
        }
      } catch {
        // Ignore PiP failure
      }
    }, []);

    const activeMediaDuration =
      isAudio && musicState ? musicState.duration : duration;

    const effectiveTrimEnd =
      trimEndSec > trimStartSec + 0.2
        ? Math.min(trimEndSec, activeMediaDuration || trimEndSec)
        : activeMediaDuration;

    const runMediaConversionOrTrim = useCallback(
      async (
        mode:
          | 'full-mp3'
          | 'trim-mp3'
          | 'trim-wav'
          | 'trim-mp4'
          | 'trim-webm'
          | 'trim-gif'
          | 'trim-mute'
      ) => {
        if (mediaExportBusy) return;
        const targetEntry =
          isAudio && musicState?.activeTrack ? musicState.activeTrack : entry;
        const controller = new AbortController();
        mediaExportAbortRef.current = controller;
        setMediaExportBusy(true);
        setMediaExportPct(4);
        setMediaExportDoneMsg(null);
        setMediaExportLabel('Lendo mídia local...');

        try {
          const file = await readEntryFile(targetEntry);
          if (controller.signal.aborted) return;

          const base = targetEntry.name.replace(/\.[^.]+$/, '');
          const isTrimmed = mode !== 'full-mp3';
          const start = isTrimmed ? Math.max(0, trimStartSec) : undefined;
          const end = isTrimmed && effectiveTrimEnd > 0 ? effectiveTrimEnd : undefined;

          if (mode === 'trim-gif' || mode === 'trim-mute' || mode === 'trim-mp4') {
            let res: { blob: Blob; fileName: string; mimeType: string };
            if (mode === 'trim-mp4') {
              try {
                setMediaExportLabel('Cortando vídeo (.MP4) com FFmpeg no servidor...');
                setMediaExportPct(35);
                res = await runVideoToolOnServer({
                  file,
                  fileName: targetEntry.name,
                  mode: 'trim',
                  startTime: start ?? 0,
                  endTime: end && end > (start ?? 0) + 0.2 ? end : (duration || 10),
                  signal: controller.signal,
                });
              } catch (serverErr) {
                if (controller.signal.aborted) throw serverErr;
                res = await trimVideoWithBrowserWasm(file, {
                  startTime: start ?? 0,
                  endTime: end && end > (start ?? 0) + 0.2 ? end : (duration || 10),
                  signal: controller.signal,
                  onProgress: ({ progress, message }) => {
                    setMediaExportPct(progress);
                    setMediaExportLabel(message);
                  },
                });
              }
            } else {
              setMediaExportLabel(
                mode === 'trim-gif'
                  ? 'Criando GIF animado do trecho no servidor...'
                  : 'Removendo faixa de áudio do vídeo no servidor...'
              );
              setMediaExportPct(35);
              res = await runVideoToolOnServer({
                file,
                fileName: targetEntry.name,
                mode: mode === 'trim-gif' ? 'gif' : 'mute',
                startTime: start ?? 0,
                endTime: end && end > (start ?? 0) + 0.2 ? end : (duration || 10),
                signal: controller.signal,
              });
            }
            setMediaExportPct(94);
            if (onSaveCompanionFile) {
              await onSaveCompanionFile(res.fileName, res.blob, res.mimeType);
              setMediaExportDoneMsg(
                mode === 'trim-gif'
                  ? `GIF animado salvo na pasta: ${res.fileName}`
                  : mode === 'trim-mp4'
                    ? `Trecho MP4 cortado salvo na pasta: ${res.fileName}`
                    : `Vídeo sem áudio salvo na pasta: ${res.fileName}`
              );
            } else {
              downloadBlobAsFile(res.blob, res.fileName, res.mimeType);
              setMediaExportDoneMsg(`Arquivo baixado: ${res.fileName}`);
            }
          } else if (mode === 'trim-webm') {
            setMediaExportLabel('Recortando clipe de vídeo WebM...');
            const blob = await trimVideoToWebmBlob(
              file,
              start ?? 0,
              end && end > (start ?? 0) + 0.2 ? end : (duration || 10),
              {
                signal: controller.signal,
                onProgress: (p) => setMediaExportPct(p),
              }
            );
            const fileName = `${base}_recorte.webm`;
            if (onSaveCompanionFile) {
              await onSaveCompanionFile(fileName, blob, 'video/webm');
              setMediaExportDoneMsg(`Clipe salvo na pasta: ${fileName}`);
            } else {
              downloadBlobAsFile(blob, fileName, 'video/webm');
              setMediaExportDoneMsg(`Clipe baixado: ${fileName}`);
            }
          } else {
            setMediaExportLabel('Decodificando faixa de áudio...');
            setMediaExportPct(14);
            let audioBuffer: AudioBuffer | null = null;
            try {
              audioBuffer = await decodeMediaAudioBuffer(file);
            } catch {
              audioBuffer = null;
            }
            if (controller.signal.aborted) return;

            if (!audioBuffer && (mode === 'full-mp3' || mode === 'trim-mp3')) {
              // Resilient FFmpeg / WASM extraction for legacy formats (.flv, .mkv, .wmv, .avi)
              let extracted: { blob: Blob; fileName: string; mimeType: string };
              const br = String(trimBitrate) as '128' | '192' | '320';
              try {
                setMediaExportLabel('Extraindo áudio MP3 via FFmpeg do servidor...');
                setMediaExportPct(40);
                extracted = await runVideoToolOnServer({
                  file,
                  fileName: targetEntry.name,
                  mode: 'audio',
                  startTime: start ?? 0,
                  endTime: end ?? 0,
                  bitrate: br,
                  signal: controller.signal,
                });
              } catch (serverErr) {
                if (controller.signal.aborted) throw serverErr;
                extracted = await extractAudioWithBrowserWasm(file, {
                  bitrate: br,
                  startTime: start ?? 0,
                  endTime: end ?? 0,
                  signal: controller.signal,
                  onProgress: ({ progress, message }) => {
                    setMediaExportPct(progress);
                    setMediaExportLabel(message);
                  },
                });
              }
              const mp3Name =
                mode === 'full-mp3' ? `${base}.mp3` : `${base}_trecho.mp3`;
              if (onSaveCompanionFile) {
                await onSaveCompanionFile(mp3Name, extracted.blob, 'audio/mpeg');
                setMediaExportDoneMsg(`Áudio MP3 salvo na pasta: ${mp3Name}`);
              } else {
                downloadBlobAsFile(extracted.blob, mp3Name, 'audio/mpeg');
                setMediaExportDoneMsg(`Áudio MP3 baixado: ${mp3Name}`);
              }
              return;
            }
            if (!audioBuffer) {
              throw new Error('Não foi possível decodificar a faixa de áudio deste arquivo.');
            }

            if (mode === 'trim-wav') {
              setMediaExportLabel('Gerando áudio WAV...');
              const wavBlob = encodeAudioBufferToWavBlob(audioBuffer, {
                startSec: start,
                endSec: end,
              });
              setMediaExportPct(95);
              const fileName = `${base}_recorte.wav`;
              if (onSaveCompanionFile) {
                await onSaveCompanionFile(fileName, wavBlob, 'audio/wav');
                setMediaExportDoneMsg(`Áudio WAV salvo na pasta: ${fileName}`);
              } else {
                downloadBlobAsFile(wavBlob, fileName, 'audio/wav');
                setMediaExportDoneMsg(`Áudio WAV baixado: ${fileName}`);
              }
            } else {
              setMediaExportLabel(`Codificando MP3 (${trimBitrate} kbps)...`);
              const mp3Blob = await encodeAudioBufferToMp3Blob(audioBuffer, {
                kbps: trimBitrate,
                startSec: start,
                endSec: end,
                signal: controller.signal,
                onProgress: (p) => setMediaExportPct(Math.max(18, p)),
              });
              if (controller.signal.aborted) return;
              const fileName =
                mode === 'full-mp3' ? `${base}.mp3` : `${base}_recorte.mp3`;
              if (onSaveCompanionFile) {
                await onSaveCompanionFile(fileName, mp3Blob, 'audio/mpeg');
                setMediaExportDoneMsg(`MP3 salvo na pasta: ${fileName}`);
              } else {
                downloadBlobAsFile(mp3Blob, fileName, 'audio/mpeg');
                setMediaExportDoneMsg(`MP3 baixado: ${fileName}`);
              }
            }
          }
          setMediaExportPct(100);
        } catch (err) {
          if (!controller.signal.aborted) {
            onError(
              err instanceof Error
                ? err.message
                : 'Não foi possível processar o áudio/vídeo.'
            );
          }
        } finally {
          mediaExportAbortRef.current = null;
          setMediaExportBusy(false);
        }
      },
      [
        duration,
        effectiveTrimEnd,
        entry,
        isAudio,
        mediaExportBusy,
        musicState?.activeTrack,
        onError,
        onSaveCompanionFile,
        trimBitrate,
        trimStartSec,
      ]
    );

    // Video timeline scrubbing pointer listeners
    const seekByClientX = useCallback((clientX: number) => {
      const bar = timelineRef.current;
      const v = videoRef.current;
      if (!bar || !v || !Number.isFinite(v.duration) || v.duration <= 0) return;
      const rect = bar.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const targetTime = pct * v.duration;
      v.currentTime = targetTime;
      setCurrentTime(targetTime);
    }, []);

    useEffect(() => {
      if (!isScrubbing) return;
      const onMove = (e: PointerEvent) => seekByClientX(e.clientX);
      const onUp = () => setIsScrubbing(false);
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
    }, [isScrubbing, seekByClientX]);

    const markEdited = useCallback(() => {
      if (isEditableImage) onDirtyChange(true);
    }, [isEditableImage, onDirtyChange]);

    // Keyboard shortcuts for both Video Player & Image Viewer
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
        ) {
          return;
        }
        if (e.ctrlKey || e.metaKey || e.altKey) return;

        if (isVideo) {
          const k = e.key.toLowerCase();
          if (e.shiftKey && k === 'n' && nextVideoEntry) {
            e.preventDefault();
            handleStepVideoQueue(1);
          } else if (e.shiftKey && k === 'p' && prevVideoEntry) {
            e.preventDefault();
            handleStepVideoQueue(-1);
          } else if (e.key === ' ' || k === 'k') {
            e.preventDefault();
            toggleVideoPlay();
          } else if (e.key === 'ArrowLeft' || k === 'j') {
            e.preventDefault();
            seekVideoRelative(k === 'j' ? -10 : -5);
          } else if (e.key === 'ArrowRight' || k === 'l') {
            e.preventDefault();
            seekVideoRelative(k === 'l' ? 10 : 5);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setMuted(false);
            setVolume((vol) => Math.min(1, Math.round((vol + 0.1) * 10) / 10));
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setVolume((vol) => Math.max(0, Math.round((vol - 0.1) * 10) / 10));
          } else if (k === 'm') {
            e.preventDefault();
            setMuted((m) => !m);
          } else if (k === 'f') {
            e.preventDefault();
            void toggleFullscreen();
          } else if (e.key === ',') {
            e.preventDefault();
            stepVideoFrame(-1);
          } else if (e.key === '.') {
            e.preventDefault();
            stepVideoFrame(1);
          }
        } else if (isImage) {
          const k = e.key.toLowerCase();
          if (e.key === '+' || e.key === '=') {
            e.preventDefault();
            setFitMode(false);
            setZoom((z) => Math.min(400, z + 25));
          } else if (e.key === '-') {
            e.preventDefault();
            setFitMode(false);
            setZoom((z) => Math.max(25, z - 25));
          } else if (e.key === '0') {
            e.preventDefault();
            setFitMode(true);
            setZoom(100);
            setPan({ x: 0, y: 0 });
          } else if (k === 'r') {
            e.preventDefault();
            setRotation((r) => (r + 90) % 360);
            markEdited();
          } else if (k === 'f') {
            e.preventDefault();
            void toggleFullscreen();
          }
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [
      handleStepVideoQueue,
      isImage,
      isVideo,
      markEdited,
      nextVideoEntry,
      prevVideoEntry,
      seekVideoRelative,
      stepVideoFrame,
      toggleFullscreen,
      toggleVideoPlay,
    ]);

    const cssFilterStr = useMemo(() => buildCssFilterString(filters), [filters]);

    const renderEditedBlob = useCallback(
      async (
        overrideMime?: 'image/png' | 'image/jpeg' | 'image/webp',
        qualityOverride?: number
      ): Promise<Blob> => {
        const img = imgRef.current;
        if (!img || !img.naturalWidth || !img.naturalHeight) {
          throw new Error('Imagem ainda não carregada.');
        }

        const crop = appliedCrop ?? { xPct: 0, yPct: 0, wPct: 1, hPct: 1 };
        const sx = Math.round(crop.xPct * img.naturalWidth);
        const sy = Math.round(crop.yPct * img.naturalHeight);
        const sw = Math.max(1, Math.round(crop.wPct * img.naturalWidth));
        const sh = Math.max(1, Math.round(crop.hPct * img.naturalHeight));

        const swapAxes = rotation === 90 || rotation === 270;
        const naturalOutW = swapAxes ? sh : sw;
        const naturalOutH = swapAxes ? sw : sh;

        const finalW =
          targetW > 0 && dimensions && targetW !== dimensions.w
            ? targetW
            : naturalOutW;
        const finalH =
          targetH > 0 && dimensions && targetH !== dimensions.h
            ? targetH
            : naturalOutH;

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(finalW));
        canvas.height = Math.max(1, Math.round(finalH));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Contexto Canvas 2D indisponível.');

        const mime =
          overrideMime ??
          (ext === 'jpg' || ext === 'jpeg'
            ? 'image/jpeg'
            : ext === 'webp'
              ? 'image/webp'
              : 'image/png');

        if (mime === 'image/jpeg') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }

        ctx.save();
        ctx.filter = cssFilterStr;
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((rotation * Math.PI) / 180);
        ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);

        const drawW = swapAxes ? canvas.height : canvas.width;
        const drawH = swapAxes ? canvas.width : canvas.height;
        ctx.drawImage(img, sx, sy, sw, sh, -drawW / 2, -drawH / 2, drawW, drawH);
        ctx.restore();

        const q = qualityOverride ?? exportQuality;
        return await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) =>
              b ? resolve(b) : reject(new Error('Falha ao codificar imagem.')),
            mime,
            mime === 'image/png' ? undefined : q
          );
        });
      },
      [
        appliedCrop,
        cssFilterStr,
        dimensions,
        exportQuality,
        ext,
        flipH,
        flipV,
        rotation,
        targetH,
        targetW,
      ]
    );

    // Live output size estimate when Export/Compress bar is open
    useEffect(() => {
      if (!showExportPanel || !isEditableImage || !dimensions) return;
      let cancelled = false;
      const timer = setTimeout(() => {
        void renderEditedBlob(undefined, exportQuality)
          .then((b) => {
            if (!cancelled) setEstimatedSize(b.size);
          })
          .catch(() => {});
      }, 180);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }, [dimensions, exportQuality, isEditableImage, renderEditedBlob, showExportPanel]);

    useImperativeHandle(
      ref,
      () => ({
        async getPayload() {
          if (isEditableImage) {
            return await renderEditedBlob();
          }
          return await readEntryFile(entry);
        },
      }),
      [entry, isEditableImage, renderEditedBlob]
    );

    const handleResetEdits = () => {
      setRotation(0);
      setFlipH(false);
      setFlipV(false);
      setFilters(DEFAULT_FILTERS);
      setAppliedCrop(null);
      setCropMode(false);
      setSplitCompare(false);
      setPan({ x: 0, y: 0 });
      if (dimensions) {
        setTargetW(dimensions.w);
        setTargetH(dimensions.h);
      }
      onDirtyChange(false);
    };

    const handleCopyImageToClipboard = async () => {
      try {
        const blob = await renderEditedBlob('image/png');
        if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
          await navigator.clipboard.write([
            new ClipboardItem({ 'image/png': blob }),
          ]);
          setCopiedImage(true);
          setTimeout(() => setCopiedImage(false), 2000);
        } else {
          onError('Seu navegador não suporta copiar imagens para a área de transferência.');
        }
      } catch (err) {
        onError(
          err instanceof Error
            ? `Não foi possível copiar a imagem: ${err.message}`
            : 'Falha ao copiar imagem.'
        );
      }
    };

    const handleConvertFormat = async (format: 'png' | 'jpg' | 'webp') => {
      try {
        const mime =
          format === 'jpg'
            ? 'image/jpeg'
            : format === 'webp'
              ? 'image/webp'
              : 'image/png';
        const blob = await renderEditedBlob(mime, exportQuality);
        const base = entry.name.replace(/\.[^.]+$/, '');
        const outName = `${base}.${format}`;
        if (onSaveCompanionFile) {
          await onSaveCompanionFile(outName, blob, mime);
        } else {
          downloadBlobAsFile(blob, outName, mime);
        }
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao converter imagem: ${err.message}`
            : 'Falha ao converter formato da imagem.'
        );
      }
    };

    const handleApplyCropPreset = (ratio: number | null) => {
      setCropRatio(ratio);
      if (!ratio || !cropContainerRef.current) return;
      const rect = cropContainerRef.current.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      let wPct = 0.8;
      let hPct = (wPct * rect.width) / (ratio * rect.height);
      if (hPct > 0.85) {
        hPct = 0.85;
        wPct = (hPct * rect.height * ratio) / rect.width;
      }
      wPct = Math.min(0.95, Math.max(0.1, wPct));
      hPct = Math.min(0.95, Math.max(0.1, hPct));
      setCropBox({
        xPct: (1 - wPct) / 2,
        yPct: (1 - hPct) / 2,
        wPct,
        hPct,
      });
    };

    const handleSampleColorAtClick = (
      e: React.MouseEvent<HTMLImageElement>
    ) => {
      if (!eyedropperMode || !imgRef.current) return;
      const img = imgRef.current;
      const rect = img.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const relX = (e.clientX - rect.left) / rect.width;
      const relY = (e.clientY - rect.top) / rect.height;
      const px = Math.max(
        0,
        Math.min(img.naturalWidth - 1, Math.floor(relX * img.naturalWidth))
      );
      const py = Math.max(
        0,
        Math.min(img.naturalHeight - 1, Math.floor(relY * img.naturalHeight))
      );

      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.filter = cssFilterStr;
      ctx.drawImage(img, px, py, 1, 1, 0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      const hex = `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
      setSampledColor({ hex, rgb: `rgb(${r}, ${g}, ${b})` });
      setCopiedColor(false);
    };

    const handleCaptureVideoFrame = async () => {
      const video = videoRef.current;
      if (!video || !video.videoWidth || !video.videoHeight) return;
      try {
        const swap = videoRotation === 90 || videoRotation === 270;
        const canvas = document.createElement('canvas');
        canvas.width = swap ? video.videoHeight : video.videoWidth;
        canvas.height = swap ? video.videoWidth : video.videoHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.save();
        ctx.filter = `brightness(${videoBrightness}%) contrast(${videoContrast}%)`;
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((videoRotation * Math.PI) / 180);
        ctx.drawImage(
          video,
          -video.videoWidth / 2,
          -video.videoHeight / 2,
          video.videoWidth,
          video.videoHeight
        );
        ctx.restore();
        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Falha ao capturar quadro'))),
            'image/png'
          );
        });
        const base = entry.name.replace(/\.[^.]+$/, '');
        const stamp = Math.floor(video.currentTime);
        const outName = `${base}_frame_${stamp}s.png`;
        if (onSaveCompanionFile) {
          await onSaveCompanionFile(outName, blob, 'image/png');
        } else {
          downloadBlobAsFile(blob, outName, 'image/png');
        }
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao capturar quadro: ${err.message}`
            : 'Falha ao capturar quadro do vídeo.'
        );
      }
    };

    const generateStoryboard = async () => {
      const videoSrcUrl =
        universalStream?.streamUrl ?? wasmVideoResult?.blobUrl ?? sourceUrl;
      if (!videoSrcUrl || !isVideo || storyboardLoading) return;
      if (storyboardFrames.length > 0) {
        setShowStoryboard((s) => !s);
        return;
      }
      setShowStoryboard(true);
      setStoryboardLoading(true);
      const vid = document.createElement('video');
      vid.src = videoSrcUrl;
      vid.muted = true;
      vid.playsInline = true;
      vid.preload = 'auto';
      try {
        await new Promise<void>((resolve, reject) => {
          vid.onloadedmetadata = () => resolve();
          vid.onerror = () => reject(new Error('Falha ao ler metadados do vídeo'));
        });
        const totalDur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 0;
        if (totalDur <= 0 || !vid.videoWidth || !vid.videoHeight) {
          setStoryboardLoading(false);
          return;
        }
        const count = 8;
        const canvas = document.createElement('canvas');
        const targetW = 200;
        const targetH = Math.max(80, Math.round((vid.videoHeight / vid.videoWidth) * targetW));
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        const frames: { timeSec: number; dataUrl: string }[] = [];

        for (let i = 0; i < count; i++) {
          const t = Math.min(totalDur - 0.1, Math.max(0.1, (totalDur * (i + 0.5)) / count));
          await new Promise<void>((resolve) => {
            const onSeeked = () => {
              vid.removeEventListener('seeked', onSeeked);
              resolve();
            };
            vid.addEventListener('seeked', onSeeked);
            vid.currentTime = t;
          });
          if (ctx) {
            ctx.drawImage(vid, 0, 0, targetW, targetH);
            frames.push({
              timeSec: t,
              dataUrl: canvas.toDataURL('image/jpeg', 0.78),
            });
          }
        }
        setStoryboardFrames(frames);
      } catch {
        // Ignore storyboard failures silently
      } finally {
        vid.src = '';
        setStoryboardLoading(false);
      }
    };

    const handleUploadLrcFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        setLrcDraftText(text);
        setLrcLines(parseLrcText(text).lines);
        setLrcSourceName(file.name);
        setLrcEditMode(false);
        setLrcStatusMsg(`Letra carregada de "${file.name}".`);
      } catch {
        onError('Não foi possível ler o arquivo .lrc selecionado.');
      }
    };

    const handleStampCurrentLrcTime = () => {
      const stamp = formatLrcTimestamp(activeAudioTime);
      const ta = lrcDraftTextareaRef.current;
      if (!ta) {
        setLrcDraftText((prev) => `${prev ? `${prev}\n` : ''}${stamp} `);
        return;
      }
      const start = ta.selectionStart ?? lrcDraftText.length;
      const lineStart = lrcDraftText.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
      const updated =
        lrcDraftText.slice(0, lineStart) +
        `${stamp} ` +
        lrcDraftText.slice(lineStart);
      setLrcDraftText(updated);
      requestAnimationFrame(() => {
        ta.focus();
        const cursor = lineStart + stamp.length + 1;
        ta.setSelectionRange(cursor, cursor);
      });
    };

    const handleSaveLrcFile = async () => {
      const parsed = parseLrcText(lrcDraftText);
      const normalized =
        parsed.lines.length > 0
          ? serializeLrcText(parsed.lines, {
              title: parsed.title,
              artist: parsed.artist,
              album: parsed.album,
            })
          : lrcDraftText.trim();
      if (!normalized) return;
      setLrcSaving(true);
      try {
        const base = activeAudioEntry.name.replace(/\.[^.]+$/, '');
        const fileName = `${base}.lrc`;
        const blob = new Blob([normalized], { type: 'text/plain;charset=utf-8' });
        if (onSaveCompanionFile) {
          await onSaveCompanionFile(fileName, blob, 'text/plain;charset=utf-8');
        } else {
          downloadBlobAsFile(blob, fileName, 'text/plain;charset=utf-8');
        }
        setLrcLines(parsed.lines);
        setLrcSourceName(fileName);
        setLrcEditMode(false);
        setLrcStatusMsg(`Letra salva como "${fileName}"!`);
      } catch (err) {
        onError(
          err instanceof Error ? err.message : 'Falha ao salvar letra .lrc.'
        );
      } finally {
        setLrcSaving(false);
      }
    };

    const handlePickCoverImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const prepared = await prepareCoverArtBytes(file);
        setTagCoverDraft({ bytes: prepared.bytes, mimeType: prepared.mime });
        setTagCoverPreviewUrl(prepared.dataUrl);
        setTagStatusMsg(null);
      } catch {
        onError('Não foi possível processar a imagem de capa escolhida.');
      }
    };

    const handleSaveMp3Tags = async () => {
      if (!isActiveAudioMp3) return;
      setTagSaving(true);
      setTagStatusMsg(null);
      try {
        const file = await readEntryFile(activeAudioEntry);
        const resolvedCoverBytes =
          tagCoverDraft === 'remove'
            ? null
            : tagCoverDraft
              ? tagCoverDraft.bytes
              : existingTagCoverBytes;
        const resolvedCoverMime =
          tagCoverDraft === 'remove'
            ? null
            : tagCoverDraft
              ? tagCoverDraft.mimeType
              : existingTagCoverMime;
        const updatedBlob = await writeMp3Tags(file, {
          title: tagTitle,
          artist: tagArtist,
          album: tagAlbum,
          year: tagYear,
          track: tagTrackNum,
          lyrics: lrcDraftText || serializeLrcText(lrcLines),
          coverBytes: resolvedCoverBytes,
          coverMime: resolvedCoverMime,
          coverDataUrl: tagCoverPreviewUrl,
        });

        if (canMutate && activeAudioEntry.handle?.kind === 'file') {
          await writeEntryToDisk(activeAudioEntry, updatedBlob);
          const now = Date.now();
          onEntryModified?.(activeAudioEntry, {
            size: updatedBlob.size,
            lastModified: now,
          });
          setExistingTagCoverBytes(resolvedCoverBytes);
          setExistingTagCoverMime(resolvedCoverMime);
          musicControls?.refreshActiveTrackMeta();
          setTagCoverDraft(null);
          setTagStatusMsg('Capa e tags gravadas diretamente no arquivo .mp3!');
        } else {
          downloadBlobAsFile(updatedBlob, activeAudioEntry.name, 'audio/mpeg');
          setTagStatusMsg('Arquivo .mp3 atualizado exportado para download.');
        }
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao salvar tags MP3: ${err.message}`
            : 'Falha ao gravar capa e tags no MP3.'
        );
      } finally {
        setTagSaving(false);
      }
    };

    const hasPendingTransforms =
      rotation !== 0 ||
      flipH ||
      flipV ||
      !areFiltersDefault(filters) ||
      appliedCrop !== null ||
      (dimensions !== null &&
        (targetW !== dimensions.w || targetH !== dimensions.h));

    const closeAllSubPanels = () => {
      setShowAdjustPanel(false);
      setShowResize(false);
      setShowExportPanel(false);
      setShowInfoPanel(false);
      setCropMode(false);
    };

    const backdropClass =
      backdrop === 'checker'
        ? 'ld-checkerboard'
        : backdrop === 'light'
          ? 'bg-white'
          : backdrop === 'dark'
            ? 'bg-slate-800'
            : 'bg-black';

    const canPanImage =
      !fitMode && !cropMode && !eyedropperMode && !splitCompare;

    const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
    const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;
    const hasSideVideoQueue =
      isVideo && videoQueue.length > 1 && showVideoQueuePanel && !isFullscreen;

    return (
      <div className="flex flex-col h-full bg-slate-100 dark:bg-slate-950">
        {isImage && (
          <>
            {/* Top Image Studio Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setFitMode(false);
                    setZoom((z) => Math.max(25, z - 25));
                  }}
                  className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Reduzir zoom (-)"
                  aria-label="Reduzir zoom"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="w-11 text-center text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200">
                  {fitMode ? 'Auto' : `${zoom}%`}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setFitMode(false);
                    setZoom((z) => Math.min(400, z + 25));
                  }}
                  className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Aumentar zoom (+)"
                  aria-label="Aumentar zoom"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFitMode((f) => !f);
                    setZoom(100);
                    setPan({ x: 0, y: 0 });
                  }}
                  className={`p-1.5 rounded-md transition-colors ${
                    fitMode
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title={fitMode ? 'Mostrar em 100% real (0)' : 'Ajustar à tela (0)'}
                  aria-label="Alternar ajuste à tela"
                >
                  <Maximize2 className="w-4 h-4" />
                </button>

                <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1" />

                <button
                  type="button"
                  onClick={() => {
                    setRotation((r) => (r + 270) % 360);
                    markEdited();
                  }}
                  className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Girar 90° esquerda"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRotation((r) => (r + 90) % 360);
                    markEdited();
                  }}
                  className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Girar 90° direita (R)"
                >
                  <RotateCw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFlipH((f) => !f);
                    markEdited();
                  }}
                  className={`p-1.5 rounded-md transition-colors ${
                    flipH
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Espelhar horizontalmente"
                >
                  <FlipHorizontal2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFlipV((f) => !f);
                    markEdited();
                  }}
                  className={`p-1.5 rounded-md transition-colors ${
                    flipV
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Espelhar verticalmente"
                >
                  <FlipVertical2 className="w-4 h-4" />
                </button>

                {isEditableImage && (
                  <>
                    <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1" />

                    <button
                      type="button"
                      onClick={() => {
                        const next = !showAdjustPanel;
                        closeAllSubPanels();
                        setShowAdjustPanel(next);
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                        showAdjustPanel || !areFiltersDefault(filters)
                          ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>Ajustes</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const next = !cropMode;
                        closeAllSubPanels();
                        setCropMode(next);
                        setSplitCompare(false);
                        if (next) {
                          setFitMode(true);
                          setZoom(100);
                          setPan({ x: 0, y: 0 });
                          setCropBox(
                            appliedCrop ?? {
                              xPct: 0.1,
                              yPct: 0.1,
                              wPct: 0.8,
                              hPct: 0.8,
                            }
                          );
                        }
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                        cropMode || appliedCrop
                          ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Crop className="w-3.5 h-3.5" />
                      <span>Recortar</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const next = !showResize;
                        closeAllSubPanels();
                        setShowResize(next);
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                        showResize
                          ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Scaling className="w-3.5 h-3.5" />
                      <span>Tamanho</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const next = !showExportPanel;
                        closeAllSubPanels();
                        setShowExportPanel(next);
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                        showExportPanel
                          ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <ImageDown className="w-3.5 h-3.5" />
                      <span>Converter</span>
                    </button>
                  </>
                )}

                <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1" />

                {/* Backdrop Switcher */}
                <div
                  className="inline-flex items-center gap-1 px-1 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  title="Fundo da tela"
                >
                  {(
                    [
                      ['checker', 'Quadriculado', 'ld-checkerboard'],
                      ['light', 'Branco', 'bg-white'],
                      ['dark', 'Escuro', 'bg-slate-700'],
                      ['black', 'Preto', 'bg-black'],
                    ] as [BackdropMode, string, string][]
                  ).map(([mode, label, swatch]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setBackdrop(mode)}
                      title={`Fundo: ${label}`}
                      aria-label={`Fundo ${label}`}
                      className={`w-4 h-4 rounded-xs border transition-transform ${swatch} ${
                        backdrop === mode
                          ? 'border-blue-600 ring-1 ring-blue-500 scale-110'
                          : 'border-slate-300 dark:border-slate-600'
                      }`}
                    />
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setEyedropperMode((v) => !v);
                    setCropMode(false);
                    setSplitCompare(false);
                  }}
                  className={`p-1.5 rounded-md border transition-colors ${
                    eyedropperMode
                      ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Conta-gotas: clique na imagem para capturar cor HEX/RGB"
                >
                  <Pipette className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => void handleCopyImageToClipboard()}
                  className={`p-1.5 rounded-md transition-colors ${
                    copiedImage
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Copiar imagem para a área de transferência"
                >
                  {copiedImage ? (
                    <Check className="w-4 h-4" />
                  ) : (
                    <ClipboardCopy className="w-4 h-4" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setShowInfoPanel((v) => !v)}
                  className={`p-1.5 rounded-md border transition-colors ${
                    showInfoPanel
                      ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Informações e metadados EXIF"
                >
                  <Info className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => void toggleFullscreen()}
                  className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Tela cheia (F)"
                >
                  {isFullscreen ? (
                    <Minimize2 className="w-4 h-4" />
                  ) : (
                    <Expand className="w-4 h-4" />
                  )}
                </button>

                {hasPendingTransforms && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setSplitCompare((v) => !v);
                        setCropMode(false);
                        setFitMode(true);
                        setZoom(100);
                        setPan({ x: 0, y: 0 });
                      }}
                      className={`inline-flex items-center gap-1 px-2 py-1.5 text-xs rounded-md border transition-colors whitespace-nowrap ${
                        splitCompare
                          ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                      title="Comparar Antes / Depois lado a lado"
                    >
                      <Columns2 className="w-3.5 h-3.5" />
                      <span>Antes/Depois</span>
                    </button>
                    <button
                      type="button"
                      onPointerDown={() => setComparingOriginal(true)}
                      onPointerUp={() => setComparingOriginal(false)}
                      onPointerLeave={() => setComparingOriginal(false)}
                      className="inline-flex items-center gap-1 px-2 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      title="Segure para ver a imagem original"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span className="hidden xl:inline">Original</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleResetEdits}
                      className="inline-flex items-center gap-1 px-2 py-1.5 text-xs rounded-md text-slate-500 hover:text-red-600 dark:hover:text-red-400"
                      title="Desfazer todas as edições na imagem"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      <span className="hidden xl:inline">Resetar</span>
                    </button>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {dimensions && (
                  <>
                    <span>
                      {targetW || dimensions.w} × {targetH || dimensions.h} px
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span>{formatBytes(entry.size)}</span>
                {canMutate && onRequestDeleteEntry && (
                  <button
                    type="button"
                    onClick={() => onRequestDeleteEntry(entry)}
                    className="ml-1 inline-flex items-center gap-1 px-2 py-1 rounded-md border border-red-200 dark:border-red-900/70 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 font-medium transition-colors"
                    title="Excluir esta imagem do HD"
                    aria-label="Excluir imagem"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Excluir</span>
                  </button>
                )}
              </div>
            </div>

            {/* Filters & Presets Drawer */}
            {showAdjustPanel && (
              <div className="px-4 py-3 bg-slate-50 dark:bg-slate-900/95 border-b border-slate-200 dark:border-slate-800 space-y-3 text-xs shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-slate-500 dark:text-slate-400 font-medium mr-1">
                      Estilos rápidos:
                    </span>
                    {FILTER_PRESETS.map((preset) => (
                      <button
                        key={preset.name}
                        type="button"
                        onClick={() => {
                          setFilters(preset.filters);
                          markEdited();
                        }}
                        className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:border-blue-400"
                      >
                        {preset.name}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAdjustPanel(false)}
                    className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  <label className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                      <span>Brilho</span>
                      <span>{filters.brightness}%</span>
                    </div>
                    <input
                      type="range"
                      min={20}
                      max={200}
                      value={filters.brightness}
                      onChange={(e) => {
                        setFilters((f) => ({
                          ...f,
                          brightness: Number(e.target.value),
                        }));
                        markEdited();
                      }}
                      className="w-full accent-blue-600"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                      <span>Contraste</span>
                      <span>{filters.contrast}%</span>
                    </div>
                    <input
                      type="range"
                      min={20}
                      max={200}
                      value={filters.contrast}
                      onChange={(e) => {
                        setFilters((f) => ({
                          ...f,
                          contrast: Number(e.target.value),
                        }));
                        markEdited();
                      }}
                      className="w-full accent-blue-600"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                      <span>Saturação</span>
                      <span>{filters.saturate}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={250}
                      value={filters.saturate}
                      onChange={(e) => {
                        setFilters((f) => ({
                          ...f,
                          saturate: Number(e.target.value),
                        }));
                        markEdited();
                      }}
                      className="w-full accent-blue-600"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                      <span>Preto & Branco</span>
                      <span>{filters.grayscale}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={filters.grayscale}
                      onChange={(e) => {
                        setFilters((f) => ({
                          ...f,
                          grayscale: Number(e.target.value),
                        }));
                        markEdited();
                      }}
                      className="w-full accent-blue-600"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                      <span>Sépia</span>
                      <span>{filters.sepia}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={filters.sepia}
                      onChange={(e) => {
                        setFilters((f) => ({
                          ...f,
                          sepia: Number(e.target.value),
                        }));
                        markEdited();
                      }}
                      className="w-full accent-blue-600"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                      <span>Desfoque</span>
                      <span>{filters.blur}px</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={8}
                      step={0.5}
                      value={filters.blur}
                      onChange={(e) => {
                        setFilters((f) => ({
                          ...f,
                          blur: Number(e.target.value),
                        }));
                        markEdited();
                      }}
                      className="w-full accent-blue-600"
                    />
                  </label>
                </div>
              </div>
            )}

            {/* Compress & Convert Bar */}
            {showExportPanel && isEditableImage && (
              <div className="flex flex-wrap items-center gap-3 px-4 py-2.5 bg-blue-50/70 dark:bg-blue-950/40 border-b border-blue-200 dark:border-blue-900 text-xs shrink-0">
                <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200">
                  <span className="font-medium">Qualidade JPG/WEBP:</span>
                  <input
                    type="range"
                    min={0.15}
                    max={1}
                    step={0.05}
                    value={exportQuality}
                    onChange={(e) => {
                      setExportQuality(Number(e.target.value));
                      markEdited();
                    }}
                    className="w-28 accent-blue-600"
                  />
                  <span className="font-mono tabular-nums w-9">
                    {Math.round(exportQuality * 100)}%
                  </span>
                </label>

                {estimatedSize !== null && (
                  <span className="text-slate-600 dark:text-slate-300 tabular-nums">
                    Estimativa:{' '}
                    <strong className="font-mono">
                      {formatBytes(estimatedSize)}
                    </strong>
                    {entry.size > 0 && estimatedSize < entry.size && (
                      <span className="ml-1 text-emerald-600 dark:text-emerald-400">
                        (-{Math.round((1 - estimatedSize / entry.size) * 100)}%)
                      </span>
                    )}
                  </span>
                )}

                <div className="flex items-center gap-1.5 ml-auto">
                  <span className="text-slate-500 dark:text-slate-400">
                    Salvar cópia como:
                  </span>
                  {(['png', 'jpg', 'webp'] as const).map((fmtOpt) => (
                    <button
                      key={fmtOpt}
                      type="button"
                      onClick={() => void handleConvertFormat(fmtOpt)}
                      className="px-2.5 py-1 font-mono uppercase text-[11px] font-medium rounded-md border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-blue-600 hover:text-white transition-colors"
                    >
                      .{fmtOpt}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setShowExportPanel(false)}
                    className="p-1 text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Resize controls bar */}
            {showResize && dimensions && (
              <div className="flex flex-wrap items-center gap-3 px-4 py-2 bg-blue-50/70 dark:bg-blue-950/40 border-b border-blue-200 dark:border-blue-900 text-xs shrink-0">
                <span className="font-medium text-blue-900 dark:text-blue-200">
                  Redimensionar saída (px):
                </span>
                <label className="inline-flex items-center gap-1.5">
                  <span className="text-slate-600 dark:text-slate-300">L:</span>
                  <input
                    type="number"
                    min={16}
                    max={8000}
                    value={targetW}
                    onChange={(e) => {
                      const w = Math.max(16, Number(e.target.value) || 16);
                      setTargetW(w);
                      if (lockAspect && dimensions.w > 0) {
                        setTargetH(
                          Math.max(
                            16,
                            Math.round((w * dimensions.h) / dimensions.w)
                          )
                        );
                      }
                      markEdited();
                    }}
                    className="w-20 px-2 py-1 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setLockAspect((l) => !l)}
                  className="p-1 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300"
                  title={lockAspect ? 'Proporção travada' : 'Proporção livre'}
                >
                  {lockAspect ? (
                    <Lock className="w-3.5 h-3.5" />
                  ) : (
                    <Unlock className="w-3.5 h-3.5" />
                  )}
                </button>
                <label className="inline-flex items-center gap-1.5">
                  <span className="text-slate-600 dark:text-slate-300">A:</span>
                  <input
                    type="number"
                    min={16}
                    max={8000}
                    value={targetH}
                    onChange={(e) => {
                      const h = Math.max(16, Number(e.target.value) || 16);
                      setTargetH(h);
                      if (lockAspect && dimensions.h > 0) {
                        setTargetW(
                          Math.max(
                            16,
                            Math.round((h * dimensions.w) / dimensions.h)
                          )
                        );
                      }
                      markEdited();
                    }}
                    className="w-20 px-2 py-1 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </label>
                <div className="flex items-center gap-1">
                  {[0.5, 0.75].map((factor) => (
                    <button
                      key={factor}
                      type="button"
                      onClick={() => {
                        setTargetW(Math.max(16, Math.round(dimensions.w * factor)));
                        setTargetH(Math.max(16, Math.round(dimensions.h * factor)));
                        markEdited();
                      }}
                      className="px-2 py-0.5 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-[11px] font-mono"
                    >
                      {Math.round(factor * 100)}%
                    </button>
                  ))}
                </div>
                <span className="text-slate-500 dark:text-slate-400">
                  Original: {dimensions.w} × {dimensions.h} px
                </span>
                <button
                  type="button"
                  onClick={() => setShowResize(false)}
                  className="ml-auto p-1 text-slate-500 hover:text-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Crop action bar with Aspect Ratio Presets */}
            {cropMode && (
              <div className="flex flex-wrap items-center gap-2.5 px-4 py-2 bg-blue-50/70 dark:bg-blue-950/40 border-b border-blue-200 dark:border-blue-900 text-xs shrink-0">
                <span className="font-medium text-blue-900 dark:text-blue-200">
                  Proporção:
                </span>
                {CROP_RATIOS.map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => handleApplyCropPreset(opt.ratio)}
                    className={`px-2 py-1 rounded border text-[11px] font-medium ${
                      cropRatio === opt.ratio
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
                {dimensions && (
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    {Math.round(cropBox.wPct * dimensions.w)} ×{' '}
                    {Math.round(cropBox.hPct * dimensions.h)} px
                  </span>
                )}
                <div className="flex items-center gap-1.5 ml-auto">
                  <button
                    type="button"
                    onClick={() => {
                      setAppliedCrop(cropBox);
                      setCropMode(false);
                      if (dimensions) {
                        setTargetW(Math.round(cropBox.wPct * dimensions.w));
                        setTargetH(Math.round(cropBox.hPct * dimensions.h));
                      }
                      markEdited();
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-medium"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Aplicar recorte</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCropMode(false)}
                    className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}

            {/* Eyedropper Color Readout Bar */}
            {eyedropperMode && (
              <div className="flex flex-wrap items-center gap-3 px-4 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-xs shrink-0">
                <span className="text-slate-600 dark:text-slate-300">
                  Clique sobre qualquer ponto da imagem para capturar a cor:
                </span>
                {sampledColor && (
                  <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
                    <span
                      className="w-4 h-4 rounded border border-slate-300 dark:border-slate-600"
                      style={{ backgroundColor: sampledColor.hex }}
                    />
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {sampledColor.hex}
                    </span>
                    <span className="font-mono text-slate-500 dark:text-slate-400">
                      {sampledColor.rgb}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(sampledColor.hex);
                        setCopiedColor(true);
                      }}
                      className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline ml-1"
                    >
                      {copiedColor ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedColor ? 'Copiado' : 'Copiar'}</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* EXIF / Technical Metadata Strip */}
            {showInfoPanel && (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 px-4 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                {dimensions && (
                  <>
                    <span>
                      Resolução:{' '}
                      <strong>
                        {dimensions.w} × {dimensions.h} px
                      </strong>
                    </span>
                    <span>
                      Megapixels:{' '}
                      <strong>
                        {((dimensions.w * dimensions.h) / 1_000_000).toFixed(2)}{' '}
                        MP
                      </strong>
                    </span>
                    <span>
                      Proporção:{' '}
                      <strong>
                        {(dimensions.w / Math.max(1, dimensions.h)).toFixed(2)}:1
                      </strong>
                    </span>
                  </>
                )}
                <span>
                  Tipo: <strong>{entry.mimeType || ext.toUpperCase()}</strong>
                </span>
                {exif?.make && (
                  <span>
                    Câmera:{' '}
                    <strong>
                      {exif.make} {exif.model ?? ''}
                    </strong>
                  </span>
                )}
                {exif?.dateTime && (
                  <span>
                    Data EXIF: <strong>{exif.dateTime}</strong>
                  </span>
                )}
                {exif?.software && (
                  <span>
                    Software: <strong>{exif.software}</strong>
                  </span>
                )}
              </div>
            )}
          </>
        )}

        {/* Viewport */}
        <div
          ref={isImage ? imageStageRef : undefined}
          className={`flex-1 overflow-auto flex ${
            isVideo ? 'items-start' : 'items-center'
          } justify-center p-4 sm:p-6 ${
            isImage && isFullscreen ? 'bg-black' : ''
          }`}
          onWheel={(e) => {
            if (isImage && (e.ctrlKey || e.metaKey || !fitMode)) {
              if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                setFitMode(false);
                setZoom((z) =>
                  Math.max(25, Math.min(400, z + (e.deltaY < 0 ? 15 : -15)))
                );
              }
            }
          }}
        >
          {loading ? (
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Carregando mídia local...
            </div>
          ) : !sourceUrl && !(isAudio && hasPersistentMusic) ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Pré-visualização indisponível para este arquivo.
            </p>
          ) : isImage ? (
            <div
              className={`${backdropClass} rounded-xl border border-slate-200 dark:border-slate-800 p-2 overflow-hidden shadow-sm max-w-full`}
              onPointerDown={(e) => {
                if (!canPanImage) return;
                e.preventDefault();
                setIsPanning(true);
                panDragRef.current = {
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: pan.x,
                  origY: pan.y,
                };
              }}
              onDoubleClick={() => {
                if (cropMode || eyedropperMode) return;
                if (fitMode) {
                  setFitMode(false);
                  setZoom(150);
                  setPan({ x: 0, y: 0 });
                } else {
                  setFitMode(true);
                  setZoom(100);
                  setPan({ x: 0, y: 0 });
                }
              }}
            >
              <div ref={cropContainerRef} className="relative inline-block">
                <img
                  ref={imgRef}
                  src={sourceUrl ?? undefined}
                  alt={entry.name}
                  draggable={false}
                  onClick={handleSampleColorAtClick}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    const dims = {
                      w: img.naturalWidth,
                      h: img.naturalHeight,
                    };
                    setDimensions(dims);
                    setTargetW((prev) => (prev === 0 ? dims.w : prev));
                    setTargetH((prev) => (prev === 0 ? dims.h : prev));
                  }}
                  style={{
                    transform:
                      cropMode || comparingOriginal || splitCompare
                        ? undefined
                        : `translate(${pan.x}px, ${pan.y}px) scale(${((fitMode ? 100 : zoom) / 100) * (flipH ? -1 : 1)}, ${((fitMode ? 100 : zoom) / 100) * (flipV ? -1 : 1)}) rotate(${rotation}deg)`,
                    filter: comparingOriginal ? 'none' : cssFilterStr,
                    clipPath:
                      !cropMode && !comparingOriginal && !splitCompare && appliedCrop
                        ? `inset(${appliedCrop.yPct * 100}% ${(1 - appliedCrop.xPct - appliedCrop.wPct) * 100}% ${(1 - appliedCrop.yPct - appliedCrop.hPct) * 100}% ${appliedCrop.xPct * 100}%)`
                        : undefined,
                    transition: isPanning
                      ? 'none'
                      : 'transform 140ms cubic-bezier(0.16, 1, 0.3, 1)',
                  }}
                  className={`${
                    fitMode
                      ? 'max-w-full max-h-[68vh] object-contain'
                      : 'max-w-none'
                  } block select-none ${
                    eyedropperMode
                      ? 'cursor-crosshair'
                      : canPanImage
                        ? isPanning
                          ? 'cursor-grabbing'
                          : 'cursor-grab'
                        : 'cursor-zoom-in'
                  }`}
                />

                {/* Interactive Split Before / After Overlay */}
                {splitCompare && !cropMode && (
                  <>
                    <img
                      src={sourceUrl ?? undefined}
                      alt=""
                      draggable={false}
                      aria-hidden="true"
                      style={{
                        clipPath: `inset(0 ${100 - splitPct}% 0 0)`,
                      }}
                      className="pointer-events-none absolute inset-0 w-full h-full object-contain select-none"
                    />
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        splitDraggingRef.current = true;
                      }}
                      style={{ left: `${splitPct}%` }}
                      className="absolute inset-y-0 -translate-x-1/2 w-7 cursor-ew-resize flex items-center justify-center z-10 select-none touch-none"
                      title="Arraste para comparar Original e Editada"
                    >
                      <div className="w-0.5 h-full bg-white shadow-[0_0_6px_rgba(0,0,0,0.75)]" />
                      <div className="absolute w-7 h-7 rounded-full bg-white text-slate-900 shadow-lg border border-slate-300 flex items-center justify-center text-[10px] font-bold">
                        ↔
                      </div>
                    </div>
                    <span className="pointer-events-none absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-black/70 text-white text-[10px] font-medium">
                      Original
                    </span>
                    <span className="pointer-events-none absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-blue-600/85 text-white text-[10px] font-medium">
                      Editada
                    </span>
                  </>
                )}

                {cropMode && (
                  <div className="absolute inset-0 bg-slate-950/45 select-none touch-none">
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        cropDragRef.current = {
                          mode: 'move',
                          startX: e.clientX,
                          startY: e.clientY,
                          orig: { ...cropBox },
                        };
                      }}
                      style={{
                        left: `${cropBox.xPct * 100}%`,
                        top: `${cropBox.yPct * 100}%`,
                        width: `${cropBox.wPct * 100}%`,
                        height: `${cropBox.hPct * 100}%`,
                      }}
                      className="absolute border-2 border-blue-400 bg-white/10 cursor-move shadow-[0_0_0_9999px_rgba(15,23,42,0.35)]"
                    >
                      {/* Rule of thirds guide lines */}
                      <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                        <div className="border-r border-b border-white/30" />
                        <div className="border-r border-b border-white/30" />
                        <div className="border-b border-white/30" />
                        <div className="border-r border-b border-white/30" />
                        <div className="border-r border-b border-white/30" />
                        <div className="border-b border-white/30" />
                        <div className="border-r border-white/30" />
                        <div className="border-r border-white/30" />
                        <div />
                      </div>
                      <div
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          cropDragRef.current = {
                            mode: 'resize',
                            startX: e.clientX,
                            startY: e.clientY,
                            orig: { ...cropBox },
                          };
                        }}
                        className="absolute -bottom-2 -right-2 w-4 h-4 rounded-xs bg-blue-600 border-2 border-white cursor-nwse-resize"
                        title="Redimensionar área de recorte"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : isVideo ? (
            <div
              className={`w-full my-auto ${
                hasSideVideoQueue
                  ? `${playerCustomSize ? 'max-w-[96vw]' : 'max-w-7xl'} flex flex-col lg:flex-row items-start gap-4`
                  : playerCustomSize
                    ? 'max-w-full'
                    : 'max-w-5xl'
              }`}
            >
              <div className="flex-1 min-w-0 w-full space-y-2.5">
              {/* Resizable Pro Cinema Video Stage Wrapper */}
              <div
                ref={playerShellRef}
                style={
                  playerCustomSize && !isFullscreen
                    ? {
                        width: playerCustomSize.width,
                        height: playerCustomSize.height,
                        maxWidth: '100%',
                      }
                    : undefined
                }
                className={`relative group/player-resize ${
                  playerCustomSize && !isFullscreen
                    ? hasSideVideoQueue
                      ? 'max-w-full'
                      : 'mx-auto max-w-full'
                    : 'w-full'
                }`}
              >
              <div
                ref={videoStageRef}
                onMouseMove={revealVideoHud}
                onMouseLeave={() => {
                  if (isPlaying && !showVideoTune) setHudVisible(false);
                }}
                className={`relative bg-black overflow-hidden select-none flex items-center justify-center ${
                  isFullscreen
                    ? 'w-screen h-screen rounded-none'
                    : playerCustomSize
                      ? 'w-full h-full rounded-xl border border-slate-200 dark:border-slate-800 shadow-lg'
                      : 'w-full aspect-video max-h-[70vh] rounded-xl border border-slate-200 dark:border-slate-800 shadow-lg'
                }`}
              >
                <video
                  ref={videoRef}
                  src={
                    mpegtsSource
                      ? undefined
                      : (universalStream?.streamUrl ??
                          wasmVideoResult?.blobUrl ??
                          sourceUrl ??
                          undefined)
                  }
                  playsInline
                  onClick={toggleVideoPlay}
                  onDoubleClick={() => void toggleFullscreen()}
                  onError={() => {
                    if (universalDecoding || universalError) return;
                    if (universalStream) {
                      if (decoderMode === 'server') {
                        setUniversalError(
                          'O stream FFmpeg do servidor falhou ao reproduzir este vídeo. Troque o motor para FFmpeg.wasm (Legado).'
                        );
                      } else {
                        setUniversalStream(null);
                        void activateUniversalDecoder(undefined, {
                          skipServer: true,
                          wasmStrategy: 'force-transcode',
                        });
                      }
                      return;
                    }
                    if (!mpegtsSource && !wasmVideoResult) {
                      if (decoderMode === 'native') {
                        setUniversalError(
                          `O player nativo HTML5 do navegador não suporta o formato .${ext.toUpperCase()} ou seus codecs internos. Selecione FFmpeg.wasm no seletor de motor.`
                        );
                      } else {
                        void activateUniversalDecoder();
                      }
                    }
                  }}
                  onPlay={() => {
                    setIsPlaying(true);
                    revealVideoHud();
                  }}
                  onPause={() => {
                    setIsPlaying(false);
                    setHudVisible(true);
                  }}
                  onEnded={() => {
                    setIsPlaying(false);
                    setHudVisible(true);
                    if (onSaveMediaResume) {
                      onSaveMediaResume({ path: entry.path, remove: true });
                    }
                    if (
                      !loopMedia &&
                      autoPlayNextVideo &&
                      nextVideoEntry &&
                      onNavigateMediaEntry
                    ) {
                      onNavigateMediaEntry(nextVideoEntry, { autoPlay: true });
                    }
                  }}
                  onLoadedMetadata={(e) => {
                    const v = e.currentTarget;
                    setDuration(v.duration || 0);
                    setVideoDims({ w: v.videoWidth, h: v.videoHeight });
                    v.volume = volume;
                    v.muted = muted;
                    v.playbackRate = playbackRate;
                    v.loop = loopMedia;
                    if (!initialSeekAppliedRef.current) {
                      if (
                        initialSeekTime !== null &&
                        Number.isFinite(initialSeekTime) &&
                        initialSeekTime > 0
                      ) {
                        initialSeekAppliedRef.current = true;
                        v.currentTime = Math.min(
                          initialSeekTime,
                          Number.isFinite(v.duration) ? v.duration : initialSeekTime
                        );
                        setCurrentTime(v.currentTime);
                      } else if (
                        mediaResumeRecord &&
                        Number.isFinite(v.duration) &&
                        v.duration > 30 &&
                        mediaResumeRecord.position > 5 &&
                        mediaResumeRecord.position < v.duration * 0.95
                      ) {
                        initialSeekAppliedRef.current = true;
                        v.currentTime = mediaResumeRecord.position;
                        setCurrentTime(mediaResumeRecord.position);
                        setResumedVideoFromSec(mediaResumeRecord.position);
                      }
                    }
                    if (autoPlayOnLoad) {
                      void v.play().catch(() => {});
                    }
                  }}
                  onTimeUpdate={(e) => {
                    const v = e.currentTarget;
                    const t = v.currentTime;
                    if (
                      loopA !== null &&
                      loopB !== null &&
                      loopB > loopA &&
                      t >= loopB
                    ) {
                      v.currentTime = loopA;
                      setCurrentTime(loopA);
                      return;
                    }
                    setCurrentTime(t);
                    if (
                      onSaveMediaResume &&
                      Number.isFinite(v.duration) &&
                      v.duration > 30
                    ) {
                      const now = Date.now();
                      if (t / v.duration >= 0.95) {
                        if (lastResumeSavedAtRef.current !== -1) {
                          lastResumeSavedAtRef.current = -1;
                          onSaveMediaResume({ path: entry.path, remove: true });
                        }
                      } else if (t > 5 && now - lastResumeSavedAtRef.current > 4000) {
                        lastResumeSavedAtRef.current = now;
                        onSaveMediaResume({
                          path: entry.path,
                          position: t,
                          duration: v.duration,
                          updatedAt: now,
                        });
                      }
                    }
                  }}
                  onProgress={(e) => {
                    const v = e.currentTarget;
                    if (v.buffered.length > 0) {
                      setBufferedEnd(v.buffered.end(v.buffered.length - 1));
                    }
                  }}
                  onVolumeChange={(e) => {
                    setVolume(e.currentTarget.volume);
                    setMuted(e.currentTarget.muted);
                  }}
                  style={{
                    transform:
                      videoRotation !== 0
                        ? `rotate(${videoRotation}deg) scale(${videoRotation === 90 || videoRotation === 270 ? 0.62 : 1})`
                        : undefined,
                    filter:
                      videoBrightness !== 100 || videoContrast !== 100
                        ? `brightness(${videoBrightness}%) contrast(${videoContrast}%)`
                        : undefined,
                  }}
                  className="w-full h-full object-contain cursor-pointer transition-transform duration-200"
                />

                {/* Interactive Multi-Engine Video Decoder Selector + Save MP4/WebM copy button */}
                {!universalDecoding && (
                  <div
                    ref={decoderMenuRef}
                    onClick={(e) => e.stopPropagation()}
                    className={`absolute top-3 left-3 z-30 flex flex-wrap items-center gap-2 transition-opacity duration-200 ${
                      hudVisible || !isPlaying || showDecoderMenu || Boolean(universalError)
                        ? 'opacity-100'
                        : 'opacity-0 pointer-events-none'
                    }`}
                  >
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setShowDecoderMenu((v) => !v)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg backdrop-blur-md border text-[11px] font-medium transition-colors shadow-sm ${
                          showDecoderMenu
                            ? 'bg-blue-600/90 border-blue-400 text-white'
                            : 'bg-black/75 hover:bg-black/90 border-white/15 text-blue-100'
                        }`}
                        title="Escolher motor de decodificação de vídeo (Automático, FFmpeg.wasm, mpegts.js, Servidor, Nativo)"
                      >
                        <Cpu className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                        <span>
                          {videoEngine
                            ? getVideoEngineLabel(videoEngine)
                            : 'Motor de Vídeo'}
                        </span>
                        <ChevronDown className="w-3 h-3 opacity-75 shrink-0" />
                      </button>

                      {showDecoderMenu && (
                        <div className="absolute left-0 top-full mt-1.5 w-80 max-w-[calc(100vw-2rem)] rounded-xl bg-slate-950/95 backdrop-blur-md border border-white/15 shadow-2xl p-2.5 text-left z-40">
                          <div className="flex items-center justify-between gap-2 px-1.5 pb-2 border-b border-white/10">
                            <div>
                              <p className="text-xs font-semibold text-white">
                                Motor de Decodificação (.{ext.toUpperCase()})
                              </p>
                              <p className="text-[10px] text-slate-400">
                                Alterne entre MSE local, FFmpeg.wasm ou servidor se o vídeo não reproduzir.
                              </p>
                            </div>
                          </div>

                          {flvProbeInfo && (
                            <div className="mt-2 px-2 py-1.5 rounded-lg bg-white/5 border border-white/10 text-[10px] text-slate-300 flex items-center justify-between gap-2">
                              <span className="truncate">
                                <strong className="text-blue-300">Codec detectado:</strong>{' '}
                                {flvProbeInfo.summary}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded font-semibold shrink-0 ${
                                  flvProbeInfo.mseCompatible
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : 'bg-amber-500/20 text-amber-300'
                                }`}
                              >
                                {flvProbeInfo.mseCompatible ? 'MSE OK' : 'Requer FFmpeg'}
                              </span>
                            </div>
                          )}

                          <div className="mt-2 space-y-1 max-h-72 overflow-y-auto">
                            {VIDEO_DECODER_OPTIONS.map((opt) => {
                              const selected = decoderMode === opt.mode;
                              return (
                                <button
                                  key={opt.mode}
                                  type="button"
                                  onClick={() => handleSelectDecoderMode(opt.mode)}
                                  className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors flex items-start gap-2 ${
                                    selected
                                      ? 'bg-blue-600/25 border-blue-500/60 text-white'
                                      : 'bg-transparent border-transparent hover:bg-white/10 text-slate-200'
                                  }`}
                                >
                                  <span
                                    className={`mt-0.5 w-4 h-4 rounded-full flex items-center justify-center shrink-0 border ${
                                      selected
                                        ? 'bg-blue-500 border-blue-400 text-white'
                                        : 'border-white/25'
                                    }`}
                                  >
                                    {selected && <Check className="w-2.5 h-2.5" />}
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-xs font-semibold">
                                        {opt.label}
                                      </span>
                                      {opt.badge && (
                                        <span className="px-1.5 py-0.5 rounded bg-white/10 text-[9px] font-semibold uppercase tracking-wide text-blue-200">
                                          {opt.badge}
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[10px] text-slate-400 leading-snug mt-0.5">
                                      {opt.description}
                                    </p>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                          {/* OPFS Persistent Video Cache status & clear button */}
                          <div className="px-3 py-2 border-t border-white/10 bg-white/[0.03] flex items-center justify-between gap-2 text-[10px]">
                            <span className="text-slate-400">
                              Cache OPFS:{' '}
                              <strong className="text-slate-200">
                                {opfsCacheStats.count} vídeo(s)
                              </strong>{' '}
                              ({formatBytes(opfsCacheStats.totalBytes)})
                            </span>
                            {opfsCacheStats.count > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  void clearOpfsVideoCache().then(() => {
                                    setOpfsCacheStats({ count: 0, totalBytes: 0 });
                                    setWasmFromOpfsCache(false);
                                  });
                                }}
                                className="px-2 py-0.5 rounded bg-white/10 hover:bg-red-500/30 text-slate-200 hover:text-white font-medium transition-colors"
                              >
                                Limpar cache
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    {wasmVideoResult && (
                      <button
                        type="button"
                        disabled={savingMp4Copy}
                        onClick={() => {
                          setSavingMp4Copy(true);
                          void (async () => {
                            try {
                              if (onSaveCompanionFile) {
                                await onSaveCompanionFile(
                                  wasmVideoResult.suggestedFileName,
                                  wasmVideoResult.blob,
                                  wasmVideoResult.mimeType
                                );
                              } else {
                                downloadBlobAsFile(
                                  wasmVideoResult.blob,
                                  wasmVideoResult.suggestedFileName,
                                  wasmVideoResult.mimeType
                                );
                              }
                            } finally {
                              setSavingMp4Copy(false);
                            }
                          })();
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-600/90 hover:bg-blue-500 text-[11px] font-medium text-white shadow-sm transition-colors disabled:opacity-60"
                        title={`Salvar uma cópia convertida (${wasmVideoResult.suggestedFileName}) na pasta atual`}
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>
                          {savingMp4Copy
                            ? 'Salvando cópia...'
                            : wasmVideoResult.mimeType === 'video/webm'
                              ? 'Salvar cópia .WebM'
                              : 'Salvar cópia .MP4'}
                        </span>
                      </button>
                    )}

                    {wasmVideoResult?.audioDropped && (
                      <span className="px-2 py-1 rounded-md bg-amber-500/20 border border-amber-400/40 text-[10px] font-medium text-amber-200">
                        Vídeo recuperado sem faixa de áudio incompatível
                      </span>
                    )}
                  </div>
                )}

                {/* Universal Video Reader Loading Overlay */}
                {universalDecoding && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute inset-0 z-25 bg-black/85 backdrop-blur-sm flex flex-col items-center justify-center gap-3 text-white px-6 text-center"
                  >
                    <Loader2 className="w-8 h-8 animate-spin text-blue-400" />
                    <div className="space-y-1.5 max-w-md w-full">
                      <p className="text-sm font-semibold">
                        Decodificando vídeo (.{ext.toUpperCase()}) no leitor universal...
                      </p>
                      {flvProbeInfo && (
                        <p className="text-[11px] text-blue-300 font-medium">
                          Codec detectado: {flvProbeInfo.summary}
                        </p>
                      )}
                      <p className="text-xs text-slate-300">
                        {decodeProgress?.stage ||
                          'Convertendo container e codecs para reprodução imediata no navegador.'}
                      </p>
                      {decodeProgress && (
                        <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden mt-2">
                          <div
                            className="h-full bg-blue-500 transition-all duration-200"
                            style={{ width: `${Math.max(5, Math.min(100, decodeProgress.pct))}%` }}
                          />
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        universalAbortRef.current?.abort();
                        setUniversalDecoding(false);
                        setDecodeProgress(null);
                        setUniversalError(
                          'Decodificação cancelada. Escolha outro motor de vídeo abaixo ou tente novamente.'
                        );
                      }}
                      className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/20 bg-white/10 hover:bg-white/20 text-xs font-medium text-white transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Cancelar</span>
                    </button>
                  </div>
                )}

                {universalError && !universalStream && !wasmVideoResult && !universalDecoding && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute inset-0 z-25 bg-black/90 flex flex-col items-center justify-center gap-3 text-white px-6 text-center"
                  >
                    <Film className="w-8 h-8 text-red-400" />
                    <div className="space-y-1 max-w-md">
                      <p className="text-sm font-semibold">
                        Não foi possível reproduzir este arquivo (.{ext.toUpperCase()})
                      </p>
                      {flvProbeInfo && (
                        <p className="text-[11px] text-blue-300">
                          Codec detectado: {flvProbeInfo.summary}
                        </p>
                      )}
                      <p className="text-xs text-slate-300">{universalError}</p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleSelectDecoderMode('wasm-transcode')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white transition-colors"
                      >
                        <Cpu className="w-3.5 h-3.5" />
                        <span>Decodificar com FFmpeg.wasm (Legado)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectDecoderMode('server')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs font-medium text-white transition-colors"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                        <span>Tentar via FFmpeg Servidor</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Hidden local subtitle file input */}
                <input
                  ref={subtitleInputRef}
                  type="file"
                  accept=".srt,.vtt"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void handleUploadSubtitleFile(file);
                  }}
                />

                {/* Video Auto-Resume Prompt Chip */}
                {resumedVideoFromSec !== null && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute top-3.5 left-3.5 z-20 inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-black/80 text-white border border-white/15 text-xs backdrop-blur-sm"
                  >
                    <span className="tabular-nums">
                      Retomado de {formatMediaTime(resumedVideoFromSec)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (videoRef.current) {
                          videoRef.current.currentTime = 0;
                        }
                        setCurrentTime(0);
                        setResumedVideoFromSec(null);
                        onSaveMediaResume?.({ path: entry.path, remove: true });
                      }}
                      className="font-semibold text-blue-400 hover:text-blue-300"
                    >
                      Do início
                    </button>
                    <button
                      type="button"
                      onClick={() => setResumedVideoFromSec(null)}
                      className="text-slate-400 hover:text-white"
                      aria-label="Dispensar aviso"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Active Subtitle Cue Overlay */}
                {activeSubtitleCue && (
                  <div
                    className={`pointer-events-none absolute inset-x-4 z-10 flex justify-center transition-all duration-200 ${
                      hudVisible || !isPlaying ? 'bottom-24' : 'bottom-8'
                    }`}
                  >
                    <div className="max-w-[85%] px-3.5 py-1.5 rounded-md bg-black/78 text-white text-sm sm:text-base font-medium leading-snug text-center whitespace-pre-line shadow-lg">
                      {activeSubtitleCue.text}
                    </div>
                  </div>
                )}

                {/* Center Play Badge when paused */}
                {!isPlaying && !universalDecoding && !(universalError && !universalStream) && (
                  <button
                    type="button"
                    onClick={toggleVideoPlay}
                    aria-label="Reproduzir vídeo"
                    className="absolute inset-0 m-auto w-16 h-16 rounded-full bg-black/65 hover:bg-blue-600/90 text-white backdrop-blur-xs flex items-center justify-center shadow-2xl transition-colors"
                  >
                    <Play className="w-7 h-7 fill-current ml-1" />
                  </button>
                )}

                {/* Video Subtitles Popover */}
                {showSubtitleMenu && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute bottom-20 right-14 z-30 w-64 p-2.5 rounded-xl bg-slate-950/94 text-white border border-white/15 shadow-2xl space-y-1.5 text-xs backdrop-blur-md"
                  >
                    <div className="flex items-center justify-between px-1 pb-1 border-b border-white/10">
                      <span className="font-semibold">Legendas (.SRT / .VTT)</span>
                      <button
                        type="button"
                        onClick={() => setShowSubtitleMenu(false)}
                        className="text-slate-400 hover:text-white"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSubtitleCues([]);
                        setSubtitleSourceLabel(null);
                        setShowSubtitleMenu(false);
                      }}
                      className={`w-full flex items-center justify-between px-2 py-1.5 rounded-lg text-left ${
                        subtitleSourceLabel === null
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      <span>Desativadas</span>
                      {subtitleSourceLabel === null && <Check className="w-3.5 h-3.5" />}
                    </button>
                    {subtitleSiblings.map((sub) => (
                      <button
                        key={sub.path}
                        type="button"
                        onClick={() => void handleLoadSubtitleEntry(sub)}
                        className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left ${
                          subtitleSourceLabel === sub.name
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-200 hover:bg-white/10'
                        }`}
                      >
                        <span className="truncate">{sub.name}</span>
                        {subtitleSourceLabel === sub.name && (
                          <Check className="w-3.5 h-3.5 shrink-0" />
                        )}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => subtitleInputRef.current?.click()}
                      className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-blue-300 hover:bg-white/10 border-t border-white/10 mt-1 pt-2 text-left"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Carregar arquivo .srt / .vtt...</span>
                    </button>
                    {subtitleCues.length > 0 && (
                      <div className="border-t border-white/10 mt-1.5 pt-2 px-1 space-y-1.5">
                        <div className="flex items-center justify-between text-[10px] text-slate-400">
                          <span>Sincronia da legenda</span>
                          <span className="font-mono text-white">
                            {subtitleOffsetSec > 0 ? '+' : ''}
                            {subtitleOffsetSec.toFixed(1)}s
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setSubtitleOffsetSec((v) => Math.round((v - 0.5) * 10) / 10)
                            }
                            className="h-6 rounded bg-white/10 hover:bg-white/20 text-[10px] font-mono text-white"
                          >
                            -0.5s
                          </button>
                          <button
                            type="button"
                            onClick={() => setSubtitleOffsetSec(0)}
                            className="h-6 rounded bg-white/10 hover:bg-white/20 text-[10px] text-slate-200"
                          >
                            0.0s
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setSubtitleOffsetSec((v) => Math.round((v + 0.5) * 10) / 10)
                            }
                            className="h-6 rounded bg-white/10 hover:bg-white/20 text-[10px] font-mono text-white"
                          >
                            +0.5s
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Video Brightness/Contrast Popover */}
                {showVideoTune && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute bottom-20 right-4 z-30 w-60 p-3 rounded-xl bg-slate-950/92 text-white border border-white/15 shadow-2xl space-y-2.5 text-xs backdrop-blur-md"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold">Imagem do Vídeo</span>
                      <button
                        type="button"
                        onClick={() => {
                          setVideoBrightness(100);
                          setVideoContrast(100);
                          setVideoRotation(0);
                        }}
                        className="text-[11px] text-blue-400 hover:underline"
                      >
                        Resetar
                      </button>
                    </div>
                    <label className="block space-y-1">
                      <div className="flex justify-between text-[11px] text-slate-300 tabular-nums">
                        <span>Brilho</span>
                        <span>{videoBrightness}%</span>
                      </div>
                      <input
                        type="range"
                        min={50}
                        max={180}
                        value={videoBrightness}
                        onChange={(e) => setVideoBrightness(Number(e.target.value))}
                        className="w-full accent-blue-500"
                      />
                    </label>
                    <label className="block space-y-1">
                      <div className="flex justify-between text-[11px] text-slate-300 tabular-nums">
                        <span>Contraste</span>
                        <span>{videoContrast}%</span>
                      </div>
                      <input
                        type="range"
                        min={50}
                        max={180}
                        value={videoContrast}
                        onChange={(e) => setVideoContrast(Number(e.target.value))}
                        className="w-full accent-blue-500"
                      />
                    </label>
                    <div className="flex items-center justify-between pt-1 border-t border-white/10">
                      <span className="text-[11px] text-slate-300">Rotação</span>
                      <button
                        type="button"
                        onClick={() => setVideoRotation((r) => (r + 90) % 360)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-[11px] font-mono tabular-nums"
                      >
                        <RotateCw className="w-3 h-3" />
                        <span>{videoRotation}°</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Auto-hiding Pro Bottom HUD Overlay with measured dark scrim */}
                <div
                  onClick={(e) => e.stopPropagation()}
                  className={`absolute inset-x-0 bottom-0 pt-10 pb-2.5 px-3.5 bg-gradient-to-t from-black/90 via-black/55 to-transparent text-white transition-opacity duration-200 ${
                    hudVisible || !isPlaying || isScrubbing || showVideoTune
                      ? 'opacity-100'
                      : 'opacity-0 pointer-events-none'
                  }`}
                >
                  {/* Interactive Timeline Scrubber */}
                  <div
                    ref={timelineRef}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      setIsScrubbing(true);
                      seekByClientX(e.clientX);
                    }}
                    onPointerMove={(e) => {
                      const bar = timelineRef.current;
                      if (!bar || duration <= 0) return;
                      const rect = bar.getBoundingClientRect();
                      const pct = Math.max(
                        0,
                        Math.min(1, (e.clientX - rect.left) / rect.width)
                      );
                      setHoverTime({ pct: pct * 100, time: pct * duration });
                    }}
                    onPointerLeave={() => setHoverTime(null)}
                    className="group relative h-5 flex items-center cursor-pointer touch-none"
                  >
                    {/* Hover timestamp pill */}
                    {hoverTime && (
                      <div
                        style={{ left: `${hoverTime.pct}%` }}
                        className="pointer-events-none absolute -top-7 -translate-x-1/2 px-1.5 py-0.5 rounded bg-black/90 border border-white/15 text-[10px] font-mono tabular-nums text-white"
                      >
                        {formatMediaTime(hoverTime.time)}
                      </div>
                    )}

                    {/* Track */}
                    <div className="relative w-full h-1.5 group-hover:h-2 rounded-full bg-white/25 overflow-hidden transition-all">
                      {/* Buffered */}
                      <div
                        className="absolute inset-y-0 left-0 bg-white/35"
                        style={{ width: `${bufferedPct}%` }}
                      />
                      {/* A-B Loop Range Highlight */}
                      {loopA !== null && loopB !== null && duration > 0 && loopB > loopA && (
                        <div
                          className="absolute inset-y-0 bg-amber-400/75"
                          style={{
                            left: `${(loopA / duration) * 100}%`,
                            width: `${((loopB - loopA) / duration) * 100}%`,
                          }}
                        />
                      )}
                      {/* Played */}
                      <div
                        className="absolute inset-y-0 left-0 bg-blue-500"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>

                    {/* Scrubber Thumb */}
                    <div
                      style={{ left: `${progressPct}%` }}
                      className="pointer-events-none absolute -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white shadow-md scale-0 group-hover:scale-100 transition-transform"
                    />
                  </div>

                  {/* Controls Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2 mt-1">
                    <div className="flex items-center gap-1 sm:gap-1.5">
                      {videoQueue.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleStepVideoQueue(-1)}
                          className="p-1.5 rounded-lg hover:bg-white/15 transition-colors shrink-0"
                          title="Vídeo anterior (Shift+P)"
                          aria-label="Vídeo anterior"
                        >
                          <SkipBack className="w-4 h-4" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={toggleVideoPlay}
                        className="p-1.5 rounded-lg hover:bg-white/15 transition-colors shrink-0"
                        title={isPlaying ? 'Pausar (Espaço)' : 'Reproduzir (Espaço)'}
                        aria-label={isPlaying ? 'Pausar' : 'Reproduzir'}
                      >
                        {isPlaying ? (
                          <Pause className="w-4 h-4 fill-current" />
                        ) : (
                          <Play className="w-4 h-4 fill-current" />
                        )}
                      </button>

                      {videoQueue.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleStepVideoQueue(1)}
                          className="p-1.5 rounded-lg hover:bg-white/15 transition-colors shrink-0"
                          title="Próximo vídeo (Shift+N)"
                          aria-label="Próximo vídeo"
                        >
                          <SkipForward className="w-4 h-4" />
                        </button>
                      )}

                      {videoQueue.length > 1 && currentVideoIndex >= 0 && (
                        <span className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-mono tabular-nums text-slate-200 whitespace-nowrap shrink-0">
                          {currentVideoIndex + 1}/{videoQueue.length}
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => seekVideoRelative(-10)}
                        className="p-1.5 rounded-lg hover:bg-white/15 transition-colors shrink-0"
                        title="Voltar 10 segundos (J)"
                        aria-label="Voltar 10 segundos"
                      >
                        <Rewind className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => seekVideoRelative(10)}
                        className="p-1.5 rounded-lg hover:bg-white/15 transition-colors shrink-0"
                        title="Avançar 10 segundos (L)"
                        aria-label="Avançar 10 segundos"
                      >
                        <FastForward className="w-4 h-4" />
                      </button>

                      {/* Frame-by-frame stepping */}
                      <button
                        type="button"
                        onClick={() => stepVideoFrame(-1)}
                        className="hidden sm:inline-flex p-1.5 rounded-lg hover:bg-white/15 transition-colors shrink-0"
                        title="Voltar 1 quadro (,)"
                      >
                        <StepBack className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => stepVideoFrame(1)}
                        className="hidden sm:inline-flex p-1.5 rounded-lg hover:bg-white/15 transition-colors shrink-0"
                        title="Avançar 1 quadro (.)"
                      >
                        <StepForward className="w-3.5 h-3.5" />
                      </button>

                      {/* Volume */}
                      <div className="flex items-center gap-1 ml-0.5">
                        <button
                          type="button"
                          onClick={() => setMuted((m) => !m)}
                          className="p-1.5 rounded-lg hover:bg-white/15 transition-colors"
                          title={muted ? 'Ativar som (M)' : 'Silenciar (M)'}
                        >
                          {muted || volume === 0 ? (
                            <VolumeX className="w-4 h-4 text-red-400" />
                          ) : (
                            <Volume2 className="w-4 h-4" />
                          )}
                        </button>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={muted ? 0 : volume}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setVolume(val);
                            setMuted(val === 0);
                          }}
                          aria-label="Volume"
                          className="hidden md:block w-16 accent-blue-500 cursor-pointer"
                        />
                      </div>

                      {/* Timecode */}
                      <button
                        type="button"
                        onClick={() => setShowRemaining((r) => !r)}
                        className="ml-1 text-[11px] font-mono tabular-nums text-slate-200 hover:text-white whitespace-nowrap shrink-0"
                        title="Clique para alternar tempo decorrido / restante"
                      >
                        {showRemaining
                          ? `-${formatMediaTime(Math.max(0, duration - currentTime))}`
                          : formatMediaTime(currentTime)}{' '}
                        / {formatMediaTime(duration)}
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      {/* A-B Loop Controls */}
                      <div className="hidden lg:inline-flex items-center gap-0.5 mr-1 px-1.5 py-0.5 rounded-lg bg-white/10 text-[10px] font-mono">
                        <button
                          type="button"
                          onClick={() => {
                            setLoopA(currentTime);
                            if (loopB !== null && loopB <= currentTime) {
                              setLoopB(null);
                            }
                          }}
                          className={`px-1.5 py-0.5 rounded transition-colors ${
                            loopA !== null
                              ? 'bg-amber-400 text-slate-950 font-semibold'
                              : 'hover:bg-white/15 text-slate-200'
                          }`}
                          title="Marcar início do trecho A-B"
                        >
                          A{loopA !== null ? ` ${formatMediaTime(loopA)}` : ''}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (loopA === null) {
                              setLoopA(0);
                            }
                            setLoopB(currentTime);
                          }}
                          className={`px-1.5 py-0.5 rounded transition-colors ${
                            loopB !== null
                              ? 'bg-amber-400 text-slate-950 font-semibold'
                              : 'hover:bg-white/15 text-slate-200'
                          }`}
                          title="Marcar fim do trecho A-B"
                        >
                          B{loopB !== null ? ` ${formatMediaTime(loopB)}` : ''}
                        </button>
                        {(loopA !== null || loopB !== null) && (
                          <button
                            type="button"
                            onClick={() => {
                              setLoopA(null);
                              setLoopB(null);
                            }}
                            className="p-0.5 text-slate-300 hover:text-white"
                            title="Limpar loop A-B"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>

                      {/* Auto-advance next video toggle */}
                      {onToggleAutoPlayNextVideo && (
                        <button
                          type="button"
                          onClick={onToggleAutoPlayNextVideo}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                            autoPlayNextVideo
                              ? 'bg-blue-600 text-white'
                              : 'bg-white/10 hover:bg-white/20 text-slate-200'
                          }`}
                          title={
                            autoPlayNextVideo
                              ? 'Reprodução automática ativada (clique para desativar)'
                              : 'Reprodução automática desativada (clique para ativar)'
                          }
                          aria-pressed={autoPlayNextVideo}
                        >
                          <ListVideo className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Auto</span>
                        </button>
                      )}

                      {videoQueue.length > 1 && !isFullscreen && (
                        <button
                          type="button"
                          onClick={toggleVideoQueuePanel}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                            showVideoQueuePanel
                              ? 'bg-white/25 text-white'
                              : 'bg-white/10 hover:bg-white/20 text-slate-200'
                          }`}
                          title={
                            showVideoQueuePanel
                              ? 'Ocultar fila de próximos vídeos'
                              : 'Mostrar fila de próximos vídeos ao lado'
                          }
                          aria-pressed={showVideoQueuePanel}
                        >
                          <ListVideo className="w-3.5 h-3.5" />
                          <span className="hidden md:inline">Fila</span>
                        </button>
                      )}

                      {/* Speed */}
                      <select
                        value={playbackRate}
                        onChange={(e) => setPlaybackRate(Number(e.target.value))}
                        aria-label="Velocidade de reprodução"
                        className="h-7 px-1.5 rounded-md bg-white/10 hover:bg-white/20 text-[11px] font-mono text-white focus:outline-none cursor-pointer"
                      >
                        {VIDEO_SPEEDS.map((r) => (
                          <option key={r} value={r} className="bg-slate-900 text-white">
                            {r}x
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => setLoopMedia((l) => !l)}
                        className={`p-1.5 rounded-lg transition-colors shrink-0 ${
                          loopMedia
                            ? 'bg-blue-600 text-white'
                            : 'hover:bg-white/15 text-slate-200'
                        }`}
                        title="Repetir vídeo continuamente"
                      >
                        <Repeat className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowVideoTune(false);
                          setShowSubtitleMenu((s) => !s);
                        }}
                        className={`p-1.5 rounded-lg transition-colors shrink-0 ${
                          showSubtitleMenu || subtitleCues.length > 0
                            ? 'bg-blue-600 text-white'
                            : 'hover:bg-white/15 text-slate-200'
                        }`}
                        title={
                          subtitleSourceLabel
                            ? `Legenda ativa: ${subtitleSourceLabel}`
                            : 'Legendas (.srt / .vtt)'
                        }
                        aria-label="Legendas"
                      >
                        <Captions className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowSubtitleMenu(false);
                          setShowVideoTune((s) => !s);
                        }}
                        className={`p-1.5 rounded-lg transition-colors shrink-0 ${
                          showVideoTune ||
                          videoBrightness !== 100 ||
                          videoContrast !== 100 ||
                          videoRotation !== 0
                            ? 'bg-blue-600 text-white'
                            : 'hover:bg-white/15 text-slate-200'
                        }`}
                        title="Ajustes de brilho, contraste e rotação"
                      >
                        <SunMedium className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleCaptureVideoFrame()}
                        className="p-1.5 rounded-lg hover:bg-white/15 text-slate-200 transition-colors shrink-0"
                        title="Capturar quadro atual em PNG"
                      >
                        <Camera className="w-4 h-4" />
                      </button>

                      {onEnterVideoPip ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              const v = videoRef.current;
                              if (v) v.pause();
                              const handedOffSession =
                                universalSessionIdRef.current ?? undefined;
                              universalSessionIdRef.current = null;
                              onEnterVideoPip({
                                entry,
                                currentTime: v?.currentTime ?? currentTime,
                                isPlaying: v ? !v.paused : isPlaying,
                                volume,
                                muted,
                                playbackRate,
                                loopMedia,
                                overrideStreamUrl: universalStream?.streamUrl,
                                overrideStreamSessionId: handedOffSession,
                              });
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-slate-100 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0"
                            title="Minimizar para janela flutuante Picture-in-Picture (mantém tocando ao navegar)"
                          >
                            <PictureInPicture2 className="w-3.5 h-3.5" />
                            <span className="hidden md:inline">PiP</span>
                          </button>

                          {typeof document !== 'undefined' &&
                            'pictureInPictureEnabled' in document && (
                              <button
                                type="button"
                                onClick={() => void togglePictureInPicture()}
                                className="hidden sm:inline-flex p-1.5 rounded-lg hover:bg-white/15 text-slate-200 transition-colors shrink-0"
                                title="PiP nativo do navegador"
                                aria-label="PiP nativo do navegador"
                              >
                                <MonitorUp className="w-4 h-4" />
                              </button>
                            )}
                        </>
                      ) : (
                        typeof document !== 'undefined' &&
                        'pictureInPictureEnabled' in document && (
                          <button
                            type="button"
                            onClick={() => void togglePictureInPicture()}
                            className="inline-flex p-1.5 rounded-lg hover:bg-white/15 text-slate-200 transition-colors shrink-0"
                            title="Picture-in-Picture (janela flutuante)"
                          >
                            <PictureInPicture2 className="w-4 h-4" />
                          </button>
                        )
                      )}

                      <button
                        type="button"
                        onClick={() => void toggleFullscreen()}
                        className="p-1.5 rounded-lg hover:bg-white/15 text-slate-200 transition-colors shrink-0"
                        title="Tela cheia (F)"
                      >
                        {isFullscreen ? (
                          <Minimize2 className="w-4 h-4" />
                        ) : (
                          <Expand className="w-4 h-4" />
                        )}
                      </button>

                      {canMutate && onRequestDeleteEntry && (
                        <button
                          type="button"
                          onClick={() => onRequestDeleteEntry(entry)}
                          className="p-1.5 rounded-lg hover:bg-red-600/80 text-red-300 hover:text-white transition-colors shrink-0"
                          title="Excluir este vídeo"
                          aria-label="Excluir vídeo"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Live size badge while dragging */}
              {isResizingPlayer && playerCustomSize && !isFullscreen && (
                <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-40 px-2.5 py-1 rounded-lg bg-slate-950/90 border border-blue-500/70 text-white text-[11px] font-mono tabular-nums shadow-lg">
                  {playerCustomSize.width} × {playerCustomSize.height} px
                </div>
              )}

              {/* Edge & Corner Drag-to-Resize Handles */}
              {!isFullscreen && (
                <>
                  {/* Left edge */}
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Redimensionar pela borda esquerda"
                    onPointerDown={(e) => startPlayerResize('w', e)}
                    onDoubleClick={resetPlayerSize}
                    title="Arraste para redimensionar largura (clique duplo para restaurar)"
                    className="group/edge absolute inset-y-3 -left-1.5 w-3 z-30 cursor-ew-resize flex items-center justify-center touch-none"
                  >
                    <span
                      className={`w-1 h-10 rounded-full transition-all ${
                        isResizingPlayer
                          ? 'bg-blue-500 opacity-100 scale-y-110'
                          : 'bg-slate-400/70 dark:bg-slate-500/70 opacity-0 group-hover/player-resize:opacity-100 group-hover/edge:bg-blue-500'
                      }`}
                    />
                  </div>

                  {/* Right edge */}
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Redimensionar pela borda direita"
                    onPointerDown={(e) => startPlayerResize('e', e)}
                    onDoubleClick={resetPlayerSize}
                    title="Arraste para redimensionar largura (clique duplo para restaurar)"
                    className="group/edge absolute inset-y-3 -right-1.5 w-3 z-30 cursor-ew-resize flex items-center justify-center touch-none"
                  >
                    <span
                      className={`w-1 h-10 rounded-full transition-all ${
                        isResizingPlayer
                          ? 'bg-blue-500 opacity-100 scale-y-110'
                          : 'bg-slate-400/70 dark:bg-slate-500/70 opacity-0 group-hover/player-resize:opacity-100 group-hover/edge:bg-blue-500'
                      }`}
                    />
                  </div>

                  {/* Top edge */}
                  <div
                    role="separator"
                    aria-orientation="horizontal"
                    aria-label="Redimensionar pela borda superior"
                    onPointerDown={(e) => startPlayerResize('n', e)}
                    onDoubleClick={resetPlayerSize}
                    title="Arraste para redimensionar altura (clique duplo para restaurar)"
                    className="group/edge absolute inset-x-3 -top-1.5 h-3 z-30 cursor-ns-resize flex items-center justify-center touch-none"
                  >
                    <span
                      className={`h-1 w-12 rounded-full transition-all ${
                        isResizingPlayer
                          ? 'bg-blue-500 opacity-100 scale-x-110'
                          : 'bg-slate-400/70 dark:bg-slate-500/70 opacity-0 group-hover/player-resize:opacity-100 group-hover/edge:bg-blue-500'
                      }`}
                    />
                  </div>

                  {/* Bottom edge */}
                  <div
                    role="separator"
                    aria-orientation="horizontal"
                    aria-label="Redimensionar pela borda inferior"
                    onPointerDown={(e) => startPlayerResize('s', e)}
                    onDoubleClick={resetPlayerSize}
                    title="Arraste para redimensionar altura (clique duplo para restaurar)"
                    className="group/edge absolute inset-x-3 -bottom-1.5 h-3 z-30 cursor-ns-resize flex items-center justify-center touch-none"
                  >
                    <span
                      className={`h-1 w-12 rounded-full transition-all ${
                        isResizingPlayer
                          ? 'bg-blue-500 opacity-100 scale-x-110'
                          : 'bg-slate-400/70 dark:bg-slate-500/70 opacity-0 group-hover/player-resize:opacity-100 group-hover/edge:bg-blue-500'
                      }`}
                    />
                  </div>

                  {/* 4 Corner handles */}
                  <div
                    onPointerDown={(e) => startPlayerResize('nw', e)}
                    onDoubleClick={resetPlayerSize}
                    title="Arraste o canto para redimensionar (clique duplo para restaurar)"
                    className="absolute -top-1.5 -left-1.5 w-3.5 h-3.5 z-30 cursor-nwse-resize flex items-center justify-center touch-none"
                  >
                    <span className="w-2 h-2 rounded-full bg-blue-500 border border-white shadow opacity-0 group-hover/player-resize:opacity-100 transition-opacity" />
                  </div>
                  <div
                    onPointerDown={(e) => startPlayerResize('ne', e)}
                    onDoubleClick={resetPlayerSize}
                    title="Arraste o canto para redimensionar (clique duplo para restaurar)"
                    className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 z-30 cursor-nesw-resize flex items-center justify-center touch-none"
                  >
                    <span className="w-2 h-2 rounded-full bg-blue-500 border border-white shadow opacity-0 group-hover/player-resize:opacity-100 transition-opacity" />
                  </div>
                  <div
                    onPointerDown={(e) => startPlayerResize('sw', e)}
                    onDoubleClick={resetPlayerSize}
                    title="Arraste o canto para redimensionar (clique duplo para restaurar)"
                    className="absolute -bottom-1.5 -left-1.5 w-3.5 h-3.5 z-30 cursor-nesw-resize flex items-center justify-center touch-none"
                  >
                    <span className="w-2 h-2 rounded-full bg-blue-500 border border-white shadow opacity-0 group-hover/player-resize:opacity-100 transition-opacity" />
                  </div>
                  <div
                    onPointerDown={(e) => startPlayerResize('se', e)}
                    onDoubleClick={resetPlayerSize}
                    title="Arraste o canto para redimensionar (clique duplo para restaurar)"
                    className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 z-30 cursor-nwse-resize flex items-center justify-center touch-none"
                  >
                    <span className="w-2.5 h-2.5 rounded-full bg-blue-600 border border-white shadow opacity-75 group-hover/player-resize:opacity-100 transition-opacity" />
                  </div>
                </>
              )}
              </div>

              {/* Clean Video Info, Foto da Cena, Storyboard, Trim & MP3 Extract Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <div className="flex flex-wrap items-center gap-2 tabular-nums">
                  {videoDims && videoDims.w > 0 && (
                    <>
                      <span className="font-medium text-slate-700 dark:text-slate-200">
                        {videoDims.w} × {videoDims.h} px
                      </span>
                      <span aria-hidden="true">·</span>
                    </>
                  )}
                  {playerCustomSize && (
                    <>
                      <button
                        type="button"
                        onClick={resetPlayerSize}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-[11px] font-mono hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors"
                        title="Restaurar tamanho padrão automático do player"
                      >
                        <span>
                          Player {playerCustomSize.width}×{playerCustomSize.height}
                        </span>
                        <RotateCcw className="w-3 h-3" />
                      </button>
                      <span aria-hidden="true">·</span>
                    </>
                  )}
                  <span>{formatMediaTime(duration)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatBytes(entry.size)}</span>
                  {universalStream && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-[11px] font-medium text-blue-600 dark:text-blue-400">
                        {universalStream.mode === 'remux' ? 'Remux' : 'Decodificado'} (
                        {universalStream.vcodec.toUpperCase()}
                        {universalStream.acodec && universalStream.acodec !== 'none'
                          ? ` / ${universalStream.acodec.toUpperCase()}`
                          : ''}
                        )
                      </span>
                    </>
                  )}
                  {!universalStream && wasmVideoResult && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-[11px] font-medium text-violet-600 dark:text-violet-400">
                        {wasmVideoResult.mode === 'wasm-remux'
                          ? 'FFmpeg.wasm Remux (MP4)'
                          : wasmVideoResult.mode === 'wasm-webm'
                            ? 'FFmpeg.wasm WebM (VP8)'
                            : wasmVideoResult.audioDropped
                              ? 'FFmpeg.wasm H.264 (só vídeo)'
                              : 'FFmpeg.wasm H.264/AAC'}
                        {wasmFromOpfsCache ? ' · Cache OPFS ⚡' : ''}
                      </span>
                    </>
                  )}
                  {flvProbeInfo?.isValidFlv && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {flvProbeInfo.summary}
                      </span>
                    </>
                  )}
                  <span aria-hidden="true" className="hidden sm:inline">·</span>
                  <span className="hidden sm:inline">
                    {formatDate(entry.lastModified)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {!universalStream && !wasmVideoResult && (
                    <button
                      type="button"
                      disabled={universalDecoding}
                      onClick={() => void activateUniversalDecoder()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-[11px] font-medium transition-colors"
                      title="Decodificar com leitor universal FFmpeg / WebAssembly (útil para codecs sem som ou formatos legados)"
                    >
                      {universalDecoding ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                      ) : (
                        <Film className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                      )}
                      <span>Leitor universal</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleCaptureVideoFrame()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-medium transition-colors"
                    title="Salvar o quadro atual do vídeo como foto .png na mesma pasta"
                  >
                    <Camera className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Foto da cena (.png)</span>
                  </button>

                  {videoQueue.length > 1 && (
                    <button
                      type="button"
                      onClick={toggleVideoQueuePanel}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                        showVideoQueuePanel
                          ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                      title={
                        showVideoQueuePanel
                          ? 'Ocultar painel de próximos vídeos'
                          : 'Mostrar próximos vídeos da pasta ao lado'
                      }
                      aria-pressed={showVideoQueuePanel}
                    >
                      <ListVideo className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                      <span>Próximos ({videoQueue.length})</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void generateStoryboard()}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                      showStoryboard
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                    title="Gerar tira de cenas clicável ao longo do vídeo"
                  >
                    <Film className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                    <span>Cenas</span>
                  </button>

                  <button
                    type="button"
                    disabled={mediaExportBusy}
                    onClick={() => void runMediaConversionOrTrim('full-mp3')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[11px] font-medium transition-colors"
                    title="Converter áudio do vídeo para .mp3 diretamente na mesma pasta"
                  >
                    {mediaExportBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <AudioLines className="w-3.5 h-3.5" />
                    )}
                    <span>Converter em .MP3</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (trimEndSec <= 0 && duration > 0) {
                        setTrimEndSec(Math.round(duration * 10) / 10);
                      }
                      setShowMediaTrimPanel((s) => !s);
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                      showMediaTrimPanel
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Scissors className="w-3.5 h-3.5" />
                    <span>Recortar</span>
                  </button>

                  {canMutate && onRequestDeleteEntry && (
                    <button
                      type="button"
                      onClick={() => onRequestDeleteEntry(entry)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900/70 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 text-[11px] font-medium transition-colors"
                      title="Excluir este vídeo"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Excluir</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Video Storyboard Strip (Cenas) */}
              {showStoryboard && (
                <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5">
                      <Film className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                      <span>Tira de cenas (clique para ir ao momento)</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowStoryboard(false)}
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      aria-label="Fechar tira de cenas"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {storyboardLoading ? (
                    <div className="py-5 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                      <span>Capturando quadros ao longo do vídeo...</span>
                    </div>
                  ) : storyboardFrames.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                      Não foi possível gerar miniaturas de cenas para este vídeo.
                    </p>
                  ) : (
                    <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
                      {storyboardFrames.map((frame) => (
                        <button
                          key={frame.timeSec}
                          type="button"
                          onClick={() => {
                            if (videoRef.current) {
                              videoRef.current.currentTime = frame.timeSec;
                            }
                            setCurrentTime(frame.timeSec);
                          }}
                          className="group relative rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 hover:border-blue-500 transition-colors bg-black text-left"
                          title={`Ir para ${formatMediaTime(frame.timeSec)}`}
                        >
                          <img
                            src={frame.dataUrl}
                            alt={`Cena ${formatMediaTime(frame.timeSec)}`}
                            className="w-full aspect-video object-cover group-hover:scale-105 transition-transform"
                          />
                          <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/75 text-[10px] font-mono tabular-nums text-white">
                            {formatMediaTime(frame.timeSec)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {(showMediaTrimPanel || mediaExportBusy || mediaExportDoneMsg) && (
                <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                  {showMediaTrimPanel && (
                    <div className="flex flex-wrap items-end justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="flex flex-col gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                          <span>Início (seg)</span>
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min={0}
                              max={Math.max(0, activeMediaDuration)}
                              step={0.1}
                              value={trimStartSec}
                              onChange={(e) =>
                                setTrimStartSec(Math.max(0, Number(e.target.value) || 0))
                              }
                              className="w-20 h-7 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono tabular-nums"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setTrimStartSec(Math.round(currentTime * 10) / 10)
                              }
                              className="h-7 px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 text-[11px]"
                              title="Usar tempo atual do vídeo como início"
                            >
                              Atual
                            </button>
                          </div>
                        </label>

                        <label className="flex flex-col gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                          <span>Fim (seg)</span>
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min={0}
                              max={Math.max(0, activeMediaDuration)}
                              step={0.1}
                              value={trimEndSec || Math.round(activeMediaDuration * 10) / 10}
                              onChange={(e) =>
                                setTrimEndSec(Math.max(0, Number(e.target.value) || 0))
                              }
                              className="w-20 h-7 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono tabular-nums"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setTrimEndSec(Math.round(currentTime * 10) / 10)
                              }
                              className="h-7 px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 text-[11px]"
                              title="Usar tempo atual do vídeo como fim"
                            >
                              Atual
                            </button>
                          </div>
                        </label>

                        <label className="flex flex-col gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                          <span>Bitrate MP3</span>
                          <select
                            value={trimBitrate}
                            onChange={(e) =>
                              setTrimBitrate(Number(e.target.value) as 128 | 192 | 320)
                            }
                            className="h-7 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                          >
                            <option value={128}>128 kbps</option>
                            <option value={192}>192 kbps</option>
                            <option value={320}>320 kbps</option>
                          </select>
                        </label>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={mediaExportBusy}
                          onClick={() => void runMediaConversionOrTrim('trim-mp4')}
                          className="h-7 px-2.5 rounded-lg bg-violet-600 hover:bg-violet-700 disabled:opacity-45 text-white font-medium"
                          title="Salvar trecho recortado em .MP4 (FFmpeg / WASM) direto na pasta"
                        >
                          Salvar trecho .MP4
                        </button>
                        <button
                          type="button"
                          disabled={mediaExportBusy}
                          onClick={() => void runMediaConversionOrTrim('trim-mp3')}
                          className="h-7 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white font-medium"
                        >
                          Extrair trecho .MP3
                        </button>
                        <button
                          type="button"
                          disabled={mediaExportBusy}
                          onClick={() => void runMediaConversionOrTrim('trim-wav')}
                          className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 font-medium"
                        >
                          Trecho .WAV
                        </button>
                        <button
                          type="button"
                          disabled={mediaExportBusy}
                          onClick={() => void runMediaConversionOrTrim('trim-webm')}
                          className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 font-medium"
                        >
                          Clipe .WebM
                        </button>
                        <button
                          type="button"
                          disabled={mediaExportBusy}
                          onClick={() => void runMediaConversionOrTrim('trim-gif')}
                          className="h-7 px-2.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/60 font-medium"
                          title="Gerar GIF animado (.gif) do trecho selecionado (até 15s) direto na pasta"
                        >
                          Criar GIF (.gif)
                        </button>
                        <button
                          type="button"
                          disabled={mediaExportBusy}
                          onClick={() => void runMediaConversionOrTrim('trim-mute')}
                          className="h-7 px-2.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-800 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 font-medium"
                          title="Remover faixa de áudio e salvar vídeo mudo (.mp4) na pasta"
                        >
                          Vídeo sem áudio (Mudo)
                        </button>
                      </div>
                    </div>
                  )}

                  {mediaExportBusy && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                        <span>{mediaExportLabel}</span>
                        <div className="flex items-center gap-2">
                          <span className="font-mono">{mediaExportPct}%</span>
                          <button
                            type="button"
                            onClick={() => mediaExportAbortRef.current?.abort()}
                            className="text-red-600 hover:underline"
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-emerald-600 transition-[width] duration-150"
                          style={{ width: `${Math.max(4, mediaExportPct)}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {mediaExportDoneMsg && !mediaExportBusy && (
                    <div className="flex items-center justify-between text-[11px] text-emerald-700 dark:text-emerald-400">
                      <span>{mediaExportDoneMsg}</span>
                      <button
                        type="button"
                        onClick={() => setMediaExportDoneMsg(null)}
                        className="text-slate-400 hover:text-slate-700"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              )}
              </div>

              {/* Side Panel: Próximos vídeos na pasta */}
              {videoQueue.length > 1 && showVideoQueuePanel && !isFullscreen && (
                <aside
                  aria-label="Próximos vídeos na pasta"
                  className="w-full lg:w-80 xl:w-[22rem] shrink-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden flex flex-col max-h-[380px] lg:max-h-[calc(70vh+58px)]"
                >
                  <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-900/90 shrink-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <ListVideo className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                      <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                        Próximos vídeos
                      </h3>
                      <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-[10px] font-mono tabular-nums text-slate-700 dark:text-slate-300 shrink-0">
                        {currentVideoIndex >= 0 ? currentVideoIndex + 1 : 1}/
                        {videoQueue.length}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {onToggleAutoPlayNextVideo && (
                        <button
                          type="button"
                          onClick={onToggleAutoPlayNextVideo}
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold transition-colors ${
                            autoPlayNextVideo
                              ? 'bg-blue-600 text-white'
                              : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-700'
                          }`}
                          title={
                            autoPlayNextVideo
                              ? 'Reprodução automática ativada'
                              : 'Reprodução automática desativada'
                          }
                          aria-pressed={autoPlayNextVideo}
                        >
                          Auto {autoPlayNextVideo ? 'ON' : 'OFF'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={toggleVideoQueuePanel}
                        className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        title="Ocultar fila de vídeos"
                        aria-label="Ocultar fila de vídeos"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {videoQueue.length > 6 && (
                    <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 shrink-0">
                      <div className="relative flex items-center">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
                        <input
                          type="text"
                          value={queueSearchQuery}
                          onChange={(e) => setQueueSearchQuery(e.target.value)}
                          placeholder="Filtrar vídeos na pasta..."
                          className="w-full h-7 pl-8 pr-7 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                        />
                        {queueSearchQuery && (
                          <button
                            type="button"
                            onClick={() => setQueueSearchQuery('')}
                            className="absolute right-1.5 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                            aria-label="Limpar filtro"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
                    {/* Vídeo atual */}
                    <div className="p-2.5 bg-blue-50/75 dark:bg-blue-950/35 border-l-2 border-l-blue-600">
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="text-[10px] font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-400">
                          Reproduzindo agora
                        </span>
                        <span className="text-[10px] font-mono tabular-nums text-blue-700/80 dark:text-blue-300/80">
                          {formatMediaTime(currentTime)}
                          {duration > 0 ? ` / ${formatMediaTime(duration)}` : ''}
                        </span>
                      </div>
                      <div className="flex items-start gap-2.5">
                        <VideoQueueThumbnail
                          item={entry}
                          workspaceKey={workspaceKey}
                          isCurrent
                          progressPct={progressPct}
                        />
                        <div className="min-w-0 flex-1">
                          <p
                            className="text-xs font-semibold text-slate-900 dark:text-slate-100 line-clamp-2 leading-snug"
                            title={entry.name}
                          >
                            {entry.name}
                          </p>
                          <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                            <span className="px-1 py-px rounded bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 font-mono font-medium uppercase">
                              {entry.extension}
                            </span>
                            <span>{formatBytes(entry.size)}</span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Próximos vídeos na pasta */}
                    {upcomingVideos.length > 0 ? (
                      <div>
                        <div className="px-3 py-1.5 bg-slate-50/80 dark:bg-slate-800/40 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          A seguir na pasta ({upcomingVideos.length})
                        </div>
                        <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
                          {upcomingVideos.map(({ item, folderIndex }, idx) => {
                            const savedResume = mediaResumeMap[item.path];
                            const savedPct =
                              savedResume && savedResume.duration > 0
                                ? (savedResume.position / savedResume.duration) * 100
                                : 0;
                            const isImmediateNext =
                              nextVideoEntry?.path === item.path && idx === 0;
                            return (
                              <button
                                key={item.path}
                                type="button"
                                onClick={() =>
                                  onNavigateMediaEntry?.(item, { autoPlay: true })
                                }
                                className="group w-full text-left p-2.5 flex items-start gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors"
                                title={`Reproduzir ${item.name}`}
                              >
                                <VideoQueueThumbnail
                                  item={item}
                                  workspaceKey={workspaceKey}
                                  progressPct={savedPct}
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 mb-0.5">
                                    <span className="text-[10px] font-mono tabular-nums text-slate-400">
                                      #{folderIndex + 1}
                                    </span>
                                    {isImmediateNext && (
                                      <span className="px-1.5 py-px rounded bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 text-[9px] font-semibold uppercase">
                                        Próximo
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-xs font-medium text-slate-800 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 line-clamp-2 leading-snug transition-colors">
                                    {item.name}
                                  </p>
                                  <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                                    <span className="font-mono uppercase">
                                      {item.extension}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    <span>{formatBytes(item.size)}</span>
                                    {savedResume && savedResume.duration > 0 && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="font-mono text-blue-600 dark:text-blue-400">
                                          {formatMediaTime(savedResume.position)}
                                        </span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      !queueSearchQuery.trim() && (
                        <div className="px-3.5 py-2.5 text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-800/30">
                          Último vídeo da pasta. Ao terminar, reinicia do primeiro vídeo se o modo Auto estiver ativo.
                        </div>
                      )
                    )}

                    {/* Vídeos anteriores na pasta */}
                    {previousVideos.length > 0 && (
                      <div>
                        <div className="px-3 py-1.5 bg-slate-50/80 dark:bg-slate-800/40 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          Anteriores na pasta ({previousVideos.length})
                        </div>
                        <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
                          {previousVideos.map(({ item, folderIndex }) => {
                            const savedResume = mediaResumeMap[item.path];
                            const savedPct =
                              savedResume && savedResume.duration > 0
                                ? (savedResume.position / savedResume.duration) * 100
                                : 0;
                            return (
                              <button
                                key={item.path}
                                type="button"
                                onClick={() =>
                                  onNavigateMediaEntry?.(item, { autoPlay: true })
                                }
                                className="group w-full text-left p-2.5 flex items-start gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors"
                                title={`Reproduzir ${item.name}`}
                              >
                                <VideoQueueThumbnail
                                  item={item}
                                  workspaceKey={workspaceKey}
                                  progressPct={savedPct}
                                />
                                <div className="min-w-0 flex-1">
                                  <span className="text-[10px] font-mono tabular-nums text-slate-400">
                                    #{folderIndex + 1}
                                  </span>
                                  <p className="text-xs font-medium text-slate-700 dark:text-slate-200 group-hover:text-blue-600 dark:group-hover:text-blue-400 line-clamp-2 leading-snug transition-colors">
                                    {item.name}
                                  </p>
                                  <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                                    <span className="font-mono uppercase">
                                      {item.extension}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    <span>{formatBytes(item.size)}</span>
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {queueSearchQuery.trim() &&
                      upcomingVideos.length === 0 &&
                      previousVideos.length === 0 && (
                        <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                          Nenhum vídeo encontrado para “{queueSearchQuery}”.
                        </div>
                      )}
                  </div>
                </aside>
              )}
            </div>
          ) : isAudio ? (
            musicState && musicControls ? (
              <div className="w-full max-w-2xl space-y-4">
                {/* Persistent Music Studio Card */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 shadow-sm space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      {musicState.activeTrackMeta?.coverDataUrl ? (
                        <img
                          src={musicState.activeTrackMeta.coverDataUrl}
                          alt=""
                          className="w-14 h-14 rounded-2xl object-cover border border-slate-200 dark:border-slate-700 shadow-sm shrink-0"
                        />
                      ) : (
                        <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0">
                          <Disc3
                            className={`w-7 h-7 ${musicState.isPlaying ? 'animate-spin' : ''}`}
                            style={musicState.isPlaying ? { animationDuration: '5s' } : undefined}
                          />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {musicState.activeTrackMeta?.title ||
                            musicState.activeTrack?.name ||
                            entry.name}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums truncate">
                          {musicState.activeTrackMeta?.artist
                            ? `${musicState.activeTrackMeta.artist}${
                                musicState.activeTrackMeta.album
                                  ? ` · ${musicState.activeTrackMeta.album}`
                                  : ''
                              } · `
                            : ''}
                          {(musicState.activeTrack ?? entry).parentPath || 'Pasta raiz'} ·{' '}
                          {formatBytes((musicState.activeTrack ?? entry).size)}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          musicControls.setSurfaceMode('pip');
                          onMinimizeMusicEditor?.();
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
                        title="Abrir como janela flutuante Picture-in-Picture"
                      >
                        <PictureInPicture2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        <span>Picture-in-Picture</span>
                      </button>
                      {canMutate && onRequestDeleteEntry && (
                        <button
                          type="button"
                          onClick={() =>
                            onRequestDeleteEntry(musicState.activeTrack ?? entry)
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-white dark:bg-slate-800 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors whitespace-nowrap shrink-0"
                          title="Excluir esta música do HD"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Excluir</span>
                        </button>
                      )}
                      {onMinimizeMusicEditor && (
                        <button
                          type="button"
                          onClick={() => {
                            musicControls.setSurfaceMode('dock');
                            onMinimizeMusicEditor();
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                          title="Continuar tocando na barra inferior enquanto navega ou troca de aba"
                        >
                          <Minimize2 className="w-3.5 h-3.5" />
                          <span>Segundo plano</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Interactive Progress Bar */}
                  <div className="space-y-1.5">
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0.1, musicState.duration)}
                      step={0.25}
                      value={Math.min(musicState.currentTime, musicState.duration || 0)}
                      onChange={(e) => musicControls.seekTo(Number(e.target.value))}
                      aria-label="Progresso da faixa"
                      className="w-full h-2 rounded-full accent-blue-600 cursor-pointer"
                    />
                    <div className="flex items-center justify-between text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      <span>{formatPlayerTime(musicState.currentTime)}</span>
                      <span>{formatPlayerTime(musicState.duration)}</span>
                    </div>
                  </div>

                  {/* Primary Transport Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={musicControls.toggleShuffle}
                        className={`p-2 rounded-lg transition-colors ${
                          musicState.shuffle
                            ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                            : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                        title="Ordem aleatória"
                      >
                        <Shuffle className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={musicControls.toggleLoopTrack}
                        className={`p-2 rounded-lg transition-colors ${
                          musicState.loopTrack
                            ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                            : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                        title="Repetir faixa atual"
                      >
                        <Repeat className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={musicControls.toggleAutoPlayNext}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                          musicState.autoPlayNext
                            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                        title="Continuar reproduzindo fila automaticamente"
                      >
                        <ListMusic className="w-3.5 h-3.5" />
                        <span>Auto</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={musicControls.playPrev}
                        className="p-2.5 rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        title="Música anterior"
                        aria-label="Música anterior"
                      >
                        <SkipBack className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        onClick={musicControls.togglePlay}
                        className="w-12 h-12 rounded-full bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-center shadow-md transition-colors"
                        title={musicState.isPlaying ? 'Pausar' : 'Reproduzir'}
                        aria-label={musicState.isPlaying ? 'Pausar' : 'Reproduzir'}
                      >
                        {musicState.isPlaying ? (
                          <Pause className="w-5 h-5 fill-current" />
                        ) : (
                          <Play className="w-5 h-5 fill-current ml-0.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={musicControls.playNext}
                        className="p-2.5 rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        title="Próxima música"
                        aria-label="Próxima música"
                      >
                        <SkipForward className="w-5 h-5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={musicControls.toggleMute}
                        className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        title={musicState.muted ? 'Ativar som' : 'Silenciar'}
                      >
                        {musicState.muted || musicState.volume === 0 ? (
                          <VolumeX className="w-4 h-4 text-red-500" />
                        ) : (
                          <Volume2 className="w-4 h-4" />
                        )}
                      </button>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={musicState.muted ? 0 : musicState.volume}
                        onChange={(e) => musicControls.setVolume(Number(e.target.value))}
                        aria-label="Volume"
                        className="w-20 accent-blue-600 cursor-pointer"
                      />
                      <select
                        value={musicState.playbackRate}
                        onChange={(e) => musicControls.setPlaybackRate(Number(e.target.value))}
                        aria-label="Velocidade"
                        className="h-7 px-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono text-slate-700 dark:text-slate-200"
                      >
                        {[0.75, 1, 1.25, 1.5, 2].map((r) => (
                          <option key={r} value={r}>
                            {r}x
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Live Frequency Spectrum Visualizer Canvas */}
                  <div className="pt-1">
                    <canvas
                      ref={spectrumCanvasRef}
                      width={520}
                      height={48}
                      className="w-full h-12 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800"
                      aria-label="Espectro de frequências em tempo real"
                    />
                  </div>

                  {/* Auto-Resume Banner + Secondary Tool Bar (Equalizer, Sleep Timer, Playlists) */}
                  {musicState.resumedFromSec !== null && (
                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-900 text-xs text-blue-800 dark:text-blue-200">
                      <span className="tabular-nums">
                        Retomado de {formatPlayerTime(musicState.resumedFromSec)}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            musicControls.seekTo(0);
                            musicControls.dismissResumedHint();
                          }}
                          className="font-semibold hover:underline"
                        >
                          Do início
                        </button>
                        <button
                          type="button"
                          onClick={musicControls.dismissResumedHint}
                          className="text-blue-600 dark:text-blue-300"
                          aria-label="Fechar aviso"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setShowPlaylistsPanel(false);
                          setShowEqPanel((s) => !s);
                        }}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                          showEqPanel || musicState.eq.enabled
                            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Sliders className="w-3.5 h-3.5" />
                        <span>Equalizador</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowEqPanel(false);
                          setShowPlaylistsPanel((s) => !s);
                        }}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                          showPlaylistsPanel
                            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        <span>Playlists ({musicState.playlists.length})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowEqPanel(false);
                          setShowPlaylistsPanel(false);
                          setShowMediaTrimPanel(false);
                          setShowTagEditorPanel(false);
                          setShowLyricsPanel((s) => !s);
                        }}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                          showLyricsPanel || lrcLines.length > 0
                            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Mic className="w-3.5 h-3.5" />
                        <span>Letras (.lrc)</span>
                      </button>

                      {isActiveAudioMp3 && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowEqPanel(false);
                            setShowPlaylistsPanel(false);
                            setShowMediaTrimPanel(false);
                            setShowLyricsPanel(false);
                            setShowTagEditorPanel((s) => !s);
                          }}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                            showTagEditorPanel
                              ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          <Tag className="w-3.5 h-3.5" />
                          <span>Capa &amp; Tags (.mp3)</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setShowEqPanel(false);
                          setShowPlaylistsPanel(false);
                          setShowLyricsPanel(false);
                          setShowTagEditorPanel(false);
                          if (trimEndSec <= 0 && musicState.duration > 0) {
                            setTrimEndSec(Math.round(musicState.duration * 10) / 10);
                          }
                          setShowMediaTrimPanel((s) => !s);
                        }}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                          showMediaTrimPanel
                            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Scissors className="w-3.5 h-3.5" />
                        <span>Recortar / MP3</span>
                      </button>
                    </div>

                    {/* Sleep Timer Selector */}
                    <div className="inline-flex items-center gap-1.5 text-xs">
                      <Clock
                        className={`w-3.5 h-3.5 ${
                          musicState.sleepRemainingSec !== null
                            ? 'text-blue-600 dark:text-blue-400'
                            : 'text-slate-400'
                        }`}
                      />
                      <select
                        value=""
                        onChange={(e) => {
                          const v = e.target.value;
                          if (v === 'off') {
                            musicControls.setSleepTimerMinutes(null);
                          } else if (v) {
                            musicControls.setSleepTimerMinutes(Number(v));
                          }
                        }}
                        aria-label="Sleep timer"
                        className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 tabular-nums"
                      >
                        <option value="">
                          {musicState.sleepRemainingSec !== null
                            ? `Timer: ${formatPlayerTime(musicState.sleepRemainingSec)}`
                            : 'Timer: Desligado'}
                        </option>
                        {musicState.sleepRemainingSec !== null && (
                          <option value="off">Desativar timer</option>
                        )}
                        <option value="5">Pausar em 5 min</option>
                        <option value="15">Pausar em 15 min</option>
                        <option value="30">Pausar em 30 min</option>
                        <option value="45">Pausar em 45 min</option>
                        <option value="60">Pausar em 60 min</option>
                      </select>
                    </div>
                  </div>

                  {/* Collapsible Audio Trim & MP3/WAV Export Drawer */}
                  {(showMediaTrimPanel || mediaExportBusy || mediaExportDoneMsg) && (
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                      {showMediaTrimPanel && (
                        <div className="flex flex-wrap items-end justify-between gap-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <label className="flex flex-col gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                              <span>Início (s)</span>
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  min={0}
                                  max={Math.max(0, musicState.duration)}
                                  step={0.1}
                                  value={trimStartSec}
                                  onChange={(e) =>
                                    setTrimStartSec(Math.max(0, Number(e.target.value) || 0))
                                  }
                                  className="w-16 h-7 px-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setTrimStartSec(
                                      Math.round(musicState.currentTime * 10) / 10
                                    )
                                  }
                                  className="h-7 px-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px]"
                                >
                                  Atual
                                </button>
                              </div>
                            </label>
                            <label className="flex flex-col gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                              <span>Fim (s)</span>
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  min={0}
                                  max={Math.max(0, musicState.duration)}
                                  step={0.1}
                                  value={
                                    trimEndSec ||
                                    Math.round(musicState.duration * 10) / 10
                                  }
                                  onChange={(e) =>
                                    setTrimEndSec(Math.max(0, Number(e.target.value) || 0))
                                  }
                                  className="w-16 h-7 px-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setTrimEndSec(
                                      Math.round(musicState.currentTime * 10) / 10
                                    )
                                  }
                                  className="h-7 px-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px]"
                                >
                                  Atual
                                </button>
                              </div>
                            </label>
                            <label className="flex flex-col gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                              <span>Qualidade</span>
                              <select
                                value={trimBitrate}
                                onChange={(e) =>
                                  setTrimBitrate(Number(e.target.value) as 128 | 192 | 320)
                                }
                                className="h-7 px-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                              >
                                <option value={128}>128k</option>
                                <option value={192}>192k</option>
                                <option value={320}>320k</option>
                              </select>
                            </label>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={mediaExportBusy}
                              onClick={() => void runMediaConversionOrTrim('trim-mp3')}
                              className="h-7 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white font-medium"
                            >
                              Salvar trecho .MP3
                            </button>
                            <button
                              type="button"
                              disabled={mediaExportBusy}
                              onClick={() => void runMediaConversionOrTrim('trim-wav')}
                              className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 font-medium"
                            >
                              Trecho .WAV
                            </button>
                          </div>
                        </div>
                      )}

                      {mediaExportBusy && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                            <span>{mediaExportLabel}</span>
                            <span className="font-mono">{mediaExportPct}%</span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full bg-blue-600 transition-[width] duration-150"
                              style={{ width: `${Math.max(4, mediaExportPct)}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {mediaExportDoneMsg && !mediaExportBusy && (
                        <div className="flex items-center justify-between text-[11px] text-emerald-700 dark:text-emerald-400">
                          <span>{mediaExportDoneMsg}</span>
                          <button
                            type="button"
                            onClick={() => setMediaExportDoneMsg(null)}
                            className="text-slate-400 hover:text-slate-700"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Collapsible 5-Band Equalizer Panel */}
                  {showEqPanel && (
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={musicState.eq.enabled}
                            onChange={(e) => musicControls.setEqEnabled(e.target.checked)}
                            className="w-3.5 h-3.5 rounded accent-blue-600"
                          />
                          <span>Ativar Equalizador (5 bandas)</span>
                        </label>
                        <div className="flex flex-wrap items-center gap-1">
                          {(Object.keys(EQ_PRESETS) as (keyof typeof EQ_PRESETS)[]).map(
                            (presetKey) => (
                              <button
                                key={presetKey}
                                type="button"
                                onClick={() => musicControls.setEqPreset(presetKey)}
                                className={`px-2 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                                  musicState.eq.preset === presetKey
                                    ? 'border-blue-500 bg-blue-600 text-white'
                                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                                }`}
                              >
                                {EQ_PRESETS[presetKey].label}
                              </button>
                            )
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-5 gap-2">
                        {EQ_BANDS.map((band, idx) => {
                          const gain = musicState.eq.bands[idx] ?? 0;
                          return (
                            <label
                              key={band.freq}
                              className="flex flex-col items-center gap-1.5 text-[11px]"
                            >
                              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                {gain > 0 ? `+${gain}` : gain}dB
                              </span>
                              <input
                                type="range"
                                min={-12}
                                max={12}
                                step={1}
                                value={gain}
                                disabled={!musicState.eq.enabled}
                                onChange={(e) =>
                                  musicControls.setEqBandGain(idx, Number(e.target.value))
                                }
                                className="w-full accent-blue-600 disabled:opacity-45 cursor-pointer"
                                aria-label={`Banda ${band.label}`}
                              />
                              <span className="font-mono text-[10px] font-medium text-slate-700 dark:text-slate-300">
                                {band.label}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Collapsible Saved Playlists Drawer */}
                  {showPlaylistsPanel && (
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-3">
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const trimmed = newPlaylistName.trim();
                          if (!trimmed) return;
                          void musicControls.saveCurrentQueueAsPlaylist(trimmed);
                          setNewPlaylistName('');
                        }}
                        className="flex items-center gap-2"
                      >
                        <input
                          type="text"
                          value={newPlaylistName}
                          onChange={(e) => setNewPlaylistName(e.target.value)}
                          placeholder="Nome da playlist para salvar a fila atual..."
                          maxLength={48}
                          className="flex-1 h-8 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                        <button
                          type="submit"
                          disabled={!newPlaylistName.trim() || musicState.queue.length === 0}
                          className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap shrink-0"
                        >
                          Salvar fila
                        </button>
                      </form>

                      {musicState.playlists.length === 0 ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-2">
                          Nenhuma playlist salva neste espaço de trabalho.
                        </p>
                      ) : (
                        <div className="space-y-1.5 max-h-40 overflow-y-auto">
                          {musicState.playlists.map((pl) => (
                            <div
                              key={pl.id}
                              className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                            >
                              <button
                                type="button"
                                onClick={() => void musicControls.loadPlaylist(pl)}
                                className="flex-1 min-w-0 text-left flex items-center gap-2 hover:text-blue-600 dark:hover:text-blue-400"
                              >
                                <Play className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                                <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                                  {pl.name}
                                </span>
                                <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                                  ({pl.trackPaths.length})
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void musicControls.deletePlaylist(pl.id)}
                                className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                                title="Excluir playlist"
                                aria-label={`Excluir playlist ${pl.name}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Synchronized .lrc Lyrics Panel */}
                  {showLyricsPanel && (
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
                      <input
                        ref={lrcFileInputRef}
                        type="file"
                        accept=".lrc,.txt"
                        className="hidden"
                        onChange={(e) => void handleUploadLrcFile(e)}
                      />

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Mic className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                          <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                            {lrcSourceName
                              ? `Letra sincronizada (${lrcSourceName})`
                              : 'Letras sincronizadas (.lrc)'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => lrcFileInputRef.current?.click()}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 font-medium"
                          >
                            <Upload className="w-3 h-3" />
                            <span>Importar .lrc</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (!lrcEditMode && !lrcDraftText && lrcLines.length > 0) {
                                setLrcDraftText(serializeLrcText(lrcLines));
                              }
                              setLrcEditMode((m) => !m);
                            }}
                            className={`px-2.5 py-1 rounded-md border font-medium ${
                              lrcEditMode
                                ? 'border-blue-500 bg-blue-600 text-white'
                                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                            }`}
                          >
                            {lrcEditMode ? 'Visualizar karaokê' : 'Editar / Sincronizar'}
                          </button>
                        </div>
                      </div>

                      {lrcEditMode ? (
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={handleStampCurrentLrcTime}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white font-medium tabular-nums"
                            >
                              <Clock className="w-3.5 h-3.5" />
                              <span>
                                + Marcar tempo atual ({formatLrcTimestamp(activeAudioTime)})
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={lrcSaving || !lrcDraftText.trim()}
                              onClick={() => void handleSaveLrcFile()}
                              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium"
                            >
                              {lrcSaving ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Save className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {lrcSaving ? 'Salvando...' : 'Salvar .lrc na pasta'}
                              </span>
                            </button>
                          </div>
                          <textarea
                            ref={lrcDraftTextareaRef}
                            rows={6}
                            value={lrcDraftText}
                            onChange={(e) => {
                              setLrcDraftText(e.target.value);
                              setLrcLines(parseLrcText(e.target.value).lines);
                            }}
                            placeholder="[00:12.40] Primeira linha da letra..."
                            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-mono text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                        </div>
                      ) : lrcLines.length === 0 ? (
                        <div className="py-4 text-center text-slate-500 dark:text-slate-400 space-y-2">
                          <p>
                            Nenhuma letra .lrc encontrada com o mesmo nome desta música.
                          </p>
                          <button
                            type="button"
                            onClick={() => setLrcEditMode(true)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Criar ou colar letra .lrc</span>
                          </button>
                        </div>
                      ) : (
                        <div className="max-h-52 overflow-y-auto space-y-1 pr-1">
                          {lrcLines.map((line, idx) => {
                            const isActive = idx === activeLrcIndex;
                            return (
                              <button
                                key={`${line.timeSec}-${idx}`}
                                ref={isActive ? lrcActiveLineRef : undefined}
                                type="button"
                                onClick={() => musicControls.seekTo(line.timeSec)}
                                className={`w-full flex items-baseline gap-2.5 px-2.5 py-1.5 rounded-lg text-left transition-colors ${
                                  isActive
                                    ? 'bg-blue-600 text-white font-semibold shadow-xs'
                                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                                }`}
                              >
                                <span
                                  className={`text-[10px] font-mono tabular-nums shrink-0 ${
                                    isActive
                                      ? 'text-blue-100'
                                      : 'text-slate-400 dark:text-slate-500'
                                  }`}
                                >
                                  {formatLrcTimestamp(line.timeSec)}
                                </span>
                                <span className="leading-snug">
                                  {line.text || '♪'}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {lrcStatusMsg && (
                        <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                          {lrcStatusMsg}
                        </p>
                      )}
                    </div>
                  )}

                  {/* MP3 ID3v2 Cover Art & Tags Editor */}
                  {showTagEditorPanel && isActiveAudioMp3 && (
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                      <input
                        ref={coverImageInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => void handlePickCoverImage(e)}
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5">
                          <Tag className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                          <span>Capa do Álbum e Metadados ID3 (.mp3)</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowTagEditorPanel(false)}
                          className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                          aria-label="Fechar editor de tags MP3"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex flex-col sm:flex-row gap-3.5">
                        <div className="flex flex-col items-center gap-2 shrink-0">
                          {tagCoverPreviewUrl ? (
                            <img
                              src={tagCoverPreviewUrl}
                              alt="Capa do MP3"
                              className="w-24 h-24 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shadow-xs"
                            />
                          ) : (
                            <div className="w-24 h-24 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 flex flex-col items-center justify-center text-slate-400 gap-1">
                              <Disc3 className="w-6 h-6" />
                              <span className="text-[10px]">Sem capa</span>
                            </div>
                          )}
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => coverImageInputRef.current?.click()}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                            >
                              <ImagePlus className="w-3 h-3" />
                              <span>Alterar</span>
                            </button>
                            {tagCoverPreviewUrl && (
                              <button
                                type="button"
                                onClick={() => {
                                  setTagCoverPreviewUrl(null);
                                  setTagCoverDraft('remove');
                                }}
                                className="p-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                                title="Remover capa do MP3"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <label className="space-y-1">
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              Título da faixa
                            </span>
                            <input
                              type="text"
                              value={tagTitle}
                              onChange={(e) => setTagTitle(e.target.value)}
                              placeholder="Título"
                              className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              Artista
                            </span>
                            <input
                              type="text"
                              value={tagArtist}
                              onChange={(e) => setTagArtist(e.target.value)}
                              placeholder="Artista"
                              className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              Álbum
                            </span>
                            <input
                              type="text"
                              value={tagAlbum}
                              onChange={(e) => setTagAlbum(e.target.value)}
                              placeholder="Álbum"
                              className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                            />
                          </label>
                          <div className="grid grid-cols-2 gap-2">
                            <label className="space-y-1">
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                Ano
                              </span>
                              <input
                                type="text"
                                value={tagYear}
                                onChange={(e) => setTagYear(e.target.value)}
                                placeholder="2025"
                                className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                Faixa Nº
                              </span>
                              <input
                                type="text"
                                value={tagTrackNum}
                                onChange={(e) => setTagTrackNum(e.target.value)}
                                placeholder="1"
                                className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
                              />
                            </label>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        {tagStatusMsg ? (
                          <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                            {tagStatusMsg}
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-400">
                            As tags e a imagem são gravadas diretamente no arquivo .mp3 no disco.
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={tagSaving}
                          onClick={() => void handleSaveMp3Tags()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium"
                        >
                          {tagSaving ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Save className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {tagSaving
                              ? 'Gravando...'
                              : canMutate && activeAudioEntry.handle?.kind === 'file'
                                ? 'Gravar capa e tags no MP3'
                                : 'Baixar MP3 atualizado'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Queue Track List */}
                {musicState.queue.length > 0 && (
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Fila de reprodução ({musicState.queue.length})
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {musicState.queue.length > 1
                          ? 'Arraste para reordenar · Continua tocando ao fechar ou trocar de aba'
                          : 'Continua tocando ao fechar ou trocar de aba'}
                      </span>
                    </div>
                    <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                      {musicState.queue.map((trackItem, qIdx) => {
                        const isActive = musicState.activeTrack?.path === trackItem.path;
                        const isDragging = draggedQueueIdx === qIdx;
                        const indicatorBefore =
                          queueDropTarget?.index === qIdx &&
                          queueDropTarget.position === 'before';
                        const indicatorAfter =
                          queueDropTarget?.index === qIdx &&
                          queueDropTarget.position === 'after';

                        return (
                          <div
                            key={trackItem.path}
                            role="button"
                            tabIndex={0}
                            draggable={musicState.queue.length > 1}
                            onDragStart={(e) => {
                              setDraggedQueueIdx(qIdx);
                              e.dataTransfer.effectAllowed = 'move';
                              e.dataTransfer.setData('text/plain', String(qIdx));
                            }}
                            onDragOver={(e) => {
                              if (draggedQueueIdx === null || draggedQueueIdx === qIdx) {
                                return;
                              }
                              e.preventDefault();
                              e.dataTransfer.dropEffect = 'move';
                              const rect = e.currentTarget.getBoundingClientRect();
                              const position =
                                e.clientY - rect.top < rect.height / 2
                                  ? 'before'
                                  : 'after';
                              setQueueDropTarget((prev) =>
                                prev?.index === qIdx && prev.position === position
                                  ? prev
                                  : { index: qIdx, position }
                              );
                            }}
                            onDragLeave={(e) => {
                              if (
                                !e.currentTarget.contains(
                                  e.relatedTarget as Node | null
                                )
                              ) {
                                setQueueDropTarget((prev) =>
                                  prev?.index === qIdx ? null : prev
                                );
                              }
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              const rawFrom =
                                draggedQueueIdx ??
                                Number(e.dataTransfer.getData('text/plain'));
                              const pos = queueDropTarget?.position ?? 'before';
                              setDraggedQueueIdx(null);
                              setQueueDropTarget(null);
                              if (!Number.isInteger(rawFrom) || rawFrom === qIdx) {
                                return;
                              }
                              const rawTarget = pos === 'after' ? qIdx + 1 : qIdx;
                              const finalTarget =
                                rawFrom < rawTarget ? rawTarget - 1 : rawTarget;
                              musicControls.reorderQueue(rawFrom, finalTarget);
                            }}
                            onDragEnd={() => {
                              setDraggedQueueIdx(null);
                              setQueueDropTarget(null);
                            }}
                            onClick={() =>
                              musicControls.playTrack(trackItem, musicState.queue, {
                                autoPlay: true,
                              })
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                musicControls.playTrack(trackItem, musicState.queue, {
                                  autoPlay: true,
                                });
                              }
                            }}
                            className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left cursor-pointer transition-colors ${
                              isDragging
                                ? 'opacity-45 bg-slate-100 dark:bg-slate-800'
                                : ''
                            } ${
                              indicatorBefore ? 'border-t-2 border-t-blue-500' : ''
                            } ${
                              indicatorAfter ? 'border-b-2 border-b-blue-500' : ''
                            } ${
                              isActive
                                ? 'bg-blue-50/80 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              {musicState.queue.length > 1 && (
                                <span
                                  className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-grab active:cursor-grabbing shrink-0"
                                  title="Arraste para alterar a ordem"
                                >
                                  <GripVertical className="w-3.5 h-3.5" />
                                </span>
                              )}
                              <span className="w-5 text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                                {qIdx + 1}
                              </span>
                              <Music2
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  isActive
                                    ? 'text-blue-600 dark:text-blue-400'
                                    : 'text-slate-400'
                                }`}
                              />
                              <span className="text-xs font-medium truncate">
                                {trackItem.name}
                              </span>
                            </div>
                            <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                              {isActive && musicState.isPlaying
                                ? 'Tocando'
                                : formatBytes(trackItem.size)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {entry.name}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                    {entry.mimeType || 'Áudio'} · {formatBytes(entry.size)} ·{' '}
                    {formatDate(entry.lastModified)}
                  </p>
                </div>
                <audio
                  ref={audioRef}
                  src={sourceUrl ?? undefined}
                  controls
                  className="w-full"
                />
                <div className="flex items-center justify-end gap-2 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">
                    Velocidade:
                  </span>
                  {[0.75, 1, 1.25, 1.5, 2].map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setPlaybackRate(r)}
                      className={`px-2 py-1 rounded font-mono text-[11px] border ${
                        playbackRate === r
                          ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {r}x
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setLoopMedia((l) => !l)}
                    className={`p-1.5 rounded border ${
                      loopMedia
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500'
                    }`}
                    title="Repetir áudio"
                  >
                    <Repeat className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )
          ) : null}
        </div>
      </div>
    );
  }
);
