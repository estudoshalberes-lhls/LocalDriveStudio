import {
  BookOpen,
  File,
  FileAudio,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
  Type,
} from 'lucide-react';
import type { FileCategory } from '../types/files';
import {
  getFolderColorPreset,
  type FolderColorId,
} from '../utils/folderVisuals';
import {
  isAudioExtension,
  isEpubExtension,
  isFontExtension,
  isVideoExtension,
} from '../utils/fileHelpers';

interface FileTypeIconProps {
  category: FileCategory;
  extension?: string;
  className?: string;
  folderColor?: FolderColorId | null;
}

/**
 * File-type colours are fixed (not theme tokens) so a format keeps the same
 * colour everywhere; each pair is >=3:1 on its theme's surfaces.
 */
const TYPE_COLOR = {
  folder:
    'text-amber-600 dark:text-amber-400 fill-amber-200/90 dark:fill-amber-400/25',
  document: 'text-[#2a5bd7] dark:text-[#86a8f2]',
  epub: 'text-[#8a4fc7] dark:text-[#c3a2ee]',
  spreadsheet: 'text-[#1f8a4f] dark:text-[#6fd09a]',
  pdf: 'text-[#d0392b] dark:text-[#f08a80]',
  text: 'text-[#5a55c9] dark:text-[#a9a5f2]',
  image: 'text-[#b86e0c] dark:text-[#f0b25a]',
  video: 'text-[#d4570f] dark:text-[#f59d66]',
  audio: 'text-[#c2337a] dark:text-[#ef93c2]',
  font: 'text-[#7a5c2e] dark:text-[#d6b583]',
  other: 'text-slate-400 dark:text-slate-500',
} as const;

export function FileTypeIcon({
  category,
  extension = '',
  className = 'w-5 h-5',
  folderColor,
}: FileTypeIconProps) {
  const cls = (key: keyof typeof TYPE_COLOR) => `${className} ${TYPE_COLOR[key]} shrink-0`;
  switch (category) {
    case 'folder': {
      const preset = getFolderColorPreset(folderColor);
      return <Folder className={`${className} ${preset.iconClass} shrink-0`} />;
    }
    case 'document':
      return isEpubExtension(extension) ? (
        <BookOpen className={cls('epub')} />
      ) : (
        <FileText className={cls('document')} />
      );
    case 'spreadsheet':
      return <FileSpreadsheet className={cls('spreadsheet')} />;
    case 'pdf':
      return <FileText className={cls('pdf')} />;
    case 'text':
      return <FileCode2 className={cls('text')} />;
    case 'media':
      if (isVideoExtension(extension)) return <FileVideo className={cls('video')} />;
      if (isAudioExtension(extension)) return <FileAudio className={cls('audio')} />;
      return <FileImage className={cls('image')} />;
    default:
      return isFontExtension(extension) ? (
        <Type className={cls('font')} />
      ) : (
        <File className={cls('other')} />
      );
  }
}
