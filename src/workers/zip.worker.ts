import JSZip from 'jszip';

export interface ZipWorkerFileInput {
  relativePath: string;
  buffer: ArrayBuffer;
}

export interface ZipWorkerRequest {
  id: number;
  files: ZipWorkerFileInput[];
}

export interface ZipWorkerResponse {
  id: number;
  buffer?: ArrayBuffer;
  error?: string;
}

self.addEventListener('message', async (event: MessageEvent<ZipWorkerRequest>) => {
  const { id, files } = event.data;
  try {
    const zip = new JSZip();
    for (const item of files) {
      zip.file(item.relativePath, item.buffer);
    }
    const outputBuffer = await zip.generateAsync({
      type: 'arraybuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
    const response: ZipWorkerResponse = { id, buffer: outputBuffer };
    (self as unknown as Worker).postMessage(response, [outputBuffer]);
  } catch (err) {
    const response: ZipWorkerResponse = {
      id,
      error: err instanceof Error ? err.message : 'Erro ao compactar arquivos ZIP.',
    };
    (self as unknown as Worker).postMessage(response);
  }
});
