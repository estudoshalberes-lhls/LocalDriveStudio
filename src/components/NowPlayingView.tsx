import { useEffect, useMemo, useRef, useState } from 'react';
import {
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
  Volume2,
  VolumeX,
} from 'lucide-react';
import { findActiveLrcIndex, parseLrcText, type LrcLine } from '../utils/lrc';
import { findCueTrackIndex, parseCue, type CueTrack } from '../utils/playlistFormats';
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

/** Average color of an image, darkened so white text stays readable on it. */
async function extractBackdropColor(src: string): Promise<string | null> {
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = src;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 24;
    canvas.height = 24;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, 24, 24);
    const { data } = ctx.getImageData(0, 0, 24, 24);
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < data.length; i += 4) {
      const max = Math.max(data[i], data[i + 1], data[i + 2]);
      const min = Math.min(data[i], data[i + 1], data[i + 2]);
      // Favor colorful pixels over grey/black borders.
      const weight = 1 + (max - min) / 32;
      r += data[i] * weight;
      g += data[i + 1] * weight;
      b += data[i + 2] * weight;
      n += weight;
    }
    if (n === 0) return null;
    // Scale so the brightest channel is ~96: dark enough for white text (AA).
    const avg = [r / n, g / n, b / n];
    const scale = 96 / Math.max(1, ...avg);
    const [cr, cg, cb] = avg.map((c) => Math.round(Math.min(255, c * Math.min(scale, 1.4))));
    return `rgb(${cr} ${cg} ${cb})`;
  } catch {
    return null;
  }
}

export function NowPlayingView({ open, onClose, musicState, musicControls, loadCompanionText }: NowPlayingViewProps) {
  const track = musicState.activeTrack;
  const meta = musicState.activeTrackMeta;
  const cover = meta?.coverDataUrl ?? null;
  const [tint, setTint] = useState<string | null>(null);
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
    setTint(null);
    if (cover && open) void extractBackdropColor(cover).then((c) => !cancelled && setTint(c));
    return () => {
      cancelled = true;
    };
  }, [cover, open]);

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
  const bg = tint ?? 'rgb(28 44 48)';
  const queueIdx = musicState.queue.findIndex((q) => q.path === track.path);
  const upNext = musicState.queue.slice(queueIdx + 1, queueIdx + 30);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Tocando agora"
      className="fixed inset-0 z-[75] flex flex-col text-white overflow-hidden"
      style={{ background: `linear-gradient(180deg, ${bg} 0%, rgb(12 16 18) 100%)` }}
    >
      {cover && (
        <img src={cover} alt="" aria-hidden="true" className="absolute inset-0 w-full h-full object-cover opacity-20 blur-3xl scale-110 pointer-events-none" />
      )}
      <header className="relative flex items-center gap-3 px-4 sm:px-8 pt-[max(0.75rem,env(safe-area-inset-top))] h-16 shrink-0">
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Fechar tela Tocando agora"
          className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/10"
        >
          <ChevronDown className="w-6 h-6" />
        </button>
        <p className="flex-1 text-center text-xs font-medium text-white/80 truncate">{album || 'Tocando agora'}</p>
        <div className="w-10" />
      </header>

      <div className="relative flex-1 min-h-0 grid lg:grid-cols-2 gap-6 lg:gap-12 px-5 sm:px-10 lg:px-16 pb-6 overflow-y-auto lg:overflow-hidden">
        {/* Left: cover + controls */}
        <div className="flex flex-col items-center justify-center gap-6 min-h-0">
          <div className="w-full max-w-[min(420px,70vw)] lg:max-w-[min(460px,52vh)] aspect-square rounded-2xl overflow-hidden shadow-[0_30px_80px_rgba(0,0,0,0.5)] bg-white/10">
            {cover ? (
              <img src={cover} alt={`Capa de ${album || title}`} className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-white/40">
                <ListMusic className="w-24 h-24" />
              </div>
            )}
          </div>

          <div className="w-full max-w-[460px]">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-2xl font-semibold truncate">{title}</h2>
                <p className="text-base text-white/75 truncate">{[artist, cue ? meta?.title : null].filter(Boolean).join(' · ') || ' '}</p>
              </div>
              <button
                type="button"
                onClick={() => toggleLikeTrack(track.path)}
                aria-pressed={liked}
                aria-label={liked ? 'Descurtir' : 'Curtir'}
                className="w-10 h-10 shrink-0 rounded-full flex items-center justify-center hover:bg-white/10"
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
                className={`w-11 h-11 rounded-full flex items-center justify-center hover:bg-white/10 ${musicState.shuffle ? 'text-emerald-300' : 'text-white/75'}`}
              >
                <Shuffle className="w-5 h-5" />
              </button>
              <button type="button" onClick={musicControls.playPrev} aria-label="Anterior" className="w-12 h-12 rounded-full flex items-center justify-center hover:bg-white/10">
                <SkipBack className="w-6 h-6 fill-current" />
              </button>
              <button
                type="button"
                onClick={musicControls.togglePlay}
                aria-label={musicState.isPlaying ? 'Pausar' : 'Tocar'}
                className="w-16 h-16 rounded-full bg-white text-slate-900 flex items-center justify-center hover:scale-105 transition-transform"
              >
                {musicState.isPlaying ? <Pause className="w-7 h-7 fill-current" /> : <Play className="w-7 h-7 fill-current ml-1" />}
              </button>
              <button type="button" onClick={musicControls.playNext} aria-label="Próxima" className="w-12 h-12 rounded-full flex items-center justify-center hover:bg-white/10">
                <SkipForward className="w-6 h-6 fill-current" />
              </button>
              <button
                type="button"
                onClick={musicControls.toggleLoopTrack}
                aria-pressed={musicState.loopTrack}
                aria-label="Repetir esta faixa"
                className={`w-11 h-11 rounded-full flex items-center justify-center hover:bg-white/10 ${musicState.loopTrack ? 'text-emerald-300' : 'text-white/75'}`}
              >
                <Repeat1 className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-3 flex items-center gap-3">
              <button
                type="button"
                onClick={musicControls.toggleMute}
                aria-label={musicState.muted ? 'Ativar som' : 'Silenciar'}
                className="w-9 h-9 rounded-full flex items-center justify-center text-white/75 hover:bg-white/10"
              >
                {musicState.muted || musicState.volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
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
        <div className="flex flex-col min-h-[320px] lg:min-h-0">
          <div role="tablist" aria-label="Painel" className="flex gap-1 mb-3 shrink-0">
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
                className={`inline-flex items-center gap-1.5 h-9 px-4 rounded-full text-sm font-medium ${panel === id ? 'bg-white text-slate-900' : 'bg-white/10 text-white hover:bg-white/15'}`}
              >
                <Icon className="w-4 h-4" />
                {label}
              </button>
            ))}
          </div>

          {panel === 'lyrics' ? (
            <div ref={lyricsRef} className="flex-1 min-h-0 overflow-y-auto pr-2 [mask-image:linear-gradient(transparent,black_10%,black_90%,transparent)]">
              {lrc.length > 0 ? (
                <ol className="py-[30vh] flex flex-col gap-4">
                  {lrc.map((line, i) => (
                    <li key={line.id} data-line={i}>
                      <button
                        type="button"
                        onClick={() => musicControls.seekTo(line.timeSec)}
                        className={`text-left text-2xl sm:text-3xl font-semibold leading-snug transition-colors ${
                          i === activeLine ? 'text-white' : i < activeLine ? 'text-white/45' : 'text-white/60 hover:text-white/85'
                        }`}
                      >
                        {line.text || '♪'}
                      </button>
                    </li>
                  ))}
                </ol>
              ) : plainLyrics ? (
                <p className="py-8 whitespace-pre-line text-xl leading-relaxed text-white/90">{plainLyrics}</p>
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-center text-white/70 gap-2 py-12">
                  <Mic2 className="w-8 h-8" />
                  <p className="text-sm">Sem letra para esta música.</p>
                  <p className="text-xs text-white/60 max-w-xs">Coloque um arquivo .lrc com o mesmo nome ao lado da música para ver a letra sincronizada.</p>
                </div>
              )}
            </div>
          ) : (
            <div className="flex-1 min-h-0 overflow-y-auto pr-1 flex flex-col gap-5">
              {cueTracks.length > 0 && (
                <section>
                  <h3 className="text-sm font-semibold text-white/80 mb-2">Faixas deste arquivo (CUE)</h3>
                  <ol className="flex flex-col">
                    {cueTracks.map((t, i) => (
                      <li key={`${t.number}-${t.startSec}`}>
                        <button
                          type="button"
                          onClick={() => musicControls.seekTo(t.startSec)}
                          aria-current={i === cueIdx ? 'true' : undefined}
                          className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left hover:bg-white/10 ${i === cueIdx ? 'bg-white/15' : ''}`}
                        >
                          <span className="w-6 text-right text-xs tabular-nums text-white/70">{t.number}</span>
                          <span className="flex-1 min-w-0">
                            <span className={`block truncate text-sm ${i === cueIdx ? 'font-semibold text-white' : 'text-white/90'}`}>{t.title}</span>
                            <span className="block truncate text-xs text-white/60">{t.performer}</span>
                          </span>
                          <span className="text-xs tabular-nums text-white/70">{formatPlayerTime(t.startSec)}</span>
                        </button>
                      </li>
                    ))}
                  </ol>
                </section>
              )}
              <section>
                <h3 className="text-sm font-semibold text-white/80 mb-2">A seguir na fila</h3>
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
