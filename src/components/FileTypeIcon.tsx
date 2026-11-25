import {
  File,
  FileAudio,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
} from 'lucide-react';
import type { FileCategory } from '../types/files';
import { isAudioExtension, isVideoExtension } from '../utils/fileHelpers';

interface FileTypeIconProps {
  category: FileCategory;
  extension?: string;
  className?: string;
}

export function FileTypeIcon({
  category,
  extension = '',
  className = 'w-5 h-5',
}: FileTypeIconProps) {
  switch (category) {
    case 'folder':
      return (
        <Folder
          className={`${className} text-slate-600 dark:text-slate-300 fill-slate-200/80 dark:fill-slate-700/80 shrink-0`}
        />
      );
    case 'document':
      return (
        <FileText
          className={`${className} text-blue-600 dark:text-blue-400 shrink-0`}
        />
      );
    case 'spreadsheet':
      return (
        <FileSpreadsheet
          className={`${className} text-emerald-600 dark:text-emerald-400 shrink-0`}
        />
      );
    case 'pdf':
      return (
        <FileText
          className={`${className} text-red-600 dark:text-red-400 shrink-0`}
        />
      );
    case 'text':
      return (
        <FileCode2
          className={`${className} text-indigo-600 dark:text-indigo-400 shrink-0`}
        />
      );
    case 'media':
      if (isVideoExtension(extension)) {
        return (
          <FileVideo
            className={`${className} text-amber-600 dark:text-amber-400 shrink-0`}
          />
        );
      }
      if (isAudioExtension(extension)) {
        return (
          <FileAudio
            className={`${className} text-amber-600 dark:text-amber-400 shrink-0`}
          />
        );
      }
      return (
        <FileImage
          className={`${className} text-amber-600 dark:text-amber-400 shrink-0`}
        />
      );
    default:
      return (
        <File
          className={`${className} text-slate-400 dark:text-slate-500 shrink-0`}
        />
      );
  }
}
