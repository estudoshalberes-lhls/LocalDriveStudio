/**
 * Bridge to the installed (Electron) app: open files with the computer's own
 * programs (Word, VLC, Photoshop…) and show them in Explorer / Finder.
 * In the browser none of this exists and `isDesktopApp()` is false.
 */
import type { ExtendedFileSystemDirectoryHandle, ExtendedFileSystemFileHandle } from '../types/files';

export interface NativeDirEntry {
  name: string;
  kind: 'file' | 'directory';
  size: number;
  lastModified: number;
  /** Creation time (birthtime) when the OS reports it. */
  createdAt?: number;
  /** True for a symlink/junction; links are reported, never followed. */
  isSymlink?: boolean;
}

/** Copy/rename/extract never overwrite: an existing destination is a conflict. */
export interface NativeFsConflict {
  ok: false;
  conflict: true;
  error: string;
}

export interface NativeFsApi {
  listDir(dirAbs: string): Promise<NativeDirEntry[]>;
  stat(targetAbs: string): Promise<{ isDirectory: boolean; size: number; lastModified: number; isSymlink?: boolean }>;
  copyFile(
    srcAbs: string,
    destAbs: string
  ): Promise<{ ok: true; size: number; lastModified: number } | (NativeFsConflict & { size: number; lastModified: number })>;
  mkdir(dirAbs: string): Promise<{ ok: boolean }>;
  rename(oldAbs: string, newAbs: string): Promise<{ ok: true } | NativeFsConflict>;
  copyFileLarge?(
    srcAbs: string,
    destAbs: string,
    onProgress: (delta: number) => void
  ): { done: Promise<{ ok: boolean }>; cancel: () => unknown };
  /** Moves the item to the Recycle Bin; rejects if that fails (never deletes permanently). */
  remove(targetAbs: string, recursive?: boolean): Promise<{ ok: boolean }>;
  extractArchive(
    archiveAbs: string,
    destAbs: string,
    password?: string
  ): Promise<{ ok: boolean; tool?: string; error?: string; needsPassword?: boolean; conflict?: boolean; conflicts?: string[] }>;
}

interface DesktopApi {
  getPathForFile(file: File): string;
  openPath(absPath: string): Promise<{ ok: boolean; cancelled?: boolean; error?: string }>;
  showInFolder(absPath: string): Promise<{ ok: boolean }>;
  resolveFolder(name: string, sampleNames: string[], allowPrompt: boolean): Promise<string>;
  remote?: RemoteApi;
  update?: UpdateApi;
  desktop?: DesktopSettingsApi;
  nativeFs?: NativeFsApi;
  progress?: {
    list(absRoot: string): Promise<Record<string, { position: number; duration: number; updatedAt: number }>>;
    put(absPath: string, rec: { position: number; duration: number; updatedAt: number } | null): Promise<boolean>;
  };
}

export interface DesktopSettings {
  closeToTray: boolean;
  openAtLogin: boolean;
  canOpenAtLogin: boolean;
  /** Portable .exe: cannot register itself to open at Windows login. */
  portable?: boolean;
}

export interface DesktopSettingsApi {
  settings(): Promise<DesktopSettings>;
  setCloseToTray(on: boolean): Promise<DesktopSettings>;
  setOpenAtLogin(on: boolean): Promise<DesktopSettings>;
  /** Shows the window (also from the tray). Missing in older versions. */
  focus?(): Promise<void>;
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
  computer?: string;
  addresses: string[];
  addressDetails?: Array<{ address: string; interface: string }>;
  shares: Array<{ id: string; name: string; absPath: string; writable: boolean; missing?: boolean }>;
  devices: Array<{ id: string; name: string; kind?: 'pc' | 'phone'; pairedAt: number; lastSeen: number }>;
  pairing: { url: string; urls: string[]; path: string; code?: string; expiresAt: number } | null;
  /** HTTPS port for phones that installed this computer's certificate. */
  secure?: { port: number; fingerprint: string } | null;
  /** Organizador reachable from the phone. */
  organizer?: { path: string; onPhone: boolean };
}

export interface RemoteApi {
  status(): Promise<RemoteStatus>;
  /** Folder of the Organizador, for the phone (older versions lack it). */
  setOrganizer?(absPath: string): Promise<RemoteStatus>;
  setOrganizerOnPhone?(on: boolean): Promise<RemoteStatus>;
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
  if (found) {
    rootPathCache.set(handle, found);
    knownRoots.add(handle);
  }
  return found;
}

let mediaRoot: ExtendedFileSystemDirectoryHandle | null = null;
/** The connected folder, so the video converter can read files where they are. */
export function setMediaRoot(handle: ExtendedFileSystemDirectoryHandle | null): void {
  mediaRoot = handle;
}

/** Where a file of the connected folder is on disk; '' outside the installed app. */
export async function nativePathOfHandle(handle: FileSystemHandle | undefined | null): Promise<string> {
  if (!api() || !mediaRoot || !handle) return '';
  try {
    const parts = await mediaRoot.resolve?.(handle as FileSystemFileHandle);
    if (!parts) return '';
    const rootAbs = await getFolderAbsolutePath(mediaRoot, false);
    return rootAbs ? joinAbsolute(rootAbs, parts.join('/')) : '';
  } catch {
    return '';
  }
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

/**
 * Brings the phone's watch progress into this folder's records (newest wins)
 * and returns the records that changed, with paths relative to the folder.
 */
export async function pullSharedProgress(
  rootHandle: ExtendedFileSystemDirectoryHandle
): Promise<Array<{ path: string; position: number; duration: number; updatedAt: number }>> {
  const bridge = api();
  if (!bridge?.progress) return [];
  const rootAbs = await getFolderAbsolutePath(rootHandle, false);
  if (!rootAbs) return [];
  const all = await bridge.progress.list(rootAbs);
  const sep = rootAbs.includes('\\') ? '\\' : '/';
  const prefix = rootAbs.endsWith(sep) ? rootAbs : rootAbs + sep;
  const out = [];
  for (const [abs, rec] of Object.entries(all)) {
    if (!abs.toLowerCase().startsWith(prefix.toLowerCase())) continue;
    out.push({ path: abs.slice(prefix.length).split(sep).join('/'), ...rec });
  }
  return out;
}

/** Sends a progress change made on the computer to the shared record. */
export async function pushSharedProgress(
  rootHandle: ExtendedFileSystemDirectoryHandle,
  relPath: string,
  rec: { position: number; duration: number; updatedAt: number } | null
): Promise<void> {
  const bridge = api();
  if (!bridge?.progress) return;
  const rootAbs = await getFolderAbsolutePath(rootHandle, false);
  if (!rootAbs) return;
  await bridge.progress.put(joinAbsolute(rootAbs, relPath), rec);
}

/** Installed app: lets the phone open the Organizador (finds the folder's real path once). */
export async function shareOrganizerWithPhone(folder: ExtendedFileSystemDirectoryHandle): Promise<void> {
  const desk = api();
  if (!desk?.remote?.setOrganizer) return;
  try {
    const abs = await desk.resolveFolder(folder.name, ['organizador.json'], false);
    if (abs) await desk.remote.setOrganizer(abs);
  } catch {
    // the phone just won't see the organizer
  }
}

/** Fast native filesystem API exposed by the Electron desktop app (null in browsers). */
export function getNativeFsApi(): NativeFsApi | null {
  return api()?.nativeFs ?? null;
}

/**
 * Installed app: size and date of every file of a folder in one call, much
 * cheaper than asking the browser file by file. Null when unavailable.
 */
export async function nativeFolderMetadata(
  rootHandle: ExtendedFileSystemDirectoryHandle,
  relDir: string
): Promise<Map<string, { size: number; lastModified: number; createdAt?: number }> | null> {
  const nfs = getNativeFsApi();
  if (!nfs) return null;
  try {
    const rootAbs = await getFolderAbsolutePath(rootHandle, false);
    if (!rootAbs) return null;
    const items = await nfs.listDir(joinAbsolute(rootAbs, relDir));
    return new Map(
      items
        .filter((i) => !i.isSymlink)
        .map((i) => [i.name, { size: i.size, lastModified: i.lastModified, createdAt: i.createdAt }])
    );
  } catch {
    return null;
  }
}

/**
 * In the installed desktop app, extracts `.rar`, `.7z`, `.tar`, `.tar.gz`, `.zip`
 * directly on disk using native system tools (7-Zip / UnRAR / tar).
 */
export async function nativeExtractArchiveToFolder(
  rootHandle: ExtendedFileSystemDirectoryHandle,
  archiveRelPath: string,
  destRelFolder: string,
  password?: string
): Promise<{ ok: boolean; tool?: string; error?: string; needsPassword?: boolean; conflict?: boolean; conflicts?: string[] }> {
  const nfs = getNativeFsApi();
  if (!nfs) {
    return { ok: false, error: 'Extração nativa disponível apenas no aplicativo desktop.' };
  }
  const rootAbs = await getFolderAbsolutePath(rootHandle, false);
  if (!rootAbs) {
    return { ok: false, error: 'Caminho absoluto da pasta conectada não resolvido.' };
  }
  const archiveAbs = joinAbsolute(rootAbs, archiveRelPath);
  const destAbs = joinAbsolute(rootAbs, destRelFolder);
  return await nfs.extractArchive(archiveAbs, destAbs, password);
}

/** Connected folders whose path on disk is known; filled by getFolderAbsolutePath. */
const knownRoots = new Set<ExtendedFileSystemDirectoryHandle>();
const provenRoots = new WeakMap<object, Promise<string>>();

/**
 * Path of a connected folder, proven by writing a marker through the browser and
 * finding it on disk. Two folders with the same name (a backup) must never be
 * mistaken for each other when writing.
 */
function provenRootPath(root: ExtendedFileSystemDirectoryHandle): Promise<string> {
  let proven = provenRoots.get(root);
  if (!proven) {
    proven = (async () => {
      const nfs = getNativeFsApi();
      const abs = await getFolderAbsolutePath(root, false);
      if (!nfs || !abs) return '';
      const marker = `.ld-probe-${Math.random().toString(36).slice(2, 10)}`;
      await root.getFileHandle(marker, { create: true });
      try {
        await nfs.stat(joinAbsolute(abs, marker));
        return abs;
      } finally {
        await root.removeEntry(marker).catch(() => {});
      }
    })().catch(() => '');
    provenRoots.set(root, proven);
  }
  return proven;
}

async function pathInKnownRoot(
  handle: ExtendedFileSystemDirectoryHandle | ExtendedFileSystemFileHandle
): Promise<string> {
  for (const root of knownRoots) {
    const parts = await root.resolve(handle).catch(() => null);
    if (!parts) continue;
    const abs = await provenRootPath(root);
    if (abs) return joinAbsolute(abs, parts.join('/'));
  }
  return '';
}

/**
 * Installed app: copies a file with the operating system, far cheaper than
 * streaming it through the browser. Never overwrites. False means "use the
 * browser path instead". `onProgress` is given for large files.
 */
export async function copyWithNativeFs(
  source: ExtendedFileSystemFileHandle,
  targetDir: ExtendedFileSystemDirectoryHandle,
  targetName: string,
  options?: { onProgress?: (delta: number) => void; signal?: AbortSignal }
): Promise<boolean> {
  const nfs = getNativeFsApi();
  if (!nfs) return false;
  try {
    const [from, toDir] = await Promise.all([pathInKnownRoot(source), pathInKnownRoot(targetDir)]);
    if (!from || !toDir || options?.signal?.aborted) return false;
    const to = joinAbsolute(toDir, targetName);
    if (!options?.onProgress) return (await nfs.copyFile(from, to)).ok;
    if (!nfs.copyFileLarge) return false;
    const job = nfs.copyFileLarge(from, to, options.onProgress);
    const cancel = () => void job.cancel();
    options.signal?.addEventListener('abort', cancel, { once: true });
    try {
      return (await job.done).ok;
    } finally {
      options.signal?.removeEventListener('abort', cancel);
    }
  } catch {
    return false;
  }
}

/**
 * Installed app: moves or renames a whole folder in one step (the browser has no
 * way to). Never overwrites. False means "use the browser path instead", which
 * also covers another drive and a file held open by another program.
 */
export async function moveFolderWithNativeFs(
  source: ExtendedFileSystemDirectoryHandle,
  targetParentDir: ExtendedFileSystemDirectoryHandle,
  targetName: string
): Promise<boolean> {
  const nfs = getNativeFsApi();
  if (!nfs) return false;
  try {
    const [from, toDir] = await Promise.all([pathInKnownRoot(source), pathInKnownRoot(targetParentDir)]);
    if (!from || !toDir) return false;
    return (await nfs.rename(from, joinAbsolute(toDir, targetName))).ok;
  } catch {
    return false;
  }
}

/** Opens a file of the connected folder with the program Windows uses for it. */
export async function openFromMediaRoot(relPath: string): Promise<{ result: SystemOpenResult; message?: string }> {
  return mediaRoot ? openInSystem(mediaRoot, relPath, 'open') : { result: 'error' };
}

/** The installed program's optional mpv player (opt-in only; the viewer is the default). */
export interface PlayerApi {
  available: () => Promise<boolean>;
  open: (files: { path: string; start: number }[], index: number, tag: string) => Promise<{ ok: boolean; error?: string; kept?: number[] }>;
  onProgress: (cb: (p: { tag: string; index: number; position: number; duration: number }) => void) => () => void;
}

export function getPlayerApi(): PlayerApi | null {
  if (typeof window === 'undefined') return null;
  return (api() as unknown as { player?: PlayerApi } | null)?.player ?? null;
}

export function getMediaRoot(): ExtendedFileSystemDirectoryHandle | null {
  return mediaRoot;
}
