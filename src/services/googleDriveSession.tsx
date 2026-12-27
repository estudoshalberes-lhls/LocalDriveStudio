import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  clearGoogleDriveToken,
  GoogleDriveAuthError,
  googleDriveSignIn,
  googleDriveSignOut,
  initGoogleDriveAuth,
  refreshGoogleDriveSession,
  type GoogleDriveAuthFailureReason,
  type GoogleDriveAuthMode,
  type GoogleDriveUser,
} from './googleDriveAuth';
import type { DriveFile } from './googleDriveApi';
import { syncDriveStreamToken } from './driveStreamService';
import type { ToastItem } from '../types/files';

const SILENT_REFRESH_LEAD_MS = 8 * 60_000;
const SILENT_REFRESH_RETRY_MS = 60_000;

function computeTokenExpiresAt(expiresInSec: number): number {
  const safeSec = Math.max(120, Math.floor(expiresInSec || 3600) - 60);
  return Date.now() + safeSec * 1000;
}

export interface DrivePendingUploadItem {
  file: File;
  /** Optional relative path including subfolder segments (e.g. "Fotos/2026/img.jpg") */
  relativePath?: string;
}

export interface DriveUploadRequest {
  id: string;
  items: DrivePendingUploadItem[];
  defaultFolderId: string;
  defaultFolderName: string;
  title?: string;
  onCompleted?: (uploaded: DriveFile[]) => void;
}

export interface DriveOriginRecord {
  driveFile: DriveFile;
  /** True when opened via export from Google Docs/Sheets/Slides (must save as new file rather than overwriting native Workspace format). */
  exportedFromWorkspace: boolean;
  parentFolderId: string;
}

export interface GoogleDriveSessionValue {
  authReady: boolean;
  authMode: GoogleDriveAuthMode | null;
  autoRefreshEnabled: boolean;
  user: GoogleDriveUser | null;
  accessToken: string | null;
  isConnected: boolean;
  authFailureReason: GoogleDriveAuthFailureReason | null;
  authBusy: boolean;
  authError: string | null;
  unauthorizedDomainInfo: { hostname: string; projectId: string } | null;
  currentDriveFolder: { id: string; name: string };
  setCurrentDriveFolder: (folder: { id: string; name: string }) => void;
  driveRefreshTick: number;
  triggerDriveRefresh: () => void;
  signIn: (opts?: {
    loginHint?: string | null;
  }) => Promise<{ user: GoogleDriveUser; accessToken: string } | null>;
  reconnectSmoothly: () => Promise<{ user: GoogleDriveUser; accessToken: string } | null>;
  sessionExpiringSoon: boolean;
  sessionMinutesLeft: number | null;
  signOut: () => Promise<void>;
  handleAuthExpired: (message?: string) => void;
  pendingUploadRequest: DriveUploadRequest | null;
  requestDriveUpload: (
    items: DrivePendingUploadItem[],
    opts?: {
      defaultFolderId?: string;
      defaultFolderName?: string;
      title?: string;
      onCompleted?: (uploaded: DriveFile[]) => void;
    }
  ) => void;
  clearPendingUploadRequest: () => void;
  registerDriveOrigin: (entryPath: string, record: DriveOriginRecord) => void;
  getDriveOrigin: (entryPath: string) => DriveOriginRecord | undefined;
  clearDriveOrigin: (entryPath: string) => void;
}

const GoogleDriveSessionContext = createContext<GoogleDriveSessionValue | null>(
  null
);

export function GoogleDriveSessionProvider({
  children,
  onNotify,
}: {
  children: ReactNode;
  onNotify: (toast: Omit<ToastItem, 'id'>) => void;
}) {
  const [authReady, setAuthReady] = useState(false);
  const [authMode, setAuthMode] = useState<GoogleDriveAuthMode | null>(null);
  const [silentRefreshFailed, setSilentRefreshFailed] = useState(false);
  const [user, setUser] = useState<GoogleDriveUser | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [authFailureReason, setAuthFailureReason] =
    useState<GoogleDriveAuthFailureReason | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [unauthorizedDomainInfo, setUnauthorizedDomainInfo] = useState<{
    hostname: string;
    projectId: string;
  } | null>(null);
  const [currentDriveFolder, setCurrentDriveFolder] = useState<{
    id: string;
    name: string;
  }>({ id: 'root', name: 'Meu Drive' });
  const [driveRefreshTick, setDriveRefreshTick] = useState(0);
  const [pendingUploadRequest, setPendingUploadRequest] =
    useState<DriveUploadRequest | null>(null);

  const [tokenExpiresAt, setTokenExpiresAt] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const originMapRef = useRef<Map<string, DriveOriginRecord>>(new Map());
  const currentDriveFolderRef = useRef(currentDriveFolder);
  currentDriveFolderRef.current = currentDriveFolder;
  const authModeRef = useRef(authMode);
  authModeRef.current = authMode;
  const tokenExpiresAtRef = useRef(tokenExpiresAt);
  tokenExpiresAtRef.current = tokenExpiresAt;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  const updateCurrentDriveFolder = useCallback(
    (folder: { id: string; name: string }) => {
      setCurrentDriveFolder((prev) =>
        prev.id === folder.id && prev.name === folder.name ? prev : folder
      );
    },
    []
  );

  useEffect(() => {
    void syncDriveStreamToken(accessToken);
  }, [accessToken]);

  useEffect(() => {
    if (!accessToken || !tokenExpiresAt) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [accessToken, tokenExpiresAt]);

  const sessionMinutesLeft = useMemo(() => {
    if (!accessToken || !tokenExpiresAt) return null;
    const diffMs = tokenExpiresAt - nowTick;
    return Math.max(0, Math.ceil(diffMs / 60_000));
  }, [accessToken, nowTick, tokenExpiresAt]);

  const autoRefreshEnabled = authMode === 'oauth-refresh';

  // In OAuth refresh mode, background silent refresh renews automatically ~8 min before expiry.
  // Only surface the expiry warning modal in Firebase fallback mode or if silent refresh failed.
  const sessionExpiringSoon =
    Boolean(accessToken) &&
    sessionMinutesLeft !== null &&
    sessionMinutesLeft <= 7 &&
    (!autoRefreshEnabled || silentRefreshFailed);

  const triggerDriveRefresh = useCallback(() => {
    setDriveRefreshTick((t) => t + 1);
  }, []);

  const disconnectExpired = useCallback((message?: string) => {
    clearGoogleDriveToken();
    setAccessToken(null);
    setTokenExpiresAt(null);
    setSilentRefreshFailed(false);
    setAuthFailureReason('token-expired');
    if (message) setAuthError(message);
    onNotifyRef.current({
      type: 'warning',
      title: 'Sessão do Google Drive expirada',
      description: 'Clique em "Renovar acesso" para continuar de onde parou.',
    });
  }, []);

  const performSilentRefresh = useCallback(
    async (opts?: { notifyOnRevoked?: boolean; triggerListRefresh?: boolean }): Promise<boolean> => {
      if (authModeRef.current !== 'oauth-refresh') return false;
      const result = await refreshGoogleDriveSession();
      if (result.ok) {
        setUser(result.session.user);
        setAccessToken(result.session.accessToken);
        setTokenExpiresAt(computeTokenExpiresAt(result.session.expiresIn));
        setNowTick(Date.now());
        setSilentRefreshFailed(false);
        setAuthFailureReason(null);
        setAuthError(null);
        if (opts?.triggerListRefresh) {
          setDriveRefreshTick((t) => t + 1);
        }
        return true;
      }

      if (
        result.reason === 'revoked' ||
        result.reason === 'no-session' ||
        result.reason === 'insufficient-scope'
      ) {
        if (result.user) setUser(result.user);
        if (opts?.notifyOnRevoked) {
          disconnectExpired(result.error);
        } else {
          clearGoogleDriveToken();
          setAccessToken(null);
          setTokenExpiresAt(null);
          setAuthFailureReason('token-expired');
          if (result.error) setAuthError(result.error);
        }
        return false;
      }

      // Transient network/server issue: keep current session alive and let the retry/modal handle it.
      setSilentRefreshFailed(true);
      return false;
    },
    [disconnectExpired]
  );

  // Automatic background refresh ~8 min before expiry + retry if a transient failure happened.
  useEffect(() => {
    if (authMode !== 'oauth-refresh' || !accessToken || !tokenExpiresAt) return;
    let cancelled = false;
    let timerId: number | null = null;

    const schedule = () => {
      const remainingMs = tokenExpiresAt - Date.now();
      const delayMs = silentRefreshFailed
        ? SILENT_REFRESH_RETRY_MS
        : Math.max(15_000, remainingMs - SILENT_REFRESH_LEAD_MS);

      timerId = window.setTimeout(() => {
        if (cancelled) return;
        void performSilentRefresh({ notifyOnRevoked: true });
      }, delayMs);
    };

    schedule();
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [accessToken, authMode, performSilentRefresh, silentRefreshFailed, tokenExpiresAt]);

  // Refresh immediately when returning to the tab or regaining connectivity (e.g. after sleep).
  useEffect(() => {
    if (authMode !== 'oauth-refresh' || !accessToken) return;

    const maybeRefreshNow = () => {
      const expiresAt = tokenExpiresAtRef.current;
      if (!expiresAt) return;
      if (expiresAt - Date.now() <= SILENT_REFRESH_LEAD_MS) {
        void performSilentRefresh({ notifyOnRevoked: true });
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        maybeRefreshNow();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('online', maybeRefreshNow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('online', maybeRefreshNow);
    };
  }, [accessToken, authMode, performSilentRefresh]);

  useEffect(() => {
    const unsub = initGoogleDriveAuth(
      (session) => {
        setAuthMode(session.mode);
        setUser(session.user);
        setAccessToken(session.accessToken);
        setTokenExpiresAt(computeTokenExpiresAt(session.expiresIn));
        setNowTick(Date.now());
        setSilentRefreshFailed(false);
        setAuthFailureReason(null);
        setAuthError(null);
        setAuthReady(true);
      },
      (reason, cachedUser, mode) => {
        setAuthMode(mode);
        setUser(cachedUser);
        setAccessToken(null);
        setTokenExpiresAt(null);
        setSilentRefreshFailed(false);
        setAuthFailureReason(reason);
        setAuthReady(true);
      }
    );
    return unsub;
  }, []);

  const handleAuthExpired = useCallback(
    (message?: string) => {
      if (authModeRef.current === 'oauth-refresh') {
        void performSilentRefresh({
          notifyOnRevoked: true,
          triggerListRefresh: true,
        }).then((ok) => {
          if (!ok && message) {
            setAuthError(message);
          }
        });
        return;
      }
      disconnectExpired(message);
    },
    [disconnectExpired, performSilentRefresh]
  );

  const signIn = useCallback(async (opts?: { loginHint?: string | null }) => {
    setAuthBusy(true);
    setAuthError(null);
    setUnauthorizedDomainInfo(null);
    try {
      const session = await googleDriveSignIn(opts);
      setAuthMode(session.mode);
      setUser(session.user);
      setAccessToken(session.accessToken);
      setTokenExpiresAt(computeTokenExpiresAt(session.expiresIn));
      setNowTick(Date.now());
      setSilentRefreshFailed(false);
      setAuthFailureReason(null);
      onNotifyRef.current({
        type: 'success',
        title: opts?.loginHint
          ? 'Sessão do Google Drive renovada'
          : 'Google Drive conectado',
        description: session.user.email || session.user.displayName || undefined,
      });
      return session;
    } catch (err) {
      if (
        err instanceof GoogleDriveAuthError &&
        err.code === 'unauthorized-domain'
      ) {
        setUnauthorizedDomainInfo({
          hostname:
            err.hostname ||
            (typeof window !== 'undefined' ? window.location.hostname : ''),
          projectId: err.projectId || '',
        });
      }
      const msg =
        err instanceof Error
          ? err.message
          : 'Não foi possível entrar com sua conta Google.';
      setAuthError(msg);
      onNotifyRef.current({
        type: 'error',
        title: 'Falha ao conectar Google Drive',
        description: msg,
      });
      return null;
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const reconnectSmoothly = useCallback(async () => {
    if (authModeRef.current === 'oauth-refresh') {
      const result = await refreshGoogleDriveSession();
      if (result.ok) {
        setUser(result.session.user);
        setAccessToken(result.session.accessToken);
        setTokenExpiresAt(computeTokenExpiresAt(result.session.expiresIn));
        setNowTick(Date.now());
        setSilentRefreshFailed(false);
        setAuthFailureReason(null);
        setAuthError(null);
        onNotifyRef.current({
          type: 'success',
          title: 'Sessão do Google Drive renovada',
          description:
            result.session.user.email ||
            result.session.user.displayName ||
            undefined,
        });
        return result.session;
      }
    }
    return signIn({ loginHint: user?.email ?? null });
  }, [signIn, user?.email]);

  const signOut = useCallback(async () => {
    setAuthBusy(true);
    try {
      await googleDriveSignOut();
      setUser(null);
      setAccessToken(null);
      setTokenExpiresAt(null);
      setSilentRefreshFailed(false);
      setAuthFailureReason('signed-out');
      setCurrentDriveFolder({ id: 'root', name: 'Meu Drive' });
      originMapRef.current.clear();
      onNotifyRef.current({
        type: 'info',
        title: 'Conta do Google Drive desconectada',
      });
    } catch (err) {
      onNotifyRef.current({
        type: 'error',
        title: 'Erro ao desconectar conta',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const requestDriveUpload = useCallback(
    (
      items: DrivePendingUploadItem[],
      opts?: {
        defaultFolderId?: string;
        defaultFolderName?: string;
        title?: string;
        onCompleted?: (uploaded: DriveFile[]) => void;
      }
    ) => {
      if (items.length === 0) return;
      const cur = currentDriveFolderRef.current;
      setPendingUploadRequest({
        id: `gdrive-up-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        items,
        defaultFolderId: opts?.defaultFolderId || cur.id || 'root',
        defaultFolderName: opts?.defaultFolderName || cur.name || 'Meu Drive',
        title: opts?.title,
        onCompleted: opts?.onCompleted,
      });
    },
    []
  );

  const clearPendingUploadRequest = useCallback(() => {
    setPendingUploadRequest(null);
  }, []);

  const registerDriveOrigin = useCallback(
    (entryPath: string, record: DriveOriginRecord) => {
      originMapRef.current.set(entryPath, record);
    },
    []
  );

  const getDriveOrigin = useCallback((entryPath: string) => {
    return originMapRef.current.get(entryPath);
  }, []);

  const clearDriveOrigin = useCallback((entryPath: string) => {
    originMapRef.current.delete(entryPath);
  }, []);

  const value = useMemo<GoogleDriveSessionValue>(
    () => ({
      authReady,
      authMode,
      autoRefreshEnabled,
      user,
      accessToken,
      isConnected: Boolean(accessToken),
      authFailureReason,
      authBusy,
      authError,
      unauthorizedDomainInfo,
      currentDriveFolder,
      setCurrentDriveFolder: updateCurrentDriveFolder,
      driveRefreshTick,
      triggerDriveRefresh,
      signIn,
      reconnectSmoothly,
      sessionExpiringSoon,
      sessionMinutesLeft,
      signOut,
      handleAuthExpired,
      pendingUploadRequest,
      requestDriveUpload,
      clearPendingUploadRequest,
      registerDriveOrigin,
      getDriveOrigin,
      clearDriveOrigin,
    }),
    [
      accessToken,
      authBusy,
      authError,
      authFailureReason,
      authMode,
      authReady,
      autoRefreshEnabled,
      clearDriveOrigin,
      clearPendingUploadRequest,
      currentDriveFolder,
      driveRefreshTick,
      getDriveOrigin,
      handleAuthExpired,
      pendingUploadRequest,
      reconnectSmoothly,
      registerDriveOrigin,
      requestDriveUpload,
      sessionExpiringSoon,
      sessionMinutesLeft,
      signIn,
      signOut,
      triggerDriveRefresh,
      unauthorizedDomainInfo,
      updateCurrentDriveFolder,
      user,
    ]
  );

  return (
    <GoogleDriveSessionContext.Provider value={value}>
      {children}
    </GoogleDriveSessionContext.Provider>
  );
}

export function useGoogleDriveSession(): GoogleDriveSessionValue {
  const ctx = useContext(GoogleDriveSessionContext);
  if (!ctx) {
    throw new Error(
      'useGoogleDriveSession must be used inside GoogleDriveSessionProvider'
    );
  }
  return ctx;
}
