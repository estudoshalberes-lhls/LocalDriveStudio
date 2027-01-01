/**
 * Folder properties for the sidebar context menu: total size, file count
 * and subfolder count, by walking the directory handle. Unreadable
 * entries are counted in `unreadable` instead of failing the whole walk.
 */

export interface FolderProperties {
  fileCount: number;
  folderCount: number;
  totalBytes: number;
  unreadable: number;
}

interface WalkableFileHandle {
  kind: 'file';
  name: string;
  getFile(): Promise<{ size: number }>;
}

interface WalkableDirHandle {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<WalkableFileHandle | WalkableDirHandle>;
}

export async function collectFolderProperties(
  root: WalkableDirHandle
): Promise<FolderProperties> {
  const result: FolderProperties = {
    fileCount: 0,
    folderCount: 0,
    totalBytes: 0,
    unreadable: 0,
  };
  const stack: WalkableDirHandle[] = [root];
  while (stack.length > 0) {
    const dir = stack.pop() as WalkableDirHandle;
    try {
      for await (const child of dir.values()) {
        if (child.kind === 'directory') {
          result.folderCount += 1;
          stack.push(child);
        } else {
          result.fileCount += 1;
          try {
            result.totalBytes += (await child.getFile()).size;
          } catch {
            result.unreadable += 1;
          }
        }
      }
    } catch {
      // A subfolder without permission: count it and keep walking the rest.
      // The root itself failing is the caller's error to surface.
      if (dir === root) throw new Error('Sem permissão para ler esta pasta.');
      result.unreadable += 1;
    }
  }
  return result;
}
