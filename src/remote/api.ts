/** Phone side of "Acesso pelo celular": talks to the computer's LocalDrive server. */

export interface RemoteShareInfo {
  id: string;
  name: string;
  writable: boolean;
}

export interface RemoteListEntry {
  name: string;
  kind: 'file' | 'directory';
  size: number;
  lastModified: number;
}

export class RemoteError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...init });
  if (!res.ok) {
    let msg = `Erro ${res.status}`;
    try {
      msg = (await res.json()).error || msg;
    } catch {
      // not JSON
    }
    throw new RemoteError(msg, res.status);
  }
  return (await res.json()) as T;
}

const q = (params: Record<string, string>) => new URLSearchParams(params).toString();
const WRITE_HEADERS = { 'X-LocalDrive-Remote': '1' };

export const remoteApi = {
  session: () => call<{ computer: string; shares: RemoteShareInfo[] }>('/api/remote/session'),
  list: (share: string, path: string) =>
    call<{ entries: RemoteListEntry[] }>(`/api/remote/list?${q({ share, path })}`),
  mediaIndex: (share: string) =>
    call<{ files: Array<{ path: string; size: number; lastModified: number }>; truncated: boolean }>(
      `/api/remote/media-index?${q({ share })}`
    ),
  fileUrl: (share: string, path: string, download = false) =>
    `/api/remote/file?${q({ share, path, ...(download ? { download: '1' } : {}) })}`,
  streamUrl: (share: string, path: string, t = 0) =>
    `/api/remote/stream?${q({ share, path, t: String(Math.floor(t)) })}`,
  async getFile(share: string, path: string, name: string, lastModified: number): Promise<File> {
    const res = await fetch(remoteApi.fileUrl(share, path), { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) throw new RemoteError('Não foi possível abrir o arquivo.', res.status);
    const blob = await res.blob();
    return new File([blob], name, { type: blob.type, lastModified });
  },
  /** Uploads with progress (XHR: fetch has no upload progress). */
  putFile(
    share: string,
    path: string,
    data: Blob,
    mode: 'replace' | 'new',
    onProgress?: (ratio: number) => void
  ): Promise<{ name: string; size: number; lastModified: number }> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', `/api/remote/file?${q({ share, path, mode })}`);
      xhr.setRequestHeader('X-LocalDrive-Remote', '1');
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
      xhr.onload = () => {
        let body: { error?: string; name: string; size: number; lastModified: number } | null = null;
        try {
          body = JSON.parse(xhr.responseText);
        } catch {
          // ignore
        }
        if (xhr.status >= 200 && xhr.status < 300 && body) resolve(body);
        else reject(new RemoteError(body?.error || `Erro ${xhr.status}`, xhr.status));
      };
      xhr.onerror = () => reject(new RemoteError('A conexão com o computador caiu.', 0));
      xhr.send(data);
    });
  },
  mkdir: (share: string, path: string, name: string) =>
    call<{ ok: true }>(`/api/remote/mkdir?${q({ share, path, name })}`, { method: 'POST', headers: WRITE_HEADERS }),
  rename: (share: string, path: string, name: string) =>
    call<{ ok: true }>(`/api/remote/rename?${q({ share, path, name })}`, { method: 'POST', headers: WRITE_HEADERS }),
  remove: (share: string, path: string) =>
    call<{ ok: true }>(`/api/remote/delete?${q({ share, path })}`, { method: 'POST', headers: WRITE_HEADERS }),
};

// ---- watch progress, kept on the phone ---------------------------------------
export interface RemoteProgress {
  position: number;
  duration: number;
  updatedAt: number;
}
const progressKey = (share: string) => `ld-remote-progress:${share}`;
export function loadProgress(share: string): Record<string, RemoteProgress> {
  try {
    return JSON.parse(localStorage.getItem(progressKey(share)) || '{}');
  } catch {
    return {};
  }
}
export function saveProgress(share: string, path: string, p: RemoteProgress | null) {
  try {
    const all = loadProgress(share);
    if (p) all[path] = p;
    else delete all[path];
    localStorage.setItem(progressKey(share), JSON.stringify(all));
  } catch {
    // storage unavailable
  }
}
