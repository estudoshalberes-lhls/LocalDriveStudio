import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Eye,
  EyeOff,
  FolderLock,
  KeyRound,
  Lock,
  LockOpen,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { FolderLockRecord } from '../services/folderLock';

export type FolderLockModalMode = 'set' | 'unlock' | 'manage';

interface FolderLockModalProps {
  mode: FolderLockModalMode;
  folderPath: string;
  folderName: string;
  existingRecord?: FolderLockRecord | null;
  isCurrentlyUnlocked?: boolean;
  onSetPassword: (password: string, hint?: string) => Promise<void>;
  onUnlock: (password: string) => Promise<boolean>;
  onChangePassword: (
    currentPassword: string,
    newPassword: string,
    hint?: string
  ) => Promise<boolean>;
  onRemovePassword: (currentPassword: string) => Promise<boolean>;
  onLockNow?: () => void;
  onClose: () => void;
}

export function FolderLockModal({
  mode,
  folderPath,
  folderName,
  existingRecord,
  isCurrentlyUnlocked = false,
  onSetPassword,
  onUnlock,
  onChangePassword,
  onRemovePassword,
  onLockNow,
  onClose,
}: FolderLockModalProps) {
  const [manageTab, setManageTab] = useState<'actions' | 'change' | 'remove'>(
    'actions'
  );
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [hint, setHint] = useState(existingRecord?.hint ?? '');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const primaryInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setErrorMsg(null);
    const t = window.setTimeout(() => {
      primaryInputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(t);
  }, [mode, manageTab]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose]);

  const handleSubmitSet = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (password.length < 4) {
      setErrorMsg('A senha deve ter pelo menos 4 caracteres.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg('A confirmação da senha não coincide.');
      return;
    }
    setBusy(true);
    try {
      await onSetPassword(password, hint);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Falha ao proteger a pasta.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!password) {
      setErrorMsg('Digite a senha da pasta.');
      return;
    }
    setBusy(true);
    try {
      const ok = await onUnlock(password);
      if (!ok) {
        setErrorMsg('Senha incorreta. Tente novamente.');
        setPassword('');
        primaryInputRef.current?.focus();
      } else {
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!currentPassword) {
      setErrorMsg('Informe a senha atual.');
      return;
    }
    if (password.length < 4) {
      setErrorMsg('A nova senha deve ter pelo menos 4 caracteres.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg('A confirmação da nova senha não coincide.');
      return;
    }
    setBusy(true);
    try {
      const ok = await onChangePassword(currentPassword, password, hint);
      if (!ok) {
        setErrorMsg('Senha atual incorreta.');
      } else {
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitRemove = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!currentPassword) {
      setErrorMsg('Digite a senha atual para remover a proteção.');
      return;
    }
    setBusy(true);
    try {
      const ok = await onRemovePassword(currentPassword);
      if (!ok) {
        setErrorMsg('Senha incorreta. A proteção não foi removida.');
      } else {
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const headerTitle =
    mode === 'set'
      ? 'Proteger pasta com senha'
      : mode === 'unlock'
        ? 'Pasta protegida por senha'
        : 'Gerenciar senha da pasta';

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={headerTitle}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                mode === 'unlock'
                  ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-600 dark:text-amber-400'
                  : 'bg-blue-100 dark:bg-blue-950/70 text-blue-600 dark:text-blue-400'
              }`}
            >
              {mode === 'unlock' ? (
                <Lock className="w-5 h-5" />
              ) : (
                <FolderLock className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {headerTitle}
              </h2>
              <p
                className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5"
                title={folderPath}
              >
                {folderName}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5">
          {mode === 'set' && (
            <form onSubmit={(e) => void handleSubmitSet(e)} className="space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Defina uma senha para bloquear a abertura, edição, exclusão ou
                visualização desta pasta e de seus arquivos internos. A senha é
                protegida com hash PBKDF2-SHA256 e nunca é salva em texto puro.
              </p>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Nova senha
                </label>
                <div className="relative">
                  <input
                    ref={primaryInputRef}
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Mínimo de 4 caracteres"
                    autoComplete="new-password"
                    className="w-full h-10 pl-3 pr-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    tabIndex={-1}
                    aria-label="Alternar visibilidade da senha"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Confirmar senha
                </label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Digite a senha novamente"
                  autoComplete="new-password"
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Dica da senha (opcional)
                </label>
                <input
                  type="text"
                  value={hint}
                  onChange={(e) => setHint(e.target.value)}
                  maxLength={80}
                  placeholder="Ex.: data importante ou palavra-chave"
                  className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {errorMsg && (
                <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-xs font-semibold text-white transition-colors"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>{busy ? 'Protegendo...' : 'Proteger pasta'}</span>
                </button>
              </div>
            </form>
          )}

          {mode === 'unlock' && (
            <form
              onSubmit={(e) => void handleSubmitUnlock(e)}
              className="space-y-4"
            >
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Digite a senha para desbloquear{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {folderName}
                </strong>{' '}
                nesta sessão.
              </p>

              {existingRecord?.hint && (
                <div className="px-3 py-2 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/60 text-xs text-amber-800 dark:text-amber-200">
                  <span className="font-semibold">Dica:</span>{' '}
                  {existingRecord.hint}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Senha da pasta
                </label>
                <div className="relative">
                  <input
                    ref={primaryInputRef}
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Digite a senha"
                    autoComplete="current-password"
                    className={`w-full h-10 pl-3 pr-10 rounded-xl border bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 ${
                      errorMsg
                        ? 'border-red-400 focus:ring-red-500'
                        : 'border-slate-200 dark:border-slate-700 focus:ring-amber-500'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    tabIndex={-1}
                    aria-label="Alternar visibilidade da senha"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              {errorMsg && (
                <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-xs font-semibold text-white transition-colors"
                >
                  <LockOpen className="w-3.5 h-3.5" />
                  <span>{busy ? 'Verificando...' : 'Desbloquear'}</span>
                </button>
              </div>
            </form>
          )}

          {mode === 'manage' && manageTab === 'actions' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/60 text-xs text-emerald-800 dark:text-emerald-200">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>
                  Esta pasta está protegida por senha (
                  {isCurrentlyUnlocked
                    ? 'desbloqueada nesta sessão'
                    : 'bloqueada'}
                  ).
                </span>
              </div>

              {isCurrentlyUnlocked && onLockNow && (
                <button
                  type="button"
                  onClick={() => {
                    onLockNow();
                    onClose();
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 hover:bg-amber-100/70 dark:hover:bg-amber-950/50 text-left transition-colors"
                >
                  <Lock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                      Bloquear pasta agora
                    </div>
                    <div className="text-[11px] text-amber-700/80 dark:text-amber-300/80">
                      Exige a senha novamente para abrir ou ver arquivos internos
                    </div>
                  </div>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setCurrentPassword('');
                  setPassword('');
                  setConfirmPassword('');
                  setManageTab('change');
                }}
                className="w-full flex items-center gap-3 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-left transition-colors"
              >
                <KeyRound className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Alterar senha ou dica
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Troque a senha atual por uma nova senha
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setCurrentPassword('');
                  setManageTab('remove');
                }}
                className="w-full flex items-center gap-3 px-4 py-3 rounded-xl border border-red-200/80 dark:border-red-900/60 hover:bg-red-50/70 dark:hover:bg-red-950/40 text-left transition-colors"
              >
                <Trash2 className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                <div>
                  <div className="text-xs font-semibold text-red-700 dark:text-red-300">
                    Remover senha da pasta
                  </div>
                  <div className="text-[11px] text-red-600/80 dark:text-red-400/80">
                    Volta a liberar acesso direto sem pedir senha
                  </div>
                </div>
              </button>
            </div>
          )}

          {mode === 'manage' && manageTab === 'change' && (
            <form
              onSubmit={(e) => void handleSubmitChange(e)}
              className="space-y-3.5"
            >
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Senha atual
                </label>
                <input
                  ref={primaryInputRef}
                  type={showPassword ? 'text' : 'password'}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Digite a senha atual"
                  autoComplete="current-password"
                  className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Nova senha
                </label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Mínimo de 4 caracteres"
                  autoComplete="new-password"
                  className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Confirmar nova senha
                </label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repita a nova senha"
                  autoComplete="new-password"
                  className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Dica (opcional)
                </label>
                <input
                  type="text"
                  value={hint}
                  onChange={(e) => setHint(e.target.value)}
                  maxLength={80}
                  className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showPassword}
                  onChange={(e) => setShowPassword(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Mostrar senhas</span>
              </label>

              {errorMsg && (
                <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setManageTab('actions')}
                  className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  Voltar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-xs font-semibold text-white"
                >
                  {busy ? 'Salvando...' : 'Salvar nova senha'}
                </button>
              </div>
            </form>
          )}

          {mode === 'manage' && manageTab === 'remove' && (
            <form
              onSubmit={(e) => void handleSubmitRemove(e)}
              className="space-y-4"
            >
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Confirme a senha atual para remover a proteção da pasta{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {folderName}
                </strong>
                .
              </p>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Senha atual
                </label>
                <input
                  ref={primaryInputRef}
                  type={showPassword ? 'text' : 'password'}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Digite a senha atual"
                  autoComplete="current-password"
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-red-500"
                />
              </div>

              {errorMsg && (
                <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setManageTab('actions')}
                  className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  Voltar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-xs font-semibold text-white"
                >
                  {busy ? 'Removendo...' : 'Remover proteção'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
