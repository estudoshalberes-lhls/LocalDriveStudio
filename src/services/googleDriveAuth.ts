import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
] as const;

export interface GoogleDriveSession {
  user: User;
  accessToken: string;
}

export type GoogleDriveAuthFailureReason =
  | 'signed-out'
  | 'token-expired'
  | 'popup-closed'
  | 'popup-blocked'
  | 'error';

// Keep the OAuth access token strictly in memory — never persist it in localStorage/sessionStorage.
let cachedAccessToken: string | null = null;
let isSigningIn = false;
let firebaseAppInstance: FirebaseApp | null = null;
let firebaseAuthInstance: Auth | null = null;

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

export function clearGoogleDriveToken(): void {
  cachedAccessToken = null;
}

export function initGoogleDriveAuth(
  onAuthSuccess: (session: GoogleDriveSession) => void,
  onAuthStateCleared: (reason: GoogleDriveAuthFailureReason, user: User | null) => void
): () => void {
  const auth = getFirebaseAuth();

  return onAuthStateChanged(auth, (user) => {
    if (isSigningIn) return;

    if (user && cachedAccessToken) {
      onAuthSuccess({ user, accessToken: cachedAccessToken });
      return;
    }

    cachedAccessToken = null;
    if (user) {
      onAuthStateCleared('token-expired', user);
    } else {
      onAuthStateCleared('signed-out', null);
    }
  });
}

export async function googleDriveSignIn(): Promise<GoogleDriveSession> {
  const auth = getFirebaseAuth();
  const provider = new GoogleAuthProvider();
  for (const scope of GOOGLE_DRIVE_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({
    prompt: 'select_account',
  });

  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken ?? null;

    if (!accessToken) {
      throw new Error(
        'O Google não retornou um token de acesso para o Google Drive. Tente conectar novamente.'
      );
    }

    cachedAccessToken = accessToken;
    return {
      user: result.user,
      accessToken,
    };
  } catch (err: unknown) {
    cachedAccessToken = null;
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';

    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Autenticação cancelada antes de concluir o login.');
    }
    if (code === 'auth/popup-blocked') {
      throw new Error(
        'O navegador bloqueou a janela de login do Google. Permita pop-ups para este site e tente novamente.'
      );
    }
    if (code === 'auth/unauthorized-domain') {
      throw new Error(
        'Este domínio não está autorizado no projeto Firebase/OAuth.'
      );
    }
    if (err instanceof Error) {
      throw err;
    }
    throw new Error('Não foi possível conectar sua conta do Google.');
  } finally {
    isSigningIn = false;
  }
}

export async function googleDriveSignOut(): Promise<void> {
  cachedAccessToken = null;
  const auth = getFirebaseAuth();
  await signOut(auth);
}
