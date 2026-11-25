import type { LocalEntry } from '../../types/files';

export interface EditorHandle {
  /** Generates the real binary or text payload to write directly to disk or download */
  getPayload: () => Promise<Blob | Uint8Array | string>;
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
}
