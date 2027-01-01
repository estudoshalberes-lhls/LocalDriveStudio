import { isDesktopApp, nativePathOfHandle, openFromMediaRoot } from '../../services/desktopBridge';
import { fetchNativeSubtitle, fetchNativeVideoLog, requestDirectVideoStream } from '../../services/nativeVideo';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  AudioLines,
  Bookmark,
  BookmarkPlus,
  Camera,
  Captions,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Clock,
  Columns2,
  Copy,
  CornerLeftUp,
  Cpu,
  Crop,
  Disc3,
  Expand,
  RectangleHorizontal,
  ExternalLink,
  Eye,
  FastForward,
  Film,
  FlipHorizontal2,
  FlipVertical2,
  FolderInput,
  FolderOpen,
  GripVertical,
  Heart,
  ImageDown,
  ImagePlus,
  Info,
  ListMusic,
  ListVideo,
  Loader2,
  Lock,
  Library,
  Maximize2,
  MoreHorizontal,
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
  fetchUniversalVideoStatus,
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
  isOpusExtension,
  isVideoExtension,
} from '../../utils/fileHelpers';
import { canPlayAudio, findUnplayableAudio, playableVideoCodecs } from '../../utils/audioSniff';
import { decideVideoRoute } from '../../utils/videoRoute';
import { resolveRenderableImageBlob } from '../../utils/heicHelper';
import { prepareOpusPlaybackBlob } from '../../services/opusAudio';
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
  SpotifyEqBars,
  SpotifySlider,
  formatPlayerTime,
} from '../PersistentMediaPlayer';
import { SpotifyEqualizerPanel } from '../SpotifyEqualizerPanel';
import {
  loadCachedThumbnail,
  saveCachedThumbnail,
} from '../../services/storage';
import type { LocalEntry } from '../../types/files';
import type { EditorHandle, MediaViewerProps } from './types';
import {
  areFiltersDefault,
  buildCssFilterString,
  CROP_RATIOS,
  DEFAULT_FILTERS,
  EDITABLE_IMAGE_EXTENSIONS,
  FILTER_PRESETS,
  formatMediaTime,
  parseJpegExif,
  VIDEO_SPEEDS,
  type BackdropMode,
  type CropBox,
  type ExifMetadata,
  type ImageFilters,
  type PlayerResizeEdge,
} from './mediaViewerHelpers';
import { VideoQueuePanel } from './VideoQueuePanel';
import { useQueueTouchGestures } from '../../hooks/useQueueTouchGestures';
import { useScreenWakeLock } from '../../hooks/useScreenWakeLock';
import { useVideoTouchGestures } from '../../hooks/useVideoTouchGestures';
import { loadSeriesPrefs, saveSeriesPrefs, setVideoWatched } from '../../services/videoWatched';
import { formatEpisodeCode, parseEpisodeInfo, seriesKey } from '../../utils/videoLibrary';
import { decodeSubtitleBytes, languageLabel, matchSubtitlesForVideo } from '../../utils/subtitles';
import { SubtitleSearchDialog } from './SubtitleSearchDialog';
import {
  describeUnsupportedCodec,
  extractSubtitleStream,
  probeMediaStreams,
  parseFfmpegProbeLog,
  type MediaProbeResult,
} from '../../services/videoPlayerEngine';
import { findCueTrackIndex, parseCue, type CueTrack } from '../../utils/playlistFormats';
import { MediaTrimPanel, VideoStoryboardStrip } from './MediaTrimPanel';
import { OpusAudioReaderPanel } from './OpusAudioReaderPanel';
import {
  AudioSmartFilterChips,
  AudioWaveformScrubber,
  DEFAULT_SUBTITLE_APPEARANCE,
  MusicStudioDspBar,
  useAudioFavoritesAndStats,
  useVideoBookmarks,
  VideoProControlsDrawer,
  type AudioSmartFilterId,
  type SubtitleAppearanceSettings,
} from './MediaPlayerProTools';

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
      onRequestMoveEntry,
      onRequestDeleteEntry,
      onEntryModified,
      rootName = null,
      browseFolderPaths = [],
      allAudioEntries = [],
      allVideoEntries = [],
      onBrowseAudioDirectory,
      cueSiblings = [],
      onOpenMusicLibrary,
      onOpenNowPlaying,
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

    const [playbackRate, setPlaybackRate] = useState<number>(() => {
      try {
        const stored = Number(localStorage.getItem('localdrive_video_playback_rate'));
        if (VIDEO_SPEEDS.includes(stored as (typeof VIDEO_SPEEDS)[number])) {
          return stored;
        }
      } catch {
        // ignore storage errors
      }
      return 1;
    });
    const [loopMedia, setLoopMedia] = useState(false);
    const [isPlaying, setIsPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [bufferedEnd, setBufferedEnd] = useState(0);
    const [volume, setVolume] = useState<number>(() => {
      try {
        const raw = localStorage.getItem('localdrive_video_volume');
        if (raw !== null) {
          const parsed = Number(raw);
          if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
            return parsed;
          }
        }
      } catch {
        // ignore storage errors
      }
      return 1;
    });
    const [muted, setMuted] = useState<boolean>(() => {
      try {
        return localStorage.getItem('localdrive_video_muted') === 'true';
      } catch {
        return false;
      }
    });
    const [showRemaining, setShowRemaining] = useState(false);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [hudVisible, setHudVisible] = useState(true);
    const [hoverTime, setHoverTime] = useState<{ pct: number; time: number } | null>(
      null
    );
    const [hoverPreviewUrl, setHoverPreviewUrl] = useState<string | null>(null);
    const previewVideoRef = useRef<HTMLVideoElement>(null);
    const previewFrameCacheRef = useRef<Map<number, string>>(new Map());
    const previewSeekBusyRef = useRef(false);
    const [thumbRefreshTick, setThumbRefreshTick] = useState(0);
    const capturedActiveThumbRef = useRef<string | null>(null);
    const [isScrubbing, setIsScrubbing] = useState(false);
    const [videoDims, setVideoDims] = useState<{ w: number; h: number } | null>(
      null
    );
    const [videoRotation, setVideoRotation] = useState(0);
    const [videoBrightness, setVideoBrightness] = useState(100);
    const [videoContrast, setVideoContrast] = useState(100);
    const [showVideoTune, setShowVideoTune] = useState(false);
    const [showMoreVideoControls, setShowMoreVideoControls] = useState(false);
    useEffect(() => {
      if (!showMoreVideoControls) return;
      const close = (e: Event) => {
        if (e instanceof KeyboardEvent) {
          if (e.key !== 'Escape') return;
          // Esc closes only this menu, not the whole player.
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        if (e instanceof PointerEvent && (e.target as HTMLElement | null)?.closest('[aria-label="Mais opções do vídeo"]')) return;
        setShowMoreVideoControls(false);
      };
      document.addEventListener('pointerdown', close);
      window.addEventListener('keydown', close, true);
      return () => {
        document.removeEventListener('pointerdown', close);
        window.removeEventListener('keydown', close, true);
      };
    }, [showMoreVideoControls]);
    const [loopA, setLoopA] = useState<number | null>(null);
    const [loopB, setLoopB] = useState<number | null>(null);

    // Interactive edge/corner player resizing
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
    const [subtitleSearchOpen, setSubtitleSearchOpen] = useState(false);
    const [resumedVideoFromSec, setResumedVideoFromSec] = useState<number | null>(
      null
    );
    const lastResumeSavedAtRef = useRef<number>(0);
    const [subtitleAppearance, setSubtitleAppearance] =
      useState<SubtitleAppearanceSettings>(DEFAULT_SUBTITLE_APPEARANCE);
    const [showVideoProDrawer, setShowVideoProDrawer] = useState(false);
    const [videoOsdHud, setVideoOsdHud] = useState<string | null>(null);
    const videoOsdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [temp2xBoost, setTemp2xBoost] = useState(false);
    const holdSpeedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const spaceHoldActiveRef = useRef(false);
    const longPressTriggeredRef = useRef(false);

    const flashVideoOsd = useCallback((msg: string) => {
      setVideoOsdHud(msg);
      if (videoOsdTimerRef.current) clearTimeout(videoOsdTimerRef.current);
      videoOsdTimerRef.current = setTimeout(() => {
        setVideoOsdHud(null);
      }, 900);
    }, []);

    // Series episode info, per-series preferences and the touch-zoom level.
    const episodeInfo = useMemo(() => (isVideoExtension(entry.extension) ? parseEpisodeInfo(entry.path) : null), [entry.path, entry.extension]);
    const episodeSeriesKey = episodeInfo ? seriesKey(episodeInfo.series) : null;
    const [gestureZoom, setGestureZoom] = useState(1);
    const pinchBaseZoomRef = useRef(1);
    const lastVideoPointerTypeRef = useRef<string>('mouse');
    const watchedMarkedRef = useRef<string | null>(null);
    const [cinemaMode, setCinemaMode] = useState(false);
    const [dismissedNextEpisodeFor, setDismissedNextEpisodeFor] = useState<string | null>(null);
    const [introSkipSec, setIntroSkipSec] = useState(85);
    useEffect(() => {
      setGestureZoom(1);
      if (!episodeSeriesKey) return;
      const prefs = loadSeriesPrefs(episodeSeriesKey);
      if (typeof prefs.introSkipSec === 'number') setIntroSkipSec(prefs.introSkipSec);
      else setIntroSkipSec(85);
      if (typeof prefs.playbackRate === 'number') setPlaybackRate(prefs.playbackRate);
      if (typeof prefs.volume === 'number') setVolume(prefs.volume);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [entry.path]);
    useEffect(() => {
      if (!episodeSeriesKey) return;
      const t = window.setTimeout(() => saveSeriesPrefs(episodeSeriesKey, { volume, playbackRate }), 600);
      return () => window.clearTimeout(t);
    }, [episodeSeriesKey, playbackRate, volume]);
    useScreenWakeLock(isVideoExtension(entry.extension) && isPlaying);

    // Music Studio controls (EQ, Sleep Timer, Playlists, Spectrum, Smart Filters)
    const spectrumCanvasRef = useRef<HTMLCanvasElement>(null);
    const [showEqPanel, setShowEqPanel] = useState(false);
    const [showPlaylistsPanel, setShowPlaylistsPanel] = useState(false);
    const [newPlaylistName, setNewPlaylistName] = useState('');
    const [audioSmartFilter, setAudioSmartFilter] =
      useState<AudioSmartFilterId>('all');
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

    // Side Video Queue Panel ("Próximos vídeos na pasta") & Shuffle mode
    const [showVideoQueuePanel, setShowVideoQueuePanel] = useState<boolean>(() => {
      try {
        return localStorage.getItem('localdrive_show_video_queue') !== 'false';
      } catch {
        return true;
      }
    });
    const [shuffleVideoQueue, setShuffleVideoQueue] = useState<boolean>(() => {
      try {
        return localStorage.getItem('localdrive_video_shuffle') === 'true';
      } catch {
        return false;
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
    const toggleShuffleVideoQueue = useCallback(() => {
      setShuffleVideoQueue((prev) => {
        const next = !prev;
        try {
          localStorage.setItem('localdrive_video_shuffle', String(next));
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
        // In the installed app a mode saved once must not send every later
        // video (even a plain MP4) to server decoding: start on auto, which
        // plays what it can directly. Picking a mode in the menu still works
        // for that viewing.
        if (
          stored === 'auto' ||
          (!isDesktopApp() &&
            (stored === 'wasm-transcode' ||
              stored === 'wasm-remux' ||
              stored === 'mpegts' ||
              stored === 'server' ||
              stored === 'native'))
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
    const flvProbeInfoRef = useRef(flvProbeInfo);
    flvProbeInfoRef.current = flvProbeInfo;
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

    // Music Studio: Synchronized .lrc Lyrics + MP3 ID3v2 Cover & Tags + Spotify Right Sidebar
    const [spotifyRightTab, setSpotifyRightTab] = useState<'queue' | 'folders' | 'lyrics'>('queue');
    const [audioQueueSearch, setAudioQueueSearch] = useState('');
    const [browseFolderPath, setBrowseFolderPath] = useState<string>(
      () => entry.parentPath || ''
    );
    const [browseFolderEntries, setBrowseFolderEntries] = useState<LocalEntry[]>([]);
    const [browseFolderLoading, setBrowseFolderLoading] = useState(false);
    const [browseFolderSearch, setBrowseFolderSearch] = useState('');
    const [browseGlobalAudioMode, setBrowseGlobalAudioMode] = useState(false);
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

    // Subtitles next to the video: "Filme.srt", "Filme.pt-BR.srt", "Filme.en.ass".
    const subtitleOptions = useMemo(
      () => (isVideo ? matchSubtitlesForVideo(entry.name, subtitleSiblings) : []),
      [entry.name, isVideo, subtitleSiblings]
    );
    // By content: a folder refresh hands over a new list with the same files,
    // which must not undo the subtitle that was picked.
    const subtitleOptionsKey = subtitleOptions
      .map((o) => `${o.entry.path}:${o.entry.size}:${o.entry.lastModified}`)
      .join('|');
    const [secondaryCues, setSecondaryCues] = useState<SubtitleCue[]>([]);
    const [secondaryLabel, setSecondaryLabel] = useState<string | null>(null);

    const readSubtitleFile = useCallback(async (file: File) => {
      const { text, encoding } = decodeSubtitleBytes(new Uint8Array(await file.arrayBuffer()));
      const extName = file.name.split('.').pop() || 'srt';
      return { cues: parseSubtitleText(text, extName), encoding };
    }, []);

    useEffect(() => {
      setSecondaryCues([]);
      setSecondaryLabel(null);
      if (!isVideo || subtitleOptions.length === 0) {
        setSubtitleCues([]);
        setSubtitleSourceLabel(null);
        return;
      }
      // Language chosen before for this series wins ("" = subtitles off).
      const wanted = episodeSeriesKey ? loadSeriesPrefs(episodeSeriesKey).subtitleLanguage : undefined;
      if (wanted === '') {
        setSubtitleCues([]);
        setSubtitleSourceLabel(null);
        return;
      }
      const pick =
        (wanted ? subtitleOptions.find((o) => (o.language ?? '').toLowerCase() === wanted.toLowerCase()) : undefined) ??
        subtitleOptions.find((o) => !o.flags.includes('forced')) ??
        subtitleOptions[0];
      let cancelled = false;
      void readEntryFile(pick.entry)
        .then(readSubtitleFile)
        .then(({ cues }) => {
          if (cancelled) return;
          setSubtitleCues(cues);
          setSubtitleSourceLabel(pick.entry.name);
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
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [entry.name, isVideo, subtitleOptionsKey]);

    // Tracks inside the file (audio languages, subtitles, chapters) via FFmpeg.
    const [embeddedProbe, setEmbeddedProbe] = useState<MediaProbeResult | null>(null);
    const [probeState, setProbeState] = useState<'idle' | 'loading' | 'error'>('idle');
    const [activeAudioStream, setActiveAudioStream] = useState(0);
    const retriedConversionRef = useRef(false);
    // Decoding failed and the file is playing as it is: if that also fails,
    // show the error instead of looping decode -> native -> decode.
    const nativeFallbackRef = useRef(false);
    const audioSwitchSeekRef = useRef<number | null>(null);
    const liveResumeRef = useRef<number | null>(null);
    const pausedSwitchRef = useRef(false);
    const probeForPathRef = useRef<string | null>(null);
    const runProbe = useCallback(async () => {
      if (!isVideo) return null;
      const forPath = entry.path;
      probeForPathRef.current = forPath;
      setProbeState('loading');
      try {
        // The installed app asks its own FFmpeg; the browser one is downloaded from the internet.
        const log = await fetchNativeVideoLog(entry);
        // Always read this entry's own file: the shared ref may still hold the previous video.
        const res = log
          ? parseFfmpegProbeLog(log.split('\n'))
          : await probeMediaStreams(await readEntryFile(entry));
        if (probeForPathRef.current !== forPath) return null;
        setEmbeddedProbe(res);
        setProbeState('idle');
        return res;
      } catch {
        if (probeForPathRef.current === forPath) setProbeState('error');
        return null;
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [entry, isVideo]);
    // When the video cannot play, find out the codec to explain why.
    useEffect(() => {
      if (universalError && !embeddedProbe && probeState === 'idle') void runProbe();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [universalError]);

    useEffect(() => {
      probeForPathRef.current = null;
      setEmbeddedProbe(null);
      setProbeState('idle');
      setActiveAudioStream(0);
      // MKV files usually carry several audio/subtitle tracks: read them right away.
      if (isVideo && ext === 'mkv') void runProbe();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [entry.path]);

    // Auto-load matching sibling .lrc lyrics for active audio track
    const activeAudioEntry =
      isAudio && musicState?.activeTrack ? musicState.activeTrack : entry;
    const isActiveAudioMp3 =
      isAudio && activeAudioEntry.extension.toLowerCase() === 'mp3';
    const isActiveAudioOpus =
      isAudio && isOpusExtension(activeAudioEntry.extension);

    const {
      likedPaths,
      playStats: audioStatsMap,
      toggleLikeTrack,
    } = useAudioFavoritesAndStats();
    const {
      bookmarks: videoBookmarks,
      addBookmark: addVideoBookmark,
      removeBookmark: removeVideoBookmark,
    } = useVideoBookmarks(entry.path);

    const queueGestures = useQueueTouchGestures({
      onReorder: (from, to) => musicControls?.reorderQueue(from, to),
      onRemove: (index) => {
        const item = musicState?.queue[index];
        if (item) musicControls?.removeTrackByPath(item.path);
      },
    });

    // CUE sheet next to the active track ("Album.flac" + "Album.cue").
    const [cueTracks, setCueTracks] = useState<CueTrack[]>([]);
    useEffect(() => {
      setCueTracks([]);
      if (!isAudio || cueSiblings.length === 0) return;
      const base = activeAudioEntry.name.replace(/\.[^.]+$/, '').toLowerCase();
      const match = cueSiblings.find(
        (c) => c.name.replace(/\.[^.]+$/, '').toLowerCase() === base
      );
      if (!match) return;
      let cancelled = false;
      void readEntryFile(match)
        .then((f) => f.text())
        .then((text) => {
          if (!cancelled) setCueTracks(parseCue(text).tracks);
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }, [activeAudioEntry.name, cueSiblings, isAudio]);
    const activeCueIdx = useMemo(
      () => findCueTrackIndex(cueTracks, musicState?.currentTime ?? 0),
      [cueTracks, musicState?.currentTime]
    );

    // Load directory contents inside the right sidebar "Pastas" browser tab
    useEffect(() => {
      if (!isAudio || spotifyRightTab !== 'folders' || !onBrowseAudioDirectory) {
        return;
      }
      let cancelled = false;
      setBrowseFolderLoading(true);
      void onBrowseAudioDirectory(browseFolderPath)
        .then((items) => {
          if (!cancelled) {
            setBrowseFolderEntries(items);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setBrowseFolderEntries([]);
          }
        })
        .finally(() => {
          if (!cancelled) {
            setBrowseFolderLoading(false);
          }
        });
      return () => {
        cancelled = true;
      };
    }, [browseFolderPath, isAudio, onBrowseAudioDirectory, spotifyRightTab]);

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

      const isDarkTheme = () => document.documentElement.classList.contains('dark');

      const drawBars = (bins: Uint8Array | null) => {
        const w = canvas.width;
        const h = canvas.height;
        ctx.clearRect(0, 0, w, h);
        const barCount = 40;
        const gap = 3;
        const barW = Math.max(2, (w - gap * (barCount - 1)) / barCount);
        const dark = isDarkTheme();
        const rootStyles = getComputedStyle(document.documentElement);
        const accentBase =
          rootStyles.getPropertyValue('--ld-player-accent').trim() || '#84cfa6';
        const accentHover =
          rootStyles.getPropertyValue('--ld-player-accent-hover').trim() || '#73c297';

        const activeGrad = ctx.createLinearGradient(0, h, 0, 0);
        activeGrad.addColorStop(
          0,
          `color-mix(in srgb, ${accentBase} ${dark ? '58%' : '62%'}, transparent)`
        );
        activeGrad.addColorStop(0.65, accentBase);
        activeGrad.addColorStop(1, accentHover);

        for (let i = 0; i < barCount; i++) {
          const binIdx = bins && bins.length > 0 ? Math.min(bins.length - 1, Math.floor((i / barCount) * Math.min(bins.length, 48))) : i;
          const val = bins && bins.length > binIdx ? bins[binIdx] / 255 : 0;
          const barH = Math.max(3, Math.round(val * (h - 6)));
          const x = i * (barW + gap);
          const y = h - barH;
          ctx.fillStyle =
            bins && val > 0.04
              ? activeGrad
              : dark
                ? 'rgba(255, 255, 255, 0.14)'
                : 'rgba(15, 23, 42, 0.12)';
          ctx.beginPath();
          ctx.roundRect(x, y, barW, barH, 2);
          ctx.fill();
        }
      };

      if (!musicState.isPlaying) {
        drawBars(null);
        const observer = new MutationObserver(() => {
          drawBars(null);
        });
        observer.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['class'],
        });
        return () => observer.disconnect();
      }

      let rafId = 0;
      const render = () => {
        drawBars(musicControls.getFrequencyBins());
        rafId = requestAnimationFrame(render);
      };
      rafId = requestAnimationFrame(render);
      return () => cancelAnimationFrame(rafId);
    }, [isAudio, musicControls, musicState, musicState?.isPlaying]);

    const effectiveSubtitleOffsetSec =
      subtitleAppearance.delaySec !== 0
        ? subtitleAppearance.delaySec
        : subtitleOffsetSec;

    const activeSecondaryCue = useMemo(
      () =>
        isVideo && secondaryCues.length > 0
          ? findActiveSubtitleCue(secondaryCues, Math.max(0, currentTime - effectiveSubtitleOffsetSec))
          : null,
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [currentTime, isVideo, secondaryCues]
    );

    const activeSubtitleCue = useMemo(
      () =>
        isVideo
          ? findActiveSubtitleCue(
              subtitleCues,
              Math.max(0, currentTime - effectiveSubtitleOffsetSec)
            )
          : null,
      [currentTime, effectiveSubtitleOffsetSec, isVideo, subtitleCues]
    );

    const activeAudioTime =
      isAudio && musicState ? musicState.currentTime : currentTime;
    const activeLrcIndex = useMemo(
      () => (isAudio ? findActiveLrcIndex(lrcLines, activeAudioTime) : -1),
      [activeAudioTime, isAudio, lrcLines]
    );

    useEffect(() => {
      if ((showLyricsPanel || spotifyRightTab === 'lyrics') && !lrcEditMode && activeLrcIndex >= 0) {
        lrcActiveLineRef.current?.scrollIntoView({
          block: 'center',
          behavior: 'smooth',
        });
      }
    }, [activeLrcIndex, lrcEditMode, showLyricsPanel, spotifyRightTab]);

    const handleLoadSubtitleEntry = async (subEntry: LocalEntry, as: 'main' | 'secondary' = 'main') => {
      try {
        const { cues, encoding } = await readSubtitleFile(await readEntryFile(subEntry));
        if (as === 'secondary') {
          setSecondaryCues(cues);
          setSecondaryLabel(subEntry.name);
        } else {
          setSubtitleCues(cues);
          setSubtitleSourceLabel(subEntry.name);
          const opt = subtitleOptions.find((o) => o.entry.path === subEntry.path);
          if (episodeSeriesKey) saveSeriesPrefs(episodeSeriesKey, { subtitleLanguage: opt?.language ?? null });
        }
        if (encoding === 'Windows-1252') flashVideoOsd('Acentos da legenda corrigidos');
        setShowSubtitleMenu(false);
      } catch (err) {
        onError(
          err instanceof Error
            ? `Não foi possível ler a legenda: ${err.message}`
            : 'Falha ao ler arquivo de legenda.'
        );
      }
    };

    const getVideoFileForHash = useCallback(() => readEntryFile(entry).catch(() => null), [entry]);

    const handleUploadSubtitleFile = async (file: File) => {
      try {
        const { cues, encoding } = await readSubtitleFile(file);
        if (encoding === 'Windows-1252') flashVideoOsd('Acentos da legenda corrigidos');
        setSubtitleCues(cues);
        setSubtitleSourceLabel(file.name);
        setShowSubtitleMenu(false);
      } catch {
        onError('Não foi possível interpretar o arquivo de legenda.');
      }
    };

    /** Detach <video> elements from a blob URL before it is revoked (avoids "file not found" reads). */
    const releaseVideoElements = useCallback((url: string | null) => {
      if (!url) return;
      for (const el of [previewVideoRef.current, videoRef.current]) {
        if (el && el.src === url) {
          el.pause();
          el.removeAttribute('src');
          el.load();
        }
      }
    }, []);

    const activateUniversalDecoder = useCallback(
      async (
        existingFile?: File,
        opts?: {
          skipServer?: boolean;
          serverOnly?: boolean;
          wasmStrategy?: 'auto' | 'remux-first' | 'force-transcode';
          allowRemux?: boolean;
          audioStreamIndex?: number;
          /** Picking another sound track: the installed app's FFmpeg can do it. */
          audioSwitch?: boolean;
          /** Only the sound is missing: keep these video codecs as they are. */
          playable?: string[];
          stage?: string;
          /** Second try in the installed app: copy nothing from the original. */
          convertAll?: boolean;
          /** Play while converting (installed app). */
          live?: boolean;
          /** When converting fails, play the file as it is rather than nothing. */
          silentSound?: string;
        }
      ) => {
        if (!isVideo) return;
        universalAbortRef.current?.abort();
        if (universalSessionIdRef.current) {
          releaseUniversalVideoStream(universalSessionIdRef.current);
          universalSessionIdRef.current = null;
        }
        if (wasmBlobUrlRef.current) {
          releaseVideoElements(wasmBlobUrlRef.current);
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
          stage: opts?.stage ?? (opts?.skipServer
            ? `Iniciando FFmpeg.wasm local para .${ext.toUpperCase()}...`
            : `Preparando decodificação de .${ext.toUpperCase()}...`),
        });
        setUniversalError(null);
        setUniversalStream(null);
        setWasmVideoResult(null);
        setWasmFromOpfsCache(false);

        // The installed app has its own FFmpeg. The converter that runs inside
        // the window is many times slower and cannot be stopped, so it is never
        // used there.
        const installed = isDesktopApp();
        try {
          const file =
            existingFile ?? activeVideoFileRef.current ?? (await readEntryFile(entry));
          activeVideoFileRef.current = file;
          if (controller.signal.aborted) return;

          const opfsCacheKey = buildOpfsVideoCacheKey({
            path: entry.path,
            size: entry.size,
            lastModified: entry.lastModified,
            strategy: `${opts?.wasmStrategy ?? 'auto'}${opts?.audioStreamIndex ? `-a${opts.audioStreamIndex}` : ''}`,
          });

          // Tier 1.5: Instant local OPFS disk cache lookup for previously WASM-decoded videos
          if (!opts?.serverOnly && !installed) {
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

          // Tier 2: Try fast native FFmpeg server route when available and not skipped.
          // In the installed app it also changes the sound track, without the
          // browser converter (which is downloaded from the internet).
          const nativePath = await nativePathOfHandle(entry.handle);
          if (installed || (!opts?.skipServer && !opts?.audioStreamIndex)) {
            try {
              setDecodeProgress({
                pct: 14,
                stage: opts?.stage ?? `Solicitando decodificação FFmpeg no servidor (.${ext.toUpperCase()})...`,
              });
              const result = await requestUniversalVideoStream(
                file,
                entry.name,
                controller.signal,
                opts?.playable,
                nativePath,
                opts?.audioStreamIndex,
                // Another sound track goes on from the same point, which a
                // file still being converted cannot do.
                opts?.live ?? !opts?.audioSwitch,
                opts?.convertAll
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
              if (installed || opts?.serverOnly) {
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
            audioStreamIndex: opts?.audioStreamIndex,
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
          const original = activeVideoFileRef.current;
          if (opts?.silentSound && original) {
            const url = URL.createObjectURL(original);
            nativeBlobUrlRef.current = url;
            setSourceUrl(url);
            setVideoEngine('native');
            flashVideoOsd(`Sem som: não foi possível converter o áudio ${opts.silentSound}`);
            return;
          }
          const message =
            err instanceof Error
              ? err.message
              : 'Não foi possível decodificar este formato de vídeo.';
          // A plain MP4/WebM/MOV usually plays as it is: decoding failing or
          // timing out must not leave a stuck screen instead of the video.
          // No universalError here: that overlay would cover the playing
          // video with "Não foi possível reproduzir".
          if (original && ['mp4', 'm4v', 'webm', 'mov', 'ogv'].includes(ext)) {
            const url = URL.createObjectURL(original);
            nativeBlobUrlRef.current = url;
            nativeFallbackRef.current = true;
            setSourceUrl(url);
            setVideoEngine('native');
            flashVideoOsd('Tocando o arquivo como está, sem decodificar');
            return;
          }
          setUniversalError(message);
        } finally {
          if (!controller.signal.aborted) {
            setUniversalDecoding(false);
          }
        }
      },
      [entry, ext, isVideo]
    );

    /** Plays another audio language from the file (remuxed locally with FFmpeg). */
    const switchAudioTrack = useCallback(
      (index: number) => {
        if (index === activeAudioStream) return;
        audioSwitchSeekRef.current = videoRef.current?.currentTime ?? currentTime;
        setActiveAudioStream(index);
        setShowSubtitleMenu(false);
        void activateUniversalDecoder(undefined, {
          skipServer: true,
          audioSwitch: true,
          wasmStrategy: 'remux-first',
          allowRemux: true,
          audioStreamIndex: index,
        });
        if (episodeSeriesKey) saveSeriesPrefs(episodeSeriesKey, { audioTrack: index });
      },
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [activeAudioStream, activateUniversalDecoder, currentTime, episodeSeriesKey]
    );

    const loadEmbeddedSubtitle = useCallback(
      async (index: number, codec: string, label: string, as: 'main' | 'secondary' = 'main') => {
        try {
          flashVideoOsd('Extraindo legenda do arquivo…');
          const vtt =
            (await fetchNativeSubtitle(entry, index)) ??
            (await extractSubtitleStream(await readEntryFile(entry), index, codec));
          const cues = parseSubtitleText(vtt, 'vtt');
          if (as === 'secondary') {
            setSecondaryCues(cues);
            setSecondaryLabel(label);
          } else {
            setSubtitleCues(cues);
            setSubtitleSourceLabel(label);
          }
          setShowSubtitleMenu(false);
          flashVideoOsd(`Legenda: ${label}`);
        } catch (err) {
          onError(err instanceof Error ? err.message : 'Não foi possível extrair a legenda.');
        }
      },
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [entry, flashVideoOsd, onError]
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
          releaseVideoElements(wasmBlobUrlRef.current);
          URL.revokeObjectURL(wasmBlobUrlRef.current);
          wasmBlobUrlRef.current = null;
        }
        if (mpegtsBlobUrlRef.current) {
          URL.revokeObjectURL(mpegtsBlobUrlRef.current);
          mpegtsBlobUrlRef.current = null;
        }
        if (nativeBlobUrlRef.current) {
          releaseVideoElements(nativeBlobUrlRef.current);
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
        // Read through a ref: depending on the state would recreate this callback,
        // and with it reload the file, every time a probe is stored (a loop).
        let probe = probeOverride !== undefined ? probeOverride : flvProbeInfoRef.current;
        if (probe === null && mpegtsKind === 'flv') {
          probe = await probeFlvCodecs(file);
          setFlvProbeInfo(probe);
        }

        // The sound check only matters for a file that would otherwise play
        // as it is (MP4/MKV/MOV with Dolby/DTS sound and no picture problem).
        const player = document.createElement('video');
        let silentSound: string | null = null;
        if (mode === 'auto' && decideVideoRoute({ extension: ext, mode, flvMseCompatible: probe?.mseCompatible ?? null }) === 'direct') {
          const found = await findUnplayableAudio(file).catch(() => null);
          if (found && !canPlayAudio(player, found)) silentSound = found;
        }

        // One decision for every format/codec (see utils/videoRoute): direct
        // from the HD, mpegts.js, or FFmpeg conversion — always in this viewer.
        const route = decideVideoRoute({
          extension: ext,
          mode,
          flvMseCompatible: probe?.mseCompatible ?? null,
          unplayableAudio: silentSound,
        });

        if (route === 'direct') {
          // Installed app: stream straight from the disk with Range, so a
          // large film starts and seeks without being copied or converted.
          // Anywhere else (or a folder the program has not located yet) the
          // file itself plays, which Chromium also reads from the disk.
          const streamUrl = isDesktopApp() ? await requestDirectVideoStream(entry) : null;
          if (activeVideoFileRef.current !== file) return; // a newer video took over
          if (streamUrl) {
            setSourceUrl(streamUrl);
          } else {
            const url = URL.createObjectURL(file);
            nativeBlobUrlRef.current = url;
            setSourceUrl(url);
          }
          setVideoEngine('native');
          return;
        }

        if (route === 'mpegts-flv' || route === 'mpegts-ts') {
          const url = URL.createObjectURL(file);
          mpegtsBlobUrlRef.current = url;
          const kind: MpegtsKind = route === 'mpegts-flv' ? 'flv' : 'mpegts';
          setSourceUrl(null);
          setMpegtsSource({ blobUrl: url, kind, file });
          setVideoEngine(kind === 'flv' ? 'mpegts-flv' : 'mpegts-ts');
          return;
        }

        if (route === 'convert-audio' && silentSound) {
          void activateUniversalDecoder(file, {
            serverOnly: true,
            silentSound,
            playable: playableVideoCodecs(player),
            stage: `Convertendo o som (${silentSound}) para este computador...`,
          });
          return;
        }

        // route === 'convert': the app's FFmpeg, playing while it converts
        // (in the browser, the FFmpeg.wasm fallback of the same decoder).
        if (mode === 'wasm-remux') {
          void activateUniversalDecoder(file, {
            skipServer: true,
            wasmStrategy: 'remux-first',
            allowRemux: true,
          });
        } else if (mode === 'wasm-transcode') {
          void activateUniversalDecoder(file, {
            skipServer: true,
            wasmStrategy: 'force-transcode',
            allowRemux: false,
          });
        } else if (mode === 'server') {
          void activateUniversalDecoder(file, {
            skipServer: false,
            serverOnly: true,
          });
        } else if (mpegtsKind === 'flv' && probe && !probe.mseCompatible) {
          // Legacy FLV codec (Sorenson FLV1 / On2 VP6 / Nellymoser / HEVC):
          // convert straight away, no black screen or timeout first.
          void activateUniversalDecoder(file, {
            allowRemux: probe.remuxCompatible,
            wasmStrategy: probe.remuxCompatible ? 'auto' : 'force-transcode',
          });
        } else {
          void activateUniversalDecoder(file);
        }
      },
      [activateUniversalDecoder, entry, ext, isVideo]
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

    // Conversion finished: reload the complete file, so that any point can be chosen.
    useEffect(() => {
      if (!universalStream?.live) return;
      const stream = universalStream;
      const timer = window.setInterval(() => {
        void fetchUniversalVideoStatus(stream.sessionId).then((status) => {
          if (!status?.done || universalSessionIdRef.current !== stream.sessionId) return;
          window.clearInterval(timer);
          if (status.failed) {
            setUniversalError('A conversão parou no meio do vídeo.');
            return;
          }
          const v = videoRef.current;
          const at = v?.currentTime ?? 0;
          const resume = liveResumeRef.current;
          audioSwitchSeekRef.current = resume && resume > at + 5 && at < 60 ? resume : at;
          pausedSwitchRef.current = Boolean(v?.paused);
          initialSeekAppliedRef.current = true;
          liveResumeRef.current = null;
          setUniversalStream({ ...stream, live: false, streamUrl: `${stream.streamUrl}?complete=1` });
        });
      }, 1000);
      return () => window.clearInterval(timer);
    }, [universalStream]);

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
        retriedConversionRef.current = false;
        nativeFallbackRef.current = false;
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
          releaseVideoElements(wasmBlobUrlRef.current);
          URL.revokeObjectURL(wasmBlobUrlRef.current);
          wasmBlobUrlRef.current = null;
        }
        if (mpegtsBlobUrlRef.current) {
          URL.revokeObjectURL(mpegtsBlobUrlRef.current);
          mpegtsBlobUrlRef.current = null;
        }
        if (nativeBlobUrlRef.current) {
          releaseVideoElements(nativeBlobUrlRef.current);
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

          let playableBlob: Blob = file;
          if (isAudio && (ext === 'opus' || ext === 'oga' || ext === 'weba')) {
            playableBlob = (await prepareOpusPlaybackBlob(file)).blob;
          } else if (isImage) {
            playableBlob = (await resolveRenderableImageBlob(entry)).blob;
          }
          if (cancelled) return;
          activeUrl = URL.createObjectURL(playableBlob);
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
          releaseVideoElements(wasmBlobUrlRef.current);
          URL.revokeObjectURL(wasmBlobUrlRef.current);
          wasmBlobUrlRef.current = null;
        }
        if (mpegtsBlobUrlRef.current) {
          URL.revokeObjectURL(mpegtsBlobUrlRef.current);
          mpegtsBlobUrlRef.current = null;
        }
        if (nativeBlobUrlRef.current) {
          releaseVideoElements(nativeBlobUrlRef.current);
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

    const nextEpisodeEntry = useMemo(() => {
      if (!nextVideoEntry) return null;
      const cur = parseEpisodeInfo(entry.path);
      const nxt = parseEpisodeInfo(nextVideoEntry.path);
      if (!cur || !nxt || seriesKey(cur.series) !== seriesKey(nxt.series)) return null;
      if (nxt.season < cur.season || (nxt.season === cur.season && nxt.episode <= cur.episode)) return null;
      return { entry: nextVideoEntry, code: formatEpisodeCode(nxt) };
    }, [entry.path, nextVideoEntry]);

    const pickQueueTarget = useCallback(
      (direction: -1 | 1): LocalEntry | null => {
        if (videoQueue.length <= 1) return null;
        if (shuffleVideoQueue) {
          const pool = videoQueue.filter((item) => item.path !== entry.path);
          if (pool.length > 0) {
            return pool[Math.floor(Math.random() * pool.length)] ?? null;
          }
        }
        return direction === -1 ? prevVideoEntry : nextVideoEntry;
      },
      [entry.path, nextVideoEntry, prevVideoEntry, shuffleVideoQueue, videoQueue]
    );

    const handleStepVideoQueue = useCallback(
      (direction: -1 | 1) => {
        const target = pickQueueTarget(direction);
        if (!target || !onNavigateMediaEntry) return;
        onNavigateMediaEntry(target, { autoPlay: true });
      },
      [onNavigateMediaEntry, pickQueueTarget]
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

    // Sync video/audio speed & loop & volume and persist preferences
    useEffect(() => {
      if (videoRef.current) {
        videoRef.current.playbackRate = temp2xBoost ? 2 : playbackRate;
        videoRef.current.loop = loopMedia;
        videoRef.current.volume = volume;
        videoRef.current.muted = muted;
      }
      if (audioRef.current) {
        audioRef.current.playbackRate = playbackRate;
        audioRef.current.loop = loopMedia;
      }
    }, [loopMedia, muted, playbackRate, temp2xBoost, volume]);

    useEffect(() => {
      try {
        localStorage.setItem('localdrive_video_volume', String(volume));
        localStorage.setItem('localdrive_video_muted', String(muted));
        localStorage.setItem('localdrive_video_playback_rate', String(playbackRate));
      } catch {
        // ignore storage errors
      }
    }, [muted, playbackRate, volume]);

    const activeVideoPlayableUrl = !mpegtsSource
      ? (universalStream?.streamUrl ?? wasmVideoResult?.blobUrl ?? sourceUrl ?? null)
      : null;

    // Reset timeline hover preview cache whenever active video or URL changes
    useEffect(() => {
      previewFrameCacheRef.current.clear();
      previewSeekBusyRef.current = false;
      setHoverPreviewUrl(null);
    }, [entry.path, activeVideoPlayableUrl]);

    // Capture a crisp timeline hover thumbnail into 2-second buckets
    useEffect(() => {
      if (!hoverTime || !isVideo || !activeVideoPlayableUrl || duration <= 0) {
        setHoverPreviewUrl(null);
        return;
      }
      const bucketSec = Math.max(
        0,
        Math.min(Math.max(0, duration - 0.1), Math.round(hoverTime.time / 2) * 2)
      );
      const cached = previewFrameCacheRef.current.get(bucketSec);
      if (cached) {
        setHoverPreviewUrl(cached);
        return;
      }

      const timer = window.setTimeout(() => {
        const pv = previewVideoRef.current;
        if (!pv || previewSeekBusyRef.current || pv.readyState < 1) return;
        previewSeekBusyRef.current = true;
        let settled = false;

        const finish = () => {
          if (settled) return;
          settled = true;
          pv.removeEventListener('seeked', onSeeked);
          previewSeekBusyRef.current = false;
        };

        const onSeeked = () => {
          try {
            if (pv.videoWidth > 0 && pv.videoHeight > 0) {
              const canvas = document.createElement('canvas');
              canvas.width = 144;
              canvas.height = Math.max(
                48,
                Math.round((pv.videoHeight / pv.videoWidth) * 144)
              );
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.drawImage(pv, 0, 0, canvas.width, canvas.height);
                const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
                previewFrameCacheRef.current.set(bucketSec, dataUrl);
                setHoverPreviewUrl(dataUrl);
              }
            }
          } catch {
            // ignore canvas capture failures
          }
          finish();
        };

        const timeout = window.setTimeout(finish, 900);
        pv.addEventListener(
          'seeked',
          () => {
            window.clearTimeout(timeout);
            onSeeked();
          },
          { once: true }
        );
        try {
          pv.currentTime = bucketSec;
        } catch {
          window.clearTimeout(timeout);
          finish();
        }
      }, 90);

      return () => window.clearTimeout(timer);
    }, [activeVideoPlayableUrl, duration, hoverTime, isVideo]);

    // Capture a real thumbnail for the currently playing video (especially .flv/.mkv/.avi) once decoded
    const captureActiveVideoFrameToThumbCache = useCallback(
      async (videoEl: HTMLVideoElement) => {
        if (!workspaceKey || capturedActiveThumbRef.current === entry.path) return;
        if (!videoEl.videoWidth || !videoEl.videoHeight) return;
        capturedActiveThumbRef.current = entry.path;
        try {
          const existing = await loadCachedThumbnail(
            workspaceKey,
            `vid:${entry.path}`,
            entry.size,
            entry.lastModified
          );
          if (existing) return;
          const scale = Math.min(
            1,
            220 / Math.max(videoEl.videoWidth, videoEl.videoHeight)
          );
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(videoEl.videoWidth * scale));
          canvas.height = Math.max(1, Math.round(videoEl.videoHeight * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
          await saveCachedThumbnail(
            workspaceKey,
            `vid:${entry.path}`,
            entry.size,
            entry.lastModified,
            dataUrl
          );
          setThumbRefreshTick((t) => t + 1);
        } catch {
          // ignore non-critical thumbnail capture failure
        }
      },
      [entry.lastModified, entry.path, entry.size, workspaceKey]
    );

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

    const videoGestures = useVideoTouchGestures({
      onSeek: (delta) => {
        seekVideoRelative(delta);
        flashVideoOsd(delta < 0 ? `${delta}s` : `+${delta}s`);
      },
      onTogglePlay: toggleVideoPlay,
      onTap: revealVideoHud,
      onVolumeDelta: (delta) => {
        setMuted(false);
        setVolume((vol) => {
          const next = Math.max(0, Math.min(1, vol + delta));
          flashVideoOsd(`Volume ${Math.round(next * 100)}%`);
          return next;
        });
      },
      onBrightnessDelta: (delta) => {
        setVideoBrightness((b) => {
          const next = Math.max(30, Math.min(160, Math.round(b + delta * 100)));
          flashVideoOsd(`Brilho ${next}%`);
          return next;
        });
      },
      onPinch: (factor, phase) => {
        if (phase === 'start') {
          pinchBaseZoomRef.current = gestureZoom;
          return;
        }
        const next = Math.max(1, Math.min(3, pinchBaseZoomRef.current * factor));
        setGestureZoom(phase === 'end' && next < 1.08 ? 1 : next);
        if (phase === 'end') flashVideoOsd(next < 1.08 ? 'Zoom normal' : `Zoom ${next.toFixed(1)}×`);
      },
    });

    const skipIntro = useCallback(() => {
      const v = videoRef.current;
      if (!v) return;
      const target = Math.min(Number.isFinite(v.duration) ? v.duration - 1 : introSkipSec, Math.max(v.currentTime, introSkipSec));
      v.currentTime = target;
      setCurrentTime(target);
      flashVideoOsd('Abertura pulada');
    }, [flashVideoOsd, introSkipSec]);

    const markIntroEndHere = useCallback(() => {
      const v = videoRef.current;
      if (!v || !episodeSeriesKey) return;
      const sec = Math.round(v.currentTime);
      setIntroSkipSec(sec);
      saveSeriesPrefs(episodeSeriesKey, { introSkipSec: sec });
      flashVideoOsd(`Abertura desta série: até ${formatMediaTime(sec)}`);
    }, [episodeSeriesKey, flashVideoOsd]);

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
          if (e.key === ' ' && e.repeat) {
            e.preventDefault();
            if (!spaceHoldActiveRef.current) {
              spaceHoldActiveRef.current = true;
              setTemp2xBoost(true);
              if (videoRef.current && videoRef.current.paused) {
                void videoRef.current.play().catch(() => {});
              }
            }
            return;
          }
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
            const delta = k === 'j' ? -10 : -5;
            seekVideoRelative(delta);
            flashVideoOsd(`${delta}s`);
          } else if (e.key === 'ArrowRight' || k === 'l') {
            e.preventDefault();
            const delta = k === 'l' ? 10 : 5;
            seekVideoRelative(delta);
            flashVideoOsd(`+${delta}s`);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setMuted(false);
            setVolume((vol) => {
              const next = Math.min(1, Math.round((vol + 0.05) * 20) / 20);
              flashVideoOsd(`Volume ${Math.round(next * 100)}%`);
              return next;
            });
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setVolume((vol) => {
              const next = Math.max(0, Math.round((vol - 0.05) * 20) / 20);
              flashVideoOsd(`Volume ${Math.round(next * 100)}%`);
              return next;
            });
          } else if (k === 'm') {
            e.preventDefault();
            setMuted((m) => {
              const next = !m;
              flashVideoOsd(next ? 'Silenciado' : 'Som ativado');
              return next;
            });
          } else if (k === 'f') {
            e.preventDefault();
            void toggleFullscreen();
          } else if (e.key === ',') {
            e.preventDefault();
            stepVideoFrame(-1);
          } else if (e.key === '.') {
            e.preventDefault();
            stepVideoFrame(1);
          } else if (k === 'g') {
            e.preventDefault();
            setSubtitleAppearance((prev) => {
              const next = Math.round((prev.delaySec - 0.5) * 10) / 10;
              setSubtitleOffsetSec(next);
              flashVideoOsd(`Legenda ${next >= 0 ? '+' : ''}${next.toFixed(1)}s`);
              return { ...prev, delaySec: next };
            });
          } else if (k === 'h') {
            e.preventDefault();
            setSubtitleAppearance((prev) => {
              const next = Math.round((prev.delaySec + 0.5) * 10) / 10;
              setSubtitleOffsetSec(next);
              flashVideoOsd(`Legenda ${next >= 0 ? '+' : ''}${next.toFixed(1)}s`);
              return { ...prev, delaySec: next };
            });
          } else if (k === 't') {
            e.preventDefault();
            setCinemaMode((c) => {
              flashVideoOsd(c ? 'Modo cinema desligado' : 'Modo cinema');
              return !c;
            });
          } else if (k === 'i' && episodeInfo) {
            e.preventDefault();
            skipIntro();
          } else if (k === 'b') {
            e.preventDefault();
            addVideoBookmark(currentTime);
            flashVideoOsd(`Capítulo em ${formatMediaTime(currentTime)}`);
          }
        } else if (isAudio && musicControls && musicState) {
          // Same conventions as common media players.
          const k = e.key.toLowerCase();
          const onButton = target?.tagName === 'BUTTON' || target?.getAttribute('role') === 'button';
          if ((e.key === ' ' && !onButton) || k === 'k') {
            e.preventDefault();
            musicControls.togglePlay();
          } else if (e.key === 'ArrowRight' || k === 'l') {
            e.preventDefault();
            musicControls.seekTo(Math.min(musicState.duration || 0, musicState.currentTime + 5));
          } else if (e.key === 'ArrowLeft' || k === 'j') {
            e.preventDefault();
            musicControls.seekTo(Math.max(0, musicState.currentTime - 5));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            musicControls.setVolume(Math.min(1, +(musicState.volume + 0.05).toFixed(2)));
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            musicControls.setVolume(Math.max(0, +(musicState.volume - 0.05).toFixed(2)));
          } else if (k === 'm') {
            e.preventDefault();
            musicControls.toggleMute();
          } else if (e.shiftKey && k === 'n') {
            e.preventDefault();
            musicControls.playNext();
          } else if (e.shiftKey && k === 'p') {
            e.preventDefault();
            musicControls.playPrev();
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
      const onKeyUp = (e: KeyboardEvent) => {
        if (e.key === ' ' && spaceHoldActiveRef.current) {
          e.preventDefault();
          spaceHoldActiveRef.current = false;
          setTemp2xBoost(false);
        }
      };
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      return () => {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
      };
    }, [
      addVideoBookmark,
      currentTime,
      isAudio,
      musicControls,
      musicState,
      flashVideoOsd,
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
      isVideo && showVideoQueuePanel && !isFullscreen;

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
                <span className="w-11 text-center text-xs tabular-nums text-slate-700 dark:text-slate-200">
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
                      ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400'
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
                      title="Comparar antes / depois lado a lado"
                    >
                      <Columns2 className="w-3.5 h-3.5" />
                      <span>Antes/depois</span>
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
                      <span>Preto & branco</span>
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
                  <span className="tabular-nums w-9">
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
                      <span className="ml-1 text-blue-600 dark:text-blue-400">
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
                    className="w-20 px-2 py-1 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 tabular-nums"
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
                    className="w-20 px-2 py-1 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 tabular-nums"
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
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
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
          className={`flex-1 flex ${
            isAudio
              ? hasPersistentMusic
                ? 'overflow-hidden items-stretch justify-stretch p-0 bg-slate-50 dark:bg-slate-950'
                : 'overflow-auto items-center justify-center p-4 sm:p-6 bg-slate-50 dark:bg-slate-950'
              : `overflow-auto ${isVideo ? 'items-start' : 'items-center'} justify-center p-4 sm:p-6`
          } ${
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
          ) : !sourceUrl && !(isAudio && hasPersistentMusic) && !isVideo ? (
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
                      title="Arraste para comparar original e editada"
                    >
                      <div className="w-0.5 h-full bg-white shadow-[0_0_6px_rgba(0,0,0,0.75)]" />
                      <div className="absolute w-7 h-7 rounded-full bg-white text-slate-900 shadow-lg border border-slate-300 flex items-center justify-center text-[11px] font-semibold">
                        ↔
                      </div>
                    </div>
                    <span className="pointer-events-none absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-black/70 text-white text-[11px] font-medium">
                      Original
                    </span>
                    <span className="pointer-events-none absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-blue-600/85 text-white text-[11px] font-medium">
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
              className={`w-full my-auto ${cinemaMode ? 'relative z-[45]' : ''} ${
                hasSideVideoQueue
                  ? `${playerCustomSize ? 'max-w-[96vw]' : 'max-w-7xl'} flex flex-col lg:flex-row items-start gap-4`
                  : playerCustomSize
                    ? 'max-w-full'
                    : 'max-w-5xl'
              }`}
            >
              {cinemaMode && (
                <div
                  aria-hidden="true"
                  onClick={() => setCinemaMode(false)}
                  className="fixed inset-0 -z-10 bg-black/92 transition-opacity"
                />
              )}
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
                {...videoGestures}
                style={{ touchAction: isFullscreen ? 'none' : 'pan-y' }}
                onDragOver={(e) => {
                  if ([...e.dataTransfer.items].some((it) => it.kind === 'file')) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'copy';
                  }
                }}
                onDrop={(e) => {
                  const file = [...e.dataTransfer.files].find((f) => /\.(srt|vtt|ass|ssa)$/i.test(f.name));
                  if (!file) return;
                  e.preventDefault();
                  e.stopPropagation();
                  void handleUploadSubtitleFile(file).then(() => flashVideoOsd(`Legenda: ${file.name}`));
                }}
                onMouseMove={revealVideoHud}
                onMouseLeave={() => {
                  if (isPlaying && !showVideoTune) setHudVisible(false);
                }}
                className={`relative bg-black overflow-hidden select-none flex items-center justify-center ${
                  isPlaying && !hudVisible ? 'cursor-none' : ''
                } ${
                  isFullscreen
                    ? 'w-screen h-screen rounded-none'
                    : playerCustomSize
                      ? 'w-full h-full rounded-xl'
                      : 'w-full aspect-video max-h-[70vh] rounded-xl'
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
                  onPointerDown={(e) => {
                    lastVideoPointerTypeRef.current = e.pointerType;
                    longPressTriggeredRef.current = false;
                    if (holdSpeedTimerRef.current) {
                      clearTimeout(holdSpeedTimerRef.current);
                    }
                    holdSpeedTimerRef.current = setTimeout(() => {
                      longPressTriggeredRef.current = true;
                      setTemp2xBoost(true);
                      if (videoRef.current && videoRef.current.paused) {
                        void videoRef.current.play().catch(() => {});
                      }
                    }, 360);
                  }}
                  onPointerUp={() => {
                    if (holdSpeedTimerRef.current) {
                      clearTimeout(holdSpeedTimerRef.current);
                      holdSpeedTimerRef.current = null;
                    }
                    if (temp2xBoost) {
                      setTemp2xBoost(false);
                    }
                  }}
                  onPointerLeave={() => {
                    if (holdSpeedTimerRef.current) {
                      clearTimeout(holdSpeedTimerRef.current);
                      holdSpeedTimerRef.current = null;
                    }
                    if (temp2xBoost) {
                      setTemp2xBoost(false);
                    }
                  }}
                  onClick={() => {
                    if (longPressTriggeredRef.current) {
                      longPressTriggeredRef.current = false;
                      return;
                    }
                    // On touch screens a tap shows the controls; double tap is handled by the gestures.
                    if (lastVideoPointerTypeRef.current === 'touch') return;
                    toggleVideoPlay();
                  }}
                  onDoubleClick={(e) => {
                    if (lastVideoPointerTypeRef.current === 'touch') return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const relX =
                      rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
                    if (relX < 0.28) {
                      seekVideoRelative(-10);
                      flashVideoOsd('-10s');
                    } else if (relX > 0.72) {
                      seekVideoRelative(10);
                      flashVideoOsd('+10s');
                    } else {
                      void toggleFullscreen();
                    }
                  }}
                  onWheel={(e) => {
                    e.preventDefault();
                    const delta = e.deltaY < 0 ? 0.05 : -0.05;
                    setMuted(false);
                    setVolume((vol) => {
                      const next = Math.max(
                        0,
                        Math.min(1, Math.round((vol + delta) * 20) / 20)
                      );
                      flashVideoOsd(`Volume ${Math.round(next * 100)}%`);
                      return next;
                    });
                  }}
                  onError={() => {
                    if (universalDecoding || universalError) return;
                    if (universalStream) {
                      if (isDesktopApp()) {
                        if (!retriedConversionRef.current) {
                          retriedConversionRef.current = true;
                          setUniversalStream(null);
                          void activateUniversalDecoder(undefined, {
                            convertAll: true,
                            // Copying failed: converting live may do. Converting
                            // live failed: finish the file before playing it.
                            live: universalStream.mode === 'remux',
                            audioStreamIndex: activeAudioStream || undefined,
                          });
                        } else {
                          setUniversalError('Este vídeo não tocou nem depois de convertido.');
                        }
                      } else if (decoderMode === 'server') {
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
                      if (nativeFallbackRef.current) {
                        setUniversalError(
                          'Este vídeo não tocou nem decodificado nem como está. Tente outro motor de vídeo abaixo.'
                        );
                      } else if (decoderMode === 'native') {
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
                  onLoadedData={(e) => {
                    void captureActiveVideoFrameToThumbCache(e.currentTarget);
                  }}
                  onEnded={() => {
                    setIsPlaying(false);
                    setHudVisible(true);
                    if (workspaceKey) setVideoWatched(workspaceKey, entry.path, true);
                    if (onSaveMediaResume) {
                      onSaveMediaResume({ path: entry.path, remove: true });
                    }
                    if (!loopMedia && autoPlayNextVideo && onNavigateMediaEntry) {
                      const target = pickQueueTarget(1);
                      if (target) {
                        onNavigateMediaEntry(target, { autoPlay: true });
                      }
                    }
                  }}
                  onLoadedMetadata={(e) => {
                    const v = e.currentTarget;
                    // While converting the player does not know the length yet.
                    setDuration((universalStream?.live ? universalStream.duration : v.duration) || 0);
                    setVideoDims({ w: v.videoWidth, h: v.videoHeight });
                    // Sound with a black screen and no error: a picture format
                    // this computer cannot decode (HEVC, Xvid...).
                    if (
                      !v.videoWidth && videoEngine === 'native' && decoderMode === 'auto' &&
                      !universalStream && !mpegtsSource && !wasmVideoResult
                    ) {
                      if (nativeFallbackRef.current) {
                        setUniversalError(
                          'Este vídeo não tocou nem decodificado nem como está. Tente outro motor de vídeo abaixo.'
                        );
                      } else {
                        void activateUniversalDecoder();
                      }
                      return;
                    }
                    v.volume = volume;
                    v.muted = muted;
                    v.playbackRate = playbackRate;
                    v.loop = loopMedia;
                    if (audioSwitchSeekRef.current !== null) {
                      v.currentTime = Math.min(audioSwitchSeekRef.current, Number.isFinite(v.duration) ? v.duration : audioSwitchSeekRef.current);
                      setCurrentTime(v.currentTime);
                      audioSwitchSeekRef.current = null;
                      if (!pausedSwitchRef.current) void v.play().catch(() => {});
                      pausedSwitchRef.current = false;
                    } else if (universalStream?.live) {
                      // Where to continue from, once any point can be chosen.
                      liveResumeRef.current = initialSeekTime || mediaResumeRecord?.position || null;
                    } else if (!initialSeekAppliedRef.current) {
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
                      void v.play().catch((err) => console.warn('autoplay recusado', err));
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
                      !universalStream?.live &&
                      v.duration > 30
                    ) {
                      const now = Date.now();
                      if (t / v.duration >= 0.9 && workspaceKey && watchedMarkedRef.current !== entry.path) {
                        watchedMarkedRef.current = entry.path;
                        setVideoWatched(workspaceKey, entry.path, true);
                      }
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
                      videoRotation !== 0 || gestureZoom !== 1
                        ? `rotate(${videoRotation}deg) scale(${(videoRotation === 90 || videoRotation === 270 ? 0.62 : 1) * gestureZoom})`
                        : undefined,
                    filter:
                      videoBrightness !== 100 || videoContrast !== 100
                        ? `brightness(${videoBrightness}%) contrast(${videoContrast}%)`
                        : undefined,
                  }}
                  className="w-full h-full object-contain cursor-pointer transition-transform duration-200"
                />

                {/* Offscreen helper video for instant timeline hover frame previews */}
                {activeVideoPlayableUrl && (
                  <video
                    ref={previewVideoRef}
                    src={activeVideoPlayableUrl}
                    muted
                    playsInline
                    preload="metadata"
                    className="hidden"
                    aria-hidden="true"
                  />
                )}

                {/* Interactive Multi-Engine Video Decoder Selector + Save MP4/WebM copy button */}
                {!universalDecoding && (
                  <div
                    ref={decoderMenuRef}
                    onClick={(e) => e.stopPropagation()}
                    className={`absolute top-3 left-3 z-30 flex flex-wrap items-center gap-2 transition-opacity duration-200 ${
                      showDecoderMenu || Boolean(universalError) || ((hudVisible || !isPlaying) && videoEngine !== 'native')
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
                        title="Escolher motor de decodificação de vídeo (Automático, FFmpeg.wasm, mpegts.js, servidor, nativo)"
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
                              <p className="text-[11px] text-slate-400">
                                Alterne entre MSE local, FFmpeg.wasm ou servidor se o vídeo não reproduzir.
                              </p>
                            </div>
                          </div>

                          {flvProbeInfo && (
                            <div className="mt-2 px-2 py-1.5 rounded-lg bg-white/5 border border-white/10 text-[11px] text-slate-300 flex items-center justify-between gap-2">
                              <span className="truncate">
                                <strong className="text-blue-300">Codec detectado:</strong>{' '}
                                {flvProbeInfo.summary}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded font-semibold shrink-0 ${
                                  flvProbeInfo.mseCompatible
                                    ? 'bg-blue-500/20 text-blue-300'
                                    : 'bg-amber-500/20 text-amber-300'
                                }`}
                              >
                                {flvProbeInfo.mseCompatible ? 'MSE OK' : 'Requer FFmpeg'}
                              </span>
                            </div>
                          )}

                          <div className="mt-2 space-y-1 max-h-72 overflow-y-auto">
                            {VIDEO_DECODER_OPTIONS.filter((o) => !isDesktopApp() || !o.mode.startsWith('wasm')).map((opt) => {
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
                                        <span className="px-1.5 py-0.5 rounded bg-white/10 text-[11px] font-semibold text-blue-200">
                                          {opt.badge}
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[11px] text-slate-400 leading-snug mt-0.5">
                                      {opt.description}
                                    </p>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                          {/* OPFS Persistent Video Cache status & clear button */}
                          <div className="px-3 py-2 border-t border-white/10 bg-white/[0.03] flex items-center justify-between gap-2 text-[11px]">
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
                      <span className="px-2 py-1 rounded-md bg-amber-500/20 border border-amber-400/40 text-[11px] font-medium text-amber-200">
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
                      {describeUnsupportedCodec(embeddedProbe?.videoCodec) && (
                        <p className="text-xs text-amber-200 pt-1">{describeUnsupportedCodec(embeddedProbe?.videoCodec)}</p>
                      )}
                      {!embeddedProbe && probeState !== 'loading' && (
                        <button
                          type="button"
                          onClick={() => void runProbe()}
                          className="mt-1 text-xs font-medium text-blue-300 underline underline-offset-2"
                        >
                          Descobrir o formato deste vídeo
                        </button>
                      )}
                      {probeState === 'loading' && <p className="text-xs text-slate-400">Analisando o arquivo…</p>}
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {isDesktopApp() ? (
                        <button
                          type="button"
                          onClick={() =>
                            void openFromMediaRoot(entry.path).then((r) => {
                              if (r.result === 'error') onError(r.message || 'Não foi possível abrir em outro programa.');
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white transition-colors"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Abrir no player do Windows</span>
                        </button>
                      ) : (
                        <>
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
                            <span>Tentar via FFmpeg servidor</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {subtitleSearchOpen && (
                  <SubtitleSearchDialog
                    videoName={entry.name}
                    getVideoFile={getVideoFileForHash}
                    onClose={() => setSubtitleSearchOpen(false)}
                    onLoaded={async (file) => {
                      await handleUploadSubtitleFile(file);
                      if (onSaveCompanionFile && canMutate) {
                        try {
                          await onSaveCompanionFile(file.name, file, 'application/x-subrip');
                          flashVideoOsd('Legenda salva ao lado do vídeo');
                        } catch {
                          flashVideoOsd('Legenda carregada (não foi possível salvar na pasta)');
                        }
                      } else {
                        flashVideoOsd('Legenda carregada');
                      }
                    }}
                  />
                )}

                {/* Hidden local subtitle file input */}
                <input
                  ref={subtitleInputRef}
                  type="file"
                  accept=".srt,.vtt,.ass,.ssa"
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

                {/* Series: skip the opening, then offer the next episode near the end */}
                {episodeInfo && currentTime > 3 && currentTime < Math.max(introSkipSec, 30) + 60 && currentTime < introSkipSec && (
                  <div className="absolute right-3 bottom-24 z-30 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        skipIntro();
                      }}
                      className="h-10 px-4 rounded-lg bg-white/95 text-slate-900 text-sm font-semibold shadow-lg hover:bg-white"
                      title="Atalho: I"
                    >
                      Pular abertura
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        markIntroEndHere();
                      }}
                      className="h-10 px-3 rounded-lg bg-black/70 text-white text-xs font-medium hover:bg-black/85"
                      title="Usar o momento atual como fim da abertura desta série"
                    >
                      Abertura termina aqui
                    </button>
                  </div>
                )}
                {episodeInfo &&
                  nextEpisodeEntry &&
                  duration > 120 &&
                  duration - currentTime <= 35 &&
                  dismissedNextEpisodeFor !== entry.path && (
                    <div className="absolute right-3 bottom-24 z-30 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onNavigateMediaEntry?.(nextEpisodeEntry.entry, { autoPlay: true });
                        }}
                        className="inline-flex items-center gap-2 h-11 px-4 rounded-lg bg-white/95 text-slate-900 text-sm font-semibold shadow-lg hover:bg-white"
                      >
                        <SkipForward className="w-4 h-4" />
                        <span>Próximo episódio · {nextEpisodeEntry.code}</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDismissedNextEpisodeFor(entry.path);
                        }}
                        aria-label="Continuar assistindo os créditos"
                        className="w-11 h-11 rounded-lg bg-black/70 text-white flex items-center justify-center hover:bg-black/85"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                {/* 2x Speed Boost & MPV Gesture OSD Pill */}
                {(temp2xBoost || videoOsdHud) && (
                  <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-black/85 border border-white/15 text-white text-xs font-semibold shadow-xl backdrop-blur-md">
                    {temp2xBoost ? (
                      <>
                        <FastForward className="w-3.5 h-3.5 text-amber-400 animate-pulse" />
                        <span>Velocidade 2x</span>
                      </>
                    ) : (
                      <>
                        {(() => {
                          const t = videoOsdHud ?? '';
                          const cls = 'w-3.5 h-3.5 shrink-0';
                          if (/^Silenciado/.test(t)) return <VolumeX className={cls} />;
                          if (/^(Volume|Som ativado)/.test(t)) return <Volume2 className={cls} />;
                          if (/^Brilho/.test(t)) return <SunMedium className={cls} />;
                          if (/^Abertura/.test(t)) return <SkipForward className={cls} />;
                          if (/^(Capítulo|Marcador)/.test(t)) return <Bookmark className={cls} />;
                          if (/^-\d/.test(t)) return <Rewind className={cls} />;
                          if (/^\+\d/.test(t)) return <FastForward className={cls} />;
                          return null;
                        })()}
                        <span className="tabular-nums">{videoOsdHud}</span>
                      </>
                    )}
                  </div>
                )}

                {/* Second subtitle (e.g. original language, for studying) at the top */}
                {activeSecondaryCue && (
                  <div className="pointer-events-none absolute inset-x-4 top-4 z-10 flex justify-center">
                    <div className="max-w-[85%] px-3 py-1 rounded-md bg-black/70 text-amber-200 text-xs sm:text-sm font-medium leading-snug text-center whitespace-pre-line">
                      {activeSecondaryCue.text}
                    </div>
                  </div>
                )}

                {/* Active Subtitle Cue Overlay */}
                {activeSubtitleCue && (
                  <div
                    className={`pointer-events-none absolute inset-x-4 z-10 flex justify-center transition-all duration-200 ${
                      hudVisible || !isPlaying ? 'bottom-24' : 'bottom-8'
                    }`}
                  >
                    <div
                      className={`max-w-[85%] px-3.5 py-1.5 rounded-md font-medium leading-snug text-center whitespace-pre-line ${
                        subtitleAppearance.fontSize === 'lg'
                          ? 'text-base sm:text-xl'
                          : subtitleAppearance.fontSize === 'sm'
                            ? 'text-xs sm:text-sm'
                            : 'text-sm sm:text-base'
                      } ${
                        subtitleAppearance.textColor === 'yellow'
                          ? 'text-amber-300'
                          : subtitleAppearance.textColor === 'cyan'
                            ? 'text-blue-300'
                            : 'text-white'
                      } ${
                        subtitleAppearance.bgMode === 'dark'
                          ? 'bg-black/85 shadow-lg'
                          : subtitleAppearance.bgMode === 'translucent'
                            ? 'bg-black/45 backdrop-blur-xs shadow-md'
                            : 'bg-transparent drop-shadow-[0_2px_4px_rgba(0,0,0,0.95)]'
                      }`}
                    >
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

                {/* Subtitles & audio popover */}
                {showSubtitleMenu && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    role="dialog"
                    aria-label="Legendas e áudio"
                    className="absolute bottom-20 right-3 sm:right-14 z-30 w-[min(20rem,calc(100%-1.5rem))] max-h-[calc(100%-6rem)] overflow-y-auto p-2.5 rounded-xl bg-slate-950/95 text-white border border-white/15 shadow-2xl space-y-1.5 text-xs backdrop-blur-md"
                  >
                    <div className="flex items-center justify-between px-1 pb-1 border-b border-white/10">
                      <span className="font-semibold text-[13px]">Legendas e áudio</span>
                      <button
                        type="button"
                        onClick={() => setShowSubtitleMenu(false)}
                        aria-label="Fechar"
                        className="w-7 h-7 -mr-1 rounded-md flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <p className="px-1 pt-1 text-[11px] font-semibold text-slate-300">Legenda</p>
                    <button
                      type="button"
                      onClick={() => {
                        setSubtitleCues([]);
                        setSubtitleSourceLabel(null);
                        if (episodeSeriesKey) saveSeriesPrefs(episodeSeriesKey, { subtitleLanguage: '' });
                        setShowSubtitleMenu(false);
                      }}
                      className={`w-full flex items-center justify-between px-2 py-1.5 rounded-lg text-left ${
                        subtitleSourceLabel === null ? 'bg-blue-600 text-white' : 'text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      <span>Desativada</span>
                      {subtitleSourceLabel === null && <Check className="w-3.5 h-3.5" />}
                    </button>
                    {subtitleOptions.map((opt) => (
                      <div key={opt.entry.path} className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleLoadSubtitleEntry(opt.entry)}
                          title={opt.entry.name}
                          className={`flex-1 min-w-0 flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left ${
                            subtitleSourceLabel === opt.entry.name ? 'bg-blue-600 text-white' : 'text-slate-200 hover:bg-white/10'
                          }`}
                        >
                          <span className="truncate">{opt.label}</span>
                          {subtitleSourceLabel === opt.entry.name && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleLoadSubtitleEntry(opt.entry, 'secondary')}
                          aria-pressed={secondaryLabel === opt.entry.name}
                          aria-label={`Mostrar ${opt.label} como segunda legenda, no alto`}
                          title="Segunda legenda (no alto da tela)"
                          className={`shrink-0 h-7 px-1.5 rounded-md text-[11px] font-semibold ${
                            secondaryLabel === opt.entry.name ? 'bg-amber-400 text-slate-950' : 'bg-white/10 text-slate-200 hover:bg-white/20'
                          }`}
                        >
                          2ª
                        </button>
                      </div>
                    ))}
                    {subtitleSiblings
                      .filter((sub) => !subtitleOptions.some((o) => o.entry.path === sub.path))
                      .map((sub) => (
                        <button
                          key={sub.path}
                          type="button"
                          onClick={() => void handleLoadSubtitleEntry(sub)}
                          className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left ${
                            subtitleSourceLabel === sub.name ? 'bg-blue-600 text-white' : 'text-slate-400 hover:bg-white/10'
                          }`}
                        >
                          <span className="truncate">{sub.name}</span>
                          {subtitleSourceLabel === sub.name && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      ))}
                    {embeddedProbe?.streams
                      .filter((st) => st.kind === 'subtitle')
                      .map((st) => {
                        const label = `${languageLabel(st.language) ?? st.title ?? `Faixa ${st.index + 1}`}${st.title && languageLabel(st.language) ? ` · ${st.title}` : ''} (no arquivo)`;
                        return (
                          <div key={`emb-s-${st.index}`} className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void loadEmbeddedSubtitle(st.index, st.codec, label)}
                              className={`flex-1 min-w-0 flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left ${
                                subtitleSourceLabel === label ? 'bg-blue-600 text-white' : 'text-slate-200 hover:bg-white/10'
                              }`}
                            >
                              <span className="truncate">{label}</span>
                              {subtitleSourceLabel === label && <Check className="w-3.5 h-3.5 shrink-0" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => void loadEmbeddedSubtitle(st.index, st.codec, label, 'secondary')}
                              aria-label={`Mostrar ${label} como segunda legenda`}
                              title="Segunda legenda (no alto da tela)"
                              className={`shrink-0 h-7 px-1.5 rounded-md text-[11px] font-semibold ${
                                secondaryLabel === label ? 'bg-amber-400 text-slate-950' : 'bg-white/10 text-slate-200 hover:bg-white/20'
                              }`}
                            >
                              2ª
                            </button>
                          </div>
                        );
                      })}
                    {secondaryLabel && (
                      <button
                        type="button"
                        onClick={() => {
                          setSecondaryCues([]);
                          setSecondaryLabel(null);
                        }}
                        className="w-full px-2 py-1.5 rounded-lg text-left text-amber-200 hover:bg-white/10"
                      >
                        Tirar a segunda legenda ({secondaryLabel})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => subtitleInputRef.current?.click()}
                      className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-blue-300 hover:bg-white/10 text-left"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Abrir legenda (.srt, .vtt, .ass)… ou arraste sobre o vídeo</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowSubtitleMenu(false);
                        setSubtitleSearchOpen(true);
                      }}
                      className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-blue-300 hover:bg-white/10 text-left"
                    >
                      <Search className="w-3.5 h-3.5" />
                      <span>Baixar legenda da internet…</span>
                    </button>

                    {(embeddedProbe?.streams.filter((st) => st.kind === 'audio').length ?? 0) > 1 && (
                      <>
                        <p className="px-1 pt-2 border-t border-white/10 text-[11px] font-semibold text-slate-300">Áudio</p>
                        {embeddedProbe!.streams
                          .filter((st) => st.kind === 'audio')
                          .map((st) => (
                            <button
                              key={`emb-a-${st.index}`}
                              type="button"
                              onClick={() => switchAudioTrack(st.index)}
                              title={st.detail}
                              className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left ${
                                activeAudioStream === st.index ? 'bg-blue-600 text-white' : 'text-slate-200 hover:bg-white/10'
                              }`}
                            >
                              <span className="truncate">
                                {languageLabel(st.language) ?? `Faixa ${st.index + 1}`}
                                {st.title ? ` · ${st.title}` : ''}
                              </span>
                              {activeAudioStream === st.index && <Check className="w-3.5 h-3.5 shrink-0" />}
                            </button>
                          ))}
                      </>
                    )}

                    {(embeddedProbe?.chapters.length ?? 0) > 1 && (
                      <>
                        <p className="px-1 pt-2 border-t border-white/10 text-[11px] font-semibold text-slate-300">Capítulos</p>
                        {embeddedProbe!.chapters.map((ch, i) => (
                          <button
                            key={`ch-l-${i}`}
                            type="button"
                            onClick={() => {
                              if (videoRef.current) videoRef.current.currentTime = ch.start;
                              setCurrentTime(ch.start);
                            }}
                            className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left text-slate-200 hover:bg-white/10"
                          >
                            <span className="truncate">{ch.title}</span>
                            <span className="tabular-nums text-slate-400">{formatMediaTime(ch.start)}</span>
                          </button>
                        ))}
                      </>
                    )}

                    {!embeddedProbe && (
                      <button
                        type="button"
                        disabled={probeState === 'loading'}
                        onClick={() => void runProbe()}
                        className="w-full mt-1 px-2 py-1.5 rounded-lg border border-white/15 text-left text-slate-200 hover:bg-white/10 disabled:opacity-60"
                      >
                        {probeState === 'loading'
                          ? 'Procurando faixas no arquivo…'
                          : probeState === 'error'
                            ? 'Não foi possível ler as faixas. Tentar de novo'
                            : 'Procurar áudios, legendas e capítulos dentro do arquivo'}
                      </button>
                    )}

                    {subtitleCues.length > 0 && (
                      <div className="border-t border-white/10 mt-1.5 pt-2 px-1 space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] text-slate-400">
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
                            className="h-6 rounded bg-white/10 hover:bg-white/20 text-[11px] font-mono text-white"
                          >
                            -0.5s
                          </button>
                          <button
                            type="button"
                            onClick={() => setSubtitleOffsetSec(0)}
                            className="h-6 rounded bg-white/10 hover:bg-white/20 text-[11px] text-slate-200"
                          >
                            0.0s
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setSubtitleOffsetSec((v) => Math.round((v + 0.5) * 10) / 10)
                            }
                            className="h-6 rounded bg-white/10 hover:bg-white/20 text-[11px] font-mono text-white"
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
                      <span className="font-semibold">Imagem do vídeo</span>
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
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-[11px] tabular-nums"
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
                    {/* Hover timestamp + frame preview pill */}
                    {hoverTime && (
                      <div
                        style={{
                          left: `${
                            hoverPreviewUrl
                              ? Math.max(10, Math.min(90, hoverTime.pct))
                              : hoverTime.pct
                          }%`,
                        }}
                        className={`pointer-events-none absolute -translate-x-1/2 rounded-lg bg-black/92 border border-white/15 shadow-2xl overflow-hidden flex flex-col items-center ${
                          hoverPreviewUrl ? '-top-[108px] p-1 gap-1' : '-top-7 px-1.5 py-0.5'
                        }`}
                      >
                        {hoverPreviewUrl && (
                          <img
                            src={hoverPreviewUrl}
                            alt=""
                            className="w-36 aspect-video object-cover rounded"
                          />
                        )}
                        <span className="text-[11px] tabular-nums text-white leading-tight px-1">
                          {formatMediaTime(hoverTime.time)}
                        </span>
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

                    {/* Chapters stored inside the file */}
                    {duration > 0 &&
                      (embeddedProbe?.chapters ?? []).map((ch, i) =>
                        i === 0 && ch.start < 0.5 ? null : (
                          <span
                            key={`ch-${i}`}
                            aria-hidden="true"
                            title={ch.title}
                            style={{ left: `${Math.min(100, (ch.start / duration) * 100)}%` }}
                            className="pointer-events-none absolute top-0 bottom-0 w-0.5 -translate-x-1/2 bg-black/70 z-[5]"
                          />
                        )
                      )}

                    {/* Chapter / Bookmark Gold Pins on Timeline */}
                    {duration > 0 &&
                      videoBookmarks.map((bm) => {
                        const pct = Math.max(
                          0,
                          Math.min(100, (bm.timeSec / duration) * 100)
                        );
                        return (
                          <button
                            key={bm.id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (videoRef.current) {
                                videoRef.current.currentTime = bm.timeSec;
                              }
                              setCurrentTime(bm.timeSec);
                            }}
                            style={{ left: `${pct}%` }}
                            title={`${bm.label} (${formatMediaTime(bm.timeSec)})`}
                            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2 h-3 rounded-xs bg-amber-400 hover:bg-amber-300 border border-slate-950 shadow-sm z-10 transition-transform hover:scale-125"
                          />
                        );
                      })}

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
                        <span className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-white/10 text-[11px] tabular-nums text-slate-200 whitespace-nowrap shrink-0">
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
                        className="ml-1 text-[11px] tabular-nums text-slate-200 hover:text-white whitespace-nowrap shrink-0"
                        title="Clique para alternar tempo decorrido / restante"
                      >
                        {showRemaining
                          ? `-${formatMediaTime(Math.max(0, duration - currentTime))}`
                          : formatMediaTime(currentTime)}{' '}
                        / {formatMediaTime(duration)}
                      </button>
                    </div>

                    <div className="relative flex items-center gap-1">
                      {/* Speed */}
                      <select
                        value={playbackRate}
                        onChange={(e) => setPlaybackRate(Number(e.target.value))}
                        aria-label="Velocidade de reprodução"
                        className="h-8 px-1.5 rounded-md bg-transparent hover:bg-white/15 text-[12px] tabular-nums text-white focus:outline-none cursor-pointer"
                      >
                        {VIDEO_SPEEDS.map((r) => (
                          <option key={r} value={r} className="bg-slate-900 text-white">
                            {r === 1 ? 'Normal' : `${r}×`}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => {
                          setShowVideoTune(false);
                          setShowMoreVideoControls(false);
                          setShowSubtitleMenu((s) => !s);
                        }}
                        aria-pressed={showSubtitleMenu}
                        className={`p-1.5 rounded-lg transition-colors shrink-0 ${
                          showSubtitleMenu || subtitleCues.length > 0 ? 'text-blue-300' : 'text-slate-200'
                        } hover:bg-white/15`}
                        title={subtitleSourceLabel ? `Legenda: ${subtitleSourceLabel}` : 'Legendas e áudio'}
                        aria-label="Legendas"
                      >
                        <Captions className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowSubtitleMenu(false);
                          setShowMoreVideoControls((v) => !v);
                        }}
                        aria-haspopup="menu"
                        aria-expanded={showMoreVideoControls}
                        aria-label="Mais opções do vídeo"
                        title="Mais opções"
                        className={`p-1.5 rounded-lg transition-colors shrink-0 hover:bg-white/15 ${showMoreVideoControls ? 'bg-white/15 text-white' : 'text-slate-200'}`}
                      >
                        <MoreHorizontal className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => void toggleFullscreen()}
                        className="p-1.5 rounded-lg hover:bg-white/15 text-slate-200 transition-colors shrink-0"
                        title="Tela cheia (F)"
                        aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
                      >
                        {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Expand className="w-4 h-4" />}
                      </button>

                      {showMoreVideoControls && (
                        <div
                          role="menu"
                          aria-label="Mais opções do vídeo"
                          onClick={(e) => e.stopPropagation()}
                          className="absolute bottom-full right-0 mb-2 z-40 w-64 max-h-[60vh] overflow-y-auto py-1.5 rounded-xl bg-slate-950/95 border border-white/10 text-white text-[13px] shadow-2xl backdrop-blur-md"
                        >
                          {(() => {
                            const item = (
                              key: string,
                              icon: ReactNode,
                              label: string,
                              onSelect: () => void,
                              opts: { checked?: boolean; hint?: string; danger?: boolean } = {}
                            ) => (
                              <button
                                key={key}
                                type="button"
                                role={opts.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                                aria-checked={opts.checked}
                                onClick={() => {
                                  onSelect();
                                  if (opts.checked === undefined) setShowMoreVideoControls(false);
                                }}
                                className={`w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-white/10 focus:bg-white/10 focus:outline-none ${opts.danger ? 'text-red-300' : ''}`}
                              >
                                <span className="w-4 h-4 shrink-0 flex items-center justify-center text-slate-300">{icon}</span>
                                <span className="flex-1">{label}</span>
                                {opts.hint && <kbd className="text-[11px] font-mono text-slate-400">{opts.hint}</kbd>}
                                {opts.checked && <Check className="w-3.5 h-3.5 text-blue-300" />}
                              </button>
                            );
                            const nativePip = typeof document !== 'undefined' && 'pictureInPictureEnabled' in document;
                            return (
                              <>
                                {onToggleAutoPlayNextVideo &&
                                  item('auto', <ListVideo className="w-4 h-4" />, 'Tocar o próximo sozinho', onToggleAutoPlayNextVideo, { checked: autoPlayNextVideo })}
                                {videoQueue.length > 1 &&
                                  item('shuffle', <Shuffle className="w-4 h-4" />, 'Ordem aleatória', toggleShuffleVideoQueue, { checked: shuffleVideoQueue })}
                                {item('loop', <Repeat className="w-4 h-4" />, 'Repetir este vídeo', () => setLoopMedia((l) => !l), { checked: loopMedia })}
                                {videoQueue.length > 1 && !isFullscreen &&
                                  item('queue', <ListVideo className="w-4 h-4" />, 'Mostrar fila ao lado', toggleVideoQueuePanel, { checked: showVideoQueuePanel })}
                                <div role="separator" className="my-1 border-t border-white/10" />
                                <div role="group" aria-label="Repetir um trecho" className="px-3 py-1.5">
                                  <p aria-hidden="true" className="text-[11px] text-slate-400 mb-1">Repetir um trecho</p>
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setLoopA(currentTime);
                                        if (loopB !== null && loopB <= currentTime) setLoopB(null);
                                      }}
                                      className={`flex-1 h-8 rounded-md text-[12px] tabular-nums ${loopA !== null ? 'bg-blue-600 text-white' : 'bg-white/10 hover:bg-white/15'}`}
                                    >
                                      Início{loopA !== null ? ` ${formatMediaTime(loopA)}` : ''}
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        if (loopA === null) setLoopA(0);
                                        setLoopB(currentTime);
                                      }}
                                      className={`flex-1 h-8 rounded-md text-[12px] tabular-nums ${loopB !== null ? 'bg-blue-600 text-white' : 'bg-white/10 hover:bg-white/15'}`}
                                    >
                                      Fim{loopB !== null ? ` ${formatMediaTime(loopB)}` : ''}
                                    </button>
                                    {(loopA !== null || loopB !== null) && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setLoopA(null);
                                          setLoopB(null);
                                        }}
                                        role="menuitem"
                                        aria-label="Limpar trecho"
                                        className="w-8 h-8 rounded-md bg-white/10 hover:bg-white/15 flex items-center justify-center"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                                <div role="separator" className="my-1 border-t border-white/10" />
                                {item('tune', <SunMedium className="w-4 h-4" />, 'Brilho, contraste e rotação', () => {
                                  setShowSubtitleMenu(false);
                                  setShowVideoTune(true);
                                })}
                                {item('shot', <Camera className="w-4 h-4" />, 'Salvar foto da cena', () => void handleCaptureVideoFrame())}
                                {onEnterVideoPip
                                  ? item('pip', <PictureInPicture2 className="w-4 h-4" />, 'Janela flutuante', () => {
                                      const v = videoRef.current;
                                      if (v) v.pause();
                                      const handedOffSession = universalSessionIdRef.current ?? undefined;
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
                                    })
                                  : nativePip && item('pip', <PictureInPicture2 className="w-4 h-4" />, 'Janela flutuante', () => void togglePictureInPicture())}
                                {onEnterVideoPip && nativePip &&
                                  item('pip-native', <MonitorUp className="w-4 h-4" />, 'Janela flutuante do sistema', () => void togglePictureInPicture())}
                                {item('cinema', <RectangleHorizontal className="w-4 h-4" />, 'Modo cinema', () => setCinemaMode((c) => !c), { checked: cinemaMode, hint: 'T' })}
                                {canMutate && onRequestDeleteEntry && (
                                  <>
                                    <div role="separator" className="my-1 border-t border-white/10" />
                                    {item('delete', <Trash2 className="w-4 h-4" />, 'Excluir este vídeo', () => onRequestDeleteEntry(entry), { danger: true })}
                                  </>
                                )}
                              </>
                            );
                          })()}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Live size badge while dragging */}
              {isResizingPlayer && playerCustomSize && !isFullscreen && (
                <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-40 px-2.5 py-1 rounded-lg bg-slate-950/90 border border-blue-500/70 text-white text-[11px] tabular-nums shadow-lg">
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
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 py-1 text-xs text-slate-500 dark:text-slate-400">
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
                        {universalStream.live ? ' · convertendo, já pode assistir' : ''}
                      </span>
                    </>
                  )}
                  {!universalStream && wasmVideoResult && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-[11px] font-medium text-blue-600 dark:text-blue-400">
                        {wasmVideoResult.mode === 'wasm-remux'
                          ? 'FFmpeg.wasm Remux (MP4)'
                          : wasmVideoResult.mode === 'wasm-webm'
                            ? 'FFmpeg.wasm WebM (VP8)'
                            : wasmVideoResult.audioDropped
                              ? 'FFmpeg.wasm H.264 (só vídeo)'
                              : 'FFmpeg.wasm H.264/AAC'}
                        {wasmFromOpfsCache ? ' · já convertido antes' : ''}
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
                      className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-[12px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
                      title="Decodificar com leitor universal FFmpeg / WebAssembly (útil para codecs sem som ou formatos legados)"
                    >
                      {universalDecoding ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                      ) : (
                        <Film className="w-3.5 h-3.5" />
                      )}
                      <span>Converter para tocar</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleCaptureVideoFrame()}
                    className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-[12px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    title="Salvar o quadro atual do vídeo como foto .png na mesma pasta"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>Foto da cena</span>
                  </button>

                  <button
                    type="button"
                    onClick={toggleVideoQueuePanel}
                    className={`inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-[12px] font-medium transition-colors ${
                      showVideoQueuePanel
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    title={
                      showVideoQueuePanel
                        ? 'Ocultar painel de fila e pastas de vídeos'
                        : 'Mostrar fila e navegador de pastas de vídeos ao lado'
                    }
                    aria-pressed={showVideoQueuePanel}
                  >
                    <ListVideo className="w-3.5 h-3.5" />
                    <span>Fila ({videoQueue.length})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowVideoProDrawer((s) => !s)}
                    className={`inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-[12px] font-medium transition-colors ${
                      showVideoProDrawer || videoBookmarks.length > 0
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    title="Marcar capítulos no vídeo, ajustar atraso/estilo da legenda e exportar trecho loop A-B"
                  >
                    <Bookmark className="w-3.5 h-3.5" />
                    <span>
                      Marcadores
                      {videoBookmarks.length > 0 ? ` (${videoBookmarks.length})` : ''}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void generateStoryboard()}
                    className={`inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-[12px] font-medium transition-colors ${
                      showStoryboard
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    title="Gerar tira de cenas clicável ao longo do vídeo"
                  >
                    <Film className="w-3.5 h-3.5" />
                    <span>Cenas</span>
                  </button>

                  <button
                    type="button"
                    disabled={mediaExportBusy}
                    onClick={() => void runMediaConversionOrTrim('full-mp3')}
                    className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-[12px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
                    title="Converter áudio do vídeo para .mp3 diretamente na mesma pasta"
                  >
                    {mediaExportBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <AudioLines className="w-3.5 h-3.5" />
                    )}
                    <span>Extrair áudio (MP3)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (trimEndSec <= 0 && duration > 0) {
                        setTrimEndSec(Math.round(duration * 10) / 10);
                      }
                      setShowMediaTrimPanel((s) => !s);
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-[12px] font-medium transition-colors ${
                      showMediaTrimPanel
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Scissors className="w-3.5 h-3.5" />
                    <span>Recortar</span>
                  </button>

                  {canMutate && onRequestDeleteEntry && (
                    <button
                      type="button"
                      onClick={() => onRequestDeleteEntry(entry)}
                      className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-[12px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                      title="Excluir este vídeo"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Excluir</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Video Chapters, Subtitle Sync & Loop A-B Clip Export Drawer */}
              {showVideoProDrawer && (
                <VideoProControlsDrawer
                  currentTime={currentTime}
                  bookmarks={videoBookmarks}
                  onAddBookmark={(timeSec, label) =>
                    addVideoBookmark(timeSec, label)
                  }
                  onRemoveBookmark={removeVideoBookmark}
                  onSeekTo={(timeSec) => {
                    if (videoRef.current) {
                      videoRef.current.currentTime = timeSec;
                    }
                    setCurrentTime(timeSec);
                  }}
                  subtitleSettings={subtitleAppearance}
                  onChangeSubtitleSettings={(next) => {
                    setSubtitleAppearance(next);
                    setSubtitleOffsetSec(next.delaySec);
                  }}
                  hasSubtitles={subtitleCues.length > 0}
                  abLoopA={loopA}
                  abLoopB={loopB}
                  onExportAbLoopClip={
                    loopA !== null && loopB !== null && loopB > loopA + 0.5
                      ? () => {
                          setTrimStartSec(Math.round(loopA * 10) / 10);
                          setTrimEndSec(Math.round(loopB * 10) / 10);
                          setShowMediaTrimPanel(true);
                          setTimeout(() => {
                            void runMediaConversionOrTrim('trim-mp4');
                          }, 50);
                        }
                      : undefined
                  }
                  exportingAbClip={mediaExportBusy}
                />
              )}

              {/* Video Storyboard Strip (Cenas) */}
              {showStoryboard && (
                <VideoStoryboardStrip
                  loading={storyboardLoading}
                  frames={storyboardFrames}
                  onSeekToFrame={(timeSec) => {
                    if (videoRef.current) {
                      videoRef.current.currentTime = timeSec;
                    }
                    setCurrentTime(timeSec);
                  }}
                  onClose={() => setShowStoryboard(false)}
                />
              )}

              {(showMediaTrimPanel || mediaExportBusy || mediaExportDoneMsg) && (
                <MediaTrimPanel
                  variant="video"
                  showPanel={showMediaTrimPanel}
                  maxDuration={activeMediaDuration}
                  currentTime={currentTime}
                  trimStartSec={trimStartSec}
                  trimEndSec={trimEndSec}
                  trimBitrate={trimBitrate}
                  exportBusy={mediaExportBusy}
                  exportPct={mediaExportPct}
                  exportLabel={mediaExportLabel}
                  exportDoneMsg={mediaExportDoneMsg}
                  onChangeTrimStart={setTrimStartSec}
                  onChangeTrimEnd={setTrimEndSec}
                  onChangeTrimBitrate={setTrimBitrate}
                  onRunAction={(mode) => void runMediaConversionOrTrim(mode)}
                  onCancelExport={() => mediaExportAbortRef.current?.abort()}
                  onDismissDoneMsg={() => setMediaExportDoneMsg(null)}
                />
              )}
              </div>

              {/* Side Panel: Fila & Navegador de Pastas de Vídeos */}
              {showVideoQueuePanel && !isFullscreen && (
                <VideoQueuePanel
                  entry={entry}
                  videoQueue={videoQueue}
                  currentVideoIndex={currentVideoIndex}
                  nextVideoEntry={nextVideoEntry}
                  upcomingVideos={upcomingVideos}
                  previousVideos={previousVideos}
                  queueSearchQuery={queueSearchQuery}
                  onQueueSearchQueryChange={setQueueSearchQuery}
                  currentTime={currentTime}
                  duration={duration}
                  progressPct={progressPct}
                  workspaceKey={workspaceKey}
                  thumbRefreshTick={thumbRefreshTick}
                  mediaResumeMap={mediaResumeMap}
                  autoPlayNextVideo={autoPlayNextVideo}
                  onToggleAutoPlayNextVideo={onToggleAutoPlayNextVideo}
                  shuffleQueue={shuffleVideoQueue}
                  onToggleShuffleQueue={toggleShuffleVideoQueue}
                  onToggleQueuePanel={toggleVideoQueuePanel}
                  onSelectVideo={(item) =>
                    onNavigateMediaEntry?.(item, { autoPlay: true })
                  }
                  rootName={rootName}
                  browseFolderPaths={browseFolderPaths}
                  allVideoEntries={allVideoEntries}
                  onBrowseDirectory={onBrowseAudioDirectory}
                />
              )}
            </div>
          ) : isAudio ? (
            musicState && musicControls ? (() => {
              const activeTrackItem = musicState.activeTrack ?? entry;
              const coverUrl = musicState.activeTrackMeta?.coverDataUrl;
              const trackTitle =
                musicState.activeTrackMeta?.title ||
                musicState.activeTrack?.name ||
                entry.name;
              const trackArtist = musicState.activeTrackMeta?.artist;
              const trackAlbum = musicState.activeTrackMeta?.album;
              const currentTrackIdx = musicState.queue.findIndex(
                (q) => q.path === activeTrackItem.path
              );
              const normalizedSearch = audioQueueSearch.trim().toLowerCase();
              const searchFilteredQueue = normalizedSearch
                ? musicState.queue.filter(
                    (item) =>
                      item.name.toLowerCase().includes(normalizedSearch) ||
                      (item.parentPath ?? '').toLowerCase().includes(normalizedSearch)
                  )
                : musicState.queue;
              const filteredQueue =
                audioSmartFilter === 'liked'
                  ? searchFilteredQueue.filter((t) => likedPaths.has(t.path))
                  : audioSmartFilter === 'most-played'
                    ? [...searchFilteredQueue].sort(
                        (a, b) =>
                          (audioStatsMap[b.path]?.count ?? 0) -
                          (audioStatsMap[a.path]?.count ?? 0)
                      )
                    : audioSmartFilter === 'recent'
                      ? [...searchFilteredQueue].sort(
                          (a, b) =>
                            (audioStatsMap[b.path]?.lastPlayedAt ?? 0) -
                            (audioStatsMap[a.path]?.lastPlayedAt ?? 0)
                        )
                      : searchFilteredQueue;
              const isActiveTrackLiked = likedPaths.has(activeTrackItem.path);

              return (
                <div className="w-full h-full flex flex-col lg:flex-row bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white overflow-hidden">
                  {/* Hidden file inputs for .lrc lyrics and MP3 cover art */}
                  <input
                    ref={lrcFileInputRef}
                    type="file"
                    accept=".lrc,.txt"
                    className="hidden"
                    onChange={(e) => void handleUploadLrcFile(e)}
                  />
                  <input
                    ref={coverImageInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => void handlePickCoverImage(e)}
                  />

                  {/* LEFT STAGE: Spotify Now Playing Studio (centered vertically & horizontally) */}
                  <div className="flex-1 min-w-0 overflow-y-auto relative flex flex-col">
                    {/* Ambient Cover Wash */}
                    <div
                      className="pointer-events-none absolute inset-x-0 top-0 h-80 overflow-hidden"
                      aria-hidden="true"
                    >
                      {coverUrl ? (
                        <img
                          src={coverUrl}
                          alt=""
                          className="w-full h-full object-cover scale-110 blur-3xl opacity-20 dark:opacity-30 saturate-150"
                        />
                      ) : (
                        <div className="w-full h-full bg-gradient-to-b from-[var(--ld-player-accent)]/15 via-blue-500/10 dark:from-[var(--ld-player-accent)]/18 dark:via-slate-900/30 to-transparent" />
                      )}
                      <div className="absolute inset-0 bg-gradient-to-b from-slate-50/35 via-slate-50/85 to-slate-50 dark:from-slate-950/25 dark:via-slate-950/80 dark:to-slate-950" />
                    </div>

                    <div className="relative z-10 w-full flex-1 flex flex-col justify-center">
                      <div className="w-full max-w-[820px] mx-auto px-6 sm:px-10 py-6 sm:py-8 space-y-6">
                      {/* Hero Track Header */}
                      <div className="flex flex-col sm:flex-row items-center sm:items-end gap-5 sm:gap-6">
                        <div className="relative w-40 h-40 sm:w-48 sm:h-48 rounded-lg overflow-hidden shadow-[0_16px_40px_rgba(15,23,42,0.14)] dark:shadow-[0_16px_48px_rgba(0,0,0,0.65)] shrink-0 bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/10">
                          {coverUrl ? (
                            <img
                              src={coverUrl}
                              alt=""
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full bg-gradient-to-br from-slate-100 via-slate-50 to-white dark:from-slate-800 dark:via-slate-900 dark:to-slate-950 flex items-center justify-center">
                              <Disc3
                                className={`w-20 h-20 text-blue-600 dark:text-[var(--ld-player-accent)] ${
                                  musicState.isPlaying ? 'animate-spin' : ''
                                }`}
                                style={
                                  musicState.isPlaying
                                    ? { animationDuration: '8s' }
                                    : undefined
                                }
                              />
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1 text-center sm:text-left space-y-2.5 w-full">
                          <div className="flex items-center justify-center sm:justify-start gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                            <SpotifyEqBars isPlaying={musicState.isPlaying} />
                            <span>
                              {isActiveAudioOpus
                                ? 'Áudio Opus Local'
                                : musicState.isPlaying
                                  ? 'Tocando agora'
                                  : 'Pausado'}
                            </span>
                            {musicState.queue.length > 1 && currentTrackIdx >= 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums text-slate-700 dark:text-slate-200">
                                  Faixa {currentTrackIdx + 1}/{musicState.queue.length}
                                </span>
                              </>
                            )}
                          </div>

                          <h3
                            className="text-2xl sm:text-3xl xl:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white leading-tight line-clamp-2"
                            title={trackTitle}
                          >
                            {trackTitle}
                          </h3>

                          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-2 gap-y-1 text-xs sm:text-sm text-slate-500 dark:text-slate-400 tabular-nums">
                            {trackArtist && (
                              <span className="font-semibold text-slate-900 dark:text-white">
                                {trackArtist}
                              </span>
                            )}
                            {trackAlbum && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{trackAlbum}</span>
                              </>
                            )}
                            {trackArtist && <span aria-hidden="true">·</span>}
                            <span className="truncate max-w-[240px]">
                              {activeTrackItem.parentPath || 'Pasta raiz'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{formatBytes(activeTrackItem.size)}</span>
                          </div>

                          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1.5">
                            {onMinimizeMusicEditor && (
                              <button
                                type="button"
                                onClick={() => {
                                  musicControls.setSurfaceMode('dock');
                                  onMinimizeMusicEditor();
                                }}
                                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[var(--ld-player-accent)] hover:bg-[var(--ld-player-accent-hover)] active:scale-[0.98] text-slate-950 text-xs font-semibold transition-all whitespace-nowrap shrink-0 shadow-md"
                                title="Continuar tocando na barra inferior enquanto navega ou troca de aba"
                              >
                                <Minimize2 className="w-3.5 h-3.5" />
                                <span>Segundo plano</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                musicControls.setSurfaceMode('pip');
                                onMinimizeMusicEditor?.();
                              }}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white dark:bg-white/10 hover:bg-slate-100 dark:hover:bg-white/15 border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-700 dark:text-white shadow-xs dark:shadow-none transition-colors whitespace-nowrap shrink-0"
                              title="Abrir como miniplayer flutuante Picture-in-Picture"
                            >
                              <PictureInPicture2 className="w-3.5 h-3.5 text-blue-600 dark:text-[var(--ld-player-accent)]" />
                              <span>Miniplayer PiP</span>
                            </button>
                            {onOpenNowPlaying && (
                              <button
                                type="button"
                                onClick={onOpenNowPlaying}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white dark:bg-white/10 hover:bg-slate-100 dark:hover:bg-white/15 border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-700 dark:text-white shadow-xs dark:shadow-none transition-colors whitespace-nowrap shrink-0"
                                title="Capa grande, letra e controles em tela cheia"
                              >
                                <Maximize2 className="w-3.5 h-3.5 text-blue-600 dark:text-[var(--ld-player-accent)]" />
                                <span>Tela cheia</span>
                              </button>
                            )}
                            {onOpenMusicLibrary && (
                              <button
                                type="button"
                                onClick={onOpenMusicLibrary}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white dark:bg-white/10 hover:bg-slate-100 dark:hover:bg-white/15 border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-700 dark:text-white shadow-xs dark:shadow-none transition-colors whitespace-nowrap shrink-0"
                                title="Artistas, álbuns, gêneros e playlists"
                              >
                                <Library className="w-3.5 h-3.5 text-blue-600 dark:text-[var(--ld-player-accent)]" />
                                <span>Biblioteca</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => toggleLikeTrack(activeTrackItem.path)}
                              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                                isActiveTrackLiked
                                  ? 'bg-rose-500/15 border-rose-500/40 text-rose-600 dark:text-rose-400'
                                  : 'bg-white dark:bg-white/10 hover:bg-rose-50 dark:hover:bg-rose-500/15 border-slate-200 dark:border-white/10 text-slate-700 dark:text-white'
                              }`}
                              title={
                                isActiveTrackLiked
                                  ? 'Remover das músicas curtidas'
                                  : 'Adicionar às músicas curtidas'
                              }
                            >
                              <Heart
                                className={`w-3.5 h-3.5 ${
                                  isActiveTrackLiked
                                    ? 'fill-rose-500 text-rose-500'
                                    : ''
                                }`}
                              />
                              <span>{isActiveTrackLiked ? 'Curtida' : 'Curtir'}</span>
                            </button>
                            {canMutate && onRequestMoveEntry && (
                              <button
                                type="button"
                                onClick={() =>
                                  onRequestMoveEntry(activeTrackItem)
                                }
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white dark:bg-white/10 hover:bg-blue-50 dark:hover:bg-blue-500/20 border border-slate-200 dark:border-white/10 hover:border-blue-300 dark:hover:border-blue-400/40 text-xs font-semibold text-slate-700 dark:text-slate-100 hover:text-blue-700 dark:hover:text-blue-200 shadow-xs dark:shadow-none transition-colors whitespace-nowrap shrink-0"
                                title="Mover esta música para outra pasta ou criar nova pasta no HD"
                              >
                                <FolderInput className="w-3.5 h-3.5 text-blue-600 dark:text-blue-300" />
                                <span>Mover p/ pasta</span>
                              </button>
                            )}
                            {canMutate && onRequestDeleteEntry && (
                              <button
                                type="button"
                                onClick={() =>
                                  onRequestDeleteEntry(activeTrackItem)
                                }
                                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-white dark:bg-white/5 hover:bg-red-50 dark:hover:bg-red-500/20 border border-slate-200 dark:border-white/10 hover:border-red-300 dark:hover:border-red-500/40 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-300 transition-colors whitespace-nowrap shrink-0"
                                title="Excluir esta música do HD"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Excluir</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Spotify Primary Transport & Scrubber Console */}
                      <div className="rounded-2xl bg-white dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4 shadow-sm dark:shadow-xl">
                        {/* Interactive Waveform Scrubber + Linear Slider */}
                        <div className="space-y-2">
                          <AudioWaveformScrubber
                            entry={activeTrackItem}
                            currentTime={musicState.currentTime}
                            duration={musicState.duration}
                            onSeek={(val) => musicControls.seekTo(val)}
                            skipSilenceEnabled={musicState.dsp.skipSilenceEnabled}
                          />
                          <SpotifySlider
                            value={Math.min(
                              musicState.currentTime,
                              musicState.duration || 0
                            )}
                            min={0}
                            max={Math.max(0.1, musicState.duration)}
                            step={0.25}
                            onChange={(val) => musicControls.seekTo(val)}
                            ariaLabel="Progresso da faixa"
                          />
                          <div className="flex items-center justify-between text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                            <span>{formatPlayerTime(musicState.currentTime)}</span>
                            <span>{formatPlayerTime(musicState.duration)}</span>
                          </div>
                        </div>

                        {/* Transport Row */}
                        <div className="flex flex-wrap items-center justify-between gap-4">
                          {/* Left: Shuffle / Repeat / Auto */}
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={musicControls.toggleShuffle}
                              className={`relative p-2 rounded-full transition-colors ${
                                musicState.shuffle
                                  ? 'text-blue-600 dark:text-[var(--ld-player-accent)] hover:text-blue-700 dark:hover:text-[var(--ld-player-accent-hover)]'
                                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/5'
                              }`}
                              title="Ordem aleatória"
                              aria-label="Ordem aleatória"
                            >
                              <Shuffle className="w-4 h-4" />
                              {musicState.shuffle && (
                                <span className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-blue-600 dark:bg-[var(--ld-player-accent)]" />
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={musicControls.toggleLoopTrack}
                              className={`relative p-2 rounded-full transition-colors ${
                                musicState.loopTrack
                                  ? 'text-blue-600 dark:text-[var(--ld-player-accent)] hover:text-blue-700 dark:hover:text-[var(--ld-player-accent-hover)]'
                                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/5'
                              }`}
                              title="Repetir faixa atual"
                              aria-label="Repetir faixa atual"
                            >
                              <Repeat className="w-4 h-4" />
                              {musicState.loopTrack && (
                                <span className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-blue-600 dark:bg-[var(--ld-player-accent)]" />
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={musicControls.toggleAutoPlayNext}
                              className={`relative inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                                musicState.autoPlayNext
                                  ? 'bg-blue-500/15 dark:bg-[var(--ld-player-accent)]/15 text-blue-700 dark:text-[var(--ld-player-accent)]'
                                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/5'
                              }`}
                              title="Continuar reproduzindo fila automaticamente"
                            >
                              <ListMusic className="w-3.5 h-3.5" />
                              <span>Auto</span>
                            </button>
                          </div>

                          {/* Center: Prev / Iconic Contrast Play-Pause / Next */}
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={musicControls.playPrev}
                              className="p-2.5 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
                              title="Música anterior"
                              aria-label="Música anterior"
                            >
                              <SkipBack className="w-5 h-5 fill-current" />
                            </button>
                            <button
                              type="button"
                              onClick={musicControls.togglePlay}
                              className="w-14 h-14 rounded-full bg-slate-900 dark:bg-white hover:scale-105 active:scale-95 text-white dark:text-slate-950 flex items-center justify-center shadow-[0_8px_20px_rgba(15,23,42,0.22)] dark:shadow-[0_8px_24px_rgba(0,0,0,0.45)] transition-transform"
                              title={musicState.isPlaying ? 'Pausar' : 'Reproduzir'}
                              aria-label={musicState.isPlaying ? 'Pausar' : 'Reproduzir'}
                            >
                              {musicState.isPlaying ? (
                                <Pause className="w-6 h-6 fill-current" />
                              ) : (
                                <Play className="w-6 h-6 fill-current ml-0.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={musicControls.playNext}
                              className="p-2.5 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
                              title="Próxima música"
                              aria-label="Próxima música"
                            >
                              <SkipForward className="w-5 h-5 fill-current" />
                            </button>
                          </div>

                          {/* Right: Volume + Speed */}
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={musicControls.toggleMute}
                              className="p-1.5 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
                              title={musicState.muted ? 'Ativar som' : 'Silenciar'}
                              aria-label={musicState.muted ? 'Ativar som' : 'Silenciar'}
                            >
                              {musicState.muted || musicState.volume === 0 ? (
                                <VolumeX className="w-4 h-4 text-slate-400 dark:text-slate-500" />
                              ) : (
                                <Volume2 className="w-4 h-4" />
                              )}
                            </button>
                            <SpotifySlider
                              value={musicState.muted ? 0 : musicState.volume}
                              min={0}
                              max={1}
                              step={0.02}
                              onChange={(val) => musicControls.setVolume(val)}
                              ariaLabel="Volume"
                              className="w-24"
                            />
                            <select
                              value={musicState.playbackRate}
                              onChange={(e) =>
                                musicControls.setPlaybackRate(Number(e.target.value))
                              }
                              aria-label="Velocidade"
                              className="h-7 px-2 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-xs font-mono text-slate-800 dark:text-white focus:outline-none focus:ring-1 focus:ring-[var(--ld-player-accent)]"
                            >
                              {[0.75, 1, 1.25, 1.5, 2].map((r) => (
                                <option
                                  key={r}
                                  value={r}
                                  className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                                >
                                  {r}x
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {/* Live Spotify-Green Spectrum Visualizer */}
                        <div className="pt-1">
                          <canvas
                            ref={spectrumCanvasRef}
                            width={640}
                            height={52}
                            className="w-full h-12 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                            aria-label="Espectro de frequências em tempo real"
                          />
                        </div>

                        {/* Studio DSP Effects Bar (Sub-Bass, 8D Spatial, Nightcore, Slowed, Auto-Gain, Crossfade, Skip Silence) */}
                        <MusicStudioDspBar
                          dsp={musicState.dsp}
                          onChangeDsp={musicControls.setDsp}
                          onChangePlaybackRate={musicControls.setPlaybackRate}
                        />
                      </div>

                      {/* Dedicated Opus Audio Reader */}
                      {isActiveAudioOpus && (
                        <OpusAudioReaderPanel
                          entry={activeAudioEntry}
                          currentTime={musicState.currentTime}
                          duration={musicState.duration}
                          playbackRate={musicState.playbackRate}
                          onSeek={musicControls.seekTo}
                          onSetPlaybackRate={musicControls.setPlaybackRate}
                          onSaveCompanionFile={onSaveCompanionFile}
                          onError={onError}
                        />
                      )}

                      {/* Auto-Resume Banner */}
                      {musicState.resumedFromSec !== null && (
                        <div className="flex items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-blue-50 dark:bg-[var(--ld-player-accent)]/10 border border-blue-200 dark:border-[var(--ld-player-accent)]/30 text-xs text-blue-900 dark:text-[var(--ld-player-accent-soft)]">
                          <span className="tabular-nums">
                            Retomado de {formatPlayerTime(musicState.resumedFromSec)}
                          </span>
                          <div className="flex items-center gap-3 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                musicControls.seekTo(0);
                                musicControls.dismissResumedHint();
                              }}
                              className="font-semibold text-blue-700 dark:text-[var(--ld-player-accent)] hover:underline"
                            >
                              Do início
                            </button>
                            <button
                              type="button"
                              onClick={musicControls.dismissResumedHint}
                              className="text-blue-700/70 hover:text-blue-950 dark:text-white/60 dark:hover:text-white"
                              aria-label="Fechar aviso"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Studio Tools Segmented Strip */}
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setShowPlaylistsPanel(false);
                                setShowMediaTrimPanel(false);
                                setShowTagEditorPanel(false);
                                setShowEqPanel((s) => !s);
                              }}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                                showEqPanel || musicState.eq.enabled
                                  ? 'bg-[var(--ld-player-accent)] text-slate-950'
                                  : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                              }`}
                            >
                              <Sliders className="w-3.5 h-3.5" />
                              <span>Equalizador</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setShowEqPanel(false);
                                setShowMediaTrimPanel(false);
                                setShowTagEditorPanel(false);
                                setShowPlaylistsPanel((s) => !s);
                              }}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                                showPlaylistsPanel
                                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                                  : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                              }`}
                            >
                              <BookmarkPlus className="w-3.5 h-3.5" />
                              <span>Playlists ({musicState.playlists.length})</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setSpotifyRightTab((t) =>
                                  t === 'lyrics' ? 'queue' : 'lyrics'
                                );
                                setShowLyricsPanel(true);
                              }}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                                spotifyRightTab === 'lyrics'
                                  ? 'bg-[var(--ld-player-accent)] text-slate-950'
                                  : lrcLines.length > 0
                                    ? 'bg-white dark:bg-slate-800 border border-blue-300 dark:border-slate-700 text-blue-700 dark:text-[var(--ld-player-accent)] hover:bg-blue-50 dark:hover:bg-slate-700'
                                    : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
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
                                  setShowTagEditorPanel((s) => !s);
                                }}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                                  showTagEditorPanel
                                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                                    : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                                }`}
                              >
                                <Tag className="w-3.5 h-3.5" />
                                <span>Capa &amp; tags (.mp3)</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                setShowEqPanel(false);
                                setShowPlaylistsPanel(false);
                                setShowTagEditorPanel(false);
                                if (trimEndSec <= 0 && musicState.duration > 0) {
                                  setTrimEndSec(
                                    Math.round(musicState.duration * 10) / 10
                                  );
                                }
                                setShowMediaTrimPanel((s) => !s);
                              }}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                                showMediaTrimPanel
                                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                                  : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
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
                                  ? 'text-blue-600 dark:text-[var(--ld-player-accent)]'
                                  : 'text-slate-400 dark:text-slate-500'
                              }`}
                            />
                            <select
                              value=""
                              onChange={(e) => {
                                const v = e.target.value;
                                if (v === 'off') {
                                  musicControls.setSleepTimerMinutes(null);
                                  musicControls.setSleepAtTrackEnd(false);
                                } else if (v === 'track-end') {
                                  musicControls.setSleepAtTrackEnd(true);
                                } else if (v) {
                                  musicControls.setSleepTimerMinutes(Number(v));
                                }
                              }}
                              aria-label="Timer para dormir"
                              className="h-8 px-2.5 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-white tabular-nums focus:outline-none focus:ring-1 focus:ring-[var(--ld-player-accent)]"
                            >
                              <option value="" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                                {musicState.sleepAtTrackEnd
                                  ? 'Timer: fim da faixa'
                                  : musicState.sleepRemainingSec !== null
                                    ? `Timer: ${formatPlayerTime(musicState.sleepRemainingSec)}`
                                    : 'Timer: desligado'}
                              </option>
                              {(musicState.sleepRemainingSec !== null || musicState.sleepAtTrackEnd) && (
                                <option value="off" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                                  Desativar timer
                                </option>
                              )}
                              <option value="5" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                                Pausar em 5 min
                              </option>
                              <option value="track-end" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                                Pausar no fim da faixa
                              </option>
                              <option value="15" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                                Pausar em 15 min
                              </option>
                              <option value="30" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                                Pausar em 30 min
                              </option>
                              <option value="45" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                                Pausar em 45 min
                              </option>
                              <option value="60" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                                Pausar em 60 min
                              </option>
                            </select>
                          </div>
                        </div>

                        {/* Collapsible Audio Trim & MP3/WAV Export Drawer */}
                        {(showMediaTrimPanel || mediaExportBusy || mediaExportDoneMsg) && (
                          <div className="rounded-xl overflow-hidden">
                            <MediaTrimPanel
                              variant="audio"
                              showPanel={showMediaTrimPanel}
                              maxDuration={musicState.duration}
                              currentTime={musicState.currentTime}
                              trimStartSec={trimStartSec}
                              trimEndSec={trimEndSec}
                              trimBitrate={trimBitrate}
                              exportBusy={mediaExportBusy}
                              exportPct={mediaExportPct}
                              exportLabel={mediaExportLabel}
                              exportDoneMsg={mediaExportDoneMsg}
                              onChangeTrimStart={setTrimStartSec}
                              onChangeTrimEnd={setTrimEndSec}
                              onChangeTrimBitrate={setTrimBitrate}
                              onRunAction={(mode) =>
                                void runMediaConversionOrTrim(mode)
                              }
                              onCancelExport={() =>
                                mediaExportAbortRef.current?.abort()
                              }
                              onDismissDoneMsg={() => setMediaExportDoneMsg(null)}
                            />
                          </div>
                        )}

                        {/* Collapsible Pro 10-Band Equalizer Panel */}
                        {showEqPanel && (
                          <SpotifyEqualizerPanel
                            eq={musicState.eq}
                            onSetEnabled={musicControls.setEqEnabled}
                            onSetPreset={musicControls.setEqPreset}
                            onSetBandGain={musicControls.setEqBandGain}
                            onSetPreamp={musicControls.setEqPreamp}
                            onSetLimiter={musicControls.setEqLimiter}
                            onReset={musicControls.resetEq}
                          />
                        )}

                        {/* Collapsible Saved Playlists Drawer */}
                        {showPlaylistsPanel && (
                          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-3">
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
                                className="flex-1 h-9 px-3 text-xs rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-[var(--ld-player-accent)]"
                              />
                              <button
                                type="submit"
                                disabled={
                                  !newPlaylistName.trim() ||
                                  musicState.queue.length === 0
                                }
                                className="h-9 px-4 rounded-full bg-[var(--ld-player-accent)] hover:bg-[var(--ld-player-accent-hover)] disabled:opacity-45 text-slate-950 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
                              >
                                Salvar fila
                              </button>
                            </form>

                            {musicState.playlists.length === 0 ? (
                              <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-3">
                                Nenhuma playlist salva neste espaço de trabalho.
                              </p>
                            ) : (
                              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                                {musicState.playlists.map((pl) => (
                                  <div
                                    key={pl.id}
                                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700/80 border border-slate-200/70 dark:border-transparent transition-colors"
                                  >
                                    <button
                                      type="button"
                                      onClick={() => void musicControls.loadPlaylist(pl)}
                                      className="flex-1 min-w-0 text-left flex items-center gap-2.5 group/pl"
                                    >
                                      <span className="w-7 h-7 rounded-full bg-[var(--ld-player-accent)] text-slate-950 flex items-center justify-center shrink-0 group-hover/pl:scale-105 transition-transform">
                                        <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                                      </span>
                                      <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                        {pl.name}
                                      </span>
                                      <span className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                                        {pl.trackPaths.length} faixas
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void musicControls.deletePlaylist(pl.id)
                                      }
                                      className="p-1.5 rounded-full text-slate-400 hover:text-red-500 dark:hover:text-red-400 hover:bg-slate-200/60 dark:hover:bg-white/10 transition-colors"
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

                        {/* MP3 ID3v2 Cover Art & Tags Editor */}
                        {showTagEditorPanel && isActiveAudioMp3 && (
                          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-3 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                                <Tag className="w-3.5 h-3.5 text-blue-600 dark:text-[var(--ld-player-accent)]" />
                                <span>Capa do álbum e metadados ID3 (.mp3)</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => setShowTagEditorPanel(false)}
                                className="p-1 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10"
                                aria-label="Fechar editor de tags MP3"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <div className="flex flex-col sm:flex-row gap-4">
                              <div className="flex flex-col items-center gap-2 shrink-0">
                                {tagCoverPreviewUrl ? (
                                  <img
                                    src={tagCoverPreviewUrl}
                                    alt="Capa do MP3"
                                    className="w-24 h-24 rounded-lg object-cover border border-slate-200 dark:border-white/10 shadow-md"
                                  />
                                ) : (
                                  <div className="w-24 h-24 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 flex flex-col items-center justify-center text-slate-400 dark:text-slate-500 gap-1">
                                    <Disc3 className="w-6 h-6" />
                                    <span className="text-[11px]">Sem capa</span>
                                  </div>
                                )}
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      coverImageInputRef.current?.click()
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold text-slate-700 dark:text-white"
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
                                      className="p-1.5 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-red-50 dark:hover:bg-red-500/20 text-red-600 dark:text-red-400"
                                      title="Remover capa do MP3"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <label className="space-y-1">
                                  <span className="text-[11px] text-slate-600 dark:text-slate-400">
                                    Título da faixa
                                  </span>
                                  <input
                                    type="text"
                                    value={tagTitle}
                                    onChange={(e) => setTagTitle(e.target.value)}
                                    placeholder="Título"
                                    className="w-full h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[var(--ld-player-accent)]"
                                  />
                                </label>
                                <label className="space-y-1">
                                  <span className="text-[11px] text-slate-600 dark:text-slate-400">
                                    Artista
                                  </span>
                                  <input
                                    type="text"
                                    value={tagArtist}
                                    onChange={(e) => setTagArtist(e.target.value)}
                                    placeholder="Artista"
                                    className="w-full h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[var(--ld-player-accent)]"
                                  />
                                </label>
                                <label className="space-y-1">
                                  <span className="text-[11px] text-slate-600 dark:text-slate-400">
                                    Álbum
                                  </span>
                                  <input
                                    type="text"
                                    value={tagAlbum}
                                    onChange={(e) => setTagAlbum(e.target.value)}
                                    placeholder="Álbum"
                                    className="w-full h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[var(--ld-player-accent)]"
                                  />
                                </label>
                                <div className="grid grid-cols-2 gap-2">
                                  <label className="space-y-1">
                                    <span className="text-[11px] text-slate-600 dark:text-slate-400">
                                      Ano
                                    </span>
                                    <input
                                      type="text"
                                      value={tagYear}
                                      onChange={(e) => setTagYear(e.target.value)}
                                      placeholder="2025"
                                      className="w-full h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white tabular-nums focus:outline-none focus:ring-1 focus:ring-[var(--ld-player-accent)]"
                                    />
                                  </label>
                                  <label className="space-y-1">
                                    <span className="text-[11px] text-slate-600 dark:text-slate-400">
                                      Faixa nº
                                    </span>
                                    <input
                                      type="text"
                                      value={tagTrackNum}
                                      onChange={(e) =>
                                        setTagTrackNum(e.target.value)
                                      }
                                      placeholder="1"
                                      className="w-full h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white tabular-nums focus:outline-none focus:ring-1 focus:ring-[var(--ld-player-accent)]"
                                    />
                                  </label>
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              {tagStatusMsg ? (
                                <span className="text-[11px] font-semibold text-blue-600 dark:text-[var(--ld-player-accent)]">
                                  {tagStatusMsg}
                                </span>
                              ) : (
                                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                  Gravado diretamente no arquivo .mp3 no disco.
                                </span>
                              )}
                              <button
                                type="button"
                                disabled={tagSaving}
                                onClick={() => void handleSaveMp3Tags()}
                                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[var(--ld-player-accent)] hover:bg-[var(--ld-player-accent-hover)] disabled:opacity-45 text-slate-950 font-semibold transition-colors"
                              >
                                {tagSaving ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Save className="w-3.5 h-3.5" />
                                )}
                                <span>
                                  {tagSaving
                                    ? 'Gravando...'
                                    : canMutate &&
                                        activeAudioEntry.handle?.kind === 'file'
                                      ? 'Gravar capa e tags'
                                      : 'Baixar MP3 atualizado'}
                                </span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                      </div>
                    </div>
                  </div>

                  {/* RIGHT SIDEBAR: Spotify Queue & Synchronized Karaoke Lyrics */}
                  <aside className="w-full lg:w-[370px] xl:w-[410px] shrink-0 bg-white dark:bg-slate-900 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 flex flex-col max-h-[380px] lg:max-h-none min-h-0">
                    {/* Sidebar Segmented Header */}
                    <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
                      <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-950 p-1 rounded-full border border-slate-200/70 dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() => setSpotifyRightTab('queue')}
                          className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                            spotifyRightTab === 'queue'
                              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          Fila ({musicState.queue.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setSpotifyRightTab('folders')}
                          className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                            spotifyRightTab === 'folders'
                              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                          title="Navegar por outras pastas e escolher músicas sem sair do player"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          <span>Pastas</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSpotifyRightTab('lyrics');
                            setShowLyricsPanel(true);
                          }}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                            spotifyRightTab === 'lyrics'
                              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          <span>Letras</span>
                          {lrcLines.length > 0 && (
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-500 dark:bg-[var(--ld-player-accent)]" />
                          )}
                        </button>
                      </div>

                      {spotifyRightTab === 'queue' && musicState.queue.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowEqPanel(false);
                            setShowMediaTrimPanel(false);
                            setShowTagEditorPanel(false);
                            setShowPlaylistsPanel(true);
                          }}
                          className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-[var(--ld-player-accent)] transition-colors whitespace-nowrap"
                          title="Salvar esta fila como playlist"
                        >
                          Salvar fila
                        </button>
                      )}
                    </div>

                    {spotifyRightTab === 'queue' ? (
                      <div className="flex-1 flex flex-col min-h-0">
                        {/* Smart Filter Chips (Todas / Curtidas / Mais Tocadas / Recentes) */}
                        <div className="px-3.5 pt-2.5 pb-1 shrink-0">
                          <AudioSmartFilterChips
                            activeFilter={audioSmartFilter}
                            onSelectFilter={setAudioSmartFilter}
                            likedCount={likedPaths.size}
                          />
                        </div>

                        {/* Queue Filter Input */}
                        {musicState.queue.length > 4 && (
                          <div className="px-3.5 pt-1.5 pb-2 shrink-0">
                            <div className="relative">
                              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                              <input
                                type="text"
                                value={audioQueueSearch}
                                onChange={(e) => setAudioQueueSearch(e.target.value)}
                                placeholder="Buscar na fila..."
                                className="w-full h-8 pl-8 pr-7 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:border-slate-400 dark:focus:border-slate-500 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
                              />
                              {audioQueueSearch && (
                                <button
                                  type="button"
                                  onClick={() => setAudioQueueSearch('')}
                                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                                  aria-label="Limpar busca"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        )}

                        {musicState.queue.length > 1 &&
                          !normalizedSearch &&
                          audioSmartFilter === 'all' && (
                            <div className="px-4 py-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between shrink-0">
                              <span>Próximas na fila</span>
                              <span>Arraste para reordenar</span>
                            </div>
                          )}

                        {cueTracks.length > 0 && (
                          <details className="mx-3.5 mb-2 rounded-lg border border-slate-200 dark:border-slate-800" open>
                            <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                              Faixas deste arquivo (CUE) · {cueTracks.length}
                            </summary>
                            <ol className="max-h-56 overflow-y-auto px-1 pb-1.5">
                              {cueTracks.map((t, i) => (
                                <li key={`${t.number}-${t.startSec}`}>
                                  <button
                                    type="button"
                                    onClick={() => musicControls.seekTo(t.startSec)}
                                    aria-current={i === activeCueIdx ? 'true' : undefined}
                                    className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-left text-xs hover:bg-slate-100 dark:hover:bg-white/10 ${
                                      i === activeCueIdx ? 'bg-blue-50 dark:bg-white/10 font-semibold text-blue-800 dark:text-[var(--ld-player-accent)]' : 'text-slate-700 dark:text-slate-200'
                                    }`}
                                  >
                                    <span className="w-5 text-right tabular-nums text-slate-500 dark:text-slate-400">{t.number}</span>
                                    <span className="flex-1 truncate">{t.title}</span>
                                    <span className="tabular-nums text-slate-500 dark:text-slate-400">{formatPlayerTime(t.startSec)}</span>
                                  </button>
                                </li>
                              ))}
                            </ol>
                          </details>
                        )}
                        <div className="flex-1 overflow-y-auto overflow-x-hidden px-2 pb-3 space-y-0.5" data-queue-scroll>
                          {filteredQueue.length === 0 ? (
                            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                              Nenhuma faixa encontrada na fila.
                            </div>
                          ) : (
                            filteredQueue.map((trackItem) => {
                              const qIdx = musicState.queue.findIndex(
                                (q) => q.path === trackItem.path
                              );
                              const isActive =
                                musicState.activeTrack?.path === trackItem.path;
                              const isDragging = draggedQueueIdx === qIdx;
                              const canDrag =
                                musicState.queue.length > 1 && !normalizedSearch;
                              const indicatorBefore =
                                queueDropTarget?.index === qIdx &&
                                queueDropTarget.position === 'before';
                              const indicatorAfter =
                                queueDropTarget?.index === qIdx &&
                                queueDropTarget.position === 'after';

                              const touchOver =
                                queueGestures.touchDrag &&
                                queueGestures.touchDrag.over === qIdx &&
                                queueGestures.touchDrag.from !== qIdx;
                              return (
                                <div
                                  key={trackItem.path}
                                  {...queueGestures.rowProps(qIdx)}
                                  draggable={canDrag}
                                  onDragStart={(e) => {
                                    if (!canDrag) return;
                                    setDraggedQueueIdx(qIdx);
                                    e.dataTransfer.effectAllowed = 'move';
                                    e.dataTransfer.setData('text/plain', String(qIdx));
                                  }}
                                  onDragOver={(e) => {
                                    if (
                                      !canDrag ||
                                      draggedQueueIdx === null ||
                                      draggedQueueIdx === qIdx
                                    ) {
                                      return;
                                    }
                                    e.preventDefault();
                                    e.dataTransfer.dropEffect = 'move';
                                    const rect =
                                      e.currentTarget.getBoundingClientRect();
                                    const position =
                                      e.clientY - rect.top < rect.height / 2
                                        ? 'before'
                                        : 'after';
                                    setQueueDropTarget((prev) =>
                                      prev?.index === qIdx &&
                                      prev.position === position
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
                                    if (!canDrag) return;
                                    e.preventDefault();
                                    const rawFrom =
                                      draggedQueueIdx ??
                                      Number(e.dataTransfer.getData('text/plain'));
                                    const pos =
                                      queueDropTarget?.position ?? 'before';
                                    setDraggedQueueIdx(null);
                                    setQueueDropTarget(null);
                                    if (
                                      !Number.isInteger(rawFrom) ||
                                      rawFrom === qIdx
                                    ) {
                                      return;
                                    }
                                    const rawTarget =
                                      pos === 'after' ? qIdx + 1 : qIdx;
                                    const finalTarget =
                                      rawFrom < rawTarget
                                        ? rawTarget - 1
                                        : rawTarget;
                                    musicControls.reorderQueue(
                                      rawFrom,
                                      finalTarget
                                    );
                                  }}
                                  onDragEnd={() => {
                                    setDraggedQueueIdx(null);
                                    setQueueDropTarget(null);
                                  }}
                                  onClick={() => {
                                    if (queueGestures.shouldSuppressClick()) return;
                                    musicControls.playTrack(
                                      trackItem,
                                      musicState.queue,
                                      { autoPlay: true }
                                    );
                                  }}
                                  className={`group/row w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-left cursor-pointer transition-colors ${
                                    isDragging || queueGestures.touchDrag?.from === qIdx ? 'opacity-40 bg-slate-200 dark:bg-white/10' : ''
                                  } ${
                                    touchOver ? 'ring-2 ring-blue-600 dark:ring-[var(--ld-player-accent)]' : ''
                                  } ${
                                    indicatorBefore
                                      ? 'border-t-2 border-t-[var(--ld-player-accent)]'
                                      : ''
                                  } ${
                                    indicatorAfter
                                      ? 'border-b-2 border-b-[var(--ld-player-accent)]'
                                      : ''
                                  } ${
                                    isActive
                                      ? 'bg-slate-100 dark:bg-white/10'
                                      : 'hover:bg-slate-100/80 dark:hover:bg-white/[0.07]'
                                  }`}
                                >
                                  {canDrag && (
                                    <span
                                      {...queueGestures.handleProps(qIdx)}
                                      className="-m-1.5 p-1.5 text-slate-400 dark:text-white/40 group-hover/row:text-slate-500 dark:group-hover/row:text-white/60 cursor-grab active:cursor-grabbing shrink-0"
                                      title="Arraste para alterar a ordem"
                                    >
                                      <GripVertical className="w-3.5 h-3.5" />
                                    </span>
                                  )}

                                  <span className="w-5 flex items-center justify-center shrink-0">
                                    {isActive ? (
                                      <SpotifyEqBars
                                        isPlaying={musicState.isPlaying}
                                      />
                                    ) : (
                                      <>
                                        <span className="text-xs tabular-nums text-slate-400 dark:text-slate-500 group-hover/row:hidden">
                                          {qIdx + 1}
                                        </span>
                                        <Play className="w-3.5 h-3.5 text-slate-800 dark:text-white fill-current hidden group-hover/row:block" />
                                      </>
                                    )}
                                  </span>

                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      musicControls.playTrack(trackItem, musicState.queue, { autoPlay: true });
                                    }}
                                    aria-current={isActive ? 'true' : undefined}
                                    aria-label={`Tocar ${trackItem.name}`}
                                    className="min-w-0 flex-1 text-left rounded-sm"
                                  >
                                    <span
                                      className={`block text-[13px] truncate leading-snug ${
                                        isActive
                                          ? 'font-semibold text-blue-700 dark:text-[var(--ld-player-accent)]'
                                          : 'font-medium text-slate-800 dark:text-white'
                                      }`}
                                    >
                                      {trackItem.name}
                                    </span>
                                    <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                      {trackItem.parentPath || 'Pasta raiz'}
                                    </span>
                                  </button>

                                  <button
                                    type="button"
                                    aria-label={likedPaths.has(trackItem.path) ? `Remover ${trackItem.name} das curtidas` : `Curtir ${trackItem.name}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleLikeTrack(trackItem.path);
                                    }}
                                    className={`p-1 rounded-full transition-colors shrink-0 ${
                                      likedPaths.has(trackItem.path)
                                        ? 'text-rose-500'
                                        : 'text-slate-300 dark:text-slate-600 opacity-0 group-hover/row:opacity-100 hover:text-rose-500'
                                    }`}
                                    title={
                                      likedPaths.has(trackItem.path)
                                        ? 'Remover das curtidas'
                                        : 'Curtir faixa'
                                    }
                                  >
                                    <Heart
                                      className={`w-3.5 h-3.5 ${
                                        likedPaths.has(trackItem.path)
                                          ? 'fill-rose-500'
                                          : ''
                                      }`}
                                    />
                                  </button>

                                  <span className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                                    {formatBytes(trackItem.size)}
                                  </span>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    ) : spotifyRightTab === 'folders' ? (
                      (() => {
                        const folderParts = browseFolderPath
                          ? browseFolderPath.split('/').filter(Boolean)
                          : [];
                        const parentBrowsePath =
                          folderParts.length > 1
                            ? folderParts.slice(0, -1).join('/')
                            : '';
                        const subFolders = browseFolderEntries.filter(
                          (item) => item.kind === 'directory'
                        );
                        const folderAudioTracks = browseFolderEntries.filter(
                          (item) =>
                            item.kind === 'file' && isAudioExtension(item.extension)
                        );
                        const activeSourceTracks = browseGlobalAudioMode
                          ? allAudioEntries
                          : folderAudioTracks;
                        const queryLower = browseFolderSearch.trim().toLowerCase();
                        const visibleSubFolders =
                          !browseGlobalAudioMode && queryLower
                            ? subFolders.filter((d) =>
                                d.name.toLowerCase().includes(queryLower)
                              )
                            : !browseGlobalAudioMode
                              ? subFolders
                              : [];
                        const visibleAudioTracks = queryLower
                          ? activeSourceTracks.filter(
                              (t) =>
                                t.name.toLowerCase().includes(queryLower) ||
                                (t.parentPath ?? '').toLowerCase().includes(queryLower)
                            )
                          : activeSourceTracks;
                        const queuedPathsSet = new Set(
                          musicState.queue.map((q) => q.path)
                        );

                        return (
                          <div className="flex-1 flex flex-col min-h-0">
                            {/* Folder Jumper + Scope Switcher */}
                            <div className="px-3.5 pt-3 pb-2 border-b border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={!browseFolderPath || browseGlobalAudioMode}
                                  onClick={() => setBrowseFolderPath(parentBrowsePath)}
                                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-35 transition-colors shrink-0"
                                  title="Subir para pasta anterior"
                                  aria-label="Subir pasta"
                                >
                                  <CornerLeftUp className="w-3.5 h-3.5" />
                                </button>

                                <select
                                  value={
                                    browseGlobalAudioMode
                                      ? '__ALL_AUDIO__'
                                      : browseFolderPath
                                  }
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    if (val === '__ALL_AUDIO__') {
                                      setBrowseGlobalAudioMode(true);
                                    } else {
                                      setBrowseGlobalAudioMode(false);
                                      setBrowseFolderPath(val);
                                    }
                                  }}
                                  aria-label="Escolher pasta de músicas"
                                  className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[var(--ld-player-accent)]"
                                >
                                  <option value="">
                                    {rootName || 'Pasta raiz'}
                                  </option>
                                  {browseFolderPaths
                                    .filter((p) => Boolean(p))
                                    .map((p) => (
                                      <option key={p} value={p}>
                                        {p}
                                      </option>
                                    ))}
                                  {allAudioEntries.length > 0 && (
                                    <option value="__ALL_AUDIO__">
                                      Todas as músicas ({allAudioEntries.length})
                                    </option>
                                  )}
                                </select>
                              </div>

                              {/* Clickable Breadcrumbs */}
                              {!browseGlobalAudioMode && (
                                <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 overflow-x-auto no-scrollbar py-0.5">
                                  <button
                                    type="button"
                                    onClick={() => setBrowseFolderPath('')}
                                    className={`hover:text-slate-900 dark:hover:text-white whitespace-nowrap ${
                                      !browseFolderPath
                                        ? 'font-semibold text-slate-900 dark:text-white'
                                        : ''
                                    }`}
                                  >
                                    {rootName || 'Raiz'}
                                  </button>
                                  {folderParts.map((part, idx) => {
                                    const subPath = folderParts
                                      .slice(0, idx + 1)
                                      .join('/');
                                    const isLast = idx === folderParts.length - 1;
                                    return (
                                      <span
                                        key={subPath}
                                        className="inline-flex items-center gap-1 shrink-0"
                                      >
                                        <ChevronRight className="w-3 h-3 opacity-60" />
                                        <button
                                          type="button"
                                          onClick={() => setBrowseFolderPath(subPath)}
                                          className={`hover:text-slate-900 dark:hover:text-white whitespace-nowrap ${
                                            isLast
                                              ? 'font-semibold text-slate-900 dark:text-white'
                                              : ''
                                          }`}
                                        >
                                          {part}
                                        </button>
                                      </span>
                                    );
                                  })}
                                </div>
                              )}

                              {/* Filter inside current folder / global audio */}
                              <div className="relative">
                                <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                                <input
                                  type="text"
                                  value={browseFolderSearch}
                                  onChange={(e) =>
                                    setBrowseFolderSearch(e.target.value)
                                  }
                                  placeholder={
                                    browseGlobalAudioMode
                                      ? 'Filtrar em todas as pastas...'
                                      : 'Filtrar pastas ou músicas...'
                                  }
                                  className="w-full h-8 pl-8 pr-7 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:border-slate-400 dark:focus:border-slate-500 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
                                />
                                {browseFolderSearch && (
                                  <button
                                    type="button"
                                    onClick={() => setBrowseFolderSearch('')}
                                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                                    aria-label="Limpar filtro"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                )}
                              </div>

                              {/* Folder batch actions */}
                              {visibleAudioTracks.length > 0 && (
                                <div className="flex items-center justify-between gap-2 pt-0.5">
                                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                                    {visibleAudioTracks.length}{' '}
                                    {visibleAudioTracks.length === 1
                                      ? 'música'
                                      : 'músicas'}
                                  </span>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        musicControls.playTrack(
                                          visibleAudioTracks[0],
                                          visibleAudioTracks,
                                          { autoPlay: true }
                                        );
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--ld-player-accent)] hover:bg-[var(--ld-player-accent-hover)] text-slate-950 text-[11px] font-semibold transition-colors"
                                      title="Substituir fila atual e tocar todas as músicas desta pasta"
                                    >
                                      <Play className="w-3 h-3 fill-current" />
                                      <span>Tocar pasta</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        musicControls.enqueueTracks(
                                          visibleAudioTracks,
                                          { position: 'end' }
                                        );
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-semibold transition-colors"
                                      title="Adicionar todas as músicas desta pasta ao final da fila atual"
                                    >
                                      <Plus className="w-3 h-3" />
                                      <span>+ Fila</span>
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>

                            {/* Folders & Audio Files List */}
                            <div className="flex-1 overflow-y-auto px-2 py-2 space-y-0.5">
                              {browseFolderLoading && !browseGlobalAudioMode ? (
                                <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                                  <Loader2 className="w-5 h-5 animate-spin text-blue-600 dark:text-[var(--ld-player-accent)]" />
                                  <span>Lendo pasta...</span>
                                </div>
                              ) : visibleSubFolders.length === 0 &&
                                visibleAudioTracks.length === 0 ? (
                                <div className="py-10 px-4 text-center space-y-2">
                                  <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Nenhuma subpasta ou música encontrada neste local.
                                  </p>
                                  {!browseGlobalAudioMode &&
                                    allAudioEntries.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setBrowseGlobalAudioMode(true)
                                        }
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-white transition-colors"
                                      >
                                        <Music2 className="w-3.5 h-3.5 text-blue-600 dark:text-[var(--ld-player-accent)]" />
                                        <span>
                                          Ver todas as músicas ({allAudioEntries.length})
                                        </span>
                                      </button>
                                    )}
                                </div>
                              ) : (
                                <>
                                  {visibleSubFolders.map((dir) => (
                                    <button
                                      key={dir.path}
                                      type="button"
                                      onClick={() => {
                                        setBrowseFolderSearch('');
                                        setBrowseFolderPath(dir.path);
                                      }}
                                      className="w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-md text-left hover:bg-slate-100 dark:hover:bg-white/[0.07] transition-colors group/dir"
                                    >
                                      <span className="flex items-center gap-2.5 min-w-0">
                                        <FolderOpen className="w-4 h-4 text-amber-500 shrink-0" />
                                        <span className="text-[13px] font-semibold text-slate-800 dark:text-white truncate">
                                          {dir.name}
                                        </span>
                                      </span>
                                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover/dir:translate-x-0.5 transition-transform shrink-0" />
                                    </button>
                                  ))}

                                  {visibleAudioTracks.map((audioItem) => {
                                    const isCurrentPlaying =
                                      musicState.activeTrack?.path ===
                                      audioItem.path;
                                    const isInQueue = queuedPathsSet.has(
                                      audioItem.path
                                    );
                                    return (
                                      <div
                                        key={audioItem.path}
                                        className={`group/brow flex items-center gap-2 px-2.5 py-2 rounded-md transition-colors ${
                                          isCurrentPlaying
                                            ? 'bg-slate-100 dark:bg-white/10'
                                            : 'hover:bg-slate-100/80 dark:hover:bg-white/[0.07]'
                                        }`}
                                      >
                                        <button
                                          type="button"
                                          onClick={() => {
                                            musicControls.playTrack(
                                              audioItem,
                                              visibleAudioTracks,
                                              { autoPlay: true }
                                            );
                                          }}
                                          className="flex-1 min-w-0 flex items-center gap-2.5 text-left"
                                          title="Tocar agora (sem abrir nova guia)"
                                        >
                                          <span className="w-5 flex items-center justify-center shrink-0">
                                            {isCurrentPlaying ? (
                                              <SpotifyEqBars
                                                isPlaying={musicState.isPlaying}
                                              />
                                            ) : (
                                              <Play className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300 group-hover/brow:text-blue-600 dark:group-hover/brow:text-[var(--ld-player-accent)] fill-current" />
                                            )}
                                          </span>
                                          <div className="min-w-0 flex-1">
                                            <p
                                              className={`text-[13px] truncate leading-snug ${
                                                isCurrentPlaying
                                                  ? 'font-semibold text-blue-600 dark:text-[var(--ld-player-accent)]'
                                                  : 'font-medium text-slate-800 dark:text-white'
                                              }`}
                                            >
                                              {audioItem.name}
                                            </p>
                                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                              {audioItem.parentPath ||
                                                rootName ||
                                                'Pasta raiz'}{' '}
                                              · {formatBytes(audioItem.size)}
                                            </p>
                                          </div>
                                        </button>

                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            musicControls.enqueueTracks(
                                              [audioItem],
                                              { position: 'end' }
                                            );
                                          }}
                                          className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors shrink-0 ${
                                            isInQueue
                                              ? 'bg-blue-500/15 text-blue-700 dark:text-[var(--ld-player-accent)]'
                                              : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'
                                          }`}
                                          title={
                                            isInQueue
                                              ? 'Já está na fila de reprodução'
                                              : 'Adicionar à fila sem interromper a música atual'
                                          }
                                        >
                                          {isInQueue ? 'Na fila' : '+ Fila'}
                                        </button>
                                      </div>
                                    );
                                  })}
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })()
                    ) : (
                      /* Spotify Sing-Along Karaoke Lyrics View */
                      <div className="flex-1 flex flex-col min-h-0 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
                          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate">
                            {lrcSourceName
                              ? lrcSourceName
                              : 'Letras sincronizadas (.lrc)'}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => lrcFileInputRef.current?.click()}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold text-slate-700 dark:text-white transition-colors"
                            >
                              <Upload className="w-3 h-3" />
                              <span>Importar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (
                                  !lrcEditMode &&
                                  !lrcDraftText &&
                                  lrcLines.length > 0
                                ) {
                                  setLrcDraftText(serializeLrcText(lrcLines));
                                }
                                setLrcEditMode((m) => !m);
                              }}
                              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors ${
                                lrcEditMode
                                  ? 'bg-[var(--ld-player-accent)] text-slate-950'
                                  : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-white'
                              }`}
                            >
                              {lrcEditMode ? 'Karaokê' : 'Editar'}
                            </button>
                          </div>
                        </div>

                        {lrcEditMode ? (
                          <div className="flex-1 flex flex-col gap-2 min-h-0">
                            <div className="flex flex-wrap items-center justify-between gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={handleStampCurrentLrcTime}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-white text-[11px] font-semibold tabular-nums"
                              >
                                <Clock className="w-3 h-3 text-blue-600 dark:text-[var(--ld-player-accent)]" />
                                <span>
                                  + {formatLrcTimestamp(activeAudioTime)}
                                </span>
                              </button>
                              <button
                                type="button"
                                disabled={lrcSaving || !lrcDraftText.trim()}
                                onClick={() => void handleSaveLrcFile()}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[var(--ld-player-accent)] hover:bg-[var(--ld-player-accent-hover)] disabled:opacity-45 text-slate-950 text-[11px] font-semibold"
                              >
                                {lrcSaving ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Save className="w-3 h-3" />
                                )}
                                <span>{lrcSaving ? 'Salvando...' : 'Salvar .lrc'}</span>
                              </button>
                            </div>
                            <textarea
                              ref={lrcDraftTextareaRef}
                              value={lrcDraftText}
                              onChange={(e) => {
                                setLrcDraftText(e.target.value);
                                setLrcLines(parseLrcText(e.target.value).lines);
                              }}
                              placeholder="[00:12.40] Primeira linha da letra..."
                              className="flex-1 min-h-[200px] w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white font-mono text-xs leading-relaxed focus:outline-none focus:ring-1 focus:ring-[var(--ld-player-accent)] resize-none"
                            />
                          </div>
                        ) : lrcLines.length === 0 ? (
                          <div className="flex-1 flex flex-col items-center justify-center text-center px-4 space-y-3">
                            <div className="w-12 h-12 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-blue-600 dark:text-[var(--ld-player-accent)]">
                              <Mic className="w-5 h-5" />
                            </div>
                            <div className="space-y-1">
                              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                                Sem letra carregada
                              </p>
                              <p className="text-xs text-slate-500 dark:text-slate-400">
                                Coloque um arquivo .lrc na mesma pasta ou crie a letra sincronizada agora.
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setLrcEditMode(true)}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[var(--ld-player-accent)] hover:bg-[var(--ld-player-accent-hover)] text-slate-950 text-xs font-semibold transition-colors"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Criar letra .lrc</span>
                            </button>
                          </div>
                        ) : (
                          <div className="flex-1 overflow-y-auto space-y-2.5 pr-1 py-2">
                            {lrcLines.map((line, idx) => {
                              const isActive = idx === activeLrcIndex;
                              const isPast =
                                activeLrcIndex >= 0 && idx < activeLrcIndex;
                              return (
                                <button
                                  key={`${line.timeSec}-${idx}`}
                                  ref={isActive ? lrcActiveLineRef : undefined}
                                  type="button"
                                  onClick={() => musicControls.seekTo(line.timeSec)}
                                  className={`w-full text-left px-2.5 py-1.5 rounded-lg transition-all duration-200 ${
                                    isActive
                                      ? 'text-slate-900 dark:text-white text-lg font-extrabold leading-snug bg-slate-100 dark:bg-white/[0.06]'
                                      : isPast
                                        ? 'text-slate-400 dark:text-white/35 hover:text-slate-700 dark:hover:text-white/75 text-base font-semibold leading-snug'
                                        : 'text-slate-600 dark:text-white/65 hover:text-slate-900 dark:hover:text-white text-base font-semibold leading-snug'
                                  }`}
                                >
                                  <span className="block">{line.text || '♪'}</span>
                                  {isActive && (
                                    <span className="text-[11px] tabular-nums text-blue-600 dark:text-[var(--ld-player-accent)] mt-0.5 block">
                                      {formatLrcTimestamp(line.timeSec)}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {lrcStatusMsg && (
                          <p className="text-[11px] font-semibold text-blue-600 dark:text-[var(--ld-player-accent)] shrink-0">
                            {lrcStatusMsg}
                          </p>
                        )}
                      </div>
                    )}
                  </aside>
                </div>
              );
            })() : (
              <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white rounded-2xl p-6 space-y-4 shadow-lg dark:shadow-2xl">
                <div>
                  <h3 className="text-lg font-semibold text-slate-900 dark:text-white truncate">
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
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  onLoadedMetadata={(e) => {
                    const dur = e.currentTarget.duration;
                    if (Number.isFinite(dur) && dur > 0) setDuration(dur);
                  }}
                  className="w-full"
                />
                {isActiveAudioOpus && (
                  <OpusAudioReaderPanel
                    entry={entry}
                    currentTime={currentTime}
                    duration={duration}
                    playbackRate={playbackRate}
                    onSeek={(sec) => {
                      if (audioRef.current) {
                        audioRef.current.currentTime = sec;
                        setCurrentTime(sec);
                      }
                    }}
                    onSetPlaybackRate={setPlaybackRate}
                    onSaveCompanionFile={onSaveCompanionFile}
                    onError={onError}
                  />
                )}
                <div className="flex items-center justify-end gap-2 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">Velocidade:</span>
                  {[0.75, 1, 1.25, 1.5, 2].map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setPlaybackRate(r)}
                      className={`px-2.5 py-1 rounded-full font-mono text-[11px] font-semibold transition-colors ${
                        playbackRate === r
                          ? 'bg-[var(--ld-player-accent)] text-slate-950'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {r}x
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setLoopMedia((l) => !l)}
                    className={`p-1.5 rounded-full transition-colors ${
                      loopMedia
                        ? 'text-blue-600 dark:text-[var(--ld-player-accent)] bg-blue-500/15 dark:bg-[var(--ld-player-accent)]/15'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white bg-slate-100 dark:bg-slate-800'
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
