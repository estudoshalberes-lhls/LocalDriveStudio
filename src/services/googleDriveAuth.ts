import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User as FirebaseUser,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { isDesktopApp } from './desktopBridge';

export const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
] as const;

export type GoogleDriveAuthMode = 'oauth-refresh' | 'firebase';

export interface GoogleDriveUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

export interface GoogleDriveSession {
  user: GoogleDriveUser;
  accessToken: string;
  /** Lifetime in seconds returned by Google (typically 3600). */
  expiresIn: number;
  mode: GoogleDriveAuthMode;
}

export type GoogleDriveAuthFailureReason =
  | 'signed-out'
  | 'token-expired'
  | 'popup-closed'
  | 'popup-blocked'
  | 'error';

export type GoogleDriveRefreshResult =
  | { ok: true; session: GoogleDriveSession }
  | {
      ok: false;
      reason:
        | 'revoked'
        | 'no-session'
        | 'insufficient-scope'
        | 'network'
        | 'unsupported'
        | 'error';
      user?: GoogleDriveUser | null;
      error?: string;
    };

export interface GoogleDriveAuthProbe {
  mode: GoogleDriveAuthMode;
  hasSession: boolean;
  user: GoogleDriveUser | null;
}

// Keep the OAuth access token strictly in memory — never persist it in localStorage/sessionStorage.
let cachedAccessToken: string | null = null;
let detectedAuthMode: GoogleDriveAuthMode | null = null;
let isSigningIn = false;
let inFlightRefresh: Promise<GoogleDriveRefreshResult> | null = null;
let firebaseAppInstance: FirebaseApp | null = null;
let firebaseAuthInstance: Auth | null = null;

function toDriveUser(user: FirebaseUser | GoogleDriveUser | null): GoogleDriveUser | null {
  if (!user) return null;
  return {
    uid: user.uid || user.email || 'google-user',
    email: user.email ?? null,
    displayName: user.displayName ?? null,
    photoURL: user.photoURL ?? null,
  };
}

function getFirebaseAuth(): Auth {
  if (!firebaseAppInstance) {
    firebaseAppInstance =
      getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  }
  if (!firebaseAuthInstance) {
    firebaseAuthInstance = getAuth(firebaseAppInstance);
  }
  return firebaseAuthInstance;
}

export function getGoogleDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export function getGoogleDriveAuthMode(): GoogleDriveAuthMode | null {
  return detectedAuthMode;
}

export function clearGoogleDriveToken(): void {
  cachedAccessToken = null;
}

export async function probeGoogleDriveAuthMode(): Promise<GoogleDriveAuthProbe> {
  if (typeof fetch === 'undefined') {
    detectedAuthMode = 'firebase';
    return { mode: 'firebase', hasSession: false, user: null };
  }
  try {
    const res = await fetch('/api/gdrive/auth/status', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (res.ok) {
      const data = (await res.json()) as {
        configured?: boolean;
        hasSession?: boolean;
        user?: GoogleDriveUser | null;
      };
      if (data.configured === true) {
        detectedAuthMode = 'oauth-refresh';
        return {
          mode: 'oauth-refresh',
          hasSession: Boolean(data.hasSession),
          user: toDriveUser(data.user ?? null),
        };
      }
    }
  } catch {
    // Fall back to Firebase popup auth when backend OAuth is unavailable.
  }
  detectedAuthMode = 'firebase';
  return { mode: 'firebase', hasSession: false, user: null };
}

export async function refreshGoogleDriveSession(): Promise<GoogleDriveRefreshResult> {
  if (inFlightRefresh) return inFlightRefresh;

  inFlightRefresh = (async (): Promise<GoogleDriveRefreshResult> => {
    try {
      const res = await fetch('/api/gdrive/auth/refresh', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
      });

      if (res.status === 404 || res.status === 503) {
        return { ok: false, reason: 'unsupported' };
      }

      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        accessToken?: string;
        expiresIn?: number;
        user?: GoogleDriveUser | null;
        reason?: string;
        error?: string;
      };

      if (res.ok && data.ok && typeof data.accessToken === 'string' && data.accessToken) {
        cachedAccessToken = data.accessToken;
        detectedAuthMode = 'oauth-refresh';
        const user = toDriveUser(data.user ?? null) ?? {
          uid: 'google-user',
          email: null,
          displayName: 'Conta Google',
          photoURL: null,
        };
        return {
          ok: true,
          session: {
            user,
            accessToken: data.accessToken,
            expiresIn:
              typeof data.expiresIn === 'number' && data.expiresIn > 0
                ? data.expiresIn
                : 3600,
            mode: 'oauth-refresh',
          },
        };
      }

      if (res.status === 401) {
        cachedAccessToken = null;
        const reason =
          data.reason === 'revoked' || data.reason === 'insufficient-scope'
            ? data.reason
            : 'no-session';
        return {
          ok: false,
          reason,
          user: toDriveUser(data.user ?? null),
          error: data.error,
        };
      }

      return {
        ok: false,
        reason: data.reason === 'network' || res.status >= 500 ? 'network' : 'error',
        error: data.error || 'Falha ao renovar a sessão do Google Drive.',
      };
    } catch {
      return {
        ok: false,
        reason: 'network',
        error: 'Sem conexão para renovar a sessão do Google Drive.',
      };
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

export function initGoogleDriveAuth(
  onAuthSuccess: (session: GoogleDriveSession) => void,
  onAuthStateCleared: (
    reason: GoogleDriveAuthFailureReason,
    user: GoogleDriveUser | null,
    mode: GoogleDriveAuthMode
  ) => void
): () => void {
  let cancelled = false;
  let firebaseUnsub: (() => void) | null = null;

  void (async () => {
    const probe = await probeGoogleDriveAuthMode();
    if (cancelled) return;

    if (probe.mode === 'oauth-refresh') {
      if (probe.hasSession) {
        const refreshed = await refreshGoogleDriveSession();
        if (cancelled) return;
        if (refreshed.ok) {
          onAuthSuccess(refreshed.session);
          return;
        }
        if (refreshed.reason === 'revoked' || refreshed.reason === 'insufficient-scope') {
          onAuthStateCleared(
            'token-expired',
            refreshed.user ?? probe.user,
            'oauth-refresh'
          );
          return;
        }
      }
      onAuthStateCleared('signed-out', null, 'oauth-refresh');
      return;
    }

    const auth = getFirebaseAuth();
    firebaseUnsub = onAuthStateChanged(auth, (fbUser) => {
      if (cancelled || isSigningIn) return;

      const user = toDriveUser(fbUser);
      if (user && cachedAccessToken) {
        onAuthSuccess({
          user,
          accessToken: cachedAccessToken,
          expiresIn: 3600,
          mode: 'firebase',
        });
        return;
      }

      cachedAccessToken = null;
      if (user) {
        onAuthStateCleared('token-expired', user, 'firebase');
      } else {
        onAuthStateCleared('signed-out', null, 'firebase');
      }
    });
  })();

  return () => {
    cancelled = true;
    firebaseUnsub?.();
  };
}

export class GoogleDriveAuthError extends Error {
  readonly code: GoogleDriveAuthFailureReason | 'unauthorized-domain';
  readonly hostname?: string;
  readonly projectId?: string;

  constructor(
    message: string,
    opts: {
      code: GoogleDriveAuthFailureReason | 'unauthorized-domain';
      hostname?: string;
      projectId?: string;
    }
  ) {
    super(message);
    this.name = 'GoogleDriveAuthError';
    this.code = opts.code;
    this.hostname = opts.hostname;
    this.projectId = opts.projectId;
  }
}

export function getGoogleDriveFirebaseProjectId(): string {
  return firebaseConfig.projectId;
}

async function signInWithOAuthRefreshPopup(opts?: {
  loginHint?: string | null;
}): Promise<GoogleDriveSession> {
  const params = new URLSearchParams({ popup: '1' });
  if (opts?.loginHint?.trim()) {
    params.set('login_hint', opts.loginHint.trim());
  }
  const startUrl = `/api/gdrive/auth/start?${params.toString()}`;
  const width = 520;
  const height = 660;
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
  const popup = window.open(
    startUrl,
    'localdrive_gdrive_oauth',
    `width=${width},height=${height},left=${left},top=${top},popup=yes,resizable=yes,scrollbars=yes`
  );

  if (!popup) {
    throw new GoogleDriveAuthError(
      'O navegador bloqueou a janela de login do Google. Permita pop-ups para este site e tente novamente.',
      { code: 'popup-blocked' }
    );
  }

  return await new Promise<GoogleDriveSession>((resolve, reject) => {
    let settled = false;
    let closedGraceTimer: number | null = null;
    const expectedOrigin = window.location.origin;

    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      window.clearInterval(closedPollTimer);
      if (closedGraceTimer !== null) {
        window.clearTimeout(closedGraceTimer);
      }
    };

    const finishResolve = (session: GoogleDriveSession) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(session);
    };

    const finishReject = (err: GoogleDriveAuthError) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== expectedOrigin) return;
      const payload = event.data as {
        type?: string;
        ok?: boolean;
        accessToken?: string;
        expiresIn?: number;
        user?: GoogleDriveUser | null;
        code?: GoogleDriveAuthFailureReason;
        error?: string;
      } | null;
      if (!payload || payload.type !== 'localdrive-gdrive-oauth') return;

      if (payload.ok && typeof payload.accessToken === 'string' && payload.accessToken) {
        cachedAccessToken = payload.accessToken;
        const user = toDriveUser(payload.user ?? null) ?? {
          uid: 'google-user',
          email: null,
          displayName: 'Conta Google',
          photoURL: null,
        };
        finishResolve({
          user,
          accessToken: payload.accessToken,
          expiresIn:
            typeof payload.expiresIn === 'number' && payload.expiresIn > 0
              ? payload.expiresIn
              : 3600,
          mode: 'oauth-refresh',
        });
        return;
      }

      cachedAccessToken = null;
      finishReject(
        new GoogleDriveAuthError(
          payload.error || 'Não foi possível conectar sua conta do Google.',
          { code: payload.code || 'error' }
        )
      );
    };

    window.addEventListener('message', onMessage);

    const closedPollTimer = window.setInterval(() => {
      if (popup.closed && closedGraceTimer === null) {
        // Give postMessage a brief grace window before treating closure as cancellation.
        closedGraceTimer = window.setTimeout(() => {
          finishReject(
            new GoogleDriveAuthError(
              'Autenticação cancelada antes de concluir o login.',
              { code: 'popup-closed' }
            )
          );
        }, 600);
      }
    }, 350);
  });
}

/**
 * App instalado (Electron): o login do Google abre no navegador padrão do
 * sistema — o processo principal intercepta a URL de início e chama
 * shell.openExternal — e o callback volta para o servidor local, que
 * persiste a sessão em arquivo. Como não há postMessage de volta para cá,
 * aguardamos a sessão aparecer via polling de refresh (loopback, sem
 * cookie, lê a sessão do arquivo). O fluxo web/PWA continua no popup.
 */
async function signInWithOAuthRefreshSystemBrowser(opts?: {
  loginHint?: string | null;
}): Promise<GoogleDriveSession> {
  const params = new URLSearchParams({ popup: '0' });
  if (opts?.loginHint?.trim()) {
    params.set('login_hint', opts.loginHint.trim());
  }
  // No Electron o handler de janela nega a filha e abre no navegador do
  // sistema, então window.open retorna null sem ser bloqueio de pop-up.
  window.open(`/api/gdrive/auth/start?${params.toString()}`, '_blank');

  const deadline = Date.now() + 3 * 60 * 1000;
  for (;;) {
    await new Promise((resolve) => window.setTimeout(resolve, 2000));
    const refreshed = await refreshGoogleDriveSession();
    if (refreshed.ok) return refreshed.session;
    if (refreshed.reason === 'unsupported') {
      throw new GoogleDriveAuthError(
        'O login persistente do Google Drive não está configurado neste aplicativo.',
        { code: 'error' }
      );
    }
    if (Date.now() >= deadline) {
      throw new GoogleDriveAuthError(
        'O login do Google não foi concluído a tempo. Termine o login na janela do navegador, marcando a opção de acesso ao Google Drive, e tente conectar novamente.',
        { code: 'error' }
      );
    }
  }
}

export async function googleDriveSignIn(opts?: {
  loginHint?: string | null;
}): Promise<GoogleDriveSession> {
  if (!detectedAuthMode) {
    await probeGoogleDriveAuthMode();
  }

  if (detectedAuthMode === 'oauth-refresh') {
    isSigningIn = true;
    try {
      return isDesktopApp()
        ? await signInWithOAuthRefreshSystemBrowser(opts)
        : await signInWithOAuthRefreshPopup(opts);
    } finally {
      isSigningIn = false;
    }
  }

  const auth = getFirebaseAuth();
  const provider = new GoogleAuthProvider();
  for (const scope of GOOGLE_DRIVE_SCOPES) {
    provider.addScope(scope);
  }
  if (opts?.loginHint?.trim()) {
    provider.setCustomParameters({
      login_hint: opts.loginHint.trim(),
    });
  } else {
    provider.setCustomParameters({
      prompt: 'select_account',
    });
  }

  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken ?? null;

    if (!accessToken) {
      throw new GoogleDriveAuthError(
        'O Google não retornou um token de acesso para o Google Drive. Tente conectar novamente.',
        { code: 'error' }
      );
    }

    cachedAccessToken = accessToken;
    const user = toDriveUser(result.user) ?? {
      uid: 'google-user',
      email: null,
      displayName: 'Conta Google',
      photoURL: null,
    };
    return {
      user,
      accessToken,
      expiresIn: 3600,
      mode: 'firebase',
    };
  } catch (err: unknown) {
    cachedAccessToken = null;
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';

    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new GoogleDriveAuthError(
        'Autenticação cancelada antes de concluir o login.',
        { code: 'popup-closed' }
      );
    }
    if (code === 'auth/popup-blocked') {
      throw new GoogleDriveAuthError(
        'O navegador bloqueou a janela de login do Google. Permita pop-ups para este site e tente novamente.',
        { code: 'popup-blocked' }
      );
    }
    if (code === 'auth/unauthorized-domain') {
      const hostname =
        typeof window !== 'undefined' ? window.location.hostname : '';
      throw new GoogleDriveAuthError(
        `O domínio "${hostname || 'atual'}" ainda não está autorizado no projeto Firebase (${firebaseConfig.projectId}).`,
        {
          code: 'unauthorized-domain',
          hostname,
          projectId: firebaseConfig.projectId,
        }
      );
    }
    if (err instanceof Error) {
      throw err;
    }
    throw new GoogleDriveAuthError(
      'Não foi possível conectar sua conta do Google.',
      { code: 'error' }
    );
  } finally {
    isSigningIn = false;
  }
}

export async function googleDriveSignOut(): Promise<void> {
  cachedAccessToken = null;
  if (detectedAuthMode === 'oauth-refresh') {
    await fetch('/api/gdrive/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
    }).catch(() => {});
  }
  if (firebaseAuthInstance) {
    await signOut(firebaseAuthInstance).catch(() => {});
  }
}
