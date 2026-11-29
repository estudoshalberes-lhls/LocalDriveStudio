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
});

