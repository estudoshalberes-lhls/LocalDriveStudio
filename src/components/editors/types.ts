import type { LocalEntry } from '../../types/files';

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
}
