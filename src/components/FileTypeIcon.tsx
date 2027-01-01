import { Folder } from 'lucide-react';
import type { FileCategory } from '../types/files';
import {
  getFolderColorPreset,
  type FolderColorId,
} from '../utils/folderVisuals';
import {
  fileIconSpec,
  specialFolderKind,
  type FileIconKind,
  type SpecialFolderKind,
} from '../utils/fileIcons';

interface FileTypeIconProps {
  category: FileCategory;
  extension?: string;
  className?: string;
  folderColor?: FolderColorId | null;
  /** Entry name: a folder named e.g. Downloads/Vídeos gets its own glyph. */
  name?: string;
}

/**
 * Clean icon per extension (approved sample): a white document (slate in
 * dark mode) with a folded corner and one accent colour per kind, a simple
 * glyph in that accent, and the extension on a small accent label when the
 * icon is big enough to read it (>= 24px). Real thumbnails still win over
 * this icon wherever they exist; this is the fallback face of a file.
 */

/** Pixel size hinted by the Tailwind width (or height) class, if any. */
function sizeFromClassName(className: string): number {
  const arbitrary = className.match(/(?:^|\s)(?:[\w-]+:)?[wh]-\[(\d+(?:\.\d+)?)px\]/);
  if (arbitrary) return Number(arbitrary[1]);
  const width = className.match(/(?:^|\s)(?:[\w-]+:)?w-(\d+(?:\.\d+)?)(?=\s|$)/);
  if (width) return Number(width[1]) * 4;
  // Grid cards size the icon by height (h-full w-auto max-h-12): the cap is
  // the size it can actually reach.
  const maxHeight = className.match(/(?:^|\s)(?:[\w-]+:)?max-h-(\d+(?:\.\d+)?)(?=\s|$)/);
  if (maxHeight) return Number(maxHeight[1]) * 4;
  const height = className.match(/(?:^|\s)(?:[\w-]+:)?h-(\d+(?:\.\d+)?)(?=\s|$)/);
  if (height) return Number(height[1]) * 4;
  return 20;
}

/** Representative extension per category, for files with no extension. */
const CATEGORY_EXTENSION: Partial<Record<FileCategory, string>> = {
  pdf: 'pdf',
  document: 'docx',
  spreadsheet: 'xlsx',
  text: 'txt',
  media: 'mp4',
};

function Glyph({ kind, accent }: { kind: FileIconKind; accent: string }) {
  const stroke = {
    stroke: accent,
    strokeWidth: 2.4,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    fill: 'none',
  };
  switch (kind) {
    case 'video':
      return (
        <g>
          <circle cx="24" cy="20" r="8.5" {...stroke} />
          <path d="M21.5 15.8 L28 20 L21.5 24.2 Z" fill={accent} />
        </g>
      );
    case 'image':
      return (
        <g {...stroke}>
          <rect x="15" y="12" width="18" height="16" rx="2" />
          <circle cx="20" cy="17" r="1.7" fill={accent} stroke="none" />
          <path d="M15.5 26.5 L21 20.5 L25 24.5 L28 21.8 L32.5 26.5" />
        </g>
      );
    case 'audio':
      return (
        <g {...stroke}>
          <path d="M28.5 11.5 V24" />
          <path d="M28.5 11.5 q5 .8 4.6 5.4" />
          <ellipse cx="24" cy="25" rx="4.4" ry="3.2" fill={accent} stroke="none" transform="rotate(-18 24 25)" />
        </g>
      );
    case 'archive':
      return (
        <g {...stroke}>
          <path d="M24 11 V29" strokeDasharray="2.6 2.2" />
          <path d="M19.5 13.5 h3 M25.5 13.5 h3 M19.5 18 h3 M25.5 18 h3" />
          <rect x="21.4" y="21.5" width="5.2" height="7.5" rx="1.6" fill={accent} stroke="none" />
        </g>
      );
    case 'spreadsheet':
      return (
        <g {...stroke}>
          <rect x="15.5" y="12" width="17" height="16" rx="1.6" />
          <path d="M21.2 12 V28 M26.8 12 V28 M15.5 17.3 H32.5 M15.5 22.7 H32.5" strokeWidth={1.8} />
        </g>
      );
    case 'presentation':
      return (
        <g {...stroke}>
          <rect x="14.5" y="11.5" width="19" height="13.5" rx="1.8" />
          <path d="M24 25 V28.5 M18.5 29.5 H29.5" />
          <path d="M19 21.5 L22.5 17 L25.5 19.5 L29 15.5" strokeWidth={1.9} />
        </g>
      );
    case 'code':
      return (
        <g {...stroke}>
          <path d="M19 15 L14.5 20 L19 25" />
          <path d="M29 15 L33.5 20 L29 25" />
          <path d="M26.2 13.5 L21.8 26.5" strokeWidth={2} />
        </g>
      );
    case 'installer':
      return (
        <g {...stroke}>
          <path d="M24 11.5 V24" />
          <path d="M17.5 18.5 L24 25 L30.5 18.5" />
          <path d="M15.5 29.5 H32.5" />
        </g>
      );
    case 'program': {
      const spokes = Array.from({ length: 8 }, (_, i) => {
        const a = (i * Math.PI) / 4;
        return {
          x1: 24 + 5.4 * Math.cos(a),
          y1: 20 + 5.4 * Math.sin(a),
          x2: 24 + 8.4 * Math.cos(a),
          y2: 20 + 8.4 * Math.sin(a),
        };
      });
      return (
        <g {...stroke}>
          {spokes.map((s, i) => (
            <line key={i} {...s} strokeWidth={2.7} />
          ))}
          <circle cx="24" cy="20" r="4.6" />
          <circle cx="24" cy="20" r="1.4" fill={accent} stroke="none" />
        </g>
      );
    }
    case 'book':
      return (
        <g {...stroke}>
          <path d="M24 14.5 c-2.4-2-5.8-2.6-9-2.2 v15.4 c3.2-.4 6.6.2 9 2.2 c2.4-2 5.8-2.6 9-2.2 V12.3 c-3.2-.4-6.6.2-9 2.2 Z" />
          <path d="M24 14.5 V29.9" strokeWidth={1.9} />
        </g>
      );
    case 'font':
      return (
        <g {...stroke}>
          <path d="M16.5 28.5 L24 11.5 L31.5 28.5" />
          <path d="M19.6 22.5 H28.4" />
        </g>
      );
    case 'database':
      return (
        <g {...stroke}>
          <ellipse cx="24" cy="13.5" rx="8" ry="3" />
          <path d="M16 13.5 V26.5 c0 1.7 3.6 3 8 3 s8-1.3 8-3 V13.5" />
          <path d="M16 20 c0 1.7 3.6 3 8 3 s8-1.3 8-3" strokeWidth={1.9} />
        </g>
      );
    default:
      // pdf, document, text and generic: writing lines, the label below
      // (PDF/DOCX/TXT/…) is what tells them apart, as in the sample.
      return (
        <g {...stroke}>
          <path d="M18 15.5 H30" />
          <path d="M18 20 H30" />
          <path d="M18 24.5 H26" />
        </g>
      );
  }
}

const SPECIAL_FOLDER_ACCENT: Record<SpecialFolderKind, string> = {
  downloads: '#2563eb',
  videos: '#d4570f',
  images: '#0e9594',
  documents: '#2a5bd7',
  music: '#8a4fc7',
  'quick-access': '#c98a12',
  shelf: '#7a5c2e',
  desktop: '#475569',
};

function SpecialFolderGlyph({ kind }: { kind: SpecialFolderKind }) {
  const accent = SPECIAL_FOLDER_ACCENT[kind];
  const stroke = {
    stroke: accent,
    strokeWidth: 2.1,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    fill: 'none',
  };
  switch (kind) {
    case 'quick-access':
      return (
        <path
          d="M12 3.6 l2.5 5.1 5.6.8 -4 4 1 5.6 -5.1-2.7 -5.1 2.7 1-5.6 -4-4 5.6-.8 Z"
          fill="#f7c948"
          stroke={accent}
          strokeWidth={1.4}
          strokeLinejoin="round"
        />
      );
    case 'downloads':
      return (
        <g {...stroke}>
          <path d="M12 4 V15" />
          <path d="M6.5 10.5 L12 16 L17.5 10.5" />
          <path d="M5 20 H19" />
        </g>
      );
    case 'videos':
      return <path d="M8.5 5.5 L18.5 12 L8.5 18.5 Z" fill={accent} />;
    case 'images':
      return (
        <g {...stroke}>
          <rect x="3.5" y="5" width="17" height="14" rx="2" />
          <circle cx="8.5" cy="9.5" r="1.5" fill={accent} stroke="none" />
          <path d="M4 17.5 L9.5 12 L13 15.5 L15.5 13.2 L20 17.5" />
        </g>
      );
    case 'documents':
      return (
        <g {...stroke}>
          <path d="M7 3.5 h7 l3.5 3.5 v13.5 H7 Z" />
          <path d="M14 3.5 V7 h3.5" strokeWidth={1.7} />
          <path d="M9.8 12 h5 M9.8 15.5 h5" strokeWidth={1.7} />
        </g>
      );
    case 'music':
      return (
        <g {...stroke}>
          <path d="M16 4.5 V16" />
          <path d="M16 4.5 q4.6.7 4.2 4.8" />
          <ellipse cx="12" cy="17" rx="4" ry="2.9" fill={accent} stroke="none" transform="rotate(-18 12 17)" />
        </g>
      );
    case 'shelf':
      return (
        <g {...stroke}>
          <path d="M4 9.5 H20 M4 17.5 H20" />
          <path d="M7 9.5 V5.5 M10.5 9.5 V5.5 M15 17.5 V13.5 M18 17.5 V13.5" strokeWidth={1.8} />
        </g>
      );
    case 'desktop':
      return (
        <g {...stroke}>
          <rect x="3.5" y="5" width="17" height="11.5" rx="1.8" />
          <path d="M12 16.5 V19.5 M8 20.5 H16" />
        </g>
      );
  }
}

export function FileTypeIcon({
  category,
  extension = '',
  className = 'w-5 h-5',
  folderColor,
  name,
}: FileTypeIconProps) {
  if (category === 'folder') {
    const special = name ? specialFolderKind(name) : null;
    // A special folder keeps the sample's yellow folder, whatever colour
    // was picked for it, so its glyph reads the same everywhere.
    const preset = getFolderColorPreset(special ? null : folderColor);
    if (!special) {
      return (
        <Folder
          className={`${className} ${preset.iconClass} shrink-0`}
          data-file-icon="folder"
          aria-hidden="true"
        />
      );
    }
    return (
      <span className={`${className} relative inline-flex shrink-0`} aria-hidden="true">
        <Folder
          className={`absolute inset-0 h-full w-full ${preset.iconClass}`}
          data-file-icon={special}
        />
        <svg
          viewBox="0 0 24 24"
          className="pointer-events-none absolute left-1/2 top-[58%] h-[46%] w-[46%] -translate-x-1/2 -translate-y-1/2"
          aria-hidden="true"
        >
          <SpecialFolderGlyph kind={special} />
        </svg>
      </span>
    );
  }

  const spec = fileIconSpec(extension || CATEGORY_EXTENSION[category] || '');
  const showLabel = spec.label !== '' && sizeFromClassName(className) >= 24;
  const labelWidth = Math.max(15, spec.label.length * 4.3 + 5.5);

  return (
    <svg
      viewBox="0 0 48 48"
      className={`${className} shrink-0`}
      data-file-icon={spec.kind}
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M15 4 h12 l8 8 v30 a2 2 0 0 1 -2 2 H15 a2 2 0 0 1 -2 -2 V6 a2 2 0 0 1 2 -2 Z"
        className="fill-white stroke-slate-300 dark:fill-slate-800 dark:stroke-slate-600"
        strokeWidth={1.8}
        strokeLinejoin="round"
      />
      <path d="M27 4 v8 h8 Z" fill={spec.accent} opacity={0.9} strokeLinejoin="round" />
      <g transform={showLabel ? undefined : 'translate(0 4)'}>
        <Glyph kind={spec.kind} accent={spec.accent} />
      </g>
      {showLabel && (
        <g>
          <rect
            x={24 - labelWidth / 2}
            y={34.5}
            width={labelWidth}
            height={8.6}
            rx={2}
            fill={spec.accent}
          />
          <text
            x={24}
            y={41}
            textAnchor="middle"
            fill="#ffffff"
            fontSize={spec.label.length > 4 ? 5.4 : 6.3}
            fontWeight={700}
            letterSpacing={0.3}
            fontFamily="inherit"
          >
            {spec.label}
          </text>
        </g>
      )}
    </svg>
  );
}
