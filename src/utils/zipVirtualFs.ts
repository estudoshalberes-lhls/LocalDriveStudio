import JSZip from 'jszip';
import type { LocalEntry } from '../types/files';
import { classifyFile, getExtension } from './fileHelpers';

const ZIP_ENTRY_MIME_BY_EXT: Record<string, string> = {
  txt: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  json: 'application/json',
  csv: 'text/csv',
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  ts: 'text/typescript',
  tsx: 'text/typescript',
  xml: 'application/xml',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  epub: 'application/epub+zip',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  zip: 'application/zip',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
};

function guessZipEntryMimeType(ext: string): string {
  return ZIP_ENTRY_MIME_BY_EXT[ext.toLowerCase()] || 'application/octet-stream';
}

export interface VirtualZipNode {
  /** Normalized relative path inside the archive (no leading/trailing slashes). */
  innerPath: string;
  parentInnerPath: string;
  name: string;
  kind: 'file' | 'directory';
  size: number;
  lastModified: number;
  zipObject?: JSZip.JSZipObject;
}

export interface LoadedVirtualZip {
  /** Path of the .zip file on the host HD (e.g. "Docs/backup.zip") */
  archivePath: string;
  /** Display name of the .zip file (e.g. "backup.zip") */
  archiveName: string;
  /** Direct children indexed by normalized inner directory path ("" = archive root) */
  directories: Map<string, VirtualZipNode[]>;
  /** Total files count inside archive */
  totalFiles: number;
  /** Total uncompressed bytes inside archive */
  totalBytes: number;
  zip: JSZip;
}

export const ZIP_VIRTUAL_SEPARATOR = '::zip::';

export function isZipFileName(name: string): boolean {
  return name.toLowerCase().endsWith('.zip');
}

export function makeZipVirtualEntryPath(archivePath: string, innerPath: string): string {
  const cleanInner = innerPath.replace(/^\/+|\/+$/g, '');
  return `${archivePath}${ZIP_VIRTUAL_SEPARATOR}${cleanInner}`;
}

export function parseZipVirtualEntryPath(
  path: string
): { archivePath: string; innerPath: string } | null {
  const idx = path.indexOf(ZIP_VIRTUAL_SEPARATOR);
  if (idx === -1) return null;
  return {
    archivePath: path.slice(0, idx),
    innerPath: path.slice(idx + ZIP_VIRTUAL_SEPARATOR.length),
  };
}

/**
 * Parses a JSZip instance into a normalized directory map so any `.zip` file
 * can be browsed natively inside the explorer just like a regular folder.
 */
export function buildVirtualZipTree(
  zip: JSZip,
  archivePath: string,
  archiveName: string
): LoadedVirtualZip {
  const directories = new Map<string, VirtualZipNode[]>();
  const dirSeen = new Set<string>(['']);
  const nodeByPath = new Map<string, VirtualZipNode>();

  const ensureDir = (dirPath: string, lastModified: number) => {
    const clean = dirPath.replace(/^\/+|\/+$/g, '');
    if (!clean || dirSeen.has(clean)) return;
    const parts = clean.split('/');
    let acc = '';
    for (const part of parts) {
      const parent = acc;
      acc = acc ? `${acc}/${part}` : part;
      if (!dirSeen.has(acc)) {
        dirSeen.add(acc);
        const dirNode: VirtualZipNode = {
          innerPath: acc,
          parentInnerPath: parent,
          name: part,
          kind: 'directory',
          size: 0,
          lastModified,
        };
        nodeByPath.set(acc, dirNode);
        const list = directories.get(parent) ?? [];
        list.push(dirNode);
        directories.set(parent, list);
      }
      if (!directories.has(acc)) {
        directories.set(acc, []);
      }
    }
  };

  directories.set('', []);

  let totalFiles = 0;
  let totalBytes = 0;

  zip.forEach((relativePath, zipObj) => {
    const clean = relativePath.replace(/^\/+|\/+$/g, '');
    if (!clean) return;
    // Skip macOS metadata clutter
    if (clean === '__MACOSX' || clean.startsWith('__MACOSX/')) return;
    const baseName = clean.split('/').pop() || clean;
    if (baseName === '.DS_Store') return;

    const ts = zipObj.date ? zipObj.date.getTime() : 0;

    if (zipObj.dir) {
      ensureDir(clean, ts);
      return;
    }

    const parts = clean.split('/');
    const parentInnerPath = parts.slice(0, -1).join('/');
    if (parentInnerPath) {
      ensureDir(parentInnerPath, ts);
    }

    const rawData = (zipObj as unknown as { _data?: { uncompressedSize?: number } })._data;
    const size = typeof rawData?.uncompressedSize === 'number' ? rawData.uncompressedSize : 0;

    totalFiles += 1;
    totalBytes += size;

    const fileNode: VirtualZipNode = {
      innerPath: clean,
      parentInnerPath,
      name: baseName,
      kind: 'file',
      size,
      lastModified: ts,
      zipObject: zipObj,
    };
    nodeByPath.set(clean, fileNode);
    const siblings = directories.get(parentInnerPath) ?? [];
    siblings.push(fileNode);
    directories.set(parentInnerPath, siblings);
  });

  // Sort every directory: folders first, natural Portuguese alphabetical order
  for (const [, list] of directories) {
    list.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
      return a.name.localeCompare(b.name, 'pt-BR', { numeric: true, sensitivity: 'base' });
    });
  }

  return {
    archivePath,
    archiveName,
    directories,
    totalFiles,
    totalBytes,
    zip,
  };
}

export async function openVirtualZipFromFile(
  file: Blob,
  archivePath: string,
  archiveName: string
): Promise<LoadedVirtualZip> {
  const buffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buffer);
  return buildVirtualZipTree(zip, archivePath, archiveName);
}

/**
 * Lists the direct children of `innerDirPath` inside a loaded ZIP archive as standard
 * `LocalEntry` items so List, Grid, Quick Look, and Editors work seamlessly.
 */
export function listVirtualZipEntries(
  loaded: LoadedVirtualZip,
  innerDirPath = ''
): LocalEntry[] {
  const cleanDir = innerDirPath.replace(/^\/+|\/+$/g, '');
  const nodes = loaded.directories.get(cleanDir) ?? [];

  return nodes.map((node) => {
    const classified = classifyFile(node.name, node.kind);
    const extension = node.kind === 'directory' ? '' : getExtension(node.name);
    const mimeType = node.kind === 'directory' ? '' : guessZipEntryMimeType(extension);
    const virtualPath = makeZipVirtualEntryPath(loaded.archivePath, node.innerPath);
    const parentPath = cleanDir
      ? makeZipVirtualEntryPath(loaded.archivePath, cleanDir)
      : loaded.archivePath;

    const entry: LocalEntry = {
      path: virtualPath,
      parentPath,
      name: node.name,
      kind: node.kind,
      extension,
      category: classified.category,
      editorKind: classified.editorKind,
      size: node.size,
      lastModified: node.lastModified,
      mimeType,
    };

    if (node.kind === 'file' && node.zipObject) {
      const zipObj = node.zipObject;
      entry.externalFileLoader = async () => {
        const blob = await zipObj.async('blob');
        return new File([blob], node.name, {
          type: mimeType || blob.type || 'application/octet-stream',
          lastModified: node.lastModified || Date.now(),
        });
      };
    }

    return entry;
  });
}

/**
 * Collects all descendant files under `innerPath` (a single file or a virtual folder inside the ZIP)
 * for direct extraction into the user's HD.
 */
export function collectVirtualZipFilesToExtract(
  loaded: LoadedVirtualZip,
  innerPath: string
): Array<{ relativeName: string; zipObject: JSZip.JSZipObject; lastModified: number }> {
  const clean = innerPath.replace(/^\/+|\/+$/g, '');
  const out: Array<{ relativeName: string; zipObject: JSZip.JSZipObject; lastModified: number }> = [];

  for (const nodes of loaded.directories.values()) {
    for (const node of nodes) {
      if (node.kind !== 'file' || !node.zipObject) continue;
      if (!clean) {
        out.push({
          relativeName: node.innerPath,
          zipObject: node.zipObject,
          lastModified: node.lastModified,
        });
      } else if (node.innerPath === clean) {
        out.push({
          relativeName: node.name,
          zipObject: node.zipObject,
          lastModified: node.lastModified,
        });
      } else if (node.innerPath.startsWith(`${clean}/`)) {
        const rootFolderName = clean.split('/').pop() || clean;
        out.push({
          relativeName: `${rootFolderName}/${node.innerPath.slice(clean.length + 1)}`,
          zipObject: node.zipObject,
          lastModified: node.lastModified,
        });
      }
    }
  }

  return out;
}
