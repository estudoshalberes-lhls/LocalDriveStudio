export type SupportedTextEncoding =
  | 'utf-8'
  | 'windows-1252'
  | 'iso-8859-1'
  | 'utf-16le'
  | 'utf-16be';

export const ENCODING_LABELS: Record<SupportedTextEncoding, string> = {
  'utf-8': 'UTF-8',
  'windows-1252': 'Windows-1252 (ANSI)',
  'iso-8859-1': 'ISO-8859-1 (Latin-1)',
  'utf-16le': 'UTF-16 LE',
  'utf-16be': 'UTF-16 BE',
};

export interface EncodingDetectionResult {
  encoding: SupportedTextEncoding;
  hasBom: boolean;
  bomLength: number;
  confidence: 'bom' | 'utf16-heuristic' | 'utf8-valid' | 'fallback-win1252';
}

export interface DecodedTextResult {
  text: string;
  encoding: SupportedTextEncoding;
  detectedEncoding: SupportedTextEncoding;
  hasBom: boolean;
  confidence: EncodingDetectionResult['confidence'];
}

/**
 * Avoids splitting a multi-byte UTF-8 sequence when slicing a large file by byte offset.
 */
export function findSafeUtf8SliceEnd(bytes: Uint8Array): number {
  if (bytes.length === 0) return 0;
  let end = bytes.length;
  // Walk back at most 4 bytes if the trailing byte is a UTF-8 continuation or incomplete lead byte
  let check = end - 1;
  while (check >= 0 && check >= end - 4) {
    const b = bytes[check];
    if ((b & 0x80) === 0) {
      // ASCII byte -> complete boundary right after it
      return check + 1;
    }
    if ((b & 0xc0) === 0xc0) {
      // UTF-8 lead byte: determine expected sequence length
      let expectedLen = 1;
      if ((b & 0xe0) === 0xc0) expectedLen = 2;
      else if ((b & 0xf0) === 0xe0) expectedLen = 3;
      else if ((b & 0xf8) === 0xf0) expectedLen = 4;
      const available = end - check;
      return available >= expectedLen ? end : check;
    }
    check -= 1;
  }
  return end;
}

export function detectTextEncoding(bytes: Uint8Array): EncodingDetectionResult {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { encoding: 'utf-8', hasBom: true, bomLength: 3, confidence: 'bom' };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { encoding: 'utf-16le', hasBom: true, bomLength: 2, confidence: 'bom' };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { encoding: 'utf-16be', hasBom: true, bomLength: 2, confidence: 'bom' };
  }

  // Heuristic for BOM-less UTF-16 (common in Windows logs/exports)
  const sampleLen = Math.min(bytes.length, 4096);
  if (sampleLen >= 8) {
    let evenZeros = 0;
    let oddZeros = 0;
    const pairs = Math.floor(sampleLen / 2);
    for (let i = 0; i < pairs * 2; i += 2) {
      if (bytes[i] === 0) evenZeros += 1;
      if (bytes[i + 1] === 0) oddZeros += 1;
    }
    if (oddZeros > pairs * 0.35 && evenZeros < pairs * 0.1) {
      return {
        encoding: 'utf-16le',
        hasBom: false,
        bomLength: 0,
        confidence: 'utf16-heuristic',
      };
    }
    if (evenZeros > pairs * 0.35 && oddZeros < pairs * 0.1) {
      return {
        encoding: 'utf-16be',
        hasBom: false,
        bomLength: 0,
        confidence: 'utf16-heuristic',
      };
    }
  }

  // Test strict UTF-8 decoding on up to 256 KB sample (adjusted to safe UTF-8 boundary)
  const utf8SampleLimit = Math.min(bytes.length, 256 * 1024);
  const safeEnd =
    utf8SampleLimit < bytes.length
      ? findSafeUtf8SliceEnd(bytes.subarray(0, utf8SampleLimit))
      : bytes.length;
  const sample = bytes.subarray(0, safeEnd);

  try {
    const strictDecoder = new TextDecoder('utf-8', { fatal: true });
    strictDecoder.decode(sample);
    return {
      encoding: 'utf-8',
      hasBom: false,
      bomLength: 0,
      confidence: 'utf8-valid',
    };
  } catch {
    return {
      encoding: 'windows-1252',
      hasBom: false,
      bomLength: 0,
      confidence: 'fallback-win1252',
    };
  }
}

export function decodeBytesWithEncoding(
  bytes: Uint8Array,
  encodingOverride?: SupportedTextEncoding
): DecodedTextResult {
  const detected = detectTextEncoding(bytes);
  const chosen = encodingOverride ?? detected.encoding;

  let payload = bytes;
  if (
    detected.hasBom &&
    detected.bomLength > 0 &&
    chosen === detected.encoding
  ) {
    payload = bytes.subarray(detected.bomLength);
  }

  let text = '';
  try {
    text = new TextDecoder(chosen).decode(payload);
  } catch {
    text = new TextDecoder('utf-8').decode(payload);
  }

  return {
    text,
    encoding: chosen,
    detectedEncoding: detected.encoding,
    hasBom: detected.hasBom,
    confidence: detected.confidence,
  };
}
