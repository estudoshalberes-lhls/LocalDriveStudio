import type { LocalEntry, MediaResumeRecord } from '../../types/files';
import type {
  PersistentMusicControls,
  PersistentMusicState,
} from '../PersistentMediaPlayer';

export type PdfQuickTool = 'select' | 'text' | 'draw';

export interface EditorHandle {
  /** Generates the real binary or text payload to write directly to disk or download */
  getPayload: () => Promise<Blob | Uint8Array | string>;
  /** Switches active PDF annotation tool (and leaves native browser reader mode if active) */
  setPdfTool?: (tool: PdfQuickTool) => void;
}

export interface BaseEditorProps {
  entry: LocalEntry;
  onDirtyChange: (dirty: boolean) => void;
  onError: (message: string) => void;
  onSaveCompanionFile?: (
    fileName: string,
    data: Blob | Uint8Array,
    mimeType: string
  ) => Promise<void>;
  onActivePdfToolChange?: (tool: string) => void;
  onSendSelectionToKeep?: (payload: { text: string; pageNumber: number }) => void;
}

export interface MediaViewerProps extends BaseEditorProps {
  workspaceKey?: string;
  videoQueue?: LocalEntry[];
  subtitleSiblings?: LocalEntry[];
  mediaResumeRecord?: MediaResumeRecord | null;
  mediaResumeMap?: Record<string, MediaResumeRecord>;
  onSaveMediaResume?: (
    input: MediaResumeRecord | { path: string; remove: true }
  ) => void;
  autoPlayNextVideo?: boolean;
  onToggleAutoPlayNextVideo?: () => void;
  autoPlayOnLoad?: boolean;
  initialSeekTime?: number | null;
  onNavigateMediaEntry?: (
    entry: LocalEntry,
    opts?: { autoPlay?: boolean }
  ) => void;
  onEnterVideoPip?: (payload: {
    entry: LocalEntry;
    currentTime: number;
    isPlaying: boolean;
    volume: number;
    muted: boolean;
    playbackRate: number;
    loopMedia: boolean;
    overrideStreamUrl?: string;
    overrideStreamSessionId?: string;
  }) => void;
  musicState?: PersistentMusicState;
  musicControls?: PersistentMusicControls;
  onMinimizeMusicEditor?: () => void;
  canMutate?: boolean;
  lrcSiblings?: LocalEntry[];
  onRequestMoveEntry?: (entry: LocalEntry) => void;
  onRequestDeleteEntry?: (entry: LocalEntry) => void;
  onEntryModified?: (
    entry: LocalEntry,
    meta: { size: number; lastModified: number }
  ) => void;
  rootName?: string | null;
  browseFolderPaths?: string[];
  allAudioEntries?: LocalEntry[];
  allVideoEntries?: LocalEntry[];
  onBrowseAudioDirectory?: (dirPath: string) => Promise<LocalEntry[]>;
  /** .cue files in the same folder (album rips with one audio file). */
  cueSiblings?: LocalEntry[];
  onOpenMusicLibrary?: () => void;
  onOpenNowPlaying?: () => void;
}

/**
 * Prevents inactive panes in side-by-side dual-document mode from hijacking
 * global `window` keyboard/paste listeners (Ctrl+F, Ctrl+Z, Backspace, etc.).
 */
export function isEventInActiveEditorPane(
  editorElement: HTMLElement | null,
  eventTarget: EventTarget | null
): boolean {
  const ownPane = editorElement?.closest('[data-editor-pane]');
  if (!ownPane) return true;
  if (ownPane.getAttribute('data-pane-active') === 'false') return false;
  const targetPane =
    eventTarget instanceof HTMLElement
      ? eventTarget.closest('[data-editor-pane]')
      : null;
  if (targetPane && targetPane !== ownPane) return false;
  return true;
}



