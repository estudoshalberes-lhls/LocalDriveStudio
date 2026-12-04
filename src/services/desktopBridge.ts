/**
 * Bridge to the installed (Electron) app: open files with the computer's own
 * programs (Word, VLC, Photoshop…) and show them in Explorer / Finder.
 * In the browser none of this exists and `isDesktopApp()` is false.
 */
import type { ExtendedFileSystemDirectoryHandle } from '../types/files';

interface DesktopApi {
  getPathForFile(file: File): string;
  openPath(absPath: string): Promise<{ ok: boolean; cancelled?: boolean; error?: string }>;
  showInFolder(absPath: string): Promise<{ ok: boolean }>;
  resolveFolder(name: string, sampleNames: string[], allowPrompt: boolean): Promise<string>;
  remote?: RemoteApi;
  update?: UpdateApi;
  desktop?: DesktopSettingsApi;
}

export interface DesktopSettings {
  closeToTray: boolean;
  openAtLogin: boolean;
  canOpenAtLogin: boolean;
}

export interface DesktopSettingsApi {
  settings(): Promise<DesktopSettings>;
  setCloseToTray(on: boolean): Promise<DesktopSettings>;
  setOpenAtLogin(on: boolean): Promise<DesktopSettings>;
}

export function getDesktopSettingsApi(): DesktopSettingsApi | null {
  return api()?.desktop ?? null;
}

export interface UpdateState {
  status: 'idle' | 'checking' | 'available' | 'none' | 'downloading' | 'ready' | 'error' | 'unsupported';
  currentVersion: string;
  version: string;
  notes: string;
  releaseDate: string;
  progress: number;
  error: string;
  portable: boolean;
  autoCheck: boolean;
  lastChecked: number;
}

export interface UpdateApi {
  state(): Promise<UpdateState>;
  check(): Promise<UpdateState>;
  download(): Promise<UpdateState>;
  install(): Promise<UpdateState>;
  setAutoCheck(on: boolean): Promise<UpdateState>;
  onState(cb: (s: UpdateState) => void): () => void;
}

/** Update controls of the installed app (null in the browser). */
export function getUpdateApi(): UpdateApi | null {
  return api()?.update ?? null;
}

export interface RemoteStatus {
  enabled: boolean;
  autoStart: boolean;
  port: number;
  addresses: string[];
  shares: Array<{ id: string; name: string; absPath: string; writable: boolean; missing?: boolean }>;
  devices: Array<{ id: string; name: string; pairedAt: number; lastSeen: number }>;
  pairing: { url: string; urls: string[]; path: string; expiresAt: number } | null;
}

export interface RemoteApi {
  status(): Promise<RemoteStatus>;
  setEnabled(on: boolean): Promise<RemoteStatus>;
  addFolder(writable: boolean): Promise<RemoteStatus>;
  addConnected(name: string, samples: string[], writable: boolean): Promise<RemoteStatus>;
  updateShare(id: string, writable: boolean): Promise<RemoteStatus>;
  removeShare(id: string): Promise<RemoteStatus>;
  newCode(): Promise<RemoteStatus>;
  revoke(id: string): Promise<RemoteStatus>;
  setAutoStart(on: boolean): Promise<RemoteStatus>;
}

/** "Acesso pelo celular" controls (installed app only). */
export function getRemoteApi(): RemoteApi | null {
  return api()?.remote ?? null;
}

function api(): DesktopApi | null {
  const w = window as unknown as { localDriveDesktop?: DesktopApi };
  return w.localDriveDesktop && typeof w.localDriveDesktop.resolveFolder === 'function' ? w.localDriveDesktop : null;
}

export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && api() !== null;
}

const rootPathCache = new WeakMap<object, string>();

/** A few names inside the folder, so the app can tell apart folders with the same name. */
async function sampleNames(handle: ExtendedFileSystemDirectoryHandle): Promise<string[]> {
  const names: string[] = [];
  for await (const child of handle.values()) {
    names.push(child.name);
    if (names.length >= 8) break;
  }
  return names;
}

/** Absolute path of a connected folder on disk ('' if the user cancels the "locate" dialog). */
export async function getFolderAbsolutePath(
  handle: ExtendedFileSystemDirectoryHandle,
  allowPrompt = true
): Promise<string> {
  const bridge = api();
  if (!bridge) return '';
  const cached = rootPathCache.get(handle);
  if (cached) return cached;
  const found = await bridge.resolveFolder(handle.name, await sampleNames(handle), allowPrompt);
  if (found) rootPathCache.set(handle, found);
  return found;
}

/** Joins the folder's absolute path with an entry path such as "Fotos/2024/a.jpg". */
export function joinAbsolute(rootAbs: string, relPath: string): string {
  const sep = rootAbs.includes('\\') ? '\\' : '/';
  const rel = relPath.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean).join(sep);
  if (!rel) return rootAbs;
  return rootAbs.endsWith(sep) ? rootAbs + rel : rootAbs + sep + rel;
}

export type SystemOpenResult = 'ok' | 'cancelled' | 'no-path' | 'error';

export async function openInSystem(
  rootHandle: ExtendedFileSystemDirectoryHandle,
  relPath: string,
  mode: 'open' | 'reveal'
): Promise<{ result: SystemOpenResult; message?: string }> {
  const bridge = api();
  if (!bridge) return { result: 'error', message: 'Disponível apenas no aplicativo instalado.' };
  const rootAbs = await getFolderAbsolutePath(rootHandle);
  if (!rootAbs) return { result: 'no-path' };
  const target = joinAbsolute(rootAbs, relPath);
  try {
    if (mode === 'reveal') {
      await bridge.showInFolder(target);
      return { result: 'ok' };
    }
    const r = await bridge.openPath(target);
    if (r.cancelled) return { result: 'cancelled' };
    return r.ok ? { result: 'ok' } : { result: 'error', message: r.error };
  } catch (err) {
    const msg = err instanceof Error ? err.message.replace(/^.*Error: /, '') : String(err);
    return { result: 'error', message: msg };
  }
}
