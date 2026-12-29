import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectArchiveFormat,
  inspectArchiveBuffer,
  sanitizeArchiveEntryPath,
} from '../src/services/archiveInspector';
import { patchIndexedEntriesForDirectory } from '../src/services/fileSystem';
import {
  runAdaptiveTransferPool,
  TransferPauseController,
  verifyTransferredFileIntegrity,
} from '../src/services/transferEngine';
import {
  computeFastFileFingerprint,
  findUniversalDuplicates,
} from '../src/services/universalDuplicates';
import type { LocalEntry } from '../src/types/files';
import { classifyFile } from '../src/utils/fileHelpers';

function makeEntry(
  path: string,
  kind: 'file' | 'directory' = 'file',
  size = 1024
): LocalEntry {
  const parts = path.split('/').filter(Boolean);
  const name = parts[parts.length - 1] || path;
  const parentPath = parts.slice(0, -1).join('/');
  const dot = name.lastIndexOf('.');
  const extension = kind === 'file' && dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  const { category, editorKind } = classifyFile(name, kind);
  return {
    path,
    parentPath,
    name,
    kind,
    extension,
    category,
    editorKind,
    size: kind === 'directory' ? 0 : size,
    lastModified: 1700000000000,
    mimeType: 'application/octet-stream',
  };
}

function buildSyntheticUstarTar(
  files: Array<{ name: string; content: Uint8Array }>
): ArrayBuffer {
  const blocks: Uint8Array[] = [];
  const enc = new TextEncoder();

  for (const file of files) {
    const header = new Uint8Array(512);
    const nameBytes = enc.encode(file.name);
    header.set(nameBytes.subarray(0, 100), 0);
    // mode
    header.set(enc.encode('0000644\0'), 100);
    // size in octal (11 digits + NUL)
    const sizeOctal = file.content.byteLength.toString(8).padStart(11, '0') + '\0';
    header.set(enc.encode(sizeOctal), 124);
    // mtime
    const mtimeOctal = Math.floor(Date.now() / 1000).toString(8).padStart(11, '0') + '\0';
    header.set(enc.encode(mtimeOctal), 136);
    // checksum spaces
    header.fill(0x20, 148, 156);
    // typeflag '0'
    header[156] = 0x30;
    // ustar magic
    header.set(enc.encode('ustar\0'), 257);
    header.set(enc.encode('00'), 263);

    let sum = 0;
    for (let i = 0; i < 512; i += 1) sum += header[i];
    const chk = sum.toString(8).padStart(6, '0') + '\0 ';
    header.set(enc.encode(chk), 148);

    blocks.push(header);
    const paddedLen = Math.ceil(file.content.byteLength / 512) * 512;
    const dataBlock = new Uint8Array(paddedLen);
    dataBlock.set(file.content, 0);
    blocks.push(dataBlock);
  }

  // Two 512-byte zero blocks mark EOF
  blocks.push(new Uint8Array(1024));

  const total = blocks.reduce((acc, b) => acc + b.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const b of blocks) {
    out.set(b, offset);
    offset += b.byteLength;
  }
  return out.buffer;
}

function buildSyntheticRar4Stored(fileName: string, payload: Uint8Array): ArrayBuffer {
  const enc = new TextEncoder();
  const nameBytes = enc.encode(fileName);
  const marker = new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]);
  // Main archive header (minimal 13 bytes)
  const mainHead = new Uint8Array(13);
  mainHead[2] = 0x73;
  new DataView(mainHead.buffer).setUint16(5, 13, true);

  // File header (32 + nameBytes.length)
  const headSize = 32 + nameBytes.length;
  const fileHead = new Uint8Array(headSize);
  const fv = new DataView(fileHead.buffer);
  fileHead[2] = 0x74; // FILE_HEAD
  fv.setUint16(3, 0x8000, true); // LONG_BLOCK flag
  fv.setUint16(5, headSize, true);
  fv.setUint32(7, payload.byteLength, true); // packSize
  fv.setUint32(11, payload.byteLength, true); // unpSize
  fileHead[25] = 0x30; // method = Store
  fv.setUint16(26, nameBytes.length, true);
  fileHead.set(nameBytes, 32);

  const out = new Uint8Array(
    marker.length + mainHead.length + fileHead.length + payload.length
  );
  let pos = 0;
  out.set(marker, pos);
  pos += marker.length;
  out.set(mainHead, pos);
  pos += mainHead.length;
  out.set(fileHead, pos);
  pos += fileHead.length;
  out.set(payload, pos);
  return out.buffer;
}

function encodeVint(value: number): number[] {
  const out: number[] = [];
  let v = value;
  do {
    let b = v & 0x7f;
    v = Math.floor(v / 128);
    if (v > 0) b |= 0x80;
    out.push(b);
  } while (v > 0);
  return out;
}

function buildSyntheticRar5Stored(fileName: string, payload: Uint8Array): ArrayBuffer {
  const enc = new TextEncoder();
  const nameBytes = enc.encode(fileName);
  const sig = new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]);

  const body: number[] = [
    ...encodeVint(2), // HeaderType = File
    ...encodeVint(0x0002), // HeaderFlags = Data area present
    ...encodeVint(payload.byteLength), // DataSize
    ...encodeVint(0), // FileFlags = regular file
    ...encodeVint(payload.byteLength), // UnpackedSize
    ...encodeVint(0), // Attributes
    ...encodeVint(0), // CompressionInfo = Store (method 0)
    ...encodeVint(0), // HostOS
    ...encodeVint(nameBytes.length),
    ...Array.from(nameBytes),
  ];

  const headerSizeVint = encodeVint(body.length);
  const out = new Uint8Array(
    sig.length + 4 + headerSizeVint.length + body.length + payload.byteLength
  );
  let pos = 0;
  out.set(sig, pos);
  pos += sig.length;
  pos += 4; // 4-byte CRC32 placeholder
  out.set(headerSizeVint, pos);
  pos += headerSizeVint.length;
  out.set(body, pos);
  pos += body.length;
  out.set(payload, pos);
  return out.buffer;
}

describe('incremental directory index patching', () => {
  it('replaces direct children, keeps sibling trees, and prunes deleted subfolders', () => {
    const prev: LocalEntry[] = [
      makeEntry('Docs', 'directory'),
      makeEntry('Docs/keep.pdf', 'file', 100),
      makeEntry('Docs/SubRemoved', 'directory'),
      makeEntry('Docs/SubRemoved/deep.txt', 'file', 50),
      makeEntry('Docs/SubKept', 'directory'),
      makeEntry('Docs/SubKept/stay.txt', 'file', 60),
      makeEntry('Other', 'directory'),
      makeEntry('Other/unrelated.mp4', 'file', 9000),
    ];

    const freshDocsChildren: LocalEntry[] = [
      makeEntry('Docs/keep.pdf', 'file', 250),
      makeEntry('Docs/new.docx', 'file', 400),
      makeEntry('Docs/SubKept', 'directory'),
    ];

    const patched = patchIndexedEntriesForDirectory(prev, 'Docs', freshDocsChildren);
    const paths = patched.map((e) => e.path).sort();

    assert.deepEqual(paths, [
      'Docs',
      'Docs/SubKept',
      'Docs/SubKept/stay.txt',
      'Docs/keep.pdf',
      'Docs/new.docx',
      'Other',
      'Other/unrelated.mp4',
    ]);
    assert.equal(patched.find((e) => e.path === 'Docs/keep.pdf')?.size, 250);
  });

  it('keeps the same index when the folder has not changed, so nothing is recomputed', () => {
    const prev: LocalEntry[] = [
      makeEntry('Docs', 'directory'),
      makeEntry('Docs/keep.pdf', 'file', 100),
      makeEntry('Docs/Sub', 'directory'),
      makeEntry('Docs/Sub/stay.txt', 'file', 60),
    ];
    // Listed again from disk: new objects, another order, same content.
    const again = [makeEntry('Docs/Sub', 'directory'), makeEntry('Docs/keep.pdf', 'file', 100)];

    assert.equal(patchIndexedEntriesForDirectory(prev, 'Docs', again), prev);
    assert.notEqual(patchIndexedEntriesForDirectory(prev, 'Docs', [again[0]]), prev);
    assert.notEqual(patchIndexedEntriesForDirectory(prev, 'Docs', [again[0], makeEntry('Docs/keep.pdf', 'file', 101)]), prev);
  });
});

describe('universal archive inspector (TAR, TAR.GZ, RAR4, RAR5, 7Z)', () => {
  it('blocks Zip-Slip path traversal and normalizes Windows separators', () => {
    assert.equal(sanitizeArchiveEntryPath('../secret.txt'), null);
    assert.equal(sanitizeArchiveEntryPath('folder/../../etc/passwd'), null);
    assert.equal(sanitizeArchiveEntryPath('C:\\Users\\demo\\file.txt'), 'Users/demo/file.txt');
    assert.equal(sanitizeArchiveEntryPath('/nested/./readme.md'), 'nested/readme.md');
  });

  it('classifies rar, 7z, tar, tar.gz, tgz, and gz under archive editorKind', () => {
    for (const name of ['a.zip', 'b.rar', 'c.7z', 'd.tar', 'e.tar.gz', 'f.tgz', 'g.gz']) {
      assert.equal(classifyFile(name, 'file').editorKind, 'zip');
    }
  });

  it('parses and extracts POSIX USTAR .tar archives in memory', async () => {
    const contentA = new TextEncoder().encode('Olá LocalDrive TAR!');
    const contentB = new TextEncoder().encode('{"ok":true}');
    const tarBuf = buildSyntheticUstarTar([
      { name: 'docs/hello.txt', content: contentA },
      { name: 'meta.json', content: contentB },
    ]);

    const inspected = await inspectArchiveBuffer(tarBuf, 'backup.tar');
    assert.equal(inspected.format, 'tar');
    assert.equal(inspected.canExtractAllInBrowser, true);
    assert.equal(inspected.entries.length, 2);

    const extractedA = await inspected.entries[0].extractBytes!();
    assert.equal(new TextDecoder().decode(extractedA), 'Olá LocalDrive TAR!');
  });

  it('decompresses and inspects .tar.gz archives via native DecompressionStream', async () => {
    const tarBuf = buildSyntheticUstarTar([
      { name: 'notes.md', content: new TextEncoder().encode('# Gzip TAR') },
    ]);
    const gzStream = new Blob([tarBuf]).stream().pipeThrough(new CompressionStream('gzip'));
    const gzBuf = await new Response(gzStream).arrayBuffer();

    const inspected = await inspectArchiveBuffer(gzBuf, 'bundle.tar.gz');
    assert.equal(inspected.format, 'tar.gz');
    assert.equal(inspected.entries.length, 1);
    assert.equal(inspected.entries[0].path, 'notes.md');
    const extracted = await inspected.entries[0].extractBytes!();
    assert.equal(new TextDecoder().decode(extracted), '# Gzip TAR');
  });

  it('parses RAR4 and RAR5 headers and extracts stored files directly', async () => {
    const payload4 = new TextEncoder().encode('Conteúdo RAR4 Store');
    const rar4 = buildSyntheticRar4Stored('pasta/info.txt', payload4);
    const res4 = await inspectArchiveBuffer(rar4, 'arquivo.rar');
    assert.equal(res4.format, 'rar4');
    assert.equal(res4.entries.length, 1);
    assert.equal(res4.entries[0].path, 'pasta/info.txt');
    assert.equal(
      new TextDecoder().decode(await res4.entries[0].extractBytes!()),
      'Conteúdo RAR4 Store'
    );

    const payload5 = new TextEncoder().encode('Conteúdo RAR5 Store');
    const rar5 = buildSyntheticRar5Stored('docs/relatorio.txt', payload5);
    const res5 = await inspectArchiveBuffer(rar5, 'arquivo5.rar');
    assert.equal(res5.format, 'rar5');
    assert.equal(res5.entries.length, 1);
    assert.equal(res5.entries[0].path, 'docs/relatorio.txt');
    assert.equal(
      new TextDecoder().decode(await res5.entries[0].extractBytes!()),
      'Conteúdo RAR5 Store'
    );
  });

  it('detects 7-Zip signature and marks native fallback', async () => {
    const sig7z = new Uint8Array(32);
    sig7z.set([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0x00, 0x04], 0);
    assert.equal(detectArchiveFormat('dados.7z', sig7z), '7z');
    const inspected = await inspectArchiveBuffer(sig7z.buffer, 'dados.7z');
    assert.equal(inspected.format, '7z');
    assert.equal(inspected.supportsNativeFallback, true);
  });
});

describe('TransferPauseController and post-copy SHA-256 verification', () => {
  it('pauses and resumes adaptive pool cleanly without losing items', async () => {
    const pauseCtrl = new TransferPauseController();
    const processed: number[] = [];
    const items = [1, 2, 3, 4];

    pauseCtrl.pause();
    const runPromise = runAdaptiveTransferPool(
      items,
      () => 1024,
      async (item) => {
        await pauseCtrl.waitIfPaused();
        processed.push(item);
      },
      { maxSlots: 2, pauseController: pauseCtrl }
    );

    await new Promise((r) => setTimeout(r, 25));
    assert.equal(processed.length, 0);

    pauseCtrl.resume();
    const res = await runPromise;
    assert.equal(res.aborted, false);
    assert.deepEqual(processed.sort((a, b) => a - b), [1, 2, 3, 4]);
  });

  it('aborts cleanly while paused', async () => {
    const pauseCtrl = new TransferPauseController();
    const abortCtrl = new AbortController();
    pauseCtrl.pause();

    const waitPromise = pauseCtrl.waitIfPaused(abortCtrl.signal);
    abortCtrl.abort();

    await assert.rejects(waitPromise, (err: unknown) => {
      return err instanceof DOMException && err.name === 'AbortError';
    });
  });

  it('verifies matching blobs with SHA-256 and catches single-bit corruption', async () => {
    const bytes = new Uint8Array(4096);
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = i & 0xff;
    const src = new Blob([bytes]);
    const okCopy = new Blob([bytes.slice()]);

    const badBytes = bytes.slice();
    badBytes[2048] ^= 0x01;
    const badCopy = new Blob([badBytes]);

    const okResult = await verifyTransferredFileIntegrity(src, okCopy);
    assert.equal(okResult.ok, true);
    assert.equal(okResult.mode, 'full-sha256');
    assert.ok(okResult.hashHex && okResult.hashHex.length === 64);

    const badResult = await verifyTransferredFileIntegrity(src, badCopy);
    assert.equal(badResult.ok, false);
  });
});

describe('universalDuplicates (all file types & sizes)', () => {
  it('finds exact duplicates across videos, PDFs, and RAR archives and supports category filters', async () => {
    const videoBytes = new Uint8Array(256 * 1024);
    videoBytes.fill(0x5a);
    const pdfBytes = new Uint8Array(128 * 1024);
    pdfBytes.fill(0x25);
    const uniqueBytes = new Uint8Array(128 * 1024);
    uniqueBytes.fill(0x99);

    const blobs = new Map<string, Blob>([
      ['Videos/clip.mp4', new Blob([videoBytes])],
      ['Backup/clip_copy.mp4', new Blob([videoBytes])],
      ['Docs/fatura.pdf', new Blob([pdfBytes])],
      ['Docs/fatura_dup.pdf', new Blob([pdfBytes])],
      ['Docs/other.pdf', new Blob([uniqueBytes])],
    ]);

    const entries: LocalEntry[] = [
      makeEntry('Videos/clip.mp4', 'file', videoBytes.byteLength),
      makeEntry('Backup/clip_copy.mp4', 'file', videoBytes.byteLength),
      makeEntry('Docs/fatura.pdf', 'file', pdfBytes.byteLength),
      makeEntry('Docs/fatura_dup.pdf', 'file', pdfBytes.byteLength),
      makeEntry('Docs/other.pdf', 'file', uniqueBytes.byteLength),
    ];

    const fp1 = await computeFastFileFingerprint(blobs.get('Videos/clip.mp4')!);
    const fp2 = await computeFastFileFingerprint(blobs.get('Backup/clip_copy.mp4')!);
    assert.equal(fp1, fp2);

    const allDups = await findUniversalDuplicates(entries, {
      readBlob: async (e) => blobs.get(e.path)!,
    });
    assert.equal(allDups.length, 2);
    // Sorted by largest reclaimable size first (video before pdf)
    assert.equal(allDups[0].size, videoBytes.byteLength);
    assert.equal(allDups[1].size, pdfBytes.byteLength);

    const onlyVideos = await findUniversalDuplicates(entries, {
      readBlob: async (e) => blobs.get(e.path)!,
      categoryFilter: 'video',
    });
    assert.equal(onlyVideos.length, 1);
    assert.equal(onlyVideos[0].entries[0].extension, 'mp4');
  });
});
