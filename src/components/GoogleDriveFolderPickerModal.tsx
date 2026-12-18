import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Cloud,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Loader2,
  RefreshCw,
  Search,
  Users,
  X,
} from 'lucide-react';
import {
  createDriveFolder,
  DriveAuthError,
  listDriveFiles,
  listSharedDrives,
  type DriveFile,
  type DriveSection,
  type SharedDriveInfo,
} from '../services/googleDriveApi';

interface BreadcrumbItem {
  id: string;
  name: string;
}

export interface GoogleDriveFolderPickerModalProps {
  open: boolean;
  kind: 'video' | 'music' | 'photo' | 'organizer';
  accessToken: string | null;
  authBusy?: boolean;
  initialFolderId?: string | null;
  onSignIn: () => Promise<unknown> | void;
  onAuthExpired?: (msg: string) => void;
  onSelectFolder: (folder: {
    folderId: string;
    folderName: string;
    driveId?: string;
  }) => void;
  onClose: () => void;
}

export function GoogleDriveFolderPickerModal({
  open,
  kind,
  accessToken,
  authBusy = false,
  initialFolderId,
  onSignIn,
  onAuthExpired,
  onSelectFolder,
  onClose,
}: GoogleDriveFolderPickerModalProps) {
  const [section, setSection] = useState<'my-drive' | 'shared' | 'shared-drives'>(
    'my-drive'
  );
  const [activeDriveId, setActiveDriveId] = useState<string | null>(null);
  const [sharedDrives, setSharedDrives] = useState<SharedDriveInfo[]>([]);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([
    { id: 'root', name: 'Meu Drive' },
  ]);
  const [folders, setFolders] = useState<DriveFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingBusy, setCreatingBusy] = useState(false);

  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(id);
  }, [search]);

  useEffect(() => {
    if (!open) return;
    setSection('my-drive');
    setActiveDriveId(null);
    setBreadcrumbs([{ id: 'root', name: 'Meu Drive' }]);
    setSearch('');
    setDebouncedSearch('');
    setCreatingFolder(false);
    setNewFolderName('');
    setError(null);
  }, [open]);

  const currentFolder = breadcrumbs[breadcrumbs.length - 1] ?? {
    id: 'root',
    name: 'Meu Drive',
  };

  const fetchFolders = useCallback(async () => {
    if (!open || !accessToken) return;
    setLoading(true);
    setError(null);
    try {
      if (section === 'shared-drives' && !activeDriveId) {
        const drives = await listSharedDrives(accessToken);
        setSharedDrives(drives);
        setFolders([]);
        return;
      }

      const effectiveSection: DriveSection =
        section === 'shared' && breadcrumbs.length === 1
          ? 'shared'
          : section === 'shared-drives'
            ? 'shared-drives'
            : 'my-drive';

      const res = await listDriveFiles(accessToken, {
        section: effectiveSection,
        folderId:
          effectiveSection === 'shared' ? undefined : currentFolder.id,
        driveId: activeDriveId || undefined,
        search: debouncedSearch || undefined,
        category: 'folder',
        sort: 'folder_name',
        pageSize: 100,
      });
      setFolders(res.files.filter((f) => !f.trashed));
    } catch (err) {
      if (err instanceof DriveAuthError) {
        onAuthExpired?.(err.message);
        setError('Sessão do Google Drive expirada. Conecte novamente.');
      } else {
        setError(
          err instanceof Error
            ? err.message
            : 'Erro ao listar pastas do Google Drive.'
        );
      }
    } finally {
      setLoading(false);
    }
  }, [
    accessToken,
    activeDriveId,
    breadcrumbs.length,
    currentFolder.id,
    debouncedSearch,
    onAuthExpired,
    open,
    section,
  ]);

  useEffect(() => {
    void fetchFolders();
  }, [fetchFolders]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, open]);

  if (!open) return null;

  const isOrganizer = kind === 'organizer';
  const mediaLabel =
    kind === 'video'
      ? 'vídeos'
      : kind === 'photo'
        ? 'fotos'
        : kind === 'organizer'
          ? 'organizador'
          : 'músicas';
  const accentBtn =
    kind === 'video'
      ? 'bg-[#E50914] hover:bg-[#c80812] text-white'
      : kind === 'photo' || kind === 'organizer'
        ? 'bg-blue-600 hover:bg-blue-500 text-white'
        : 'bg-[#1DB954] hover:bg-[#19a349] text-black';
  const accentIcon =
    kind === 'video'
      ? 'text-[#E50914]'
      : kind === 'photo' || kind === 'organizer'
        ? 'text-blue-400'
        : 'text-[#1DB954]';

  const canSelectCurrent =
    section === 'my-drive' ||
    (section === 'shared' && breadcrumbs.length > 1) ||
    (section === 'shared-drives' && Boolean(activeDriveId));

  const canCreateHere =
    isOrganizer &&
    !debouncedSearch &&
    (section === 'my-drive' || (section === 'shared-drives' && Boolean(activeDriveId)));

  const handleCreateSubfolder = async () => {
    const trimmed = newFolderName.trim();
    if (!trimmed || !accessToken || creatingBusy) return;
    setCreatingBusy(true);
    setError(null);
    try {
      const created = await createDriveFolder(accessToken, trimmed, currentFolder.id);
      setCreatingFolder(false);
      setNewFolderName('');
      setBreadcrumbs((prev) => [...prev, { id: created.id, name: created.name }]);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        onAuthExpired?.(err.message);
        setError('Sessão do Google Drive expirada. Conecte novamente.');
      } else {
        setError(
          err instanceof Error
            ? err.message
            : 'Não foi possível criar a pasta no Google Drive.'
        );
      }
    } finally {
      setCreatingBusy(false);
    }
  };

  const showingSharedDrivesRoot = section === 'shared-drives' && !activeDriveId;

  return (
    <div
      className="fixed inset-0 z-[140] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={
        isOrganizer
          ? 'Escolher pasta do Organizador no Google Drive'
          : `Associar pasta do Google Drive para ${mediaLabel}`
      }
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-white/15 bg-[#181818] text-zinc-100 shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
              <Cloud className={`w-5 h-5 ${accentIcon}`} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white truncate">
                {isOrganizer
                  ? 'Escolher pasta do Organizador no Google Drive'
                  : `Associar pasta do Google Drive (${mediaLabel})`}
              </h2>
              <p className="text-[11px] text-zinc-400 truncate">
                {isOrganizer
                  ? 'Lê e salva organizador.json, anexos e backups direto na pasta escolhida.'
                  : 'Lê subpastas, capas e arquivos direto do Drive quando você abrir.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!accessToken ? (
          <div className="p-8 text-center space-y-4">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-white/10 flex items-center justify-center">
              <Cloud className={`w-7 h-7 ${accentIcon}`} />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">
                Conecte sua conta do Google Drive
              </h3>
              <p className="text-xs text-zinc-400 max-w-sm mx-auto mt-1.5">
                {isOrganizer
                  ? 'Após conectar com sua conta Google, escolha a pasta do Drive onde ficam (ou onde deseja salvar) os dados do seu Organizador.'
                  : `O vínculo é opcional. Após conectar, escolha qual pasta do Drive deseja usar na biblioteca de ${mediaLabel}.`}
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                disabled={authBusy}
                onClick={() => void onSignIn()}
                className={`h-9 px-4 rounded-lg text-xs font-bold inline-flex items-center gap-2 transition-colors disabled:opacity-60 ${accentBtn}`}
              >
                {authBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Cloud className="w-4 h-4" />
                )}
                <span>
                  {authBusy ? 'Conectando...' : 'Entrar com o Google'}
                </span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Navigation tabs + search */}
            <div className="px-4 py-3 border-b border-white/10 space-y-2.5 bg-black/20">
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setSection('my-drive');
                    setActiveDriveId(null);
                    setBreadcrumbs([{ id: 'root', name: 'Meu Drive' }]);
                  }}
                  className={`h-7 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                    section === 'my-drive'
                      ? 'bg-white text-black font-semibold'
                      : 'bg-white/10 text-zinc-300 hover:bg-white/15'
                  }`}
                >
                  <Cloud className="w-3.5 h-3.5" />
                  <span>Meu Drive</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSection('shared-drives');
                    setActiveDriveId(null);
                    setBreadcrumbs([{ id: 'shared-drives', name: 'Drives de Equipe' }]);
                  }}
                  className={`h-7 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                    section === 'shared-drives'
                      ? 'bg-white text-black font-semibold'
                      : 'bg-white/10 text-zinc-300 hover:bg-white/15'
                  }`}
                >
                  <HardDrive className="w-3.5 h-3.5" />
                  <span>Drives de Equipe</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSection('shared');
                    setActiveDriveId(null);
                    setBreadcrumbs([{ id: 'shared', name: 'Compartilhados comigo' }]);
                  }}
                  className={`h-7 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                    section === 'shared'
                      ? 'bg-white text-black font-semibold'
                      : 'bg-white/10 text-zinc-300 hover:bg-white/15'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Compartilhados</span>
                </button>
                <button
                  type="button"
                  onClick={() => void fetchFolders()}
                  disabled={loading}
                  title="Atualizar pastas"
                  className="ml-auto h-7 w-7 rounded-lg bg-white/10 hover:bg-white/15 flex items-center justify-center text-zinc-300 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
                  />
                </button>
              </div>

              <div className="flex items-center gap-2">
                {breadcrumbs.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      const next = breadcrumbs.slice(0, breadcrumbs.length - 1);
                      setBreadcrumbs(next);
                      if (section === 'shared-drives' && next.length <= 1) {
                        setActiveDriveId(null);
                      }
                    }}
                    title="Voltar uma pasta"
                    className="h-8 w-8 rounded-lg bg-white/10 hover:bg-white/15 flex items-center justify-center text-zinc-200 shrink-0"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                )}
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    disabled={showingSharedDrivesRoot}
                    placeholder={
                      showingSharedDrivesRoot
                        ? 'Selecione um Drive de Equipe abaixo...'
                        : 'Buscar pasta no Google Drive...'
                    }
                    className="w-full h-8 pl-8 pr-3 rounded-lg bg-white/5 border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30 disabled:opacity-50"
                  />
                </div>
                {canCreateHere && (
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingFolder((v) => !v);
                      setNewFolderName('');
                    }}
                    title="Criar nova pasta aqui"
                    className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-zinc-100 inline-flex items-center gap-1.5 shrink-0"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>Nova pasta</span>
                  </button>
                )}
              </div>

              {creatingFolder && canCreateHere && (
                <form
                  className="flex items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleCreateSubfolder();
                  }}
                >
                  <input
                    type="text"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="Nome da nova pasta (ex.: Organizador)"
                    autoFocus
                    className="flex-1 h-8 px-2.5 rounded-lg bg-white/10 border border-white/20 text-xs text-white placeholder:text-zinc-400 focus:outline-none focus:border-blue-400"
                  />
                  <button
                    type="submit"
                    disabled={!newFolderName.trim() || creatingBusy}
                    className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white disabled:opacity-50 inline-flex items-center gap-1"
                  >
                    {creatingBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Criar'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingFolder(false);
                      setNewFolderName('');
                    }}
                    className="h-8 px-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-zinc-300"
                  >
                    Cancelar
                  </button>
                </form>
              )}

              {/* Breadcrumbs */}
              <div className="flex items-center gap-1 text-[11px] text-zinc-400 overflow-x-auto no-scrollbar">
                {breadcrumbs.map((bc, idx) => (
                  <div key={`${bc.id}-${idx}`} className="flex items-center gap-1 shrink-0">
                    {idx > 0 && <ChevronRight className="w-3 h-3 text-zinc-600" />}
                    <button
                      type="button"
                      onClick={() => {
                        const next = breadcrumbs.slice(0, idx + 1);
                        setBreadcrumbs(next);
                        if (section === 'shared-drives' && next.length <= 1) {
                          setActiveDriveId(null);
                        }
                      }}
                      className={`px-1.5 py-0.5 rounded hover:bg-white/10 transition-colors ${
                        idx === breadcrumbs.length - 1
                          ? 'text-white font-semibold'
                          : 'text-zinc-400'
                      }`}
                    >
                      {bc.name}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Folder list */}
            <div className="flex-1 min-h-[220px] overflow-y-auto p-2 space-y-1">
              {loading && folders.length === 0 && sharedDrives.length === 0 ? (
                <div className="py-14 flex flex-col items-center justify-center gap-2 text-xs text-zinc-400">
                  <Loader2 className={`w-5 h-5 animate-spin ${accentIcon}`} />
                  <span>Carregando pastas do Drive...</span>
                </div>
              ) : error ? (
                <div className="p-6 text-center text-xs text-rose-400 space-y-2">
                  <p>{error}</p>
                  <button
                    type="button"
                    onClick={() => void fetchFolders()}
                    className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white"
                  >
                    Tentar novamente
                  </button>
                </div>
              ) : showingSharedDrivesRoot ? (
                sharedDrives.length === 0 ? (
                  <div className="py-14 text-center text-xs text-zinc-500 space-y-1">
                    <HardDrive className="w-6 h-6 mx-auto text-zinc-600" />
                    <p>Nenhum Drive Compartilhado encontrado nesta conta.</p>
                  </div>
                ) : (
                  sharedDrives.map((drive) => (
                    <div
                      key={drive.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl hover:bg-white/10 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setActiveDriveId(drive.id);
                          setBreadcrumbs([
                            { id: 'shared-drives', name: 'Drives de Equipe' },
                            { id: drive.id, name: drive.name },
                          ]);
                        }}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                      >
                        <HardDrive className={`w-4 h-4 shrink-0 ${accentIcon}`} />
                        <span className="text-xs font-medium text-zinc-100 truncate">
                          {drive.name}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectFolder({
                            folderId: drive.id,
                            folderName: drive.name,
                            driveId: drive.id,
                          });
                          onClose();
                        }}
                        className="h-7 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white inline-flex items-center gap-1 shrink-0 transition-colors"
                      >
                        <Check className="w-3 h-3" />
                        <span>{isOrganizer ? 'Selecionar' : 'Associar'}</span>
                      </button>
                    </div>
                  ))
                )
              ) : folders.length === 0 ? (
                <div className="py-14 text-center text-xs text-zinc-500 space-y-1">
                  <FolderOpen className="w-6 h-6 mx-auto text-zinc-600" />
                  <p>
                    {debouncedSearch
                      ? 'Nenhuma pasta encontrada com esse nome.'
                      : 'Nenhuma subpasta dentro desta pasta.'}
                  </p>
                </div>
              ) : (
                folders.map((folder) => {
                  const targetId = folder.shortcutDetails?.targetId || folder.id;
                  const isLinked = initialFolderId === targetId;
                  return (
                    <div
                      key={folder.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl hover:bg-white/10 transition-colors group"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSearch('');
                          setDebouncedSearch('');
                          setBreadcrumbs((prev) => [
                            ...prev,
                            { id: targetId, name: folder.name },
                          ]);
                        }}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                        title={`Abrir pasta "${folder.name}"`}
                      >
                        <Folder className={`w-4 h-4 shrink-0 ${accentIcon}`} />
                        <span className="text-xs font-medium text-zinc-100 truncate">
                          {folder.name}
                        </span>
                        {isLinked && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-zinc-300 shrink-0">
                            Atual
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          onSelectFolder({
                            folderId: targetId,
                            folderName: folder.name,
                            driveId: folder.driveId || activeDriveId || undefined,
                          });
                          onClose();
                        }}
                        className="h-7 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white inline-flex items-center gap-1 shrink-0 transition-colors"
                      >
                        <Check className="w-3 h-3" />
                        <span>{isOrganizer ? 'Selecionar' : 'Associar'}</span>
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer: bind current open folder */}
            <div className="px-4 py-3 border-t border-white/10 bg-black/30 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] text-zinc-400 truncate">
                  Pasta aberta:{' '}
                  <span className="text-zinc-200 font-medium">
                    {currentFolder.name}
                  </span>
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-8 px-3 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-zinc-200"
                >
                  Cancelar
                </button>
                {canSelectCurrent && (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectFolder({
                        folderId: currentFolder.id,
                        folderName: currentFolder.name,
                        driveId: activeDriveId || undefined,
                      });
                      onClose();
                    }}
                    className={`h-8 px-3.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${accentBtn}`}
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>
                      {isOrganizer
                        ? `Usar "${currentFolder.name}"`
                        : `Associar "${currentFolder.name}"`}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
