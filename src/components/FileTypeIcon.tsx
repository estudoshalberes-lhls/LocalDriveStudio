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
  isAudioExtension,
  isEpubExtension,
  isFontExtension,
  isVideoExtension,
} from '../utils/fileHelpers';

interface FileTypeIconProps {
  category: FileCategory;
  extension?: string;
  className?: string;
}

/**
 * File-type colours are fixed (not theme tokens) so a format keeps the same
 * colour everywhere; each pair is >=3:1 on its theme's surfaces.
 */
const TYPE_COLOR = {
  folder:
    'text-[#165a67] dark:text-[#7cc3cd] fill-[#d5ebee] dark:fill-[#15464f]',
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
}: FileTypeIconProps) {
  const cls = (key: keyof typeof TYPE_COLOR) => `${className} ${TYPE_COLOR[key]} shrink-0`;
  switch (category) {
    case 'folder':
      return <Folder className={cls('folder')} />;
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
