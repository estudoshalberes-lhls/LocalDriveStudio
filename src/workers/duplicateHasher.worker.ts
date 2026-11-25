type HashRequest = {
  id: number;
  path: string;
  buffer: ArrayBuffer;
};

type HashResponse = {
  id: number;
  path: string;
  hash: string | null;
};

function bufferToHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

self.onmessage = async (event: MessageEvent<HashRequest>) => {
  const { id, path, buffer } = event.data;
  try {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    const res: HashResponse = { id, path, hash: bufferToHex(digest) };
    self.postMessage(res);
  } catch {
    const res: HashResponse = { id, path, hash: null };
    self.postMessage(res);
  }
};
