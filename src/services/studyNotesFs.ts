import JSZip from 'jszip';
import type {
  ExtendedFileSystemDirectoryHandle,
  FallbackTree,
  StudyChecklistItem,
  StudyMasteryLevel,
  StudyNote,
  StudyNoteColor,
} from '../types/files';
import {
  FileSystemWriteError,
  requestHandlePermission,
} from './fileSystem';

export const STUDY_NOTES_DIR_NAME = 'Notas de Estudo';

const VALID_COLORS = new Set<StudyNoteColor>([
  'default',
  'amber',
  'emerald',
  'sky',
  'violet',
  'rose',
  'stone',
]);

const VALID_MASTERY = new Set<StudyMasteryLevel>([
  'to_review',
  'learning',
  'mastered',
]);

function slugifyFileName(title: string, id: string): string {
  const shortId = id.replace(/[^a-z0-9]/gi, '').slice(-6) || 'nota';
  const normalized = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

  const base = normalized || 'nota-de-estudo';
  return `${base}-${shortId}.md`;
}

export function buildStudyNoteFileName(title: string, id: string): string {
  return slugifyFileName(title, id);
}

function escapeYamlString(value: string): string {
  return JSON.stringify(value ?? '');
}

function parseYamlValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null') return null;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Serializes a StudyNote into a clean, portable Markdown file with YAML frontmatter
 * so it can be opened directly in any editor on the user's computer as well as in LocalDrive Studio.
 */
export function serializeStudyNoteToMarkdown(note: StudyNote): string {
  const frontmatterLines = [
    '---',
    `id: ${escapeYamlString(note.id)}`,
    `title: ${escapeYamlString(note.title)}`,
    `subject: ${escapeYamlString(note.subject)}`,
    `labels: ${JSON.stringify(note.labels)}`,
    `color: ${escapeYamlString(note.color)}`,
    `pinned: ${note.pinned ? 'true' : 'false'}`,
    `archived: ${note.archived ? 'true' : 'false'}`,
    `trashed: ${note.trashed ? 'true' : 'false'}`,
    `mastery: ${escapeYamlString(note.mastery)}`,
    `mode: ${escapeYamlString(note.mode)}`,
    `reviewDate: ${escapeYamlString(note.reviewDate ?? '')}`,
    `linkedPaths: ${JSON.stringify(note.linkedPaths)}`,
    `createdAt: ${note.createdAt}`,
    `updatedAt: ${note.updatedAt}`,
    '---',
    '',
  ];

  const bodyParts: string[] = [];

  if (note.mode === 'checklist') {
    if (note.content.trim()) {
      bodyParts.push(note.content.trim(), '');
    }
    for (const item of note.checklist) {
      const mark = item.checked ? 'x' : ' ';
      bodyParts.push(`- [${mark}] ${item.text.replace(/\r?\n/g, ' ')}`);
    }
  } else {
    bodyParts.push(note.content);
    if (note.checklist.length > 0) {
      if (note.content.trim()) bodyParts.push('');
      for (const item of note.checklist) {
        const mark = item.checked ? 'x' : ' ';
        bodyParts.push(`- [${mark}] ${item.text.replace(/\r?\n/g, ' ')}`);
      }
    }
  }

  return `${frontmatterLines.join('\n')}${bodyParts.join('\n').trimEnd()}\n`;
}

/**
 * Parses a Markdown file from the user's HD into a StudyNote.
 * Also supports plain Markdown files created outside the app.
 */
export function parseStudyNoteFromMarkdown(
  raw: string,
  fileName: string,
  fallbackLastModified?: number
): StudyNote {
  const normalized = raw.replace(/\r\n/g, '\n');
  const meta: Record<string, unknown> = {};
  let body = normalized;

  if (normalized.startsWith('---\n')) {
    const endIdx = normalized.indexOf('\n---\n', 4);
    if (endIdx !== -1) {
      const headerBlock = normalized.slice(4, endIdx);
      body = normalized.slice(endIdx + 5).replace(/^\n/, '');
      for (const line of headerBlock.split('\n')) {
        const colonIdx = line.indexOf(':');
        if (colonIdx <= 0) continue;
        const key = line.slice(0, colonIdx).trim();
        const val = line.slice(colonIdx + 1);
        meta[key] = parseYamlValue(val);
      }
    }
  }

  const lines = body.split('\n');
  const checklist: StudyChecklistItem[] = [];
  const textLines: string[] = [];
  let itemIdx = 0;

  for (const line of lines) {
    const match = line.match(/^\s*-\s+\[([ xX])\]\s+(.*)$/);
    if (match) {
      checklist.push({
        id: `chk-${itemIdx++}-${Math.random().toString(36).slice(2, 6)}`,
        checked: match[1].toLowerCase() === 'x',
        text: match[2],
      });
    } else {
      textLines.push(line);
    }
  }

  const now = fallbackLastModified || Date.now();
  const rawColor = typeof meta.color === 'string' ? meta.color : 'default';
  const color: StudyNoteColor = VALID_COLORS.has(rawColor as StudyNoteColor)
    ? (rawColor as StudyNoteColor)
    : 'default';

  const rawMastery = typeof meta.mastery === 'string' ? meta.mastery : 'learning';
  const mastery: StudyMasteryLevel = VALID_MASTERY.has(rawMastery as StudyMasteryLevel)
    ? (rawMastery as StudyMasteryLevel)
    : 'learning';

  const mode: 'note' | 'checklist' =
    meta.mode === 'checklist' || (meta.mode !== 'note' && checklist.length > 0 && textLines.join('').trim() === '')
      ? 'checklist'
      : 'note';

  const fallbackTitle = fileName
    .replace(/\.(md|markdown|txt)$/i, '')
    .replace(/-[a-z0-9]{6}$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim();

  let title = typeof meta.title === 'string' ? meta.title : '';
  let content = textLines.join('\n').trimEnd();

  // If external plain markdown without frontmatter starts with "# Heading", use as title
  if (!meta.id && !title) {
    const headingMatch = content.match(/^#\s+(.+?)(?:\n+|$)/);
    if (headingMatch) {
      title = headingMatch[1].trim();
      content = content.slice(headingMatch[0].length).trimStart();
    } else {
      title = fallbackTitle;
    }
  }

  const labels = Array.isArray(meta.labels)
    ? meta.labels.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];

  const linkedPaths = Array.isArray(meta.linkedPaths)
    ? meta.linkedPaths.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];

  const createdAt =
    typeof meta.createdAt === 'number' && Number.isFinite(meta.createdAt)
      ? meta.createdAt
      : now;
  const updatedAt =
    typeof meta.updatedAt === 'number' && Number.isFinite(meta.updatedAt)
      ? meta.updatedAt
      : fallbackLastModified || createdAt;

  return {
    id:
      typeof meta.id === 'string' && meta.id.trim()
        ? meta.id.trim()
        : `note-${fileName.replace(/[^a-z0-9]/gi, '').toLowerCase()}-${createdAt}`,
    fileName,
    title,
    content,
    mode,
    checklist,
    color,
    pinned: Boolean(meta.pinned),
    archived: Boolean(meta.archived),
    trashed: Boolean(meta.trashed),
    subject: typeof meta.subject === 'string' ? meta.subject.trim() : '',
    labels,
    mastery,
    linkedPaths,
    reviewDate:
      typeof meta.reviewDate === 'string' && meta.reviewDate.trim()
        ? meta.reviewDate.trim()
        : undefined,
    createdAt,
    updatedAt,
  };
}

/**
 * Loads all study notes directly from "<root>/Notas de Estudo/" on the local HD.
 */
export async function loadStudyNotesFromDisk(
  rootHandle: ExtendedFileSystemDirectoryHandle
): Promise<{ notes: StudyNote[]; directoryExists: boolean }> {
  let notesDir: ExtendedFileSystemDirectoryHandle;
  try {
    notesDir = await rootHandle.getDirectoryHandle(STUDY_NOTES_DIR_NAME, {
      create: false,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotFoundError') {
      return { notes: [], directoryExists: false };
    }
    throw err;
  }

  const notes: StudyNote[] = [];
  for await (const rawHandle of notesDir.values()) {
    if (rawHandle.kind !== 'file') continue;
    const lower = rawHandle.name.toLowerCase();
    if (!lower.endsWith('.md') && !lower.endsWith('.markdown') && !lower.endsWith('.txt')) {
      continue;
    }
    try {
      const file = await (rawHandle as FileSystemFileHandle).getFile();
      const text = await file.text();
      notes.push(parseStudyNoteFromMarkdown(text, rawHandle.name, file.lastModified));
    } catch {
      // Skip unreadable or locked file gracefully
    }
  }

  notes.sort((a, b) => b.updatedAt - a.updatedAt);
  return { notes, directoryExists: true };
}

/**
 * Loads any existing study notes from a fallback (read-only webkitdirectory) tree.
 */
export async function loadStudyNotesFromFallbackTree(
  fallbackTree: FallbackTree
): Promise<StudyNote[]> {
  const folderEntries = fallbackTree.directories.get(STUDY_NOTES_DIR_NAME) ?? [];
  const notes: StudyNote[] = [];

  for (const entry of folderEntries) {
    if (entry.kind !== 'file' || !entry.fallbackFile) continue;
    const lower = entry.name.toLowerCase();
    if (!lower.endsWith('.md') && !lower.endsWith('.markdown') && !lower.endsWith('.txt')) {
      continue;
    }
    try {
      const text = await entry.fallbackFile.text();
      notes.push(
        parseStudyNoteFromMarkdown(text, entry.name, entry.fallbackFile.lastModified)
      );
    } catch {
      // Ignore unreadable file
    }
  }

  notes.sort((a, b) => b.updatedAt - a.updatedAt);
  return notes;
}

/**
 * Persists a StudyNote directly to "<root>/Notas de Estudo/<fileName>" on the local HD.
 * Verifies readwrite permission before writing and handles OS locks cleanly.
 */
export async function saveStudyNoteToDisk(
  rootHandle: ExtendedFileSystemDirectoryHandle,
  note: StudyNote,
  previousFileName?: string
): Promise<{ fileName: string; lastModified: number }> {
  const perm = await requestHandlePermission(rootHandle, 'readwrite');
  if (perm !== 'granted') {
    throw new FileSystemWriteError(
      'Permissão de escrita negada pelo navegador. Baixe uma cópia de segurança em Markdown.',
      'permission-denied'
    );
  }

  const targetFileName =
    note.fileName && note.fileName.toLowerCase().endsWith('.md')
      ? note.fileName
      : buildStudyNoteFileName(note.title, note.id);

  try {
    const notesDir = await rootHandle.getDirectoryHandle(STUDY_NOTES_DIR_NAME, {
      create: true,
    });
    const fileHandle = await notesDir.getFileHandle(targetFileName, {
      create: true,
    });
    const content = serializeStudyNoteToMarkdown({
      ...note,
      fileName: targetFileName,
    });

    const writable = await fileHandle.createWritable();
    try {
      await writable.write(content);
      await writable.close();
    } catch (writeErr) {
      try {
        await writable.abort();
      } catch {
        // ignore abort error
      }
      throw writeErr;
    }

    // If renamed cleanly to a new slug, remove the old file after the new one is written
    if (
      previousFileName &&
      previousFileName !== targetFileName
    ) {
      await notesDir.removeEntry(previousFileName).catch(() => {});
    }

    const savedFile = await fileHandle.getFile();
    return {
      fileName: targetFileName,
      lastModified: savedFile.lastModified,
    };
  } catch (err) {
    if (err instanceof FileSystemWriteError) throw err;
    const message =
      err instanceof DOMException && err.name === 'NoModificationAllowedError'
        ? 'O arquivo da nota está aberto/bloqueado por outro programa no sistema operacional.'
        : err instanceof Error
          ? err.message
          : 'Erro de E/S ao gravar a nota de estudo no disco local.';
    throw new FileSystemWriteError(message, 'locked-or-io');
  }
}

/**
 * Permanently deletes a study note Markdown file from "<root>/Notas de Estudo/" on the local HD.
 */
export async function deleteStudyNoteFromDisk(
  rootHandle: ExtendedFileSystemDirectoryHandle,
  fileName: string
): Promise<void> {
  if (!fileName) return;
  const perm = await requestHandlePermission(rootHandle, 'readwrite');
  if (perm !== 'granted') {
    throw new FileSystemWriteError(
      'Permissão de escrita necessária para excluir a nota permanentemente do HD.',
      'permission-denied'
    );
  }

  try {
    const notesDir = await rootHandle.getDirectoryHandle(STUDY_NOTES_DIR_NAME, {
      create: false,
    });
    await notesDir.removeEntry(fileName);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotFoundError') {
      return;
    }
    const message =
      err instanceof Error
        ? err.message
        : 'Não foi possível excluir o arquivo da nota no disco local.';
    throw new FileSystemWriteError(message, 'locked-or-io');
  }
}

export function createStudyNoteMarkdownBlob(note: StudyNote): Blob {
  const markdown = serializeStudyNoteToMarkdown(note);
  return new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
}

export async function exportStudyNotesBundleZip(notes: StudyNote[]): Promise<Blob> {
  const zip = new JSZip();
  const folder = zip.folder(STUDY_NOTES_DIR_NAME) ?? zip;
  for (const note of notes) {
    const fileName =
      note.fileName && note.fileName.toLowerCase().endsWith('.md')
        ? note.fileName
        : buildStudyNoteFileName(note.title, note.id);
    folder.file(fileName, serializeStudyNoteToMarkdown(note));
  }
  return await zip.generateAsync({ type: 'blob' });
}
