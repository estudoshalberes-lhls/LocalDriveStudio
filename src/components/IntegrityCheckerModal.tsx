import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileWarning,
  Loader2,
  Save,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import {
  downloadBlobAsFile,
  readEntryAsArrayBuffer,
  readEntryAsText,
} from '../services/fileSystem';
import type { LocalEntry } from '../types/files';
import { formatBytes } from '../utils/fileHelpers';

interface GeneratedHashRow {
  entry: LocalEntry;
  hash: string;
}

interface VerifiedManifestRow {
  expectedHash: string;
  filePath: string;
  status: 'integro' | 'alterado' | 'ausente';
  actualHash?: string;
}

interface IntegrityCheckerModalProps {
  targetEntries: LocalEntry[];
  allWorkspaceEntries: LocalEntry[];
  canWriteDirect: boolean;
  onClose: () => void;
  onSaveManifestFile?: (
    fileName: string,
    data: Blob | Uint8Array,
    mimeType: string
  ) => Promise<void>;
}

async function computeSha256Hex(entry: LocalEntry): Promise<string> {
  const buf = await readEntryAsArrayBuffer(entry);
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function parseSha256Manifest(raw: string): { hash: string; filePath: string }[] {
  const rows: { hash: string; filePath: string }[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = /^([a-fA-F0-9]{64})\s+[* ]?(.+)$/.exec(trimmed);
    if (match) {
      rows.push({
        hash: match[1].toLowerCase(),
        filePath: match[2].trim().replace(/^\.?\//, ''),
      });
    }
  }
  return rows;
}

export function IntegrityCheckerModal({
  targetEntries,
  allWorkspaceEntries,
  canWriteDirect,
  onClose,
  onSaveManifestFile,
}: IntegrityCheckerModalProps) {
  const fileCandidates = useMemo(
    () => targetEntries.filter((e) => e.kind === 'file'),
    [targetEntries]
  );

  const siblingManifests = useMemo(
    () =>
      allWorkspaceEntries.filter(
        (e) =>
          e.kind === 'file' &&
          (e.extension.toLowerCase() === 'sha256' ||
            e.name.toLowerCase().endsWith('.sha256'))
      ),
    [allWorkspaceEntries]
  );

  const [tab, setTab] = useState<'generate' | 'verify'>('generate');
  const [generating, setGenerating] = useState(false);
  const [genProgress, setGenProgress] = useState({ done: 0, total: 0 });
  const [generatedRows, setGeneratedRows] = useState<GeneratedHashRow[]>([]);
  const [copiedAll, setCopiedAll] = useState(false);
  const [savingManifest, setSavingManifest] = useState(false);

  const [verifying, setVerifying] = useState(false);
  const [verifyProgress, setVerifyProgress] = useState({ done: 0, total: 0 });
  const [manifestName, setManifestName] = useState<string | null>(null);
  const [verifiedRows, setVerifiedRows] = useState<VerifiedManifestRow[]>([]);

  const abortRef = useRef<AbortController | null>(null);
  const manifestInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const manifestText = useMemo(
    () =>
      generatedRows
        .map((r) => `${r.hash}  ${r.entry.path || r.entry.name}`)
        .join('\n'),
    [generatedRows]
  );

  const handleGenerateHashes = async () => {
    if (generating || fileCandidates.length === 0) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setGenerating(true);
    setGeneratedRows([]);
    setGenProgress({ done: 0, total: fileCandidates.length });

    const out: GeneratedHashRow[] = [];
    try {
      for (let i = 0; i < fileCandidates.length; i++) {
        if (ctrl.signal.aborted) break;
        const item = fileCandidates[i];
        try {
          const hash = await computeSha256Hex(item);
          out.push({ entry: item, hash });
        } catch {
          out.push({ entry: item, hash: 'ERRO_DE_LEITURA' });
        }
        if (!ctrl.signal.aborted) {
          setGeneratedRows([...out]);
          setGenProgress({ done: i + 1, total: fileCandidates.length });
        }
      }
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveManifest = async () => {
    if (!manifestText || savingManifest) return;
    const defaultName =
      fileCandidates.length === 1
        ? `${fileCandidates[0].name}.sha256`
        : 'checksums.sha256';
    const data = new TextEncoder().encode(`${manifestText}\n`);
    if (canWriteDirect && onSaveManifestFile) {
      setSavingManifest(true);
      try {
        await onSaveManifestFile(defaultName, data, 'text/plain;charset=utf-8');
      } finally {
        setSavingManifest(false);
      }
    } else {
      downloadBlobAsFile(data, defaultName, 'text/plain;charset=utf-8');
    }
  };

  const runVerifyManifestText = async (raw: string, label: string) => {
    const parsed = parseSha256Manifest(raw);
    setManifestName(label);
    setVerifiedRows([]);
    if (parsed.length === 0) return;

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setVerifying(true);
    setVerifyProgress({ done: 0, total: parsed.length });

    const entryByPath = new Map<string, LocalEntry>();
    const entryByName = new Map<string, LocalEntry>();
    for (const e of allWorkspaceEntries) {
      if (e.kind !== 'file') continue;
      entryByPath.set(e.path, e);
      if (!entryByName.has(e.name)) entryByName.set(e.name, e);
    }

    const results: VerifiedManifestRow[] = [];
    try {
      for (let i = 0; i < parsed.length; i++) {
        if (ctrl.signal.aborted) break;
        const item = parsed[i];
        const matched =
          entryByPath.get(item.filePath) ??
          entryByName.get(item.filePath.split('/').pop() || item.filePath);

        if (!matched) {
          results.push({
            expectedHash: item.hash,
            filePath: item.filePath,
            status: 'ausente',
          });
        } else {
          try {
            const actualHash = await computeSha256Hex(matched);
            results.push({
              expectedHash: item.hash,
              filePath: item.filePath,
              status: actualHash === item.hash ? 'integro' : 'alterado',
              actualHash,
            });
          } catch {
            results.push({
              expectedHash: item.hash,
              filePath: item.filePath,
              status: 'alterado',
            });
          }
        }
        if (!ctrl.signal.aborted) {
          setVerifiedRows([...results]);
          setVerifyProgress({ done: i + 1, total: parsed.length });
        }
      }
    } finally {
      setVerifying(false);
    }
  };

  const verifyCounts = useMemo(() => {
    let integro = 0;
    let alterado = 0;
    let ausente = 0;
    for (const r of verifiedRows) {
      if (r.status === 'integro') integro++;
      else if (r.status === 'alterado') alterado++;
      else ausente++;
    }
    return { integro, alterado, ausente };
  }, [verifiedRows]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Verificador de integridade SHA-256"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Integridade SHA-256 (.sha256)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Web Crypto API local · cálculo bit a bit sem upload
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="flex items-center border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 px-5 shrink-0">
          <button
            type="button"
            onClick={() => setTab('generate')}
            className={`px-3 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              tab === 'generate'
                ? 'border-blue-600 text-slate-900 dark:text-white'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            Gerar Manifesto .sha256 ({fileCandidates.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('verify')}
            className={`px-3 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              tab === 'verify'
                ? 'border-blue-600 text-slate-900 dark:text-white'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            Conferir manifesto .sha256
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {tab === 'generate' ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                  {fileCandidates.length}{' '}
                  {fileCandidates.length === 1
                    ? 'arquivo pronto para hash'
                    : 'arquivos prontos para hash'}
                  {generating &&
                    ` · ${genProgress.done}/${genProgress.total}`}
                </span>
                <div className="flex items-center gap-2">
                  {generating ? (
                    <button
                      type="button"
                      onClick={() => abortRef.current?.abort()}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400"
                    >
                      Cancelar
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={fileCandidates.length === 0}
                      onClick={() => void handleGenerateHashes()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Calcular hashes SHA-256</span>
                    </button>
                  )}
                </div>
              </div>

              {generatedRows.length > 0 && (
                <>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden max-h-64 overflow-y-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/70 text-[11px] text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="px-3 py-2 font-medium">Arquivo</th>
                          <th className="px-3 py-2 font-medium">Tamanho</th>
                          <th className="px-3 py-2 font-medium">SHA-256</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {generatedRows.map((row) => (
                          <tr key={row.entry.path}>
                            <td className="px-3 py-2 font-medium text-slate-800 dark:text-slate-200 max-w-[180px] truncate">
                              {row.entry.name}
                            </td>
                            <td className="px-3 py-2 text-slate-500 font-mono tabular-nums whitespace-nowrap">
                              {formatBytes(row.entry.size)}
                            </td>
                            <td className="px-3 py-2 font-mono text-[11px] text-slate-600 dark:text-slate-300 break-all">
                              {row.hash}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(manifestText);
                        setCopiedAll(true);
                        setTimeout(() => setCopiedAll(false), 1800);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      {copiedAll ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedAll ? 'Copiado' : 'Copiar manifesto'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={savingManifest}
                      onClick={() => void handleSaveManifest()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white"
                    >
                      {savingManifest ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : canWriteDirect && onSaveManifestFile ? (
                        <Save className="w-3.5 h-3.5" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {canWriteDirect && onSaveManifestFile
                          ? 'Salvar .sha256 na pasta'
                          : 'Baixar .sha256'}
                      </span>
                    </button>
                  </div>
                </>
              )}
            </>
          ) : (
            <>
              <input
                ref={manifestInputRef}
                type="file"
                accept=".sha256,.txt"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  void file.text().then((txt) => {
                    void runVerifyManifestText(txt, file.name);
                  });
                }}
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={verifying}
                  onClick={() => manifestInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Abrir arquivo .sha256 do PC</span>
                </button>
                {verifying && (
                  <span className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                    <span>
                      Conferindo {verifyProgress.done}/{verifyProgress.total}...
                    </span>
                  </span>
                )}
              </div>

              {siblingManifests.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Manifestos encontrados neste espaço de trabalho:
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {siblingManifests.slice(0, 8).map((mf) => (
                      <button
                        key={mf.path}
                        type="button"
                        disabled={verifying}
                        onClick={() =>
                          void readEntryAsText(mf).then((txt) =>
                            runVerifyManifestText(txt, mf.name)
                          )
                        }
                        className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                      >
                        {mf.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {manifestName && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Resultado: {manifestName}
                    </span>
                    <div className="flex items-center gap-3 tabular-nums">
                      <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                        {verifyCounts.integro} Íntegro
                      </span>
                      <span className="text-red-600 dark:text-red-400 font-medium">
                        {verifyCounts.alterado} Alterado
                      </span>
                      <span className="text-amber-600 dark:text-amber-400 font-medium">
                        {verifyCounts.ausente} Ausente
                      </span>
                    </div>
                  </div>

                  {verifiedRows.length === 0 && !verifying ? (
                    <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500">
                      Nenhuma linha SHA-256 válida encontrada neste manifesto.
                    </div>
                  ) : (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
                      {verifiedRows.map((row, idx) => (
                        <div
                          key={`${row.filePath}-${idx}`}
                          className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                              {row.filePath}
                            </div>
                            <div className="font-mono text-[10px] text-slate-400 truncate">
                              {row.expectedHash}
                            </div>
                          </div>
                          {row.status === 'integro' ? (
                            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold shrink-0">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Íntegro</span>
                            </span>
                          ) : row.status === 'alterado' ? (
                            <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 font-semibold shrink-0">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              <span>Alterado</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-semibold shrink-0">
                              <FileWarning className="w-3.5 h-3.5" />
                              <span>Ausente</span>
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
