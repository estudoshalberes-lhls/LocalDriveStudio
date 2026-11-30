import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeBytesWithEncoding,
  detectTextEncoding,
  findSafeUtf8SliceEnd,
} from '../src/utils/encoding';
import { detectFileSignature } from '../src/utils/magicBytes';
import { parseJsonOrYamlTree } from '../src/utils/structuredTree';
import {
  classifyFile,
  DOCX_MAMMOTH_STYLE_MAP,
  filterDocxMammothWarnings,
  guessMimeType,
} from '../src/utils/fileHelpers';
import {
  detectShortcutConflict,
  formatKeyboardEventToCombo,
  getDefaultShortcutMap,
  matchesShortcutCombo,
  normalizeComboString,
} from '../src/utils/appShortcuts';

function asciiBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i);
  }
  return out;
}

describe('encoding detection and decoding', () => {
  it('detects UTF-8 BOM, UTF-16 LE BOM and UTF-16 BE BOM and strips BOM on decode', () => {
    const utf8Bom = new Uint8Array([0xef, 0xbb, 0xbf, 0x4f, 0x6c, 0xc3, 0xa1]);
    const resUtf8 = decodeBytesWithEncoding(utf8Bom);
    assert.equal(resUtf8.encoding, 'utf-8');
    assert.equal(resUtf8.hasBom, true);
    assert.equal(resUtf8.text, 'Olá');

    const utf16Le = new Uint8Array([0xff, 0xfe, 0x4f, 0x00, 0x69, 0x00]);
    const resLe = decodeBytesWithEncoding(utf16Le);
    assert.equal(resLe.encoding, 'utf-16le');
    assert.equal(resLe.text, 'Oi');

    const utf16Be = new Uint8Array([0xfe, 0xff, 0x00, 0x4f, 0x00, 0x69]);
    const resBe = decodeBytesWithEncoding(utf16Be);
    assert.equal(resBe.encoding, 'utf-16be');
    assert.equal(resBe.text, 'Oi');
  });

  it('falls back to Windows-1252 for BOM-less ANSI Portuguese accents', () => {
    // "Ação" in Windows-1252: 0x41 ('A'), 0xe7 ('ç'), 0xe3 ('ã'), 0x6f ('o')
    const ansiBytes = new Uint8Array([0x41, 0xe7, 0xe3, 0x6f]);
    const detected = detectTextEncoding(ansiBytes);
    assert.equal(detected.encoding, 'windows-1252');
    assert.equal(detected.confidence, 'fallback-win1252');

    const decoded = decodeBytesWithEncoding(ansiBytes);
    assert.equal(decoded.text, 'Ação');
  });

  it('avoids splitting multi-byte UTF-8 sequences at chunk slice boundaries', () => {
    // "A" (1 byte) + "€" (3 bytes: E2 82 AC) -> cut after 2nd byte of €
    const bytes = new Uint8Array([0x41, 0xe2, 0x82]);
    assert.equal(findSafeUtf8SliceEnd(bytes), 1);

    const complete = new Uint8Array([0x41, 0xe2, 0x82, 0xac]);
    assert.equal(findSafeUtf8SliceEnd(complete), 4);
  });
});

describe('magicBytes signature detection', () => {
  it('detects PDF, SQLite, RTF, PNG, HEIC, ODT and extensionless JSON', () => {
    assert.equal(detectFileSignature(asciiBytes('%PDF-1.7\n'))?.editorKind, 'pdf');

    const sqliteHeader = new Uint8Array(32);
    sqliteHeader.set(asciiBytes('SQLite format 3\0'));
    assert.equal(detectFileSignature(sqliteHeader)?.editorKind, 'sqlite');

    assert.equal(
      detectFileSignature(asciiBytes('{\\rtf1\\ansi Teste}'))?.editorKind,
      'rich-read'
    );

    assert.equal(
      detectFileSignature(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
        ?.extension,
      'png'
    );

    const heic = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63,
    ]);
    assert.equal(detectFileSignature(heic)?.extension, 'heic');

    const odtZip = new Uint8Array([
      0x50, 0x4b, 0x03, 0x04,
      ...asciiBytes('mimetypeapplication/vnd.oasis.opendocument.text'),
    ]);
    assert.equal(detectFileSignature(odtZip)?.extension, 'odt');
    assert.equal(detectFileSignature(odtZip)?.editorKind, 'rich-read');

    const jsonText = asciiBytes('{"ok": true, "items": [1, 2]}');
    assert.equal(detectFileSignature(jsonText)?.extension, 'json');
    assert.equal(detectFileSignature(jsonText)?.editorKind, 'text');
  });
});

describe('fileHelpers & structuredTree', () => {
  it('classifies new reader formats (.rtf, .odt, .sqlite, .heic)', () => {
    assert.equal(classifyFile('nota.rtf', 'file').editorKind, 'rich-read');
    assert.equal(classifyFile('texto.odt', 'file').editorKind, 'rich-read');
    assert.equal(classifyFile('dados.sqlite3', 'file').editorKind, 'sqlite');
    assert.equal(classifyFile('foto.heic', 'file').editorKind, 'media');
    assert.equal(guessMimeType('foto.heic'), 'image/heic');
    assert.equal(guessMimeType('dados.sqlite'), 'application/vnd.sqlite3');
  });

  it('builds structured tree nodes for JSON and YAML', () => {
    const jsonRes = parseJsonOrYamlTree('json', '{"app":"LocalDrive","v":2}');
    assert.equal(jsonRes.error, null);
    assert.equal(jsonRes.root?.children?.length, 2);

    const yamlRes = parseJsonOrYamlTree('yaml', 'nome: Teste\nativo: true\n');
    assert.equal(yamlRes.error, null);
    assert.equal(yamlRes.root?.children?.[0].key, 'nome');
    assert.equal(yamlRes.root?.children?.[0].displayValue, 'Teste');
  });

  it('maps Word Title/Subtitle styles and filters benign Mammoth style warnings', () => {
    assert.ok(DOCX_MAMMOTH_STYLE_MAP.includes("p[style-name='Title'] => h1:fresh"));
    assert.ok(DOCX_MAMMOTH_STYLE_MAP.includes('p.Title => h1:fresh'));

    const filtered = filterDocxMammothWarnings([
      {
        type: 'warning',
        message: "Unrecognised paragraph style: 'Title' (Style ID: Title)",
      },
      {
        type: 'warning',
        message: "Unrecognised character style: 'CustomChar' (Style ID: CustomChar)",
      },
      {
        type: 'warning',
        message: 'Image could not be decoded',
      },
    ]);
    assert.deepEqual(filtered, ['Image could not be decoded']);
  });

  it('normalizes, formats, matches, and detects conflicts for customizable app shortcuts', () => {
    const defaults = getDefaultShortcutMap();
    assert.equal(defaults.commandPalette, 'Ctrl+K');
    assert.equal(defaults.searchFiles, 'Ctrl+F');
    assert.equal(defaults.renameEntry, 'F2');
    assert.equal(defaults.altCChord, 'Alt+C');
    assert.equal(defaults.batchRename, 'Ctrl+Shift+R');
    assert.equal(defaults.batchFindReplace, 'Ctrl+Shift+H');
    assert.equal(defaults.batchImageProcess, 'Ctrl+Shift+I');

    assert.equal(normalizeComboString('shift+ctrl+r'), 'Ctrl+Shift+R');
    assert.equal(
      formatKeyboardEventToCombo({
        key: 'k',
        code: 'KeyK',
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: false,
      }),
      'Ctrl+K'
    );
    assert.equal(
      matchesShortcutCombo(
        {
          key: 'R',
          code: 'KeyR',
          ctrlKey: true,
          metaKey: false,
          altKey: false,
          shiftKey: true,
        },
        defaults.batchRename
      ),
      true
    );

    const conflict = detectShortcutConflict(
      defaults,
      'batchRename',
      'Ctrl+K'
    );
    assert.equal(conflict?.id, 'commandPalette');
  });
});

describe('smartSearchParser, exifTools & textDiff', () => {
  it('parses natural-language and structured operators and matches entries accurately', async () => {
    const { matchesSmartSearchEntry, parseSmartSearchQuery } = await import(
      '../src/utils/smartSearchParser'
    );
    const parsed = parseSmartSearchQuery(
      'relatorio ext:pdf maior:5mb hoje tag:trabalho -rascunho'
    );
    assert.equal(parsed.hasOperators, true);
    assert.deepEqual(parsed.extensions, ['pdf']);
    assert.equal(parsed.minBytes, 5 * 1024 * 1024);
    assert.equal(parsed.datePreset, 'today');
    assert.deepEqual(parsed.tagTerms, ['trabalho']);
    assert.deepEqual(parsed.excludeTerms, ['rascunho']);
    assert.deepEqual(parsed.includeTerms, ['relatorio']);

    const now = Date.now();
    const matchingEntry = {
      name: 'Relatorio_Final.pdf',
      path: 'Docs/Relatorio_Final.pdf',
      parentPath: 'Docs',
      kind: 'file' as const,
      size: 8 * 1024 * 1024,
      lastModified: now - 1000,
      extension: 'pdf',
      category: 'pdf' as const,
      editorKind: 'pdf' as const,
      mimeType: 'application/pdf',
    };
    const excludedEntry = {
      ...matchingEntry,
      name: 'Relatorio_Rascunho.pdf',
      path: 'Docs/Relatorio_Rascunho.pdf',
    };
    const tags = [{ id: 't1', name: 'Trabalho', color: '#2563eb' }];

    assert.equal(
      matchesSmartSearchEntry(matchingEntry, parsed, {
        entryTagIds: ['t1'],
        allTags: tags,
        now,
      }),
      true
    );
    assert.equal(
      matchesSmartSearchEntry(excludedEntry, parsed, {
        entryTagIds: ['t1'],
        allTags: tags,
        now,
      }),
      false
    );
  });

  it('strips APP1 EXIF and COM segments losslessly from JPEG while preserving SOI and SOS image bytes', async () => {
    const { stripJpegMetadataLossless } = await import('../src/utils/exifTools');
    // Minimal JPEG: SOI (FF D8) + APP1 EXIF (FF E1, len 8) + COM (FF FE, len 6) + SOS (FF DA) + payload + EOI (FF D9)
    const sample = new Uint8Array([
      0xff, 0xd8,
      0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
      0xff, 0xfe, 0x00, 0x06, 0x48, 0x69, 0x21, 0x21,
      0xff, 0xda, 0x00, 0x04, 0x11, 0x22, 0xff, 0xd9,
    ]);
    const { cleaned, removedSegments } = stripJpegMetadataLossless(sample);
    assert.equal(removedSegments, 2);
    assert.deepEqual(
      Array.from(cleaned),
      [0xff, 0xd8, 0xff, 0xda, 0x00, 0x04, 0x11, 0x22, 0xff, 0xd9]
    );
  });

  it('computes side-by-side line diff with added, removed, changed, and unchanged rows', async () => {
    const { computeSideBySideDiff } = await import('../src/utils/textDiff');
    const diff = computeSideBySideDiff(
      'linha 1\nlinha antiga\nlinha 3',
      'linha 1\nlinha nova\nlinha 3\nlinha extra'
    );
    assert.equal(diff.unchangedCount, 2);
    assert.equal(diff.removedCount, 1);
    assert.equal(diff.addedCount, 2);
    assert.equal(diff.rows.some((r) => r.kind === 'changed'), true);
    assert.equal(diff.rows.some((r) => r.kind === 'added'), true);
  });
});


