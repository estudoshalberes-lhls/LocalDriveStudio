import { useEffect, useState } from 'react';
import { Check, Loader2, Type } from 'lucide-react';
import { readEntryAsArrayBuffer } from '../../services/fileSystem';
import type { LocalEntry } from '../../types/files';
import { formatBytes, formatDate } from '../../utils/fileHelpers';

interface FontViewerProps {
  entry: LocalEntry;
  onError: (message: string) => void;
}

const WATERFALL_SIZES = [12, 16, 20, 26, 34, 46, 60];
const GLYPH_SET = (
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ' +
  'abcdefghijklmnopqrstuvwxyz' +
  'ÁÀÂÃÉÈÊÍÌÎÓÒÔÕÚÙÛÇáàâãéèêíìîóòôõúùûç' +
  '0123456789' +
  '.,;:!?@#$%&*+-=<>()[]{}'
).split('');

export function FontViewer({ entry, onError }: FontViewerProps) {
  const [loading, setLoading] = useState(true);
  const [fontFamilyName, setFontFamilyName] = useState<string | null>(null);
  const [sampleText, setSampleText] = useState(
    'Um pequeno jabuti xereta viu dez cegonhas felizes · 0123456789'
  );
  const [letterSpacing, setLetterSpacing] = useState(0);
  const [copiedGlyph, setCopiedGlyph] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let loadedFace: FontFace | null = null;

    async function loadFont() {
      setLoading(true);
      try {
        const buffer = await readEntryAsArrayBuffer(entry);
        if (cancelled) return;
        const uniqueFamily = `LocalDriveFont_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const face = new FontFace(uniqueFamily, buffer);
        await face.load();
        if (cancelled) return;
        document.fonts.add(face);
        loadedFace = face;
        setFontFamilyName(uniqueFamily);
      } catch (err) {
        if (!cancelled) {
          onError(
            err instanceof Error
              ? `Não foi possível carregar esta fonte: ${err.message}`
              : 'Arquivo de fonte inválido ou corrompido.'
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadFont();
    return () => {
      cancelled = true;
      if (loadedFace) {
        document.fonts.delete(loadedFace);
      }
    };
  }, [entry, onError]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-2 bg-white dark:bg-slate-950 text-slate-500 dark:text-slate-400">
        <Loader2 className="w-6 h-6 animate-spin text-teal-600" />
        <span className="text-xs font-medium">Carregando glifos de {entry.name}...</span>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto bg-slate-50 dark:bg-slate-950 p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header Card */}
        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
                <Type className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {entry.name}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  Formato {entry.extension.toUpperCase()} · {formatBytes(entry.size)} ·{' '}
                  {formatDate(entry.lastModified)}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() =>
                  setSampleText('Um pequeno jabuti xereta viu dez cegonhas felizes')
                }
                className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
              >
                Pangrama PT-BR
              </button>
              <button
                type="button"
                onClick={() =>
                  setSampleText('The quick brown fox jumps over the lazy dog')
                }
                className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
              >
                Pangrama EN
              </button>
              <button
                type="button"
                onClick={() => setSampleText('0123456789 · R$ 1.290,50 · 98,4%')}
                className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
              >
                Números
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <input
              type="text"
              value={sampleText}
              onChange={(e) => setSampleText(e.target.value)}
              placeholder="Digite um texto para testar a fonte..."
              className="flex-1 min-w-[240px] h-10 px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
              <span>Espaçamento:</span>
              <input
                type="range"
                min={-0.05}
                max={0.25}
                step={0.01}
                value={letterSpacing}
                onChange={(e) => setLetterSpacing(Number(e.target.value))}
                className="w-24 accent-teal-600"
              />
              <span className="font-mono w-12">{letterSpacing.toFixed(2)}em</span>
            </label>
          </div>
        </div>

        {/* Size Waterfall */}
        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
          {WATERFALL_SIZES.map((sz) => (
            <div key={sz} className="py-3.5 first:pt-0 last:pb-0 flex items-baseline gap-4">
              <span className="w-11 text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                {sz}px
              </span>
              <p
                style={{
                  fontFamily: fontFamilyName ? `"${fontFamilyName}", sans-serif` : undefined,
                  fontSize: `${sz}px`,
                  letterSpacing: `${letterSpacing}em`,
                  lineHeight: 1.25,
                }}
                className="text-slate-900 dark:text-slate-100 break-words min-w-0 flex-1"
              >
                {sampleText || 'Aa Bb Cc'}
              </p>
            </div>
          ))}
        </div>

        {/* Glyph Grid */}
        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              Mapa de Caracteres (clique para copiar)
            </span>
            {copiedGlyph && (
              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                <Check className="w-3.5 h-3.5" />
                Caractere &ldquo;{copiedGlyph}&rdquo; copiado
              </span>
            )}
          </div>
          <div className="grid grid-cols-8 sm:grid-cols-12 md:grid-cols-16 gap-1.5">
            {GLYPH_SET.map((ch, idx) => (
              <button
                key={`${ch}-${idx}`}
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(ch);
                  setCopiedGlyph(ch);
                  setTimeout(() => setCopiedGlyph(null), 1500);
                }}
                style={{
                  fontFamily: fontFamilyName ? `"${fontFamilyName}", sans-serif` : undefined,
                }}
                className="h-11 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:border-teal-400 dark:hover:border-teal-600 hover:bg-teal-50/40 dark:hover:bg-teal-950/40 flex items-center justify-center text-xl text-slate-900 dark:text-slate-100 transition-colors"
                title={`Copiar "${ch}" (U+${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')})`}
              >
                {ch}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
