import { useEffect, useState } from 'react';
import { Download, ExternalLink, KeyRound, Loader2, Search, X } from 'lucide-react';
import { fileOpenSubtitlesHash, subtitleQueryFromName } from '../../utils/subtitles';

const KEY_STORE = 'ld-opensubtitles-key';
const LANG_STORE = 'ld-opensubtitles-langs';

interface Result {
  fileId: number;
  fileName: string;
  language: string;
  release: string;
  downloads: number;
  hashMatch: boolean;
  hearingImpaired: boolean;
}

const LANGS = [
  { value: 'pt-br,pt', label: 'Português' },
  { value: 'pt-br,pt,en', label: 'Português e inglês' },
  { value: 'en', label: 'Inglês' },
  { value: 'es', label: 'Espanhol' },
];

const read = (k: string, d: string) => {
  try {
    return localStorage.getItem(k) ?? d;
  } catch {
    return d;
  }
};
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    // ignore
  }
};

/** Finds a subtitle on OpenSubtitles.com and returns it as a .srt file. */
export function SubtitleSearchDialog({
  videoName,
  getVideoFile,
  onLoaded,
  onClose,
}: {
  videoName: string;
  getVideoFile: () => Promise<Blob | null>;
  /** Receives the file (named "<video>.<lang>.srt"). */
  onLoaded: (file: File) => Promise<void> | void;
  onClose: () => void;
}) {
  const guess = subtitleQueryFromName(videoName);
  const [apiKey, setApiKey] = useState(() => read(KEY_STORE, ''));
  const [editingKey, setEditingKey] = useState(() => !read(KEY_STORE, ''));
  const [query, setQuery] = useState(guess.query);
  const [season, setSeason] = useState(guess.season ? String(guess.season) : '');
  const [episode, setEpisode] = useState(guess.episode ? String(guess.episode) : '');
  const [langs, setLangs] = useState(() => read(LANG_STORE, 'pt-br,pt'));
  const [results, setResults] = useState<Result[] | null>(null);
  const [busy, setBusy] = useState<'search' | number | null>(null);
  const [error, setError] = useState('');
  const [hash, setHash] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void getVideoFile()
      .then((f) => (f ? fileOpenSubtitlesHash(f) : null))
      .then((h) => alive && setHash(h))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [getVideoFile]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const search = async () => {
    setBusy('search');
    setError('');
    try {
      const p = new URLSearchParams({ query, languages: langs });
      if (season) p.set('season_number', season);
      if (episode) p.set('episode_number', episode);
      if (guess.year && !season) p.set('year', String(guess.year));
      if (hash) p.set('moviehash', hash);
      const res = await fetch(`/api/subtitles/search?${p.toString()}`, { headers: { 'X-OpenSubtitles-Key': apiKey } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'A busca de legendas só funciona no aplicativo instalado.');
      setResults(body.results ?? []);
    } catch (err) {
      setError(err instanceof Error && err.message !== 'Failed to fetch' ? err.message : 'A busca de legendas só funciona no aplicativo instalado.');
    } finally {
      setBusy(null);
    }
  };

  const download = async (r: Result) => {
    setBusy(r.fileId);
    setError('');
    try {
      const res = await fetch('/api/subtitles/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-OpenSubtitles-Key': apiKey },
        body: JSON.stringify({ fileId: r.fileId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Não foi possível baixar.');
      const bytes = Uint8Array.from(atob(body.data), (c) => c.charCodeAt(0));
      const lang = r.language.toLowerCase() === 'pt-br' ? 'pt-BR' : r.language.toLowerCase() || 'und';
      const name = `${videoName.replace(/\.[^.]+$/, '')}.${lang}.srt`;
      await onLoaded(new File([bytes], name, { type: 'application/x-subrip' }));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível baixar.');
    } finally {
      setBusy(null);
    }
  };

  const input = 'h-9 w-full rounded-lg border border-white/15 bg-white/5 px-2.5 text-sm text-white placeholder:text-slate-400';
  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-3" onClick={onClose}>
      <div role="dialog" aria-label="Baixar legenda" onClick={(e) => e.stopPropagation()} className="w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-2xl bg-slate-900 text-white border border-white/10 shadow-2xl p-4 space-y-3">
        <div className="flex items-center">
          <h2 className="flex-1 text-base font-semibold">Baixar legenda</h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="p-1.5 rounded hover:bg-white/10">
            <X className="w-4 h-4" />
          </button>
        </div>

        {editingKey ? (
          <form
            className="space-y-2 rounded-xl bg-white/5 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              write(KEY_STORE, apiKey.trim());
              setApiKey(apiKey.trim());
              setEditingKey(false);
            }}
          >
            <p className="text-sm text-slate-200">
              As legendas vêm do OpenSubtitles.com. Crie uma conta grátis, gere uma chave de API (em “API consumers”) e cole aqui. Ela fica só neste computador.
            </p>
            <a href="https://www.opensubtitles.com/consumers" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-blue-300 underline">
              Abrir OpenSubtitles.com <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            </a>
            <label className="block">
              <span className="block text-xs text-slate-300 mb-1">Chave de API</span>
              <input value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="off" spellCheck={false} className={input} />
            </label>
            <button type="submit" disabled={!/^[A-Za-z0-9]{16,64}$/.test(apiKey.trim())} className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-sm font-medium disabled:opacity-50">
              Salvar chave
            </button>
          </form>
        ) : (
          <>
            <form
              className="grid grid-cols-6 gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void search();
              }}
            >
              <label className="col-span-6">
                <span className="block text-xs text-slate-300 mb-1">Título</span>
                <input value={query} onChange={(e) => setQuery(e.target.value)} className={input} />
              </label>
              <label className="col-span-2">
                <span className="block text-xs text-slate-300 mb-1">Temporada</span>
                <input inputMode="numeric" value={season} onChange={(e) => setSeason(e.target.value.replace(/\D/g, ''))} className={input} />
              </label>
              <label className="col-span-2">
                <span className="block text-xs text-slate-300 mb-1">Episódio</span>
                <input inputMode="numeric" value={episode} onChange={(e) => setEpisode(e.target.value.replace(/\D/g, ''))} className={input} />
              </label>
              <label className="col-span-2">
                <span className="block text-xs text-slate-300 mb-1">Idioma</span>
                <select
                  value={langs}
                  onChange={(e) => {
                    setLangs(e.target.value);
                    write(LANG_STORE, e.target.value);
                  }}
                  className={`${input} bg-slate-800`}
                >
                  {LANGS.map((l) => (
                    <option key={l.value} value={l.value}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" disabled={busy !== null || !query.trim()} className="col-span-6 h-9 rounded-lg bg-blue-600 hover:bg-blue-700 text-sm font-medium inline-flex items-center justify-center gap-2 disabled:opacity-50">
                {busy === 'search' ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Search className="w-4 h-4" aria-hidden="true" />} Buscar
              </button>
            </form>
            <button type="button" onClick={() => setEditingKey(true)} className="inline-flex items-center gap-1 text-xs text-slate-300 hover:text-white">
              <KeyRound className="w-3.5 h-3.5" aria-hidden="true" /> Trocar chave de API
            </button>
          </>
        )}

        {error && (
          <p role="alert" className="text-sm text-red-300">
            {error}
          </p>
        )}

        {results && (
          results.length === 0 ? (
            <p className="text-sm text-slate-300">Nenhuma legenda encontrada. Tente outro título ou idioma.</p>
          ) : (
            <ul className="space-y-1">
              {results.slice(0, 30).map((r) => (
                <li key={r.fileId}>
                  <button type="button" disabled={busy !== null} onClick={() => void download(r)} className="w-full flex items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-white/10 disabled:opacity-60">
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm truncate">{r.release || r.fileName}</span>
                      <span className="block text-xs text-slate-300">
                        {r.language.toUpperCase()} · {r.downloads.toLocaleString('pt-BR')} downloads
                        {r.hashMatch ? ' · feita para este arquivo' : ''}
                        {r.hearingImpaired ? ' · para surdos' : ''}
                      </span>
                    </span>
                    {busy === r.fileId ? <Loader2 className="w-4 h-4 animate-spin" aria-label="Baixando" /> : <Download className="w-4 h-4 shrink-0" aria-hidden="true" />}
                  </button>
                </li>
              ))}
            </ul>
          )
        )}
      </div>
    </div>
  );
}
