import type { FileCategory, GroupByMode, LocalEntry } from '../types/files';
import { classifyFile } from '../utils/fileHelpers';
import {
  classifyDriveMime,
  isDriveFolder,
  type DriveFile,
  type DriveKind,
} from './googleDriveApi';

export interface DriveVisualGroup {
  key: string;
  label: string;
  files: DriveFile[];
  totalBytes: number;
}

export interface DriveDuplicateGroup {
  key: string;
  matchType: 'md5' | 'name-size';
  label: string;
  sizeBytes: number;
  reclaimableBytes: number;
  files: DriveFile[];
}

export interface DriveStorageBucket {
  kind: DriveKind;
  label: string;
  count: number;
  bytes: number;
  percent: number;
}

function mapDriveKindToFileCategory(kind: DriveKind): FileCategory {
  switch (kind) {
    case 'folder':
      return 'folder';
    case 'document':
      return 'document';
    case 'spreadsheet':
      return 'spreadsheet';
    case 'pdf':
      return 'pdf';
    case 'code':
      return 'text';
    case 'image':
    case 'video':
    case 'audio':
      return 'media';
    default:
      return 'other';
  }
}

function inferExtensionFromDriveFile(file: DriveFile): string {
  if (isDriveFolder(file)) return '';
  if (file.fileExtension) {
    return file.fileExtension.replace(/^\./, '').toLowerCase();
  }
  const dotIdx = file.name.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < file.name.length - 1) {
    return file.name.slice(dotIdx + 1).toLowerCase();
  }
  switch (file.mimeType) {
    case 'application/vnd.google-apps.document':
      return 'docx';
    case 'application/vnd.google-apps.spreadsheet':
      return 'xlsx';
    case 'application/vnd.google-apps.presentation':
      return 'pptx';
    case 'application/pdf':
      return 'pdf';
    default:
      return '';
  }
}

/**
 * Adapts a Google Drive file/folder into a LocalEntry so the app's native
 * FolderOrganizerModal and BatchRenameModal work identically on Google Drive.
 * `entry.path` stores `file.id` so plan items map back to DriveFile in O(1).
 */
export function driveFileToLocalEntry(
  file: DriveFile,
  parentPath = ''
): LocalEntry {
  const folder = isDriveFolder(file);
  const { kind } = classifyDriveMime(file.mimeType);
  const lastModified = file.modifiedTime
    ? Date.parse(file.modifiedTime) || 0
    : 0;
  const size = file.size ? Number(file.size) || 0 : 0;
  const extension = inferExtensionFromDriveFile(file);
  const { editorKind } = classifyFile(
    extension && !file.name.toLowerCase().endsWith(`.${extension}`)
      ? `${file.name}.${extension}`
      : file.name,
    folder ? 'directory' : 'file'
  );

  return {
    name: file.name,
    path: file.id,
    parentPath,
    kind: folder ? 'directory' : 'file',
    size,
    lastModified,
    extension,
    mimeType: file.mimeType,
    category: mapDriveKindToFileCategory(kind),
    editorKind,
  };
}

function getDateBucket(modifiedTime?: string): { key: string; label: string; order: number } {
  if (!modifiedTime) return { key: 'unknown', label: 'Sem data', order: 99 };
  const ts = Date.parse(modifiedTime);
  if (Number.isNaN(ts)) return { key: 'unknown', label: 'Sem data', order: 99 };

  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();
  const dayMs = 24 * 60 * 60 * 1000;

  if (ts >= startOfToday) return { key: 'today', label: 'Hoje', order: 1 };
  if (ts >= startOfToday - dayMs) return { key: 'yesterday', label: 'Ontem', order: 2 };
  if (ts >= startOfToday - 7 * dayMs)
    return { key: 'week', label: 'Últimos 7 dias', order: 3 };
  if (ts >= startOfToday - 30 * dayMs)
    return { key: 'month', label: 'Últimos 30 dias', order: 4 };
  if (new Date(ts).getFullYear() === now.getFullYear())
    return { key: 'year', label: `Em ${now.getFullYear()}`, order: 5 };
  return { key: 'older', label: 'Mais antigos', order: 6 };
}

function getSizeBucket(file: DriveFile): { key: string; label: string; order: number } {
  if (isDriveFolder(file)) return { key: 'folder', label: 'Pastas', order: 0 };
  const bytes = Number(file.size ?? 0);
  if (bytes <= 0) return { key: 'workspace', label: 'Google Workspace / 0 B', order: 5 };
  if (bytes >= 100 * 1024 * 1024)
    return { key: 'huge', label: 'Muito grandes (> 100 MB)', order: 1 };
  if (bytes >= 10 * 1024 * 1024)
    return { key: 'large', label: 'Grandes (10–100 MB)', order: 2 };
  if (bytes >= 1024 * 1024)
    return { key: 'medium', label: 'Médios (1–10 MB)', order: 3 };
  return { key: 'small', label: 'Pequenos (< 1 MB)', order: 4 };
}

export function groupDriveFilesVisually(
  files: DriveFile[],
  groupBy: GroupByMode
): DriveVisualGroup[] {
  if (groupBy === 'none' || groupBy === 'tag') {
    const totalBytes = files.reduce((sum, f) => sum + (Number(f.size ?? 0) || 0), 0);
    return [{ key: 'all', label: 'Todos', files, totalBytes }];
  }

  const buckets = new Map<
    string,
    { key: string; label: string; order: number; files: DriveFile[]; totalBytes: number }
  >();

  for (const file of files) {
    let key = 'other';
    let label = 'Outros';
    let order = 50;

    if (groupBy === 'type') {
      const classified = classifyDriveMime(file.mimeType);
      key = classified.kind;
      label = classified.kind === 'folder' ? 'Pastas' : classified.label;
      order = classified.kind === 'folder' ? 0 : 10;
    } else if (groupBy === 'date') {
      const b = getDateBucket(file.modifiedTime);
      key = b.key;
      label = b.label;
      order = b.order;
    } else if (groupBy === 'size') {
      const b = getSizeBucket(file);
      key = b.key;
      label = b.label;
      order = b.order;
    } else if (groupBy === 'extension') {
      if (isDriveFolder(file)) {
        key = '__folder';
        label = 'Pastas';
        order = 0;
      } else {
        const ext = inferExtensionFromDriveFile(file);
        key = ext || '__noext';
        label = ext ? `.${ext.toUpperCase()}` : 'Sem extensão';
        order = ext ? 10 : 20;
      }
    }

    const current = buckets.get(key) ?? {
      key,
      label,
      order,
      files: [],
      totalBytes: 0,
    };
    current.files.push(file);
    current.totalBytes += Number(file.size ?? 0) || 0;
    buckets.set(key, current);
  }

  return Array.from(buckets.values())
    .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, 'pt-BR'))
    .map(({ key, label, files: groupFiles, totalBytes }) => ({
      key,
      label,
      files: groupFiles,
      totalBytes,
    }));
}

export function filterDriveFilesByMinSize(
  files: DriveFile[],
  minBytes: number
): DriveFile[] {
  if (minBytes <= 0) return files;
  return files.filter((file) => {
    if (isDriveFolder(file)) return false;
    return (Number(file.size ?? 0) || 0) >= minBytes;
  });
}

/**
 * Finds duplicate files in Google Drive using native MD5 checksums first,
 * falling back to identical normalized name + size for items without MD5.
 */
export function findDriveDuplicates(files: DriveFile[]): DriveDuplicateGroup[] {
  const byMd5 = new Map<string, DriveFile[]>();
  const byNameSize = new Map<string, DriveFile[]>();

  for (const file of files) {
    if (isDriveFolder(file) || file.trashed) continue;
    if (file.md5Checksum) {
      const list = byMd5.get(file.md5Checksum) ?? [];
      list.push(file);
      byMd5.set(file.md5Checksum, list);
    } else {
      const size = Number(file.size ?? 0) || 0;
      const key = `${file.name.trim().toLowerCase()}::${file.mimeType}::${size}`;
      const list = byNameSize.get(key) ?? [];
      list.push(file);
      byNameSize.set(key, list);
    }
  }

  const groups: DriveDuplicateGroup[] = [];

  for (const [md5, groupFiles] of byMd5.entries()) {
    if (groupFiles.length < 2) continue;
    const sorted = [...groupFiles].sort(
      (a, b) => Date.parse(b.modifiedTime ?? '') - Date.parse(a.modifiedTime ?? '')
    );
    const sizeBytes = Number(sorted[0].size ?? 0) || 0;
    groups.push({
      key: `md5:${md5}`,
      matchType: 'md5',
      label: sorted[0].name,
      sizeBytes,
      reclaimableBytes: sizeBytes * (sorted.length - 1),
      files: sorted,
    });
  }

  for (const [key, groupFiles] of byNameSize.entries()) {
    if (groupFiles.length < 2) continue;
    const sorted = [...groupFiles].sort(
      (a, b) => Date.parse(b.modifiedTime ?? '') - Date.parse(a.modifiedTime ?? '')
    );
    const sizeBytes = Number(sorted[0].size ?? 0) || 0;
    groups.push({
      key: `ns:${key}`,
      matchType: 'name-size',
      label: sorted[0].name,
      sizeBytes,
      reclaimableBytes: sizeBytes * (sorted.length - 1),
      files: sorted,
    });
  }

  return groups.sort(
    (a, b) =>
      b.reclaimableBytes - a.reclaimableBytes || b.files.length - a.files.length
  );
}

export function computeDriveStorageBreakdown(
  files: DriveFile[]
): DriveStorageBucket[] {
  const map = new Map<DriveKind, { label: string; count: number; bytes: number }>();
  let totalBytes = 0;

  for (const file of files) {
    if (isDriveFolder(file) || file.trashed) continue;
    const { kind, label } = classifyDriveMime(file.mimeType);
    const bytes = Number(file.size ?? 0) || 0;
    totalBytes += bytes;
    const prev = map.get(kind) ?? { label, count: 0, bytes: 0 };
    prev.count += 1;
    prev.bytes += bytes;
    map.set(kind, prev);
  }

  return Array.from(map.entries())
    .map(([kind, entry]) => ({
      kind,
      label: entry.label,
      count: entry.count,
      bytes: entry.bytes,
      percent:
        totalBytes > 0 ? Math.round((entry.bytes / totalBytes) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.bytes - a.bytes || b.count - a.count);
}
