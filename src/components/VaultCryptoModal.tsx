import { useEffect, useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck, Unlock, X } from 'lucide-react';
import { decryptFileBytes, encryptFileBytes } from '../services/cryptoVault';
import { readEntryAsArrayBuffer } from '../services/fileSystem';
import type { LocalEntry } from '../types/files';
import { formatBytes } from '../utils/fileHelpers';

interface VaultCryptoModalProps {
  entry: LocalEntry;
  mode: 'encrypt' | 'decrypt';
  canWriteDirect: boolean;
  onSaveOutput: (
    fileName: string,
    data: Uint8Array,
    mimeType: string,
    parentPath: string
  ) => Promise<void>;
  onCancel: () => void;
}

export function VaultCryptoModal({
  entry,
  mode,
  canWriteDirect,
  onSaveOutput,
  onCancel,
}: VaultCryptoModalProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'encrypt') {
      if (password.length < 4) {
        setError('Defina uma senha com pelo menos 4 caracteres.');
        return;
      }
      if (password !== confirmPassword) {
        setError('As senhas digitadas não conferem.');
        return;
      }
    } else if (!password) {
      setError('Informe a senha do arquivo criptografado.');
      return;
    }

    setProcessing(true);
    try {
      const sourceBytes = await readEntryAsArrayBuffer(entry);
      if (mode === 'encrypt') {
        const encrypted = await encryptFileBytes(
          sourceBytes,
          entry.name,
          entry.mimeType,
          password
        );
        await onSaveOutput(
          `${entry.name}.ldenc`,
          encrypted,
          'application/octet-stream',
          entry.parentPath
        );
      } else {
        const result = await decryptFileBytes(sourceBytes, password);
        await onSaveOutput(
          result.originalName,
          result.data,
          result.mimeType,
          entry.parentPath
        );
      }
      onCancel();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao processar criptografia local.'
      );
      setProcessing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={
        mode === 'encrypt'
          ? 'Criptografar arquivo localmente'
          : 'Descriptografar arquivo do cofre'
      }
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              {mode === 'encrypt' ? (
                <Lock className="w-4 h-4" />
              ) : (
                <Unlock className="w-4 h-4" />
              )}
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {mode === 'encrypt'
                  ? 'Criptografar arquivo (AES-256)'
                  : 'Descriptografar arquivo (.ldenc)'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[260px]">
                {entry.name} · {formatBytes(entry.size)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="mt-3 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
          {mode === 'encrypt'
            ? `Criptografia local AES-256-GCM com derivação PBKDF2 (210.000 iterações). O arquivo "${entry.name}.ldenc" será ${canWriteDirect ? 'gravado diretamente na pasta atual do HD' : 'exportado via download'}. A senha nunca é salva.`
            : `Digite a senha usada na criptografia para restaurar o arquivo original ${canWriteDirect ? 'diretamente na pasta atual do HD' : 'via download'}.`}
        </p>

        <div className="mt-4 space-y-3">
          <label className="block">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Senha
            </span>
            <div className="mt-1 relative">
              <input
                type={showPassword ? 'text' : 'password'}
                autoFocus
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setError(null);
                }}
                placeholder="Digite a senha secreta..."
                className="w-full pl-3 pr-9 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                aria-label="Mostrar ou ocultar senha"
              >
                {showPassword ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
          </label>

          {mode === 'encrypt' && (
            <label className="block">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Confirmar senha
              </span>
              <input
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  setError(null);
                }}
                placeholder="Repita a senha..."
                className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </label>
          )}

          {error && (
            <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
          )}
        </div>

        <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
            <ShieldCheck className="w-3.5 h-3.5" />
            100% Web Crypto local
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={processing}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white"
            >
              {processing
                ? 'Processando...'
                : mode === 'encrypt'
                  ? 'Criptografar'
                  : 'Descriptografar'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
