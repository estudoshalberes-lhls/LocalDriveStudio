import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AudioLines,
  ChevronDown,
  Heart,
  ListMusic,
  Mic2,
  Pause,
  Play,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { findActiveLrcIndex, parseLrcText, type LrcLine } from '../utils/lrc';
import { findCueTrackIndex, parseCue, type CueTrack } from '../utils/playlistFormats';
import {
  extractCoverPalette,
  fallbackPaletteFromText,
  type CoverPalette,
} from '../utils/coverPalette';
import {
  AudioVisualizerCanvas,
  loadVisualizerStyle,
  saveVisualizerStyle,
  type VisualizerStyle,
} from './AudioVisualizerCanvas';
import { useAudioFavoritesAndStats } from './editors/MediaPlayerProTools';
import {
  formatPlayerTime,
  type PersistentMusicControls,
  type PersistentMusicState,
} from './PersistentMediaPlayer';
import type { LocalEntry } from '../types/files';

export interface NowPlayingViewProps {
  open: boolean;
  onClose: () => void;
  musicState: PersistentMusicState;
  musicControls: PersistentMusicControls;
  /** Reads a companion file (.lrc / .cue) next to the track, if it exists. */
  loadCompanionText?: (track: LocalEntry, extension: 'lrc' | 'cue') => Promise<string | null>;
}

const CROSSFADE_STEPS = [0, 2, 4, 6, 8];

export function NowPlayingView({
  open,
  onClose,
  musicState,
  musicControls,
  loadCompanionText,
}: NowPlayingViewProps) {
  const track = musicState.activeTrack;
  const meta = musicState.activeTrackMeta;
  const cover = meta?.coverDataUrl ?? null;
  const fallbackPalette = useMemo(
    () => fallbackPaletteFromText(meta?.title || track?.name || 'LocalDrive'),
    [meta?.title, track?.name]
  );
  const [palette, setPalette] = useState<CoverPalette>(fallbackPalette);
  const [visStyle, setVisStyle] = useState<VisualizerStyle>(loadVisualizerStyle);
  const [lrc, setLrc] = useState<LrcLine[]>([]);
  const [plainLyrics, setPlainLyrics] = useState('');
  const [cueTracks, setCueTracks] = useState<CueTrack[]>([]);
  const [panel, setPanel] = useState<'lyrics' | 'queue'>('lyrics');
  const { isTrackLiked, toggleLikeTrack } = useAudioFavoritesAndStats();
  const lyricsRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, open]);

  useEffect(() => {
    let cancelled = false;
    if (!cover || !open) {
      setPalette(fallbackPalette);
      return;
    }
    void extractCoverPalette(cover).then((p) => {
      if (!cancelled) setPalette(p);
    });
    return () => {
      cancelled = true;
    };
  }, [cover, fallbackPalette, open]);

  // Lyrics: sibling .lrc first, then lyrics embedded in the tags.
  useEffect(() => {
    let cancelled = false;
    setLrc([]);
    setPlainLyrics('');
    setCueTracks([]);
    if (!open || !track) return;
    const embedded = meta?.lyrics ?? '';
    void (async () => {
      const lrcText = loadCompanionText ? await loadCompanionText(track, 'lrc').catch(() => null) : null;
      if (cancelled) return;
      const source = lrcText ?? embedded;
      const parsed = source ? parseLrcText(source) : null;
      if (parsed && parsed.lines.length > 0) setLrc(parsed.lines);
      else setPlainLyrics(embedded.trim());
      const cueText = loadCompanionText ? await loadCompanionText(track, 'cue').catch(() => null) : null;
      if (!cancelled && cueText) setCueTracks(parseCue(cueText).tracks);
    })();
    return () => {
      cancelled = true;
    };
  }, [loadCompanionText, meta?.lyrics, open, track]);

  const activeLine = useMemo(() => findActiveLrcIndex(lrc, musicState.currentTime), [lrc, musicState.currentTime]);
  const cueIdx = useMemo(() => findCueTrackIndex(cueTracks, musicState.currentTime), [cueTracks, musicState.currentTime]);

  useEffect(() => {
    if (activeLine < 0) return;
    const el = lyricsRef.current?.querySelector<HTMLElement>(`[data-line="${activeLine}"]`);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [activeLine]);

  if (!open || !track) return null;

  const cue = cueIdx >= 0 ? cueTracks[cueIdx] : null;
  const title = cue?.title || meta?.title || track.name.replace(/\.[^.]+$/, '');
  const artist = cue?.performer || meta?.artist || '';
  const album = meta?.album || '';
  const liked = isTrackLiked(track.path);
  const pct = musicState.duration > 0 ? (musicState.currentTime / musicState.duration) * 100 : 0;
  const queueIdx = musicState.queue.findIndex((q) => q.path === track.path);
  const upNext = musicState.queue.slice(queueIdx + 1, queueIdx + 30);
  const [ar, ag, ab] = palette.accentRgb;
  const cfSec = musicState.dsp?.crossfadeSec ?? 0;

  const cycleCrossfade = () => {
    const idx = CROSSFADE_STEPS.indexOf(cfSec);
    const next = CROSSFADE_STEPS[(idx + 1) % CROSSFADE_STEPS.length];
    musicControls.setDsp({ ...musicState.dsp, crossfadeSec: next });
  };

  const changeVis = (next: VisualizerStyle) => {
    setVisStyle(next);
    saveVisualizerStyle(next);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Tocando agora"
      className="fixed inset-0 z-[75] flex flex-col text-white overflow-hidden transition-[background] duration-500"
      style={{
        background: `radial-gradient(circle at 22% 18%, rgba(${ar}, ${ag}, ${ab}, 0.28) 0%, transparent 48%), linear-gradient(165deg, ${palette.primary} 0%, ${palette.secondary} 52%, rgb(10 12 16) 100%)`,
      }}
    >
      {cover && (
        <img
          src={cover}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 w-full h-full object-cover opacity-20 blur-3xl scale-110 pointer-events-none"
        />
      )}

      <header className="relative flex items-center justify-between gap-3 px-4 sm:px-8 pt-[max(0.75rem,env(safe-area-inset-top))] h-16 shrink-0">
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Fechar tela Tocando agora"
          className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors shrink-0"
        >
          <ChevronDown className="w-6 h-6" />
        </button>

        <p className="flex-1 text-center text-xs font-medium text-white/80 truncate">
          {album || 'Tocando agora'}
        </p>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={cycleCrossfade}
            title="Crossfade suave entre faixas"
            className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium whitespace-nowrap transition-colors border ${
              cfSec > 0
                ? 'bg-white/18 border-white/30 text-white'
                : 'bg-white/8 border-white/12 text-white/75 hover:bg-white/15'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="tabular-nums">
              Crossfade {cfSec > 0 ? `${cfSec}s` : 'Off'}
            </span>
          </button>

          <div
            role="group"
            aria-label="Visualizador de áudio"
            className="hidden sm:inline-flex items-center p-0.5 rounded-lg bg-black/30 border border-white/12"
          >
            {(
              [
                ['bars', 'Barras', AudioLines],
                ['wave', 'Ondas', Activity],
                ['off', 'Off', null],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => changeVis(id)}
                aria-pressed={visStyle === id}
                className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  visStyle === id
                    ? 'bg-white text-slate-900'
                    : 'text-white/75 hover:text-white'
                }`}
              >
                {Icon && <Icon className="w-3.5 h-3.5" />}
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="relative flex-1 min-h-0 grid lg:grid-cols-2 gap-6 lg:gap-12 px-5 sm:px-10 lg:px-16 pb-6 overflow-y-auto lg:overflow-hidden">
        {/* Left: cover + live audio visualizer + controls */}
        <div className="flex flex-col items-center justify-center gap-5 min-h-0">
          <div
            className="w-full max-w-[min(380px,68vw)] lg:max-w-[min(420px,46vh)] aspect-square rounded-2xl overflow-hidden bg-white/10 transition-shadow duration-500"
            style={{
              boxShadow: `0 28px 80px -12px rgba(0,0,0,0.65), 0 0 60px -15px rgba(${ar}, ${ag}, ${ab}, 0.45)`,
            }}
          >
            {cover ? (
              <img src={cover} alt={`Capa de ${album || title}`} className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-white/40">
                <ListMusic className="w-24 h-24" />
              </div>
            )}
          </div>

          {visStyle !== 'off' && (
            <div className="w-full max-w-[460px] px-1">
              <AudioVisualizerCanvas
                isPlaying={musicState.isPlaying}
                styleMode={visStyle}
                accentRgb={palette.accentRgb}
                getFrequencyBins={musicControls.getFrequencyBins}
                getTimeDomainBins={musicControls.getTimeDomainBins}
                height={48}
              />
            </div>
          )}

          <div className="w-full max-w-[460px]">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-2xl font-semibold truncate">{title}</h2>
                <p className="text-base text-white/75 truncate">
                  {[artist, cue ? meta?.title : null].filter(Boolean).join(' · ') || ' '}
                </p>
              </div>
              <button
                type="button"
                onClick={() => toggleLikeTrack(track.path)}
                aria-pressed={liked}
                aria-label={liked ? 'Descurtir' : 'Curtir'}
                className="w-10 h-10 shrink-0 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors"
              >
                <Heart className={`w-5 h-5 ${liked ? 'fill-current text-rose-400' : ''}`} />
              </button>
            </div>

            <div className="mt-4">
              <input
                type="range"
                min={0}
                max={musicState.duration || 0}
                step={0.1}
                value={Math.min(musicState.currentTime, musicState.duration || 0)}
                onChange={(e) => musicControls.seekTo(Number(e.target.value))}
                aria-label="Posição na música"
                aria-valuetext={`${formatPlayerTime(musicState.currentTime)} de ${formatPlayerTime(musicState.duration)}`}
                className="ld-now-range w-full"
                style={{ ['--pct' as string]: `${pct}%` }}
              />
              <div className="flex justify-between text-xs tabular-nums text-white/70 mt-1">
                <span>{formatPlayerTime(musicState.currentTime)}</span>
                <span>-{formatPlayerTime(Math.max(0, musicState.duration - musicState.currentTime))}</span>
              </div>
            </div>

            <div className="mt-3 flex items-center justify-between">
              <button
                type="button"
                onClick={musicControls.toggleShuffle}
                aria-pressed={musicState.shuffle}
                aria-label="Ordem aleatória"
                className="w-11 h-11 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors"
                style={{ color: musicState.shuffle ? palette.accent : 'rgba(255,255,255,0.75)' }}
              >
                <Shuffle className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={musicControls.playPrev}
                aria-label="Anterior"
                className="w-12 h-12 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors"
              >
                <SkipBack className="w-6 h-6 fill-current" />
              </button>
              <button
                type="button"
                onClick={musicControls.togglePlay}
                aria-label={musicState.isPlaying ? 'Pausar' : 'Tocar'}
                className="w-16 h-16 rounded-full bg-white text-slate-900 flex items-center justify-center hover:scale-105 transition-transform shadow-xl"
              >
                {musicState.isPlaying ? (
                  <Pause className="w-7 h-7 fill-current" />
                ) : (
                  <Play className="w-7 h-7 fill-current ml-1" />
                )}
              </button>
              <button
                type="button"
                onClick={musicControls.playNext}
                aria-label="Próxima"
                className="w-12 h-12 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors"
              >
                <SkipForward className="w-6 h-6 fill-current" />
              </button>
              <button
                type="button"
                onClick={musicControls.toggleLoopTrack}
                aria-pressed={musicState.loopTrack}
                aria-label="Repetir esta faixa"
                className="w-11 h-11 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors"
                style={{ color: musicState.loopTrack ? palette.accent : 'rgba(255,255,255,0.75)' }}
              >
                <Repeat1 className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-3 flex items-center gap-3">
              <button
                type="button"
                onClick={musicControls.toggleMute}
                aria-label={musicState.muted ? 'Ativar som' : 'Silenciar'}
                className="w-9 h-9 rounded-full flex items-center justify-center text-white/75 hover:bg-white/10 transition-colors"
              >
                {musicState.muted || musicState.volume === 0 ? (
                  <VolumeX className="w-4 h-4" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={musicState.muted ? 0 : musicState.volume}
                onChange={(e) => musicControls.setVolume(Number(e.target.value))}
                aria-label="Volume"
                className="ld-now-range flex-1"
                style={{ ['--pct' as string]: `${(musicState.muted ? 0 : musicState.volume) * 100}%` }}
              />
            </div>
          </div>
        </div>

        {/* Right: lyrics / queue / CUE tracks */}
        <div className="flex flex-col min-h-[320px] lg:min-h-0 rounded-2xl bg-black/25 backdrop-blur-md border border-white/10 p-4 sm:p-5">
          <div role="tablist" aria-label="Painel" className="flex gap-1.5 mb-3 shrink-0">
            {(
              [
                ['lyrics', 'Letra', Mic2],
                ['queue', cueTracks.length > 0 ? 'Faixas e fila' : 'A seguir', ListMusic],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={panel === id}
                onClick={() => setPanel(id)}
                className={`inline-flex items-center gap-1.5 h-9 px-4 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
                  panel === id
                    ? 'bg-white text-slate-900'
                    : 'bg-white/10 text-white hover:bg-white/15'
                }`}
              >
                <Icon className="w-4 h-4" />
                {label}
              </button>
            ))}
          </div>

          {panel === 'lyrics' ? (
            <div
              ref={lyricsRef}
              className="flex-1 min-h-0 overflow-y-auto pr-2 [mask-image:linear-gradient(transparent,black_10%,black_90%,transparent)]"
            >
              {lrc.length > 0 ? (
                <ol className="py-[26vh] flex flex-col gap-4">
                  {lrc.map((line, i) => (
                    <li key={line.id} data-line={i}>
                      <button
                        type="button"
                        onClick={() => musicControls.seekTo(line.timeSec)}
                        className={`text-left text-2xl sm:text-3xl font-semibold leading-snug transition-colors ${
                          i === activeLine
                            ? 'text-white'
                            : i < activeLine
                              ? 'text-white/45'
                              : 'text-white/60 hover:text-white/85'
                        }`}
                      >
                        {line.text || '♪'}
                      </button>
                    </li>
                  ))}
                </ol>
              ) : plainLyrics ? (
                <p className="py-6 whitespace-pre-line text-xl leading-relaxed text-white/90">
                  {plainLyrics}
                </p>
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-center text-white/70 gap-2 py-12">
                  <Mic2 className="w-8 h-8" />
                  <p className="text-sm">Sem letra para esta música.</p>
                  <p className="text-xs text-white/60 max-w-xs">
                    Coloque um arquivo .lrc com o mesmo nome ao lado da música para ver a letra sincronizada.
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="flex-1 min-h-0 overflow-y-auto pr-1 flex flex-col gap-5">
              {cueTracks.length > 0 && (
                <section>
                  <h3 className="text-sm font-semibold text-white/80 mb-2">
                    Faixas deste arquivo (CUE)
                  </h3>
                  <ol className="flex flex-col">
                    {cueTracks.map((t, i) => (
                      <li key={`${t.number}-${t.startSec}`}>
                        <button
                          type="button"
                          onClick={() => musicControls.seekTo(t.startSec)}
                          aria-current={i === cueIdx ? 'true' : undefined}
                          className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left hover:bg-white/10 ${
                            i === cueIdx ? 'bg-white/15' : ''
                          }`}
                        >
                          <span className="w-6 text-right text-xs tabular-nums text-white/70">
                            {t.number}
                          </span>
                          <span className="flex-1 min-w-0">
                            <span
                              className={`block truncate text-sm ${
                                i === cueIdx ? 'font-semibold text-white' : 'text-white/90'
                              }`}
                            >
                              {t.title}
                            </span>
                            <span className="block truncate text-xs text-white/60">
                              {t.performer}
                            </span>
                          </span>
                          <span className="text-xs tabular-nums text-white/70">
                            {formatPlayerTime(t.startSec)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ol>
                </section>
              )}
              <section>
                <h3 className="text-sm font-semibold text-white/80 mb-2">
                  A seguir na fila
                </h3>
                {upNext.length === 0 ? (
                  <p className="text-sm text-white/65 px-3">Nada depois desta música.</p>
                ) : (
                  <ol className="flex flex-col">
                    {upNext.map((q) => (
                      <li key={q.path}>
                        <button
                          type="button"
                          onClick={() => musicControls.playTrack(q, musicState.queue)}
                          className="w-full px-3 py-2 rounded-lg text-left text-sm text-white/90 hover:bg-white/10 truncate"
                        >
                          {q.name.replace(/\.[^.]+$/, '')}
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
