const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

export const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';

export type DriveSection =
  | 'my-drive'
  | 'shared'
  | 'starred'
  | 'recent'
  | 'trash';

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

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  viewedByMeTime?: string;
  starred?: boolean;
  trashed?: boolean;
  parents?: string[];
  webViewLink?: string;
  iconLink?: string;
  thumbnailLink?: string;
  owners?: DriveOwner[];
  capabilities?: DriveCapabilities;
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
  'id,name,mimeType,size,modifiedTime,viewedByMeTime,starred,trashed,parents,webViewLink,iconLink,thumbnailLink,owners(displayName,emailAddress),capabilities(canEdit,canDelete,canTrash,canRename,canMoveItemWithinDrive)';

export function isDriveFolder(fileOrMime: Pick<DriveFile, 'mimeType'> | string): boolean {
  const mime = typeof fileOrMime === 'string' ? fileOrMime : fileOrMime.mimeType;
  return mime === DRIVE_FOLDER_MIME;
}

export function isGoogleWorkspaceDoc(mimeType: string): boolean {
  return (
    mimeType.startsWith('application/vnd.google-apps.') &&
    mimeType !== DRIVE_FOLDER_MIME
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

export function buildDriveListQuery(opts: {
  section: DriveSection;
  folderId?: string;
  search?: string;
  category?: DriveFileCategory;
}): string {
  const parts: string[] = [];
  const trimmedSearch = (opts.search ?? '').trim();
  const folderId = opts.folderId || 'root';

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
    parts.push(`name contains '${safeSearch}'`);
  } else {
    switch (opts.section) {
      case 'my-drive':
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

async function parseErrorResponse(res: Response): Promise<never> {
  if (res.status === 401) {
    throw new DriveAuthError();
  }
  let message = `Erro ${res.status} na API do Google Drive.`;
  try {
    const json = (await res.json()) as {
      error?: { message?: string };
    };
    if (json?.error?.message) {
      message = json.error.message;
    }
  } catch {
    // Keep fallback status message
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

export async function listDriveFiles(
  token: string,
  opts: {
    section: DriveSection;
    folderId?: string;
    search?: string;
    category?: DriveFileCategory;
    sort?: DriveSortOption;
    pageSize?: number;
    pageToken?: string;
  }
): Promise<DriveListResult> {
  const q = buildDriveListQuery({
    section: opts.section,
    folderId: opts.folderId,
    search: opts.search,
    category: opts.category,
  });

  const params = new URLSearchParams({
    q,
    pageSize: String(opts.pageSize ?? 50),
    fields: `nextPageToken,files(${FILE_FIELDS})`,
    orderBy: buildDriveOrderBy(opts.sort ?? 'folder_name', opts.section),
    spaces: 'drive',
  });

  if (opts.pageToken) {
    params.set('pageToken', opts.pageToken);
  }

  const data = await driveFetchJson<{
    files?: DriveFile[];
    nextPageToken?: string;
  }>(token, `${DRIVE_API_BASE}/files?${params.toString()}`);

  return {
    files: data.files ?? [],
    nextPageToken: data.nextPageToken,
  };
}

export async function listDriveFolders(
  token: string,
  parentId = 'root'
): Promise<DriveFile[]> {
  const q = `'${escapeDriveQueryValue(parentId)}' in parents and mimeType = '${DRIVE_FOLDER_MIME}' and trashed = false`;
  const params = new URLSearchParams({
    q,
    pageSize: '100',
    fields: 'files(id,name,mimeType,parents)',
    orderBy: 'name_natural',
  });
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
  const params = new URLSearchParams({ fields: FILE_FIELDS });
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

export async function uploadDriveFile(
  token: string,
  file: File,
  parentId = 'root',
  onProgress?: (percent: number) => void
): Promise<DriveFile> {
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
  });

  return new Promise<DriveFile>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${DRIVE_UPLOAD_BASE}/files?${params.toString()}`);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader(
      'Content-Type',
      `multipart/related; boundary=${boundary}`
    );

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        onProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
      }
    };

    xhr.onload = () => {
      if (xhr.status === 401) {
        reject(new DriveAuthError());
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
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
      reject(new DriveApiError(0, 'Erro de rede ao enviar arquivo para o Google Drive.'));
    };

    xhr.send(body);
  });
}

export async function downloadDriveFileBlob(
  token: string,
  file: DriveFile,
  preferredExport?: WorkspaceExportOption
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
    url = `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}?alt=media`;
  }

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    await parseErrorResponse(res);
  }

  const blob = await res.blob();
  return {
    blob,
    filename,
    mimeType: blob.type || targetMime,
  };
}

export async function renameDriveFile(
  token: string,
  fileId: string,
  newName: string
): Promise<DriveFile> {
  const params = new URLSearchParams({ fields: FILE_FIELDS });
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
  const params = new URLSearchParams({ fields: FILE_FIELDS });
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
  const params = new URLSearchParams({ fields: FILE_FIELDS });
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
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`,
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
