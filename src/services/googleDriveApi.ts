const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

export const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
export const DRIVE_SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';

export type DriveSection =
  | 'my-drive'
  | 'shared-drives'
  | 'shared'
  | 'starred'
  | 'recent'
  | 'trash';

export type DriveSearchMode = 'name' | 'fullText';

export type DriveFileCategory =
  | 'all'
  | 'folder'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'pdf'
  | 'image'
  | 'video'
  | 'audio';

export type DriveSortOption =
  | 'folder_name'
  | 'modified_desc'
  | 'name_asc'
  | 'size_desc';

export type DriveModifiedPeriod = 'all' | 'today' | '7d' | '30d' | 'year';

export type DriveOwnerFilter = 'all' | 'me' | 'others';

export type GoogleWorkspaceCreateKind = 'doc' | 'sheet' | 'slide';

export type DriveKind =
  | 'folder'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'pdf'
  | 'image'
  | 'video'
  | 'audio'
  | 'archive'
  | 'code'
  | 'other';

export interface DriveOwner {
  displayName?: string;
  emailAddress?: string;
  photoLink?: string;
}

export interface DriveCapabilities {
  canEdit?: boolean;
  canDelete?: boolean;
  canTrash?: boolean;
  canRename?: boolean;
  canMoveItemWithinDrive?: boolean;
}

export interface DriveShortcutDetails {
  targetId?: string;
  targetMimeType?: string;
}

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  createdTime?: string;
  modifiedTime?: string;
  viewedByMeTime?: string;
  fileExtension?: string;
  md5Checksum?: string;
  description?: string;
  starred?: boolean;
  trashed?: boolean;
  parents?: string[];
  driveId?: string;
  shortcutDetails?: DriveShortcutDetails;
  webViewLink?: string;
  iconLink?: string;
  thumbnailLink?: string;
  owners?: DriveOwner[];
  capabilities?: DriveCapabilities;
}

export interface SharedDriveInfo {
  id: string;
  name: string;
  colorRgb?: string;
  backgroundImageLink?: string;
  createdTime?: string;
}

export interface DriveRevision {
  id: string;
  modifiedTime?: string;
  mimeType?: string;
  size?: string;
  originalFilename?: string;
  keepForever?: boolean;
  lastModifyingUser?: {
    displayName?: string;
    emailAddress?: string;
    photoLink?: string;
  };
}

export interface DriveQuota {
  limit: number;
  usage: number;
  usageInDrive: number;
  usageInDriveTrash: number;
}

export interface DriveAbout {
  user: {
    displayName: string;
    emailAddress: string;
    photoLink?: string;
  };
  storageQuota: DriveQuota;
}

export interface DriveListResult {
  files: DriveFile[];
  nextPageToken?: string;
}

export interface WorkspaceExportOption {
  mimeType: string;
  extension: string;
  label: string;
}

export class DriveAuthError extends Error {
  constructor(message = 'Sessão do Google Drive expirada. Conecte novamente.') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

export class DriveApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'DriveApiError';
    this.status = status;
  }
}

const FILE_FIELDS =
  'id,name,mimeType,size,createdTime,modifiedTime,viewedByMeTime,fileExtension,md5Checksum,description,starred,trashed,parents,driveId,shortcutDetails(targetId,targetMimeType),webViewLink,iconLink,thumbnailLink,owners(displayName,emailAddress),capabilities(canEdit,canDelete,canTrash,canRename,canMoveItemWithinDrive)';

export function isDriveShortcut(
  fileOrMime: Pick<DriveFile, 'mimeType'> | string
): boolean {
  const mime = typeof fileOrMime === 'string' ? fileOrMime : fileOrMime.mimeType;
  return mime === DRIVE_SHORTCUT_MIME;
}

export function getEffectiveDriveMime(
  fileOrMime: Pick<DriveFile, 'mimeType' | 'shortcutDetails'> | string
): string {
  if (typeof fileOrMime === 'string') return fileOrMime;
  if (
    fileOrMime.mimeType === DRIVE_SHORTCUT_MIME &&
    fileOrMime.shortcutDetails?.targetMimeType
  ) {
    return fileOrMime.shortcutDetails.targetMimeType;
  }
  return fileOrMime.mimeType;
}

export function isDriveFolder(
  fileOrMime: Pick<DriveFile, 'mimeType' | 'shortcutDetails'> | string
): boolean {
  const mime = getEffectiveDriveMime(fileOrMime);
  return mime === DRIVE_FOLDER_MIME;
}

export function isGoogleWorkspaceDoc(mimeType: string): boolean {
  return (
    mimeType.startsWith('application/vnd.google-apps.') &&
    mimeType !== DRIVE_FOLDER_MIME &&
    mimeType !== DRIVE_SHORTCUT_MIME
  );
}

export function getWorkspaceExportOptions(mimeType: string): WorkspaceExportOption[] {
  switch (mimeType) {
    case 'application/vnd.google-apps.document':
      return [
        {
          mimeType:
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          extension: 'docx',
          label: 'Word (.docx)',
        },
        { mimeType: 'application/pdf', extension: 'pdf', label: 'PDF (.pdf)' },
        { mimeType: 'text/plain', extension: 'txt', label: 'Texto (.txt)' },
      ];
    case 'application/vnd.google-apps.spreadsheet':
      return [
        {
          mimeType:
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          extension: 'xlsx',
          label: 'Excel (.xlsx)',
        },
        { mimeType: 'application/pdf', extension: 'pdf', label: 'PDF (.pdf)' },
        { mimeType: 'text/csv', extension: 'csv', label: 'CSV (.csv)' },
      ];
    case 'application/vnd.google-apps.presentation':
      return [
        {
          mimeType:
            'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          extension: 'pptx',
          label: 'PowerPoint (.pptx)',
        },
        { mimeType: 'application/pdf', extension: 'pdf', label: 'PDF (.pdf)' },
      ];
    case 'application/vnd.google-apps.drawing':
      return [
        { mimeType: 'image/png', extension: 'png', label: 'PNG (.png)' },
        { mimeType: 'application/pdf', extension: 'pdf', label: 'PDF (.pdf)' },
      ];
    case 'application/vnd.google-apps.script':
      return [
        {
          mimeType: 'application/vnd.google-apps.script+json',
          extension: 'json',
          label: 'JSON (.json)',
        },
      ];
    default:
      if (isGoogleWorkspaceDoc(mimeType)) {
        return [{ mimeType: 'application/pdf', extension: 'pdf', label: 'PDF (.pdf)' }];
      }
      return [];
  }
}

export function getWorkspaceExportTarget(
  mimeType: string,
  preferPdf = false
): WorkspaceExportOption | null {
  const options = getWorkspaceExportOptions(mimeType);
  if (options.length === 0) return null;
  if (preferPdf) {
    const pdf = options.find((opt) => opt.mimeType === 'application/pdf');
    if (pdf) return pdf;
  }
  return options[0];
}

export function classifyDriveMime(mimeType: string): {
  kind: DriveKind;
  label: string;
} {
  if (mimeType === DRIVE_FOLDER_MIME) {
    return { kind: 'folder', label: 'Pasta' };
  }
  if (
    mimeType === 'application/vnd.google-apps.document' ||
    mimeType === 'application/msword' ||
    mimeType ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mimeType === 'application/vnd.oasis.opendocument.text'
  ) {
    return { kind: 'document', label: 'Documento' };
  }
  if (
    mimeType === 'application/vnd.google-apps.spreadsheet' ||
    mimeType === 'application/vnd.ms-excel' ||
    mimeType ===
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    mimeType === 'text/csv'
  ) {
    return { kind: 'spreadsheet', label: 'Planilha' };
  }
  if (
    mimeType === 'application/vnd.google-apps.presentation' ||
    mimeType === 'application/vnd.ms-powerpoint' ||
    mimeType ===
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ) {
    return { kind: 'presentation', label: 'Apresentação' };
  }
  if (mimeType === 'application/pdf') {
    return { kind: 'pdf', label: 'PDF' };
  }
  if (mimeType.startsWith('image/')) {
    return { kind: 'image', label: 'Imagem' };
  }
  if (mimeType.startsWith('video/')) {
    return { kind: 'video', label: 'Vídeo' };
  }
  if (mimeType.startsWith('audio/')) {
    return { kind: 'audio', label: 'Áudio' };
  }
  if (
    mimeType.includes('zip') ||
    mimeType.includes('rar') ||
    mimeType.includes('tar') ||
    mimeType.includes('7z') ||
    mimeType.includes('gzip')
  ) {
    return { kind: 'archive', label: 'Compactado' };
  }
  if (
    mimeType.startsWith('text/') ||
    mimeType === 'application/json' ||
    mimeType === 'application/xml' ||
    mimeType === 'application/javascript'
  ) {
    return { kind: 'code', label: 'Texto / Código' };
  }
  return { kind: 'other', label: 'Arquivo' };
}

export function escapeDriveQueryValue(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function computeDriveModifiedCutoffIso(
  period: DriveModifiedPeriod,
  nowMs = Date.now()
): string | null {
  if (period === 'all') return null;
  const base = new Date(nowMs);
  if (period === 'today') {
    const startOfToday = new Date(
      base.getFullYear(),
      base.getMonth(),
      base.getDate(),
      0,
      0,
      0,
      0
    );
    return new Date(startOfToday.getTime() - 1).toISOString();
  }
  if (period === '7d') {
    return new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString();
  }
  if (period === '30d') {
    return new Date(nowMs - 30 * 24 * 60 * 60 * 1000).toISOString();
  }
  if (period === 'year') {
    const startOfYear = new Date(base.getFullYear(), 0, 1, 0, 0, 0, 0);
    return new Date(startOfYear.getTime() - 1).toISOString();
  }
  return null;
}

export function buildDriveListQuery(opts: {
  section: DriveSection;
  folderId?: string;
  search?: string;
  searchMode?: DriveSearchMode;
  category?: DriveFileCategory;
  modifiedPeriod?: DriveModifiedPeriod;
  ownerFilter?: DriveOwnerFilter;
  nowMs?: number;
}): string {
  const parts: string[] = [];
  const trimmedSearch = (opts.search ?? '').trim();
  const folderId = opts.folderId || 'root';
  const searchMode: DriveSearchMode = opts.searchMode ?? 'name';

  if (trimmedSearch) {
    const safeSearch = escapeDriveQueryValue(trimmedSearch);
    if (opts.section === 'trash') {
      parts.push('trashed = true');
    } else {
      parts.push('trashed = false');
      if (opts.section === 'shared') {
        parts.push('sharedWithMe = true');
      } else if (opts.section === 'starred') {
        parts.push('starred = true');
      }
    }
    if (searchMode === 'fullText') {
      parts.push(`(name contains '${safeSearch}' or fullText contains '${safeSearch}')`);
    } else {
      parts.push(`name contains '${safeSearch}'`);
    }
  } else {
    switch (opts.section) {
      case 'my-drive':
      case 'shared-drives':
        parts.push(`'${escapeDriveQueryValue(folderId)}' in parents`);
        parts.push('trashed = false');
        break;
      case 'shared':
        parts.push('sharedWithMe = true');
        parts.push('trashed = false');
        break;
      case 'starred':
        parts.push('starred = true');
        parts.push('trashed = false');
        break;
      case 'recent':
        parts.push('trashed = false');
        parts.push(`mimeType != '${DRIVE_FOLDER_MIME}'`);
        break;
      case 'trash':
        parts.push('trashed = true');
        break;
    }
  }

  switch (opts.category) {
    case 'folder':
      parts.push(`mimeType = '${DRIVE_FOLDER_MIME}'`);
      break;
    case 'document':
      parts.push(
        "(mimeType = 'application/vnd.google-apps.document' or mimeType = 'application/msword' or mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')"
      );
      break;
    case 'spreadsheet':
      parts.push(
        "(mimeType = 'application/vnd.google-apps.spreadsheet' or mimeType = 'application/vnd.ms-excel' or mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' or mimeType = 'text/csv')"
      );
      break;
    case 'presentation':
      parts.push(
        "(mimeType = 'application/vnd.google-apps.presentation' or mimeType = 'application/vnd.ms-powerpoint' or mimeType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation')"
      );
      break;
    case 'pdf':
      parts.push("mimeType = 'application/pdf'");
      break;
    case 'image':
      parts.push("mimeType contains 'image/'");
      break;
    case 'video':
      parts.push("mimeType contains 'video/'");
      break;
    case 'audio':
      parts.push("mimeType contains 'audio/'");
      break;
    case 'all':
    default:
      break;
  }

  if (opts.modifiedPeriod && opts.modifiedPeriod !== 'all') {
    const cutoff = computeDriveModifiedCutoffIso(opts.modifiedPeriod, opts.nowMs);
    if (cutoff) {
      parts.push(`modifiedTime > '${cutoff}'`);
    }
  }

  if (opts.ownerFilter === 'me') {
    parts.push("'me' in owners");
  } else if (opts.ownerFilter === 'others') {
    parts.push("not 'me' in owners");
  }

  return parts.join(' and ');
}

export function buildDriveOrderBy(
  sort: DriveSortOption,
  section: DriveSection
): string {
  if (section === 'recent' && sort === 'folder_name') {
    return 'viewedByMeTime desc, modifiedTime desc';
  }
  switch (sort) {
    case 'modified_desc':
      return 'folder, modifiedTime desc';
    case 'name_asc':
      return 'name_natural';
    case 'size_desc':
      return 'quotaBytesUsed desc';
    case 'folder_name':
    default:
      return 'folder, name_natural';
  }
}

export function formatDriveQuotaPercent(
  usage: number,
  limit: number
): number | null {
  if (!Number.isFinite(limit) || limit <= 0) return null;
  if (!Number.isFinite(usage) || usage <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((usage / limit) * 1000) / 10));
}

export function sanitizeDownloadFilename(
  name: string,
  extension?: string
): string {
  const cleaned = name.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'arquivo';
  if (!extension) return cleaned;
  const normalizedExt = extension.startsWith('.') ? extension.slice(1) : extension;
  if (cleaned.toLowerCase().endsWith(`.${normalizedExt.toLowerCase()}`)) {
    return cleaned;
  }
  return `${cleaned}.${normalizedExt}`;
}

export const DRIVE_INSUFFICIENT_SCOPE_MESSAGE =
  'A permissão do Google Drive não foi concedida. Desconecte e conecte de novo, marcando a opção de acesso ao Google Drive na tela do Google.';

/** 403 da Drive API quando o token não tem o escopo do Drive. */
export function isInsufficientScopeError(
  status: number,
  message: string,
  reason?: string
): boolean {
  if (status !== 403) return false;
  return (
    reason === 'insufficientPermissions' ||
    /insufficient authentication scopes/i.test(message)
  );
}

async function parseErrorResponse(res: Response): Promise<never> {
  if (res.status === 401) {
    throw new DriveAuthError();
  }
  let message = `Erro ${res.status} na API do Google Drive.`;
  let reason: string | undefined;
  try {
    const json = (await res.json()) as {
      error?: {
        message?: string;
        errors?: Array<{ reason?: string }>;
        status?: string;
      };
    };
    if (json?.error?.message) {
      message = json.error.message;
    }
    reason = json?.error?.errors?.[0]?.reason;
  } catch {
    // Keep fallback status message
  }
  if (isInsufficientScopeError(res.status, message, reason)) {
    // Trata como sessão inválida: a tela orienta reconectar (e a
    // renovação invalida a sessão salva) em vez de mostrar pasta vazia
    // com a mensagem crua em inglês do Google.
    throw new DriveAuthError(DRIVE_INSUFFICIENT_SCOPE_MESSAGE);
  }
  throw new DriveApiError(res.status, message);
}

async function driveFetchJson<T>(
  token: string,
  url: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    await parseErrorResponse(res);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

export async function fetchDriveAbout(token: string): Promise<DriveAbout> {
  const params = new URLSearchParams({
    fields:
      'user(displayName,emailAddress,photoLink),storageQuota(limit,usage,usageInDrive,usageInDriveTrash)',
  });
  const data = await driveFetchJson<{
    user?: { displayName?: string; emailAddress?: string; photoLink?: string };
    storageQuota?: {
      limit?: string;
      usage?: string;
      usageInDrive?: string;
      usageInDriveTrash?: string;
    };
  }>(token, `${DRIVE_API_BASE}/about?${params.toString()}`);

  return {
    user: {
      displayName: data.user?.displayName || 'Conta Google',
      emailAddress: data.user?.emailAddress || '',
      photoLink: data.user?.photoLink,
    },
    storageQuota: {
      limit: Number(data.storageQuota?.limit ?? 0),
      usage: Number(data.storageQuota?.usage ?? 0),
      usageInDrive: Number(data.storageQuota?.usageInDrive ?? 0),
      usageInDriveTrash: Number(data.storageQuota?.usageInDriveTrash ?? 0),
    },
  };
}

export async function listSharedDrives(
  token: string,
  opts?: { signal?: AbortSignal }
): Promise<SharedDriveInfo[]> {
  const params = new URLSearchParams({
    pageSize: '50',
    fields: 'drives(id,name,colorRgb,backgroundImageLink,createdTime)',
  });
  const data = await driveFetchJson<{ drives?: SharedDriveInfo[] }>(
    token,
    `${DRIVE_API_BASE}/drives?${params.toString()}`,
    { signal: opts?.signal }
  );
  return data.drives ?? [];
}

export async function getDriveFileMetadata(
  token: string,
  fileId: string
): Promise<DriveFile> {
  const params = new URLSearchParams({
    fields: FILE_FIELDS,
    supportsAllDrives: 'true',
  });
  return driveFetchJson<DriveFile>(
    token,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`
  );
}

export async function listDriveFiles(
  token: string,
  opts: {
    section: DriveSection;
    folderId?: string;
    driveId?: string;
    search?: string;
    searchMode?: DriveSearchMode;
    category?: DriveFileCategory;
    modifiedPeriod?: DriveModifiedPeriod;
    ownerFilter?: DriveOwnerFilter;
    sort?: DriveSortOption;
    pageSize?: number;
    pageToken?: string;
    signal?: AbortSignal;
  }
): Promise<DriveListResult> {
  const q = buildDriveListQuery({
    section: opts.section,
    folderId: opts.folderId,
    search: opts.search,
    searchMode: opts.searchMode,
    category: opts.category,
    modifiedPeriod: opts.modifiedPeriod,
    ownerFilter: opts.ownerFilter,
  });

  const params = new URLSearchParams({
    q,
    pageSize: String(opts.pageSize ?? 50),
    fields: `nextPageToken,files(${FILE_FIELDS})`,
    orderBy: buildDriveOrderBy(opts.sort ?? 'folder_name', opts.section),
    spaces: 'drive',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  if (opts.driveId) {
    params.set('corpora', 'drive');
    params.set('driveId', opts.driveId);
  }

  if (opts.pageToken) {
    params.set('pageToken', opts.pageToken);
  }

  const data = await driveFetchJson<{
    files?: DriveFile[];
    nextPageToken?: string;
  }>(token, `${DRIVE_API_BASE}/files?${params.toString()}`, {
    signal: opts.signal,
  });

  return {
    files: data.files ?? [],
    nextPageToken: data.nextPageToken,
  };
}

export async function listDriveFolders(
  token: string,
  parentId = 'root',
  driveId?: string
): Promise<DriveFile[]> {
  const q = `'${escapeDriveQueryValue(parentId)}' in parents and mimeType = '${DRIVE_FOLDER_MIME}' and trashed = false`;
  const params = new URLSearchParams({
    q,
    pageSize: '100',
    fields: 'files(id,name,mimeType,parents,driveId)',
    orderBy: 'name_natural',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });
  if (driveId) {
    params.set('corpora', 'drive');
    params.set('driveId', driveId);
  }
  const data = await driveFetchJson<{ files?: DriveFile[] }>(
    token,
    `${DRIVE_API_BASE}/files?${params.toString()}`
  );
  return data.files ?? [];
}

export async function createDriveFolder(
  token: string,
  name: string,
  parentId = 'root'
): Promise<DriveFile> {
  const params = new URLSearchParams({
    fields: FILE_FIELDS,
    supportsAllDrives: 'true',
  });
  return driveFetchJson<DriveFile>(
    token,
    `${DRIVE_API_BASE}/files?${params.toString()}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: name.trim(),
        mimeType: DRIVE_FOLDER_MIME,
        parents: [parentId],
      }),
    }
  );
}

const WORKSPACE_MIME_BY_KIND: Record<GoogleWorkspaceCreateKind, string> = {
  doc: 'application/vnd.google-apps.document',
  sheet: 'application/vnd.google-apps.spreadsheet',
  slide: 'application/vnd.google-apps.presentation',
};

export async function createGoogleWorkspaceFile(
  token: string,
  opts: {
    name: string;
    kind: GoogleWorkspaceCreateKind;
    parentId?: string;
  }
): Promise<DriveFile> {
  const params = new URLSearchParams({
    fields: FILE_FIELDS,
    supportsAllDrives: 'true',
  });
  return driveFetchJson<DriveFile>(
    token,
    `${DRIVE_API_BASE}/files?${params.toString()}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: opts.name.trim(),
        mimeType: WORKSPACE_MIME_BY_KIND[opts.kind],
        parents: [opts.parentId || 'root'],
      }),
    }
  );
}

export interface DriveCollectedTreeFile {
  file: DriveFile;
  /** Relative folder path inside the downloaded bundle (empty string at root, or "Subpasta/Aninhada"). */
  relativeDir: string;
}

/**
 * Recursively collects files inside selected Drive files and folders so whole
 * folders can be exported into a structured `.ZIP` archive.
 */
export async function collectDriveFilesRecursive(
  token: string,
  rootItems: DriveFile[],
  opts?: {
    maxFiles?: number;
    driveId?: string;
    signal?: AbortSignal;
    onProgress?: (scannedCount: number, currentFolderName: string) => void;
  }
): Promise<DriveCollectedTreeFile[]> {
  const maxFiles = Math.min(1000, Math.max(10, opts?.maxFiles ?? 500));
  const results: DriveCollectedTreeFile[] = [];
  const visitedFolders = new Set<string>();

  const sanitizeSegment = (raw: string): string =>
    raw.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'pasta';

  const walkFolder = async (
    folderId: string,
    folderName: string,
    relDir: string,
    driveId?: string
  ): Promise<void> => {
    if (opts?.signal?.aborted || results.length >= maxFiles) return;
    if (visitedFolders.has(folderId)) return;
    visitedFolders.add(folderId);

    let pageToken: string | undefined;
    do {
      if (opts?.signal?.aborted || results.length >= maxFiles) break;
      const res = await listDriveFiles(token, {
        section: driveId ? 'shared-drives' : 'my-drive',
        folderId,
        driveId,
        sort: 'folder_name',
        pageSize: 100,
        pageToken,
      });

      for (const item of res.files) {
        if (opts?.signal?.aborted || results.length >= maxFiles) break;
        if (item.trashed) continue;
        if (isDriveFolder(item)) {
          const targetId = item.shortcutDetails?.targetId || item.id;
          const nextDir = relDir
            ? `${relDir}/${sanitizeSegment(item.name)}`
            : sanitizeSegment(item.name);
          await walkFolder(targetId, item.name, nextDir, item.driveId || driveId);
        } else {
          results.push({ file: item, relativeDir: relDir });
          opts?.onProgress?.(results.length, folderName);
        }
      }
      pageToken = res.nextPageToken;
    } while (pageToken);
  };

  for (const item of rootItems) {
    if (opts?.signal?.aborted || results.length >= maxFiles) break;
    if (item.trashed) continue;
    if (isDriveFolder(item)) {
      const targetId = item.shortcutDetails?.targetId || item.id;
      await walkFolder(
        targetId,
        item.name,
        sanitizeSegment(item.name),
        item.driveId || opts?.driveId
      );
    } else {
      results.push({ file: item, relativeDir: '' });
      opts?.onProgress?.(results.length, item.name);
    }
  }

  return results;
}

const RESUMABLE_THRESHOLD_BYTES = 4 * 1024 * 1024; // 4 MB
const RESUMABLE_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB (multiple of 256 KB)

export interface DriveUploadOptions {
  signal?: AbortSignal;
  onBytesProgress?: (sentBytes: number, totalBytes: number) => void;
}

function createAbortError(): Error {
  const err = new Error('Envio cancelado pelo usuário.');
  err.name = 'AbortError';
  return err;
}

async function queryResumableOffset(
  uploadUri: string,
  totalSize: number,
  signal?: AbortSignal
): Promise<number> {
  const res = await fetch(uploadUri, {
    method: 'PUT',
    headers: {
      'Content-Range': `bytes */${totalSize}`,
    },
    signal,
  });
  if (res.status === 308) {
    const range = res.headers.get('Range');
    if (range) {
      const match = /bytes=0-(\d+)/i.exec(range);
      if (match) return Number(match[1]) + 1;
    }
    return 0;
  }
  if (res.status === 401) throw new DriveAuthError();
  if (res.status === 404 || res.status === 410) {
    throw new DriveApiError(
      res.status,
      'Sessão de envio retomável expirou. Tente enviar novamente.'
    );
  }
  return 0;
}

function sendChunkWithXhr(opts: {
  uploadUri: string;
  chunk: Blob;
  start: number;
  end: number;
  total: number;
  mimeType: string;
  signal?: AbortSignal;
  onChunkProgress?: (loadedInChunk: number) => void;
}): Promise<{ status: number; responseText: string; rangeHeader: string | null }> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(createAbortError());
      return;
    }

    const xhr = new XMLHttpRequest();
    const onAbort = () => {
      xhr.abort();
      reject(createAbortError());
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    const cleanup = () => {
      opts.signal?.removeEventListener('abort', onAbort);
    };

    xhr.open('PUT', opts.uploadUri);
    xhr.setRequestHeader('Content-Type', opts.mimeType);
    xhr.setRequestHeader(
      'Content-Range',
      `bytes ${opts.start}-${opts.end}/${opts.total}`
    );

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        opts.onChunkProgress?.(ev.loaded);
      }
    };

    xhr.onload = () => {
      cleanup();
      resolve({
        status: xhr.status,
        responseText: xhr.responseText,
        rangeHeader: xhr.getResponseHeader('Range'),
      });
    };

    xhr.onerror = () => {
      cleanup();
      reject(new DriveApiError(0, 'Oscilação de rede durante envio de bloco.'));
    };

    xhr.onabort = () => {
      cleanup();
      reject(createAbortError());
    };

    xhr.send(opts.chunk);
  });
}

async function uploadDriveFileResumable(
  token: string,
  file: File,
  parentId: string,
  onProgress?: (percent: number) => void,
  opts?: DriveUploadOptions
): Promise<DriveFile> {
  const signal = opts?.signal;
  if (signal?.aborted) throw createAbortError();

  const mimeType = file.type || 'application/octet-stream';
  const initParams = new URLSearchParams({
    uploadType: 'resumable',
    fields: FILE_FIELDS,
    supportsAllDrives: 'true',
  });

  const initRes = await fetch(
    `${DRIVE_UPLOAD_BASE}/files?${initParams.toString()}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(file.size),
      },
      body: JSON.stringify({
        name: file.name,
        parents: [parentId],
      }),
      signal,
    }
  );

  if (!initRes.ok) {
    await parseErrorResponse(initRes);
  }

  const uploadUri = initRes.headers.get('Location');
  if (!uploadUri) {
    throw new DriveApiError(
      500,
      'O Google Drive não retornou o endereço de envio retomável.'
    );
  }

  const total = file.size;
  let offset = 0;
  let consecutiveRetries = 0;

  while (offset < total) {
    if (signal?.aborted) throw createAbortError();

    const endExclusive = Math.min(offset + RESUMABLE_CHUNK_BYTES, total);
    const chunk = file.slice(offset, endExclusive);

    try {
      const result = await sendChunkWithXhr({
        uploadUri,
        chunk,
        start: offset,
        end: endExclusive - 1,
        total,
        mimeType,
        signal,
        onChunkProgress: (loadedInChunk) => {
          const sent = Math.min(total, offset + loadedInChunk);
          opts?.onBytesProgress?.(sent, total);
          onProgress?.(Math.min(99, Math.round((sent / total) * 100)));
        },
      });

      if (result.status === 200 || result.status === 201) {
        opts?.onBytesProgress?.(total, total);
        onProgress?.(100);
        return JSON.parse(result.responseText) as DriveFile;
      }

      if (result.status === 308) {
        consecutiveRetries = 0;
        if (result.rangeHeader) {
          const m = /bytes=0-(\d+)/i.exec(result.rangeHeader);
          offset = m ? Number(m[1]) + 1 : endExclusive;
        } else {
          offset = endExclusive;
        }
        opts?.onBytesProgress?.(offset, total);
        onProgress?.(Math.min(99, Math.round((offset / total) * 100)));
        continue;
      }

      if (result.status === 401) {
        throw new DriveAuthError();
      }

      if (
        (result.status >= 500 || result.status === 429) &&
        consecutiveRetries < 3
      ) {
        consecutiveRetries += 1;
        await new Promise((r) => setTimeout(r, 800 * consecutiveRetries));
        offset = await queryResumableOffset(uploadUri, total, signal);
        continue;
      }

      let msg = `Falha no envio retomável (HTTP ${result.status}).`;
      try {
        const parsed = JSON.parse(result.responseText) as {
          error?: { message?: string };
        };
        if (parsed?.error?.message) msg = parsed.error.message;
      } catch {
        // ignore
      }
      throw new DriveApiError(result.status, msg);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw err;
      if (err instanceof DriveAuthError) throw err;
      if (err instanceof DriveApiError && err.status >= 400 && err.status < 500 && err.status !== 429) {
        throw err;
      }
      if (consecutiveRetries < 3) {
        consecutiveRetries += 1;
        await new Promise((r) => setTimeout(r, 1000 * consecutiveRetries));
        offset = await queryResumableOffset(uploadUri, total, signal);
        continue;
      }
      throw err;
    }
  }

  throw new DriveApiError(500, 'Envio concluído sem resposta final do Google Drive.');
}

export async function uploadDriveFile(
  token: string,
  file: File,
  parentId = 'root',
  onProgress?: (percent: number) => void,
  opts?: DriveUploadOptions
): Promise<DriveFile> {
  if (opts?.signal?.aborted) throw createAbortError();

  // Use Resumable chunked uploads for files >= 4 MB so large videos/backups
  // can survive network hiccups and be cancelled cleanly.
  if (file.size >= RESUMABLE_THRESHOLD_BYTES) {
    return uploadDriveFileResumable(token, file, parentId, onProgress, opts);
  }

  const metadata = {
    name: file.name,
    parents: [parentId],
  };

  const boundary = `localdrive_boundary_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const metadataPart =
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${file.type || 'application/octet-stream'}\r\n\r\n`;
  const closingPart = `\r\n--${boundary}--`;

  const body = new Blob([metadataPart, file, closingPart], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const params = new URLSearchParams({
    uploadType: 'multipart',
    fields: FILE_FIELDS,
    supportsAllDrives: 'true',
  });

  return new Promise<DriveFile>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const onAbort = () => {
      xhr.abort();
      reject(createAbortError());
    };
    opts?.signal?.addEventListener('abort', onAbort, { once: true });
    const cleanup = () => {
      opts?.signal?.removeEventListener('abort', onAbort);
    };

    xhr.open('POST', `${DRIVE_UPLOAD_BASE}/files?${params.toString()}`);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader(
      'Content-Type',
      `multipart/related; boundary=${boundary}`
    );

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        const sent = Math.min(file.size, ev.loaded);
        opts?.onBytesProgress?.(sent, file.size);
        onProgress?.(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
      }
    };

    xhr.onload = () => {
      cleanup();
      if (xhr.status === 401) {
        reject(new DriveAuthError());
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        opts?.onBytesProgress?.(file.size, file.size);
        onProgress?.(100);
        try {
          resolve(JSON.parse(xhr.responseText) as DriveFile);
        } catch {
          reject(new DriveApiError(xhr.status, 'Resposta inválida ao enviar arquivo.'));
        }
        return;
      }
      let msg = `Falha ao enviar arquivo (HTTP ${xhr.status}).`;
      try {
        const parsed = JSON.parse(xhr.responseText) as {
          error?: { message?: string };
        };
        if (parsed?.error?.message) msg = parsed.error.message;
      } catch {
        // Ignore parse errors
      }
      reject(new DriveApiError(xhr.status, msg));
    };

    xhr.onerror = () => {
      cleanup();
      reject(new DriveApiError(0, 'Erro de rede ao enviar arquivo para o Google Drive.'));
    };

    xhr.onabort = () => {
      cleanup();
      reject(createAbortError());
    };

    xhr.send(body);
  });
}

export async function downloadDriveFileBlob(
  token: string,
  file: DriveFile,
  preferredExport?: WorkspaceExportOption,
  opts?: {
    signal?: AbortSignal;
    onProgress?: (loadedBytes: number, totalBytes: number) => void;
  }
): Promise<{ blob: Blob; filename: string; mimeType: string }> {
  const isWorkspace = isGoogleWorkspaceDoc(file.mimeType);
  let url: string;
  let filename = sanitizeDownloadFilename(file.name);
  let targetMime = file.mimeType;

  if (isWorkspace) {
    const target = preferredExport ?? getWorkspaceExportTarget(file.mimeType);
    if (!target) {
      throw new DriveApiError(
        400,
        'Este tipo de item do Google Workspace não suporta exportação direta.'
      );
    }
    const params = new URLSearchParams({ mimeType: target.mimeType });
    url = `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}/export?${params.toString()}`;
    filename = sanitizeDownloadFilename(file.name, target.extension);
    targetMime = target.mimeType;
  } else {
    url = `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`;
  }

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    signal: opts?.signal,
  });

  if (!res.ok) {
    await parseErrorResponse(res);
  }

  const contentLength =
    Number(res.headers.get('Content-Length')) || Number(file.size ?? 0) || 0;

  if (opts?.onProgress && res.body) {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loaded += value.byteLength;
        opts.onProgress(loaded, contentLength);
      }
    }
    const blobParts = chunks.map((chunk) => chunk.slice().buffer);
    const mime = res.headers.get('Content-Type') || targetMime;
    return {
      blob: new Blob(blobParts, { type: mime }),
      filename,
      mimeType: mime,
    };
  }

  const blob = await res.blob();
  return {
    blob,
    filename,
    mimeType: blob.type || targetMime,
  };
}

export async function listDriveFileRevisions(
  token: string,
  fileId: string
): Promise<DriveRevision[]> {
  const params = new URLSearchParams({
    pageSize: '100',
    fields:
      'revisions(id,modifiedTime,mimeType,size,originalFilename,keepForever,lastModifyingUser(displayName,emailAddress,photoLink))',
  });
  const data = await driveFetchJson<{ revisions?: DriveRevision[] }>(
    token,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/revisions?${params.toString()}`
  );
  return (data.revisions ?? []).slice().reverse();
}

export async function downloadDriveRevisionBlob(
  token: string,
  fileId: string,
  revisionId: string,
  fallbackMime = 'application/octet-stream'
): Promise<Blob> {
  const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/revisions/${encodeURIComponent(revisionId)}?alt=media`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    await parseErrorResponse(res);
  }
  const blob = await res.blob();
  return blob.type ? blob : new Blob([blob], { type: fallbackMime });
}

export async function renameDriveFile(
  token: string,
  fileId: string,
  newName: string
): Promise<DriveFile> {
  const params = new URLSearchParams({
    fields: FILE_FIELDS,
    supportsAllDrives: 'true',
  });
  return driveFetchJson<DriveFile>(
    token,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName.trim() }),
    }
  );
}

export async function toggleDriveStar(
  token: string,
  fileId: string,
  starred: boolean
): Promise<DriveFile> {
  const params = new URLSearchParams({
    fields: FILE_FIELDS,
    supportsAllDrives: 'true',
  });
  return driveFetchJson<DriveFile>(
    token,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ starred }),
    }
  );
}

export async function moveDriveFile(
  token: string,
  fileId: string,
  currentParents: string[],
  targetParentId: string
): Promise<DriveFile> {
  const params = new URLSearchParams({
    addParents: targetParentId,
    fields: FILE_FIELDS,
    supportsAllDrives: 'true',
  });
  const removeList = currentParents.filter((id) => id !== targetParentId);
  if (removeList.length > 0) {
    params.set('removeParents', removeList.join(','));
  }

  return driveFetchJson<DriveFile>(
    token,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }
  );
}

export async function trashDriveFile(
  token: string,
  fileId: string,
  trashed: boolean
): Promise<DriveFile> {
  const params = new URLSearchParams({
    fields: FILE_FIELDS,
    supportsAllDrives: 'true',
  });
  return driveFetchJson<DriveFile>(
    token,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed }),
    }
  );
}

export async function permanentlyDeleteDriveFile(
  token: string,
  fileId: string
): Promise<void> {
  await driveFetchJson<void>(
    token,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
    {
      method: 'DELETE',
    }
  );
}

export async function emptyDriveTrash(token: string): Promise<void> {
  await driveFetchJson<void>(token, `${DRIVE_API_BASE}/files/trash`, {
    method: 'DELETE',
  });
}

export async function copyDriveFile(
  token: string,
  fileId: string,
  opts?: { name?: string; parentId?: string }
): Promise<DriveFile> {
  const params = new URLSearchParams({
    fields: FILE_FIELDS,
    supportsAllDrives: 'true',
  });
  const body: Record<string, unknown> = {};
  if (opts?.name?.trim()) body.name = opts.name.trim();
  if (opts?.parentId) body.parents = [opts.parentId];

  return driveFetchJson<DriveFile>(
    token,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/copy?${params.toString()}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  );
}

/**
 * Ensures a nested relative folder path (e.g. "PDFs/2026") exists under rootParentId,
 * reusing existing subfolders case-insensitively and caching lookups.
 */
export async function ensureDriveFolderPath(
  token: string,
  rootParentId: string,
  relativeSubpath: string,
  folderCache: Map<string, string>
): Promise<string> {
  const clean = relativeSubpath
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..');

  if (clean.length === 0) return rootParentId;

  let currentParentId = rootParentId;
  for (const segment of clean) {
    const cacheKey = `${currentParentId}::${segment.toLowerCase()}`;
    const cached = folderCache.get(cacheKey);
    if (cached) {
      currentParentId = cached;
      continue;
    }

    const children = await listDriveFolders(token, currentParentId);
    for (const child of children) {
      folderCache.set(`${currentParentId}::${child.name.toLowerCase()}`, child.id);
    }

    const existing = folderCache.get(cacheKey);
    if (existing) {
      currentParentId = existing;
      continue;
    }

    const created = await createDriveFolder(token, segment, currentParentId);
    folderCache.set(cacheKey, created.id);
    currentParentId = created.id;
  }

  return currentParentId;
}

/**
 * Fetches up to `maxFiles` non-trashed files owned/accessible in Drive
 * for duplicate detection and storage breakdown analysis, reporting live progress.
 */
export async function listDriveFilesForAudit(
  token: string,
  opts?: {
    folderId?: string;
    maxFiles?: number;
    signal?: AbortSignal;
    onProgress?: (scannedCount: number) => void;
  }
): Promise<DriveFile[]> {
  const maxFiles = Math.min(1500, Math.max(50, opts?.maxFiles ?? 1200));
  const collected: DriveFile[] = [];
  let pageToken: string | undefined;

  const queryParts = [`trashed = false`, `mimeType != '${DRIVE_FOLDER_MIME}'`];
  if (opts?.folderId) {
    queryParts.unshift(`'${escapeDriveQueryValue(opts.folderId)}' in parents`);
  }
  const q = queryParts.join(' and ');

  while (collected.length < maxFiles) {
    if (opts?.signal?.aborted) break;
    const pageSize = Math.min(100, maxFiles - collected.length);
    const params = new URLSearchParams({
      q,
      pageSize: String(pageSize),
      fields: `nextPageToken,files(${FILE_FIELDS})`,
      orderBy: 'quotaBytesUsed desc',
      spaces: 'drive',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });
    if (pageToken) params.set('pageToken', pageToken);

    const data = await driveFetchJson<{
      files?: DriveFile[];
      nextPageToken?: string;
    }>(token, `${DRIVE_API_BASE}/files?${params.toString()}`, {
      signal: opts?.signal,
    });

    const batch = data.files ?? [];
    collected.push(...batch);
    opts?.onProgress?.(collected.length);
    pageToken = data.nextPageToken;
    if (!pageToken || batch.length === 0) break;
  }

  return collected;
}

/**
 * Updates the binary/text content of an existing Google Drive file (PATCH media upload).
 * Must ONLY be invoked after explicit user confirmation.
 */
export async function updateDriveFileContent(
  token: string,
  fileId: string,
  content: Blob | Uint8Array | string,
  mimeType = 'application/octet-stream'
): Promise<DriveFile> {
  const blob =
    content instanceof Blob
      ? content
      : content instanceof Uint8Array
        ? new Blob([content.slice().buffer], { type: mimeType })
        : new Blob([content], { type: mimeType });

  const params = new URLSearchParams({
    uploadType: 'media',
    fields: FILE_FIELDS,
    supportsAllDrives: 'true',
  });

  const res = await fetch(
    `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': blob.type || mimeType,
      },
      body: blob,
    }
  );

  if (!res.ok) {
    await parseErrorResponse(res);
  }
  return (await res.json()) as DriveFile;
}

/**
 * Uploads a Blob/File with an explicit filename and optional relative subfolder path
 * inside Google Drive, automatically creating any intermediate folders.
 */
export async function uploadDriveFileWithPath(
  token: string,
  file: File,
  baseParentId: string,
  relativePath?: string,
  folderCache?: Map<string, string>,
  onProgress?: (percent: number) => void,
  opts?: DriveUploadOptions
): Promise<DriveFile> {
  let targetParentId = baseParentId;
  if (relativePath) {
    const normalized = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = normalized.split('/').filter(Boolean);
    if (parts.length > 1) {
      const folderSubpath = parts.slice(0, -1).join('/');
      targetParentId = await ensureDriveFolderPath(
        token,
        baseParentId,
        folderSubpath,
        folderCache ?? new Map<string, string>()
      );
    }
  }
  return uploadDriveFile(token, file, targetParentId, onProgress, opts);
}

/**
 * Finds non-trashed files matching an exact name inside a given Drive parent folder.
 */
export async function findDriveFilesInFolder(
  token: string,
  parentId: string,
  opts?: { namePrefix?: string; exactName?: string }
): Promise<DriveFile[]> {
  const parts = [
    `'${escapeDriveQueryValue(parentId)}' in parents`,
    'trashed = false',
    `mimeType != '${DRIVE_FOLDER_MIME}'`,
  ];
  if (opts?.exactName) {
    parts.push(`name = '${escapeDriveQueryValue(opts.exactName)}'`);
  } else if (opts?.namePrefix) {
    parts.push(`name contains '${escapeDriveQueryValue(opts.namePrefix)}'`);
  }

  const params = new URLSearchParams({
    q: parts.join(' and '),
    pageSize: '50',
    fields: `files(${FILE_FIELDS})`,
    orderBy: 'modifiedTime desc',
    spaces: 'drive',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  const data = await driveFetchJson<{ files?: DriveFile[] }>(
    token,
    `${DRIVE_API_BASE}/files?${params.toString()}`
  );
  return data.files ?? [];
}

