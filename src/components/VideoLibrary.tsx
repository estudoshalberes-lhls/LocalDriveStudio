import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { isVideoExtension } from '../utils/fileHelpers';
import { VideoCategoryFolders } from './VideoCategoryFolders';
import {
  ArrowLeft,
  FolderCog,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Cloud,
  Film,
  FolderHeart,
  Info,
  Play,
  Plus,
  RotateCcw,
  Search,
  ThumbsUp,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { LocalEntry, MediaResumeRecord } from '../types/files';
import { readEntryFile } from '../services/fileSystem';
import {
  loadVideoLiked,
  loadVideoMyList,
  loadVideoProfileId,
  saveVideoLiked,
  saveVideoMyList,
  saveVideoProfileId,
  VIDEO_PROFILES,
} from '../services/mediaFolderPrefs';
import {
  buildVideoCatalog,
  buildVideoItems,
  parseVideoFolderMap,
  type VideoFolderMap,
  findNextEpisode,
  formatEpisodeCode,
  formatSeasonGroupLabel,
  formatVideoKindLabel,
  searchVideos,
  seriesKey,
  type SeriesGroup,
  type VideoItem,
  type VideoKind,
} from '../utils/videoLibrary';
import { GridVideoThumbnail } from './FileExplorerItem';
import {
  MediaFolderPicker,
  type MediaFolderOption,
} from './MediaFolderPicker';
import { StreamingVideoPlayer } from './StreamingVideoPlayer';

type NavTab = 'home' | 'series' | 'animes' | 'movies' | 'mylist';

export interface VideoLibraryProps {
  open: boolean;
  onClose: () => void;
  workspaceKey: string;
  entries: LocalEntry[];
  allWorkspaceFiles?: LocalEntry[];
  resumeMap: Record<string, MediaResumeRecord>;
  watched: Record<string, number>;
  onSaveMediaResume?: (
    payload: MediaResumeRecord | { path: string; remove: true }
  ) => void;
  onPlay?: (entry: LocalEntry) => void;
  /** Installed app: play in the player window; false leaves it to the library. */
  onPlayExternal?: (entry: LocalEntry, queue: LocalEntry[], fromBeginning: boolean) => Promise<boolean>;
  onSetWatched: (path: string, watched: boolean) => void;
  // Fixed folder picker props
  pinnedFolderPath?: string;
  dedicatedFolderName?: string | null;
  driveFolderName?: string | null;
  driveLoading?: boolean;
  folderOptions?: MediaFolderOption[];
  totalHdVideoCount?: number;
  rootName?: string | null;
  onSelectPinnedFolder?: (folderPath: string) => void;
  onPickDedicatedOsFolder?: () => void;
  onClearDedicatedOsFolder?: () => void;
  onPickDriveFolder?: () => void;
  onClearDriveFolder?: () => void;
  onRefreshDriveFolder?: () => void;
}

const collator = new Intl.Collator('pt-BR', {
  sensitivity: 'base',
  numeric: true,
});

function formatRemaining(item: VideoItem): string {
  if (!item.duration || item.watched || item.progress <= 0) return '';
  const left = Math.max(0, item.duration - item.position);
  const m = Math.round(left / 60);
  if (m <= 0) return 'Quase no fim';
  return m >= 60
    ? `Faltam ${Math.floor(m / 60)}h ${m % 60}min`
    : `Faltam ${m} min`;
}

function formatDurationShort(sec: number): string {
  if (!sec || sec <= 0) return '';
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)}h ${m % 60}min`;
}

function buildShortSynopsis(
  target: { type: 'show'; show: SeriesGroup; item: VideoItem } | { type: 'item'; item: VideoItem }
): string {
  if (target.type === 'show') {
    const { show, item } = target;
    const seasonsText =
      show.seasons.length === 1
        ? '1 temporada'
        : `${show.seasons.length} temporadas`;
    const epCount = `${show.episodes.length} ${
      show.episodes.length === 1 ? 'episódio' : 'episódios'
    }`;
    const kindWord = show.kind === 'anime' ? 'Anime' : 'Série';
    const nextCode = item.episode ? formatEpisodeCode(item.episode) : '';
    const progressPart =
      item.progress > 0.02 && !item.watched
        ? `Continue de onde parou em ${nextCode}${
            item.episode?.title ? ` — "${item.episode.title}"` : ''
          }.`
        : nextCode
          ? `Próximo episódio pronto para assistir: ${nextCode}${
              item.episode?.title ? ` — "${item.episode.title}"` : ''
            }.`
          : 'Disponível instantaneamente no seu armazenamento local.';
    return `${kindWord} com ${seasonsText} e ${epCount} organizados por temporada. ${progressPart}`;
  }
  const { item } = target;
  const parts: string[] = [];
  if (item.year) parts.push(`Lançamento de ${item.year}`);
  if (item.quality) parts.push(`qualidade ${item.quality}`);
  if (item.audio) parts.push(item.audio.toLowerCase());
  const folder = item.path.split('/').slice(0, -1).pop();
  const base =
    parts.length > 0
      ? `${formatVideoKindLabel(item.kind)} em ${parts.join(', ')}.`
      : `${formatVideoKindLabel(item.kind)} pronto para reprodução direta do seu HD.`;
  return item.progress > 0.02 && !item.watched
    ? `${base} Retome exatamente do minuto em que você parou.`
    : folder
      ? `${base} Armazenado em "${folder}".`
      : base;
}

/** Lazily loads a local video ObjectURL only while active (hero or hovered card) and cleans up on unmount. */
function useLocalVideoPreviewUrl(
  entry: LocalEntry | null | undefined,
  enabled: boolean
): string | null {
  const [url, setUrl] = useState<string | null>(null);
  const entryRef = useRef<LocalEntry | null | undefined>(entry);
  entryRef.current = entry;
  const entryPath = entry?.path ?? null;

  useEffect(() => {
    const activeEntry = entryRef.current;
    if (
      !enabled ||
      !activeEntry ||
      !entryPath ||
      (activeEntry.externalFileLoader && !activeEntry.fallbackFile)
    ) {
      setUrl(null);
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;

    void readEntryFile(activeEntry)
      .then((file) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(file);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setUrl(null);
      });

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
      setUrl(null);
    };
  }, [enabled, entryPath]);

  return url;
}

interface SwimlaneProps {
  title: string;
  subtitle?: string;
  children: ReactNode;
}

function NetflixSwimlane({ title, subtitle, children }: SwimlaneProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);

  const scrollByDir = (dir: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    const step = Math.max(360, Math.round(el.clientWidth * 0.85));
    el.scrollBy({ left: dir * step, behavior: 'smooth' });
  };

  return (
    <section className="relative group/lane">
      <div className="flex items-baseline gap-2.5 px-4 sm:px-10 md:px-14 mb-2.5">
        <h2 className="text-base sm:text-xl font-bold tracking-tight text-[#E5E5E5] group-hover/lane:text-white transition-colors">
          {title}
        </h2>
        {subtitle && (
          <span className="text-xs font-medium text-zinc-400">{subtitle}</span>
        )}
      </div>

      <div className="relative">
        <button
          type="button"
          onClick={() => scrollByDir(-1)}
          aria-label={`Rolar ${title} para a esquerda`}
          className="hidden sm:flex absolute left-0 top-10 bottom-10 z-30 w-12 items-center justify-center bg-gradient-to-r from-[#141414]/95 via-[#141414]/65 to-transparent text-white/80 hover:text-white opacity-0 group-hover/lane:opacity-100 transition-opacity"
        >
          <ChevronLeft className="w-8 h-8" />
        </button>

        {/* Generous vertical padding inside scroll container so hovered cards expand smoothly without clipping */}
        <div
          ref={scrollerRef}
          className="flex gap-2.5 sm:gap-3 overflow-x-auto no-scrollbar scroll-smooth px-4 sm:px-10 md:px-14 py-10 -my-10 snap-x"
        >
          {children}
        </div>

        <button
          type="button"
          onClick={() => scrollByDir(1)}
          aria-label={`Rolar ${title} para a direita`}
          className="hidden sm:flex absolute right-0 top-10 bottom-10 z-30 w-12 items-center justify-center bg-gradient-to-l from-[#141414]/95 via-[#141414]/65 to-transparent text-white/80 hover:text-white opacity-0 group-hover/lane:opacity-100 transition-opacity"
        >
          <ChevronRight className="w-8 h-8" />
        </button>
      </div>
    </section>
  );
}

interface NetflixCardProps {
  id: string;
  title: string;
  subtitle: string;
  kind: VideoKind;
  quality?: string;
  audio?: string;
  year?: string;
  durationLabel?: string;
  progress?: number;
  watched?: boolean;
  entry: LocalEntry | undefined;
  workspaceKey: string;
  inMyList: boolean;
  isLiked: boolean;
  isContinueCard?: boolean;
  compactGrid?: boolean;
  suspendPreview?: boolean;
  onPlay: () => void;
  onExpandDetails: () => void;
  onToggleMyList: () => void;
  onToggleLike: () => void;
}

function NetflixVideoCard({
  title,
  subtitle,
  kind,
  quality,
  audio,
  year,
  durationLabel,
  progress = 0,
  watched = false,
  entry,
  workspaceKey,
  inMyList,
  isLiked,
  isContinueCard = false,
  compactGrid = false,
  suspendPreview = false,
  onPlay,
  onExpandDetails,
  onToggleMyList,
  onToggleLike,
}: NetflixCardProps) {
  const [hovered, setHovered] = useState(false);
  const [previewReady, setPreviewReady] = useState(false);
  const hoverTimerRef = useRef<number | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const effectiveHovered = hovered && !suspendPreview;
  const previewUrl = useLocalVideoPreviewUrl(entry, effectiveHovered);

  useEffect(() => {
    if (suspendPreview) {
      if (hoverTimerRef.current) {
        window.clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = null;
      }
      setHovered(false);
      setPreviewReady(false);
    }
  }, [suspendPreview]);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
    };
  }, []);

  const handleMouseEnter = () => {
    if (suspendPreview) return;
    if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(() => {
      setHovered(true);
    }, 260);
  };

  const handleMouseLeave = () => {
    if (hoverTimerRef.current) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setHovered(false);
    setPreviewReady(false);
  };

  const pct = watched ? 100 : Math.round(Math.min(1, Math.max(0, progress)) * 100);

  return (
    <div
      // Expanded preview is a mouse-only interaction: a tap on a phone fires
      // mouseenter but never mouseleave, which left the card stuck open.
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') handleMouseEnter();
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') handleMouseLeave();
      }}
      className={`relative shrink-0 snap-start transition-all duration-300 ease-out origin-center ${
        compactGrid ? 'w-full' : 'w-[215px] sm:w-[255px] md:w-[275px]'
      } ${effectiveHovered ? 'z-30 scale-[1.18]' : 'z-10 scale-100'}`}
    >
      <div
        className={`rounded-md overflow-hidden bg-[#181818] transition-shadow duration-300 ${
          effectiveHovered
            ? 'shadow-[0_14px_40px_rgba(0,0,0,0.92)] ring-1 ring-white/15'
            : 'shadow-md shadow-black/50'
        }`}
      >
        {/* 16:9 Media Viewport */}
        <button
          type="button"
          onClick={() => {
            handleMouseLeave();
            onPlay();
          }}
          className="relative block w-full aspect-video bg-[#1f1f1f] overflow-hidden text-left focus:outline-none"
        >
          {entry ? (
            <GridVideoThumbnail
              entry={entry}
              workspaceKey={workspaceKey}
              compact={false}
              className="w-full h-full"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-zinc-600">
              <Film className="w-9 h-9" />
            </div>
          )}

          {/* Live silent video preview on hover */}
          {effectiveHovered && previewUrl && (
            <video
              ref={videoRef}
              src={previewUrl}
              muted
              autoPlay
              loop
              playsInline
              preload="metadata"
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (Number.isFinite(v.duration) && v.duration > 15) {
                  try {
                    v.currentTime = Math.min(v.duration * 0.12, 90);
                  } catch {
                    // ignore seek errors
                  }
                }
              }}
              onCanPlay={() => setPreviewReady(true)}
              className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${
                previewReady ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}

          {/* Subtle cinematic bottom vignette */}
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent pointer-events-none" />

          {/* Top-left minimal kind marker */}
          <div className="absolute top-2 left-2 flex items-center gap-1.5 pointer-events-none">
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-xs bg-black/70 backdrop-blur-xs text-[10px] font-bold uppercase tracking-wider text-white">
              <span className="w-1 h-2.5 rounded-full bg-[#E50914]" />
              {formatVideoKindLabel(kind)}
            </span>
          </div>

          {quality && (
            <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded-xs bg-black/70 text-[10px] font-semibold text-zinc-200 border border-white/15 pointer-events-none">
              {quality}
            </span>
          )}

          {/* Title overlay when NOT hovered */}
          {!effectiveHovered && (
            <div className="absolute left-2.5 right-2.5 bottom-2.5 pointer-events-none">
              <p className="text-sm font-bold text-white truncate drop-shadow">
                {title}
              </p>
              <p className="text-[11px] text-zinc-300 truncate mt-0.5">
                {subtitle}
              </p>
            </div>
          )}

          {/* Netflix thin red progress bar at the very bottom of the thumbnail */}
          {(pct > 0 || isContinueCard) && (
            <div className="absolute left-0 right-0 bottom-0 h-[3px] bg-white/25">
              <div
                className="h-full bg-[#E50914] transition-all"
                style={{ width: `${Math.max(pct, isContinueCard ? 4 : 0)}%` }}
              />
            </div>
          )}
        </button>

        {/* Hover Micro-Interaction Action Tray */}
        {effectiveHovered && (
          <div className="p-3 bg-[#181818] space-y-2 animate-[fadeIn_160ms_ease-out]">
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleMouseLeave();
                    onPlay();
                  }}
                  title="Assistir"
                  aria-label={`Assistir ${title}`}
                  className="w-8 h-8 rounded-full bg-white hover:bg-zinc-200 text-black flex items-center justify-center transition-colors"
                >
                  <Play className="w-4 h-4 fill-current ml-0.5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleMyList();
                  }}
                  title={
                    inMyList ? 'Remover da Minha Lista' : 'Adicionar à Minha Lista'
                  }
                  aria-label={
                    inMyList ? 'Remover da Minha Lista' : 'Adicionar à Minha Lista'
                  }
                  className={`w-8 h-8 rounded-full border flex items-center justify-center transition-colors ${
                    inMyList
                      ? 'border-white bg-white/15 text-white'
                      : 'border-zinc-500 hover:border-white text-zinc-200 hover:text-white bg-[#232323]'
                  }`}
                >
                  {inMyList ? (
                    <Check className="w-4 h-4" />
                  ) : (
                    <Plus className="w-4 h-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleLike();
                  }}
                  title={isLiked ? 'Remover curtida' : 'Curtir'}
                  aria-label={isLiked ? 'Remover curtida' : 'Curtir'}
                  className={`w-8 h-8 rounded-full border flex items-center justify-center transition-colors ${
                    isLiked
                      ? 'border-[#E50914] bg-[#E50914]/20 text-[#E50914]'
                      : 'border-zinc-500 hover:border-white text-zinc-200 hover:text-white bg-[#232323]'
                  }`}
                >
                  <ThumbsUp
                    className={`w-3.5 h-3.5 ${isLiked ? 'fill-current' : ''}`}
                  />
                </button>
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onExpandDetails();
                }}
                title="Mais informações e episódios"
                aria-label={`Mais informações de ${title}`}
                className="w-8 h-8 rounded-full border border-zinc-500 hover:border-white text-zinc-200 hover:text-white bg-[#232323] flex items-center justify-center transition-colors"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>

            <div>
              <p className="text-xs font-bold text-white truncate">{title}</p>
              <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px]">
                <span className="font-semibold text-emerald-400">
                  {watched
                    ? 'Assistido'
                    : pct > 0
                      ? `${pct}% assistido`
                      : 'Disponível'}
                </span>
                {year && <span className="text-zinc-400">{year}</span>}
                {durationLabel && (
                  <span className="text-zinc-300">{durationLabel}</span>
                )}
                {quality && (
                  <span className="px-1 rounded-xs border border-zinc-600 text-zinc-300 text-[9px] font-semibold">
                    {quality}
                  </span>
                )}
              </div>
              {(() => {
                // The line above already shows year, duration and audio; skip repeats.
                const shown = new Set([year, durationLabel, audio].filter(Boolean));
                const extra = (subtitle || '')
                  .split(' · ')
                  .map((part) => part.trim())
                  .filter((part) => part && !shown.has(part))
                  .join(' · ');
                return extra ? <p className="text-[11px] text-zinc-400 truncate mt-1">{extra}</p> : null;
              })()}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function VideoLibrary({
  open,
  onClose,
  workspaceKey,
  entries,
  allWorkspaceFiles,
  resumeMap,
  watched,
  onSaveMediaResume,
  onPlayExternal,
  onSetWatched,
  pinnedFolderPath = '',
  dedicatedFolderName = null,
  driveFolderName = null,
  driveLoading = false,
  folderOptions = [],
  totalHdVideoCount,
  rootName,
  onSelectPinnedFolder,
  onPickDedicatedOsFolder,
  onClearDedicatedOsFolder,
  onPickDriveFolder,
  onClearDriveFolder,
  onRefreshDriveFolder,
}: VideoLibraryProps) {
  const [navTab, setNavTab] = useState<NavTab>('home');
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [heroMuted, setHeroMuted] = useState(true);
  const [heroVideoReady, setHeroVideoReady] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const [detailTarget, setDetailTarget] = useState<
    | { type: 'show'; showKey: string }
    | { type: 'item'; path: string }
    | null
  >(null);
  const [selectedSeason, setSelectedSeason] = useState<number | null>(null);
  const [playingPath, setPlayingPath] = useState<string | null>(null);
  const [playingStartFromZero, setPlayingStartFromZero] = useState(false);

  const [myList, setMyList] = useState<string[]>(() =>
    loadVideoMyList(workspaceKey)
  );
  const [likedIds, setLikedIds] = useState<string[]>(() =>
    loadVideoLiked(workspaceKey)
  );
  const [activeProfileId, setActiveProfileId] = useState<string>(() =>
    loadVideoProfileId(workspaceKey)
  );

  const searchRef = useRef<HTMLInputElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const heroVideoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    setMyList(loadVideoMyList(workspaceKey));
    setLikedIds(loadVideoLiked(workspaceKey));
    setActiveProfileId(loadVideoProfileId(workspaceKey));
  }, [workspaceKey]);

  const myListSet = useMemo(() => new Set(myList), [myList]);
  const likedSet = useMemo(() => new Set(likedIds), [likedIds]);
  const activeProfile =
    VIDEO_PROFILES.find((p) => p.id === activeProfileId) ?? VIDEO_PROFILES[0];

  const toggleMyList = useCallback(
    (id: string) => {
      setMyList((prev) => {
        const next = prev.includes(id)
          ? prev.filter((x) => x !== id)
          : [id, ...prev];
        saveVideoMyList(workspaceKey, next);
        return next;
      });
    },
    [workspaceKey]
  );

  const toggleLiked = useCallback(
    (id: string) => {
      setLikedIds((prev) => {
        const next = prev.includes(id)
          ? prev.filter((x) => x !== id)
          : [id, ...prev];
        saveVideoLiked(workspaceKey, next);
        return next;
      });
    },
    [workspaceKey]
  );

  // Close profile menu on outside click
  useEffect(() => {
    if (!profileMenuOpen) return;
    const onPointer = (e: PointerEvent) => {
      if (!profileMenuRef.current?.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [profileMenuOpen]);

  // Escape key hierarchy: player -> detail modal -> search -> close library
  useEffect(() => {
    if (!open || playingPath) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (detailTarget) setDetailTarget(null);
        else if (query || searchOpen) {
          setQuery('');
          setSearchOpen(false);
        } else {
          onClose();
        }
      } else if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT'
      ) {
        e.preventDefault();
        setSearchOpen(true);
        window.setTimeout(() => searchRef.current?.focus(), 20);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detailTarget, onClose, open, playingPath, query, searchOpen]);

  // Build catalog from currently scoped entries (pinned folder or whole HD)
  const entryByPath = useMemo(() => {
    const map = new Map<string, LocalEntry>();
    for (const e of entries) map.set(e.path, e);
    return map;
  }, [entries]);

  // Folders the user assigned to Filmes / Séries / Animes (per connected folder).
  const folderMapKey = `ld:video-category-folders:${workspaceKey}`;
  const [folderMap, setFolderMap] = useState<VideoFolderMap>(() => {
    try {
      return parseVideoFolderMap(JSON.parse(localStorage.getItem(folderMapKey) || 'null'));
    } catch {
      return parseVideoFolderMap(null);
    }
  });
  useEffect(() => {
    try {
      setFolderMap(parseVideoFolderMap(JSON.parse(localStorage.getItem(folderMapKey) || 'null')));
    } catch {
      setFolderMap(parseVideoFolderMap(null));
    }
  }, [folderMapKey]);
  const updateFolderMap = useCallback(
    (next: VideoFolderMap) => {
      setFolderMap(next);
      try {
        localStorage.setItem(folderMapKey, JSON.stringify(next));
      } catch {
        // storage unavailable: keeps working for this session
      }
    },
    [folderMapKey]
  );
  const [categoryFoldersOpen, setCategoryFoldersOpen] = useState(false);
  const videoFolders = useMemo(() => {
    const set = new Set<string>();
    for (const e of allWorkspaceFiles && allWorkspaceFiles.length ? allWorkspaceFiles : entries) {
      if (e.kind !== 'file' || !isVideoExtension(e.extension)) continue;
      const segs = e.path.split('/').filter(Boolean).slice(0, -1);
      for (let i = 1; i <= segs.length; i += 1) set.add(segs.slice(0, i).join('/'));
    }
    return [...set].sort((a, b) => collator.compare(a, b));
  }, [allWorkspaceFiles, entries]);

  const items = useMemo(
    () => buildVideoItems(entries, (p) => resumeMap[p], (p) => watched[p] ?? 0, folderMap),
    [entries, folderMap, resumeMap, watched]
  );

  const catalog = useMemo(() => buildVideoCatalog(items), [items]);

  const showByKey = useMemo(() => {
    const map = new Map<string, SeriesGroup>();
    for (const s of catalog.allShows) map.set(s.key, s);
    return map;
  }, [catalog.allShows]);

  const itemByPath = useMemo(() => {
    const map = new Map<string, VideoItem>();
    for (const i of items) map.set(i.path, i);
    return map;
  }, [items]);

  // Featured hero item adapts to active nav tab
  const heroTarget = useMemo(() => {
    if (navTab === 'animes') {
      if (catalog.animes.length > 0) {
        const s = catalog.animes[0];
        return { type: 'show' as const, show: s, item: s.upNext ?? s.episodes[0] };
      }
      if (catalog.animeMovies.length > 0) {
        return { type: 'item' as const, item: catalog.animeMovies[0] };
      }
      return null;
    }
    if (navTab === 'series') {
      if (catalog.series.length > 0) {
        const s = catalog.series[0];
        return { type: 'show' as const, show: s, item: s.upNext ?? s.episodes[0] };
      }
      return null;
    }
    if (navTab === 'movies') {
      if (catalog.movies.length > 0) {
        return { type: 'item' as const, item: catalog.movies[0] };
      }
      if (catalog.animeMovies.length > 0) {
        return { type: 'item' as const, item: catalog.animeMovies[0] };
      }
      return null;
    }
    return catalog.featured;
  }, [catalog, navTab]);

  const heroEntry = heroTarget ? entryByPath.get(heroTarget.item.path) : undefined;
  const heroShouldPlay =
    open &&
    !playingPath &&
    !detailTarget &&
    !query.trim() &&
    !scrolled &&
    navTab !== 'mylist';
  const heroVideoUrl = useLocalVideoPreviewUrl(heroEntry, heroShouldPlay);

  useEffect(() => {
    setHeroVideoReady(false);
  }, [heroVideoUrl]);

  // Thematic folder swimlanes (groups shows & movies by meaningful parent folder names)
  const folderSwimlanes = useMemo(() => {
    const GENERIC = new Set([
      '',
      'videos',
      'vídeos',
      'filmes',
      'movies',
      'series',
      'séries',
      'animes',
      'anime',
      'downloads',
      'midia',
      'mídia',
    ]);
    const buckets = new Map<
      string,
      Array<{ type: 'show'; show: SeriesGroup } | { type: 'item'; item: VideoItem }>
    >();
    const addToBucket = (
      folderName: string,
      entry:
        | { type: 'show'; show: SeriesGroup }
        | { type: 'item'; item: VideoItem }
    ) => {
      const clean = folderName.trim();
      if (!clean || GENERIC.has(clean.toLowerCase())) return;
      if (/^(?:temporada|season|s\d+|t\d+|ova|especiais)/i.test(clean)) return;
      const list = buckets.get(clean) ?? [];
      list.push(entry);
      buckets.set(clean, list);
    };

    for (const s of catalog.allShows) {
      const firstPath = s.episodes[0]?.path ?? '';
      const segs = firstPath.split('/').filter(Boolean);
      // Look 2 levels up for a thematic category folder (e.g. "Ação/Show/Ep01.mkv")
      if (segs.length >= 3) {
        addToBucket(segs[segs.length - 3], { type: 'show', show: s });
      }
    }
    for (const m of catalog.movies) {
      const segs = m.path.split('/').filter(Boolean);
      if (segs.length >= 2) {
        addToBucket(segs[segs.length - 2], { type: 'item', item: m });
      }
    }

    return Array.from(buckets.entries())
      .filter(([, list]) => list.length >= 2)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 4);
  }, [catalog.allShows, catalog.movies]);

  // "Minha Lista" resolved entries
  const myListItems = useMemo(() => {
    const out: Array<
      { type: 'show'; show: SeriesGroup } | { type: 'item'; item: VideoItem }
    > = [];
    for (const id of myList) {
      if (id.startsWith('show:')) {
        const show = showByKey.get(id.slice(5));
        if (show) out.push({ type: 'show', show });
      } else {
        const item = itemByPath.get(id);
        if (item) out.push({ type: 'item', item });
      }
    }
    return out;
  }, [itemByPath, myList, showByKey]);

  // "Em alta no seu HD" — recent distinct shows & movies
  const trendingEntries = useMemo(() => {
    const seen = new Set<string>();
    const out: Array<
      { type: 'show'; show: SeriesGroup } | { type: 'item'; item: VideoItem }
    > = [];
    for (const item of catalog.recent) {
      if (item.episode) {
        const key = seriesKey(item.episode.series);
        if (seen.has(`show:${key}`)) continue;
        const show = showByKey.get(key);
        if (show) {
          seen.add(`show:${key}`);
          out.push({ type: 'show', show });
        }
      } else {
        if (seen.has(item.path)) continue;
        seen.add(item.path);
        out.push({ type: 'item', item });
      }
      if (out.length >= 24) break;
    }
    return out;
  }, [catalog.recent, showByKey]);

  // Search results
  const searchResults = useMemo(() => {
    const q = query.trim();
    if (!q) return null;
    const matchedItems = searchVideos(items, q);
    const matchedShows = new Map<string, SeriesGroup>();
    const standalone: VideoItem[] = [];
    for (const item of matchedItems) {
      if (item.episode) {
        const k = seriesKey(item.episode.series);
        const s = showByKey.get(k);
        if (s && !matchedShows.has(k)) matchedShows.set(k, s);
      } else {
        standalone.push(item);
      }
    }
    return {
      shows: Array.from(matchedShows.values()),
      movies: standalone,
      total: matchedItems.length,
    };
  }, [items, query, showByKey]);

  // Active player state
  const playingItem = playingPath ? (itemByPath.get(playingPath) ?? null) : null;
  const playingEntry = playingPath ? (entryByPath.get(playingPath) ?? null) : null;
  const playingShow = useMemo(() => {
    if (!playingItem?.episode) return null;
    return showByKey.get(seriesKey(playingItem.episode.series)) ?? null;
  }, [playingItem, showByKey]);
  const playingNextEpisode = useMemo(
    () => (playingPath ? findNextEpisode(items, playingPath) : null),
    [items, playingPath]
  );

  // Active detail modal data
  const detailShowKey = detailTarget?.type === 'show' ? detailTarget.showKey : null;
  const activeDetailShow = detailShowKey
    ? (showByKey.get(detailShowKey) ?? null)
    : null;
  const activeDetailMovie =
    detailTarget?.type === 'item'
      ? (itemByPath.get(detailTarget.path) ?? null)
      : null;

  const activeDetailShowRef = useRef<SeriesGroup | null>(activeDetailShow);
  activeDetailShowRef.current = activeDetailShow;

  // Reset selectedSeason ONLY when opening a different show (never when marking episodes watched!)
  useEffect(() => {
    const show = activeDetailShowRef.current;
    if (!detailShowKey || !show) return;
    const defaultSeason =
      show.upNext?.episode?.season ?? show.seasons[0]?.season ?? 1;
    setSelectedSeason(defaultSeason);
  }, [detailShowKey]);

  if (!open) return null;

  const suspendCardPreviews = Boolean(playingPath || detailTarget);

  const openShowDetails = (show: SeriesGroup) => {
    setDetailTarget({ type: 'show', showKey: show.key });
  };

  const openMovieDetails = (item: VideoItem) => {
    setDetailTarget({ type: 'item', path: item.path });
  };

  const playVideoItem = async (item: VideoItem, fromBeginning = false) => {
    const entry = entryByPath.get(item.path);
    if (onPlayExternal && entry) {
      // A series plays on to its next episodes, in the order shown here.
      const show = item.episode ? showByKey.get(seriesKey(item.episode.series)) : undefined;
      const queue = (show?.episodes ?? [item]).flatMap((e) => entryByPath.get(e.path) ?? []);
      if (await onPlayExternal(entry, queue, fromBeginning)) return;
    }
    setPlayingStartFromZero(fromBeginning);
    setPlayingPath(item.path);
  };

  const renderShowCard = (show: SeriesGroup, compactGrid = false) => {
    const leadItem = show.upNext ?? show.episodes[0];
    const leadEntry = leadItem ? entryByPath.get(leadItem.path) : undefined;
    const listId = `show:${show.key}`;
    const seasonsLabel =
      show.seasons.length === 1
        ? '1 temporada'
        : `${show.seasons.length} temporadas`;
    const epSub = leadItem?.episode
      ? `${formatEpisodeCode(leadItem.episode)} · ${seasonsLabel}`
      : `${seasonsLabel} · ${show.episodes.length} eps`;

    return (
      <NetflixVideoCard
        key={listId}
        id={listId}
        title={show.name}
        subtitle={epSub}
        kind={show.kind}
        quality={show.quality}
        audio={show.audio}
        year={show.year}
        durationLabel={`${show.episodes.length} eps`}
        progress={
          show.episodes.length > 0
            ? show.watchedCount / show.episodes.length
            : 0
        }
        watched={
          show.episodes.length > 0 && show.watchedCount >= show.episodes.length
        }
        entry={leadEntry}
        workspaceKey={workspaceKey}
        inMyList={myListSet.has(listId)}
        isLiked={likedSet.has(listId)}
        compactGrid={compactGrid}
        suspendPreview={suspendCardPreviews}
        onPlay={() => leadItem && playVideoItem(leadItem)}
        onExpandDetails={() => openShowDetails(show)}
        onToggleMyList={() => toggleMyList(listId)}
        onToggleLike={() => toggleLiked(listId)}
      />
    );
  };

  const renderMovieCard = (
    item: VideoItem,
    opts: { isContinue?: boolean; compactGrid?: boolean } = {}
  ) => {
    const entry = entryByPath.get(item.path);
    const parentShow = item.episode
      ? showByKey.get(seriesKey(item.episode.series))
      : null;
    const listId = parentShow ? `show:${parentShow.key}` : item.path;
    const displayTitle = parentShow ? parentShow.name : item.title;
    const rem = formatRemaining(item);
    const epTag = item.episode ? formatEpisodeCode(item.episode) : '';
    const sub = opts.isContinue
      ? [epTag, rem || formatDurationShort(item.duration)]
          .filter(Boolean)
          .join(' · ') || 'Continuar'
      : [item.year, formatDurationShort(item.duration), item.audio]
          .filter(Boolean)
          .join(' · ') || formatVideoKindLabel(item.kind);

    return (
      <NetflixVideoCard
        key={opts.isContinue ? `cont:${item.path}` : item.path}
        id={listId}
        title={displayTitle}
        subtitle={sub}
        kind={item.kind}
        quality={item.quality}
        audio={item.audio}
        year={item.year}
        durationLabel={formatDurationShort(item.duration)}
        progress={item.progress}
        watched={item.watched}
        entry={entry}
        workspaceKey={workspaceKey}
        inMyList={myListSet.has(listId)}
        isLiked={likedSet.has(listId)}
        isContinueCard={opts.isContinue}
        compactGrid={opts.compactGrid}
        suspendPreview={suspendCardPreviews}
        onPlay={() => playVideoItem(item)}
        onExpandDetails={() =>
          parentShow ? openShowDetails(parentShow) : openMovieDetails(item)
        }
        onToggleMyList={() => toggleMyList(listId)}
        onToggleLike={() => toggleLiked(listId)}
      />
    );
  };

  const navTabs: Array<{ id: NavTab; label: string }> = [
    { id: 'home', label: 'Início' },
    { id: 'series', label: 'Séries' },
    { id: 'animes', label: 'Animes' },
    { id: 'movies', label: 'Filmes' },
    { id: 'mylist', label: 'Minha Lista' },
  ];

  const isEmpty = items.length === 0;
  const hasPinnedScope = Boolean(
    driveFolderName || dedicatedFolderName || pinnedFolderPath
  );

  return (
    <div
      className="fixed inset-0 z-40 bg-[#141414] text-white flex flex-col overflow-hidden select-none"
      role="dialog"
      aria-modal="true"
      aria-label="Biblioteca de Vídeos Cinema"
    >
      {/* Minimalist Translucent Topbar (melts into Hero Banner, darkens on scroll) */}
      <header
        className={`fixed top-0 left-0 right-0 z-40 h-16 px-4 sm:px-10 md:px-14 flex items-center justify-between gap-4 transition-all duration-300 ${
          scrolled || query.trim() || navTab === 'mylist' || isEmpty || !heroTarget
            ? 'bg-[#141414]/95 backdrop-blur-md shadow-lg shadow-black/50'
            : 'bg-gradient-to-b from-black/85 via-black/45 to-transparent'
        }`}
      >
        {/* Brand + Minimal Navigation Links */}
        <div className="flex items-center gap-5 sm:gap-8 min-w-0">
          <button
            type="button"
            onClick={() => {
              setNavTab('home');
              setQuery('');
              setSearchOpen(false);
              scrollerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="flex items-center gap-1.5 shrink-0 focus:outline-none group"
          >
            <span className="text-lg sm:text-xl font-black tracking-tighter text-[#E50914] group-hover:brightness-110 transition">
              LOCALDRIVE
            </span>
            <span className="hidden sm:inline text-[10px] font-bold uppercase tracking-[0.22em] text-zinc-300 mt-0.5">
              CINEMA
            </span>
          </button>

          <nav
            aria-label="Navegação de vídeos"
            className="hidden md:flex items-center gap-5 text-sm"
          >
            {navTabs.map((t) => {
              const active = navTab === t.id && !query.trim();
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setNavTab(t.id);
                    setQuery('');
                    scrollerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className={`transition-colors whitespace-nowrap ${
                    active
                      ? 'text-white font-semibold'
                      : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Right Actions: Expandable Search + Pinned Folder + Profile + Close */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {/* Expand-on-click Search */}
          <div className="relative flex items-center">
            {searchOpen || query ? (
              <div className="flex items-center h-8 px-2.5 rounded-xs bg-black/85 border border-white/70 transition-all w-44 sm:w-64">
                <Search className="w-4 h-4 text-white shrink-0" />
                <input
                  ref={searchRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onBlur={() => {
                    if (!query.trim()) setSearchOpen(false);
                  }}
                  placeholder="Títulos, séries, animes..."
                  aria-label="Buscar vídeos"
                  className="w-full bg-transparent px-2 text-xs text-white placeholder:text-zinc-400 focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      searchRef.current?.focus();
                    }}
                    className="text-zinc-400 hover:text-white"
                    aria-label="Limpar busca"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setSearchOpen(true);
                  window.setTimeout(() => searchRef.current?.focus(), 20);
                }}
                aria-label="Buscar"
                title="Buscar (/)"
                className="w-8 h-8 rounded-full flex items-center justify-center text-white/90 hover:text-white hover:bg-white/10 transition-colors"
              >
                <Search className="w-4 h-4" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setCategoryFoldersOpen(true)}
            aria-label="Pastas de filmes, séries e animes"
            title="Pastas de filmes, séries e animes"
            className="w-8 h-8 rounded-full flex items-center justify-center text-white/90 hover:text-white hover:bg-white/10 transition-colors"
          >
            <FolderCog className="w-4 h-4" />
          </button>

          {/* Fixed Folder Picker */}
          {(onSelectPinnedFolder || onPickDriveFolder) && (
            <MediaFolderPicker
              kind="video"
              pinnedFolderPath={pinnedFolderPath}
              dedicatedFolderName={dedicatedFolderName}
              driveFolderName={driveFolderName}
              driveLoading={driveLoading}
              folderOptions={folderOptions}
              totalMediaCount={totalHdVideoCount ?? entries.length}
              rootName={rootName}
              onSelectSubfolder={onSelectPinnedFolder ?? (() => {})}
              onPickDedicatedOsFolder={onPickDedicatedOsFolder}
              onClearDedicatedOsFolder={onClearDedicatedOsFolder}
              onPickDriveFolder={onPickDriveFolder}
              onClearDriveFolder={onClearDriveFolder}
              onRefreshDriveFolder={onRefreshDriveFolder}
              accent="netflix"
              compact
            />
          )}

          {/* Profile Selector */}
          <div ref={profileMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setProfileMenuOpen((v) => !v)}
              className="flex items-center gap-1.5 group focus:outline-none"
              title={`Perfil: ${activeProfile.name}`}
              aria-label="Selecionar perfil"
            >
              <span
                className="w-7 h-7 rounded-xs flex items-center justify-center text-[11px] font-bold text-white shadow-sm"
                style={{ backgroundColor: activeProfile.color }}
              >
                {activeProfile.initials}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-zinc-300 transition-transform ${
                  profileMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {profileMenuOpen && (
              <div className="absolute right-0 mt-2 w-48 rounded-md bg-[#181818]/98 border border-white/15 shadow-2xl py-1.5 z-50">
                <p className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                  Perfis locais
                </p>
                {VIDEO_PROFILES.map((prof) => (
                  <button
                    key={prof.id}
                    type="button"
                    onClick={() => {
                      setActiveProfileId(prof.id);
                      saveVideoProfileId(workspaceKey, prof.id);
                      if (prof.id === 'animes') setNavTab('animes');
                      else if (prof.id === 'cinema') setNavTab('movies');
                      else setNavTab('home');
                      setProfileMenuOpen(false);
                    }}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs text-zinc-200 hover:bg-white/10 transition-colors"
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="w-6 h-6 rounded-xs flex items-center justify-center text-[10px] font-bold text-white"
                        style={{ backgroundColor: prof.color }}
                      >
                        {prof.initials}
                      </span>
                      <span>{prof.name}</span>
                    </span>
                    {prof.id === activeProfile.id && (
                      <Check className="w-3.5 h-3.5 text-[#E50914]" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            title="Voltar ao LocalDrive"
            aria-label="Voltar ao LocalDrive"
            className="h-8 px-2.5 rounded-md bg-white/10 hover:bg-white/20 text-xs font-medium text-zinc-100 inline-flex items-center gap-1.5 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sair</span>
          </button>
        </div>
      </header>

      {/* Mobile Compact Nav */}
      <div className="md:hidden fixed top-16 left-0 right-0 z-30 flex items-center gap-2 px-4 py-2 bg-[#141414]/90 backdrop-blur-md overflow-x-auto no-scrollbar border-b border-white/5">
        {navTabs.map((t) => {
          const active = navTab === t.id && !query.trim();
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setNavTab(t.id);
                setQuery('');
              }}
              className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-colors ${
                active
                  ? 'bg-white text-black font-semibold'
                  : 'bg-white/10 text-zinc-300'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Main Scrollable Cinema Viewport */}
      <div
        ref={scrollerRef}
        onScroll={(e) => {
          const top = e.currentTarget.scrollTop;
          setScrolled(top > 24);
        }}
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden scroll-smooth"
      >
        {isEmpty ? (
          /* Empty State */
          <div className="min-h-full flex flex-col items-center justify-center px-6 pt-24 pb-12 text-center">
            <div className="w-16 h-16 rounded-full bg-[#E50914]/15 text-[#E50914] flex items-center justify-center mb-4">
              {driveFolderName ? (
                <Cloud className="w-8 h-8" />
              ) : (
                <Clapperboard className="w-8 h-8" />
              )}
            </div>
            <h2 className="text-xl font-bold text-white">
              {driveFolderName && driveLoading
                ? `Carregando vídeos de "${driveFolderName}"...`
                : hasPinnedScope
                  ? 'Nenhum vídeo nesta pasta fixa'
                  : 'Nenhum vídeo encontrado no HD'}
            </h2>
            <p className="text-sm text-zinc-400 max-w-md mt-2">
              {driveFolderName && driveLoading
                ? 'Listando vídeos e legendas na sua pasta do Google Drive.'
                : hasPinnedScope
                  ? `A pasta "${driveFolderName || dedicatedFolderName || `/${pinnedFolderPath}`}" não contém arquivos de vídeo (.mp4, .mkv, .webm, .mov).`
                  : 'Conecte uma pasta do PC ou associe uma pasta do Google Drive no botão superior para montar seu catálogo estilo cinema.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 mt-6">
              {hasPinnedScope && onSelectPinnedFolder && (
                <button
                  type="button"
                  onClick={() => {
                    onClearDriveFolder?.();
                    onClearDedicatedOsFolder?.();
                    onSelectPinnedFolder('');
                  }}
                  className="px-5 py-2.5 rounded-md bg-white hover:bg-zinc-200 text-black text-sm font-bold transition-colors"
                >
                  Ler todo o HD
                </button>
              )}
              {onPickDriveFolder && (
                <button
                  type="button"
                  onClick={onPickDriveFolder}
                  className="px-5 py-2.5 rounded-md bg-[#E50914] hover:bg-[#c80812] text-white text-sm font-bold inline-flex items-center gap-2 transition-colors"
                >
                  <Cloud className="w-4 h-4" />
                  <span>Associar pasta do Google Drive</span>
                </button>
              )}
              {onPickDedicatedOsFolder && (
                <button
                  type="button"
                  onClick={onPickDedicatedOsFolder}
                  className="px-5 py-2.5 rounded-md bg-white/15 hover:bg-white/25 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
                >
                  <FolderHeart className="w-4 h-4 text-[#E50914]" />
                  <span>Escolher pasta de vídeos no PC</span>
                </button>
              )}
            </div>
          </div>
        ) : searchResults ? (
          /* Search Results View */
          <div className="pt-24 pb-20 px-4 sm:px-10 md:px-14 space-y-8">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-lg sm:text-2xl font-bold text-white">
                Resultados para "{query}"
              </h2>
              <span className="text-xs text-zinc-400 tabular-nums">
                {searchResults.shows.length + searchResults.movies.length} título(s)
              </span>
            </div>

            {searchResults.shows.length === 0 &&
            searchResults.movies.length === 0 ? (
              <div className="py-20 text-center text-zinc-400 text-sm">
                Nenhum título corresponde à sua busca.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
                {searchResults.shows.map((s) => renderShowCard(s, true))}
                {searchResults.movies.map((m) =>
                  renderMovieCard(m, { compactGrid: true })
                )}
              </div>
            )}
          </div>
        ) : navTab === 'mylist' ? (
          /* Minha Lista View */
          <div className="pt-24 pb-20 px-4 sm:px-10 md:px-14 space-y-6">
            <div className="flex items-baseline gap-3">
              <h1 className="text-2xl sm:text-3xl font-bold text-white">
                Minha Lista
              </h1>
              <span className="text-xs text-zinc-400 tabular-nums">
                {myListItems.length}{' '}
                {myListItems.length === 1 ? 'título' : 'títulos'}
              </span>
            </div>

            {myListItems.length === 0 ? (
              <div className="py-20 text-center text-zinc-400 text-sm">
                Sua lista está vazia. Passe o mouse sobre qualquer título e
                clique em <strong className="text-white">+</strong> para salvar
                aqui.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
                {myListItems.map((entry) =>
                  entry.type === 'show'
                    ? renderShowCard(entry.show, true)
                    : renderMovieCard(entry.item, { compactGrid: true })
                )}
              </div>
            )}
          </div>
        ) : (
          /* Cinema Hero Banner + Horizontal Swimlanes */
          <div className="pb-20">
            {/* Full-Bleed Hero Banner */}
            {heroTarget && (
              <section className="relative w-full h-[72vh] sm:h-[78vh] min-h-[460px] max-h-[780px] overflow-hidden bg-black">
                {/* Poster / Fallback Thumbnail */}
                <div className="absolute inset-0">
                  {heroEntry ? (
                    <GridVideoThumbnail
                      entry={heroEntry}
                      workspaceKey={workspaceKey}
                      compact={false}
                      className="w-full h-full"
                    />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-zinc-900 to-[#141414]" />
                  )}
                </div>

                {/* Live Silent Autoplay Background Video */}
                {heroVideoUrl && (
                  <video
                    ref={heroVideoRef}
                    src={heroVideoUrl}
                    autoPlay
                    muted={heroMuted}
                    loop
                    playsInline
                    preload="metadata"
                    onLoadedMetadata={(e) => {
                      const v = e.currentTarget;
                      if (Number.isFinite(v.duration) && v.duration > 20) {
                        try {
                          v.currentTime = Math.min(v.duration * 0.14, 120);
                        } catch {
                          // ignore
                        }
                      }
                    }}
                    onCanPlay={() => setHeroVideoReady(true)}
                    className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-700 ${
                      heroVideoReady ? 'opacity-100' : 'opacity-0'
                    }`}
                  />
                )}

                {/* Cinematic Gradients fusing seamlessly into #141414 */}
                <div className="absolute inset-0 bg-gradient-to-r from-[#141414] via-[#141414]/60 to-transparent" />
                <div className="absolute inset-0 bg-gradient-to-t from-[#141414] via-[#141414]/25 to-transparent" />

                {/* Hero Content Overlay */}
                <div className="relative z-10 h-full flex flex-col justify-end pb-24 sm:pb-28 px-4 sm:px-10 md:px-14 max-w-2xl">
                  <div className="inline-flex items-center gap-2 mb-2.5">
                    <span className="w-1 h-4 bg-[#E50914] rounded-full" />
                    <span className="text-xs font-extrabold uppercase tracking-[0.25em] text-zinc-200">
                      {heroTarget.type === 'show'
                        ? formatVideoKindLabel(heroTarget.show.kind)
                        : formatVideoKindLabel(heroTarget.item.kind)}
                    </span>
                    {heroTarget.item.year && (
                      <span className="text-xs text-zinc-300 font-medium">
                        · {heroTarget.item.year}
                      </span>
                    )}
                    {heroTarget.item.quality && (
                      <span className="px-1.5 py-0.5 rounded-xs border border-white/30 bg-black/40 text-[10px] font-bold text-white">
                        {heroTarget.item.quality}
                      </span>
                    )}
                  </div>

                  <h1 className="text-3xl sm:text-5xl lg:text-6xl font-black tracking-tight text-white leading-[1.04] drop-shadow-[0_4px_20px_rgba(0,0,0,0.85)] line-clamp-2">
                    {heroTarget.type === 'show'
                      ? heroTarget.show.name
                      : heroTarget.item.title}
                  </h1>

                  <p className="mt-3 sm:mt-4 text-sm sm:text-base text-zinc-200/95 leading-relaxed line-clamp-3 drop-shadow-[0_2px_8px_rgba(0,0,0,0.8)] max-w-xl">
                    {buildShortSynopsis(heroTarget)}
                  </p>

                  {/* Exactly Two Primary Netflix CTA Buttons */}
                  <div className="flex flex-wrap items-center gap-3 mt-5 sm:mt-6">
                    <button
                      type="button"
                      onClick={() => playVideoItem(heroTarget.item)}
                      className="inline-flex items-center gap-2.5 px-6 sm:px-7 py-2.5 sm:py-3 rounded-md bg-white hover:bg-white/85 text-black text-sm sm:text-base font-bold shadow-xl transition-colors"
                    >
                      <Play className="w-5 h-5 fill-current" />
                      <span>
                        {heroTarget.item.progress > 0.02 &&
                        !heroTarget.item.watched
                          ? 'Continuar'
                          : 'Assistir'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        heroTarget.type === 'show'
                          ? openShowDetails(heroTarget.show)
                          : openMovieDetails(heroTarget.item)
                      }
                      className="inline-flex items-center gap-2 px-5 sm:px-6 py-2.5 sm:py-3 rounded-md bg-neutral-500/50 hover:bg-neutral-500/35 text-white text-sm sm:text-base font-semibold backdrop-blur-sm transition-colors"
                    >
                      <Info className="w-5 h-5" />
                      <span>Mais informações</span>
                    </button>
                  </div>
                </div>

                {/* Mute toggle + quality pill: top-right on phones so it never covers the buttons */}
                <div className="absolute right-0 top-28 sm:top-auto sm:bottom-28 z-10 flex items-center gap-3">
                  {heroVideoUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        setHeroMuted((m) => {
                          const next = !m;
                          if (heroVideoRef.current) {
                            heroVideoRef.current.muted = next;
                          }
                          return next;
                        })
                      }
                      title={heroMuted ? 'Ativar som da prévia' : 'Silenciar prévia'}
                      aria-label={heroMuted ? 'Ativar som' : 'Silenciar'}
                      className="w-10 h-10 rounded-full border border-white/60 bg-black/40 hover:bg-black/70 text-white flex items-center justify-center backdrop-blur-xs transition-colors"
                    >
                      {heroMuted ? (
                        <VolumeX className="w-4 h-4" />
                      ) : (
                        <Volume2 className="w-4 h-4" />
                      )}
                    </button>
                  )}
                  <div className="pl-3 pr-5 py-1.5 bg-zinc-900/75 border-l-2 border-white/80 text-xs font-semibold text-zinc-200 backdrop-blur-xs">
                    {heroTarget.item.quality || 'HD'}
                  </div>
                </div>
              </section>
            )}

            {/* Horizontal Swimlanes (overlapping Hero bottom smoothly) */}
            <div
              className={`relative z-20 space-y-9 sm:space-y-11 ${
                heroTarget ? '-mt-14 sm:-mt-20' : 'pt-24'
              }`}
            >
              {/* 1. Continuar assistindo (always right at the top!) */}
              {catalog.continueWatching.length > 0 &&
                (navTab === 'home' ||
                  catalog.continueWatching.some(
                    (c) =>
                      (navTab === 'animes' && c.kind === 'anime') ||
                      (navTab === 'series' && c.kind === 'series') ||
                      (navTab === 'movies' && c.kind === 'movie')
                  )) && (
                  <NetflixSwimlane
                    title="Continuar assistindo"
                    subtitle={`para ${activeProfile.name}`}
                  >
                    {catalog.continueWatching
                      .filter((c) => {
                        if (navTab === 'animes') return c.kind === 'anime';
                        if (navTab === 'series') return c.kind === 'series';
                        if (navTab === 'movies') return c.kind === 'movie';
                        return true;
                      })
                      .map((item) =>
                        renderMovieCard(item, { isContinue: true })
                      )}
                  </NetflixSwimlane>
                )}

              {/* 2. Em alta no seu HD */}
              {navTab === 'home' && trendingEntries.length > 0 && (
                <NetflixSwimlane title="Em alta no seu HD">
                  {trendingEntries.map((entry) =>
                    entry.type === 'show'
                      ? renderShowCard(entry.show)
                      : renderMovieCard(entry.item)
                  )}
                </NetflixSwimlane>
              )}

              {/* 3. Minha Lista (when non-empty on home) */}
              {navTab === 'home' && myListItems.length > 0 && (
                <NetflixSwimlane title="Minha Lista">
                  {myListItems.map((entry) =>
                    entry.type === 'show'
                      ? renderShowCard(entry.show)
                      : renderMovieCard(entry.item)
                  )}
                </NetflixSwimlane>
              )}

              {/* 4. Animes */}
              {(navTab === 'home' || navTab === 'animes') &&
                catalog.animes.length > 0 && (
                  <NetflixSwimlane
                    title="Animes"
                    subtitle={`${catalog.animes.length} título(s)`}
                  >
                    {catalog.animes.map((show) => renderShowCard(show))}
                  </NetflixSwimlane>
                )}

              {/* 5. Séries */}
              {(navTab === 'home' || navTab === 'series') &&
                catalog.series.length > 0 && (
                  <NetflixSwimlane
                    title="Séries"
                    subtitle={`${catalog.series.length} título(s)`}
                  >
                    {catalog.series.map((show) => renderShowCard(show))}
                  </NetflixSwimlane>
                )}

              {/* 6. Filmes */}
              {(navTab === 'home' || navTab === 'movies') &&
                catalog.movies.length > 0 && (
                  <NetflixSwimlane
                    title="Filmes"
                    subtitle={`${catalog.movies.length} título(s)`}
                  >
                    {catalog.movies.map((movie) => renderMovieCard(movie))}
                  </NetflixSwimlane>
                )}

              {/* 7. Filmes de Anime */}
              {(navTab === 'home' ||
                navTab === 'animes' ||
                navTab === 'movies') &&
                catalog.animeMovies.length > 0 && (
                  <NetflixSwimlane
                    title="Filmes de Anime"
                    subtitle={`${catalog.animeMovies.length} título(s)`}
                  >
                    {catalog.animeMovies.map((movie) => renderMovieCard(movie))}
                  </NetflixSwimlane>
                )}

              {/* 8. Thematic Folder Swimlanes */}
              {navTab === 'home' &&
                folderSwimlanes.map(([folderLabel, list]) => (
                  <NetflixSwimlane
                    key={folderLabel}
                    title={folderLabel}
                    subtitle="Coleção local"
                  >
                    {list.map((entry) =>
                      entry.type === 'show'
                        ? renderShowCard(entry.show)
                        : renderMovieCard(entry.item)
                    )}
                  </NetflixSwimlane>
                ))}

              {/* Category-specific full catalog grid below swimlanes when user picks a specific tab */}
              {navTab !== 'home' && (() => {
                const tabCount =
                  navTab === 'animes'
                    ? catalog.animes.length + catalog.animeMovies.length
                    : navTab === 'series'
                      ? catalog.series.length
                      : catalog.movies.length + catalog.animeMovies.length;
                const tabLabel =
                  navTab === 'animes'
                    ? 'Animes'
                    : navTab === 'series'
                      ? 'Séries'
                      : 'Filmes';
                if (tabCount === 0) {
                  return (
                    <div className="py-24 px-4 text-center space-y-3">
                      <p className="text-lg font-bold text-white">
                        Nenhum título em {tabLabel}
                      </p>
                      <p className="text-sm text-zinc-400">
                        Não encontramos arquivos classificados como {tabLabel.toLowerCase()} na pasta atual.
                      </p>
                      <button
                        type="button"
                        onClick={() => setNavTab('home')}
                        className="mt-2 px-5 py-2 rounded-md bg-white hover:bg-zinc-200 text-black text-sm font-bold transition-colors"
                      >
                        Voltar para o Início
                      </button>
                    </div>
                  );
                }
                return (
                  <section className="px-4 sm:px-10 md:px-14 pt-4 space-y-4">
                    <h2 className="text-lg font-bold text-[#E5E5E5]">
                      Catálogo completo — {tabLabel}
                    </h2>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
                      {navTab === 'animes' && (
                        <>
                          {[...catalog.animes]
                            .sort((a, b) => collator.compare(a.name, b.name))
                            .map((s) => renderShowCard(s, true))}
                          {[...catalog.animeMovies]
                            .sort((a, b) => collator.compare(a.title, b.title))
                            .map((m) => renderMovieCard(m, { compactGrid: true }))}
                        </>
                      )}
                      {navTab === 'series' &&
                        [...catalog.series]
                          .sort((a, b) => collator.compare(a.name, b.name))
                          .map((s) => renderShowCard(s, true))}
                      {navTab === 'movies' &&
                        [...catalog.movies, ...catalog.animeMovies]
                          .sort((a, b) => collator.compare(a.title, b.title))
                          .map((m) => renderMovieCard(m, { compactGrid: true }))}
                    </div>
                  </section>
                );
              })()}
            </div>
          </div>
        )}
      </div>

      {/* Netflix-Style Detail Modal (Shows/Animes with Season Selector & Episodes, or Movie Details) */}
      {(activeDetailShow || activeDetailMovie) && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-start justify-center overflow-y-auto p-3 sm:p-6 pt-10"
          onClick={() => setDetailTarget(null)}
        >
          <div
            className="w-full max-w-4xl rounded-xl overflow-hidden bg-[#181818] border border-white/10 shadow-2xl shadow-black mb-10"
            onClick={(e) => e.stopPropagation()}
          >
            {(() => {
              const leadItem = activeDetailShow
                ? (activeDetailShow.upNext ?? activeDetailShow.episodes[0])
                : activeDetailMovie!;
              const leadEntry = entryByPath.get(leadItem.path);
              const listId = activeDetailShow
                ? `show:${activeDetailShow.key}`
                : leadItem.path;
              const inList = myListSet.has(listId);
              const isLiked = likedSet.has(listId);
              const title = activeDetailShow
                ? activeDetailShow.name
                : leadItem.title;
              const activeSeasonGroup = activeDetailShow
                ? (activeDetailShow.seasons.find(
                    (s) => s.season === selectedSeason
                  ) ?? activeDetailShow.seasons[0])
                : null;

              return (
                <>
                  {/* Modal Hero Header */}
                  <div className="relative h-64 sm:h-80 bg-black overflow-hidden">
                    {leadEntry && (
                      <GridVideoThumbnail
                        entry={leadEntry}
                        workspaceKey={workspaceKey}
                        compact={false}
                        className="w-full h-full"
                      />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-[#181818] via-[#181818]/40 to-transparent" />
                    <button
                      type="button"
                      onClick={() => setDetailTarget(null)}
                      aria-label="Fechar detalhes"
                      className="absolute top-4 right-4 w-9 h-9 rounded-full bg-[#181818]/85 hover:bg-[#181818] text-white flex items-center justify-center transition-colors"
                    >
                      <X className="w-5 h-5" />
                    </button>

                    <div className="absolute left-6 right-6 bottom-6">
                      <div className="inline-flex items-center gap-2 mb-1.5">
                        <span className="w-1 h-3.5 bg-[#E50914] rounded-full" />
                        <span className="text-[11px] font-bold uppercase tracking-[0.2em] text-zinc-200">
                          {formatVideoKindLabel(
                            activeDetailShow
                              ? activeDetailShow.kind
                              : leadItem.kind
                          )}
                        </span>
                      </div>
                      <h2 className="text-2xl sm:text-4xl font-black text-white drop-shadow">
                        {title}
                      </h2>

                      <div className="flex flex-wrap items-center gap-2.5 mt-4">
                        <button
                          type="button"
                          onClick={() => {
                            setDetailTarget(null);
                            playVideoItem(leadItem);
                          }}
                          className="inline-flex items-center gap-2 px-6 py-2 rounded-md bg-white hover:bg-zinc-200 text-black text-sm font-bold transition-colors"
                        >
                          <Play className="w-4 h-4 fill-current" />
                          <span>
                            {leadItem.progress > 0.02 && !leadItem.watched
                              ? 'Continuar'
                              : 'Assistir'}
                          </span>
                        </button>

                        {leadItem.progress > 0.02 && !leadItem.watched && (
                          <button
                            type="button"
                            onClick={() => {
                              onSaveMediaResume?.({
                                path: leadItem.path,
                                remove: true,
                              });
                              setDetailTarget(null);
                              playVideoItem(leadItem, true);
                            }}
                            title="Assistir desde o começo (0:00)"
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-white/15 hover:bg-white/25 text-white text-sm font-semibold transition-colors"
                          >
                            <RotateCcw className="w-4 h-4" />
                            <span>Do início</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => toggleMyList(listId)}
                          title={
                            inList
                              ? 'Remover da Minha Lista'
                              : 'Adicionar à Minha Lista'
                          }
                          className={`w-10 h-10 rounded-full border flex items-center justify-center transition-colors ${
                            inList
                              ? 'border-white bg-white/15 text-white'
                              : 'border-zinc-400 hover:border-white text-zinc-200'
                          }`}
                        >
                          {inList ? (
                            <Check className="w-4 h-4" />
                          ) : (
                            <Plus className="w-4 h-4" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => toggleLiked(listId)}
                          title={isLiked ? 'Remover curtida' : 'Curtir'}
                          className={`w-10 h-10 rounded-full border flex items-center justify-center transition-colors ${
                            isLiked
                              ? 'border-[#E50914] bg-[#E50914]/20 text-[#E50914]'
                              : 'border-zinc-400 hover:border-white text-zinc-200'
                          }`}
                        >
                          <ThumbsUp
                            className={`w-4 h-4 ${isLiked ? 'fill-current' : ''}`}
                          />
                        </button>

                        {!activeDetailShow && (
                          <button
                            type="button"
                            onClick={() =>
                              onSetWatched(leadItem.path, !leadItem.watched)
                            }
                            className="ml-auto px-3 py-1.5 rounded-md border border-white/15 bg-white/5 hover:bg-white/15 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5"
                          >
                            {leadItem.watched ? (
                              <>
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>Marcar não assistido</span>
                              </>
                            ) : (
                              <>
                                <CheckCheck className="w-3.5 h-3.5" />
                                <span>Marcar assistido</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Metadata & Synopsis */}
                  <div className="px-6 py-5 space-y-5">
                    <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-300">
                      {leadItem.year && (
                        <span className="font-semibold text-white">
                          {leadItem.year}
                        </span>
                      )}
                      {activeDetailShow && (
                        <span>
                          {activeDetailShow.seasons.length}{' '}
                          {activeDetailShow.seasons.length === 1
                            ? 'temporada'
                            : 'temporadas'}{' '}
                          · {activeDetailShow.episodes.length} episódios
                        </span>
                      )}
                      {!activeDetailShow && leadItem.duration > 0 && (
                        <span>{formatDurationShort(leadItem.duration)}</span>
                      )}
                      {leadItem.quality && (
                        <span className="px-1.5 py-0.5 rounded-xs border border-zinc-600 text-[11px] font-semibold">
                          {leadItem.quality}
                        </span>
                      )}
                      {leadItem.audio && (
                        <span className="text-zinc-400">{leadItem.audio}</span>
                      )}
                    </div>

                    <p className="text-sm text-zinc-300 leading-relaxed">
                      {buildShortSynopsis(
                        activeDetailShow
                          ? { type: 'show', show: activeDetailShow, item: leadItem }
                          : { type: 'item', item: leadItem }
                      )}
                    </p>

                    {/* Episodes list with Season Selector */}
                    {activeDetailShow && activeSeasonGroup && (
                      <div className="pt-2 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
                          <h3 className="text-lg font-bold text-white">
                            Episódios
                          </h3>
                          {activeDetailShow.seasons.length > 1 ? (
                            <select
                              value={activeSeasonGroup.season}
                              onChange={(e) =>
                                setSelectedSeason(Number(e.target.value))
                              }
                              aria-label="Selecionar temporada"
                              className="h-9 px-3 rounded-md bg-[#242424] border border-white/20 text-sm font-semibold text-white focus:outline-none focus:border-white"
                            >
                              {activeDetailShow.seasons.map((sg) => (
                                <option key={sg.season} value={sg.season}>
                                  {formatSeasonGroupLabel(sg)} (
                                  {sg.episodes.length} eps)
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-sm font-semibold text-zinc-400">
                              {formatSeasonGroupLabel(activeSeasonGroup)}
                            </span>
                          )}
                        </div>

                        <div className="divide-y divide-white/10">
                          {activeSeasonGroup.episodes.map((ep, idx) => {
                            const epEntry = entryByPath.get(ep.path);
                            const epPct = ep.watched
                              ? 100
                              : Math.round(
                                  Math.min(1, Math.max(0, ep.progress)) * 100
                                );
                            return (
                              <div
                                key={ep.path}
                                className="group/ep flex items-center gap-3 sm:gap-4 py-3.5 px-2 rounded-md hover:bg-white/[0.06] transition-colors"
                              >
                                <span className="w-6 text-center text-base font-bold text-zinc-400 tabular-nums shrink-0">
                                  {ep.episode?.episode ?? idx + 1}
                                </span>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setDetailTarget(null);
                                    playVideoItem(ep);
                                  }}
                                  className="relative w-28 sm:w-36 aspect-video rounded-xs overflow-hidden bg-zinc-900 shrink-0"
                                >
                                  {epEntry && (
                                    <GridVideoThumbnail
                                      entry={epEntry}
                                      workspaceKey={workspaceKey}
                                      compact
                                      className="w-full h-full"
                                    />
                                  )}
                                  <span className="absolute inset-0 flex items-center justify-center bg-black/35 opacity-0 group-hover/ep:opacity-100 transition-opacity">
                                    <span className="w-9 h-9 rounded-full border-2 border-white bg-black/60 flex items-center justify-center text-white">
                                      <Play className="w-4 h-4 fill-current ml-0.5" />
                                    </span>
                                  </span>
                                  {epPct > 0 && (
                                    <div className="absolute left-0 right-0 bottom-0 h-[3px] bg-white/25">
                                      <div
                                        className="h-full bg-[#E50914]"
                                        style={{ width: `${epPct}%` }}
                                      />
                                    </div>
                                  )}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setDetailTarget(null);
                                    playVideoItem(ep);
                                  }}
                                  className="flex-1 min-w-0 text-left"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <p className="text-sm font-semibold text-white truncate">
                                      {ep.episode?.title || ep.title}
                                    </p>
                                    {ep.duration > 0 && (
                                      <span className="text-xs text-zinc-400 shrink-0 tabular-nums">
                                        {formatDurationShort(ep.duration)}
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-xs text-zinc-400 truncate mt-1">
                                    {ep.episode
                                      ? formatEpisodeCode(ep.episode)
                                      : ''}{' '}
                                    {ep.quality ? `· ${ep.quality}` : ''}{' '}
                                    {ep.audio ? `· ${ep.audio}` : ''}
                                  </p>
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    onSetWatched(ep.path, !ep.watched)
                                  }
                                  title={
                                    ep.watched
                                      ? 'Marcar como não assistido'
                                      : 'Marcar como assistido'
                                  }
                                  className={`p-2 rounded-full transition-colors shrink-0 ${
                                    ep.watched
                                      ? 'text-emerald-400 bg-emerald-500/15'
                                      : 'text-zinc-500 hover:text-white hover:bg-white/10'
                                  }`}
                                >
                                  <Check className="w-4 h-4" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* Dedicated Isolated Netflix-style Streaming Video Player */}
      {playingItem && playingEntry && (
        <StreamingVideoPlayer
          item={playingItem}
          entry={playingEntry}
          show={playingShow}
          nextEpisode={playingNextEpisode}
          workspaceKey={workspaceKey}
          allWorkspaceFiles={allWorkspaceFiles ?? entries}
          entryByPath={entryByPath}
          resumeRecord={resumeMap[playingEntry.path]}
          startFromBeginning={playingStartFromZero}
          onSelectVideo={(next) => {
            setPlayingStartFromZero(false);
            setPlayingPath(next.path);
          }}
          onSaveMediaResume={(payload) => onSaveMediaResume?.(payload)}
          onSetWatched={onSetWatched}
          onBack={() => {
            setPlayingStartFromZero(false);
            setPlayingPath(null);
          }}
        />
      )}
      <VideoCategoryFolders
        open={categoryFoldersOpen}
        onClose={() => setCategoryFoldersOpen(false)}
        value={folderMap}
        onChange={updateFolderMap}
        folders={videoFolders}
        rootName={rootName}
      />
    </div>
  );
}
