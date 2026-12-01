import type { LocalEntry } from '../types/files';
import { readEntryAsArrayBuffer, readEntryFile } from './fileSystem';
import {
  parseJpegExif,
  stripImageMetadataViaCanvas,
  stripJpegMetadataLossless,
  type ExifMetadata,
} from '../utils/exifTools';
import { isImageExtension } from '../utils/fileHelpers';

export type SanitizerFileKind = 'image' | 'pdf' | 'docx' | 'unsupported';

export interface InspectedFileMetadata {
  entry: LocalEntry;
  kind: SanitizerFileKind;
  hasSensitiveMetadata: boolean;
  summary: string[];
  fields: {
    title?: string;
    author?: string;
    subject?: string;
    keywords?: string;
    creator?: string;
    company?: string;
    lastModifiedBy?: string;
    revision?: string;
    camera?: string;
    dateTime?: string;
    gps?: string;
  };
  exif?: ExifMetadata;
}

export interface SanitizeEditOptions {
  stripAll: boolean;
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  company?: string;
}

export interface SanitizeResult {
  blob: Blob;
  mimeType: string;
  removedFields: string[];
  originalSize: number;
  cleanedSize: number;
}

export function classifySanitizerKind(ext: string): SanitizerFileKind {
  const clean = ext.toLowerCase();
  if (clean === 'pdf') return 'pdf';
  if (clean === 'docx') return 'docx';
  if (['jpg', 'jpeg', 'png', 'webp'].includes(clean)) return 'image';
  if (isImageExtension(clean)) return 'image';
  return 'unsupported';
}

function extractXmlTagValue(xml: string, tagName: string): string {
  const re = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = xml.match(re);
  return m ? m[1].trim() : '';
}

function replaceOrClearXmlTag(
  xml: string,
  tagName: string,
  newValue: string
): string {
  const escaped = newValue
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const re = new RegExp(`<${tagName}[^>]*>[\\s\\S]*?<\\/${tagName}>`, 'gi');
  if (re.test(xml)) {
    return xml.replace(
      re,
      escaped ? `<${tagName}>${escaped}</${tagName}>` : `<${tagName}/>`
    );
  }
  return xml;
}

export async function inspectFileMetadata(
  entry: LocalEntry
): Promise<InspectedFileMetadata> {
  const kind = classifySanitizerKind(entry.extension);
  const base: InspectedFileMetadata = {
    entry,
    kind,
    hasSensitiveMetadata: false,
    summary: [],
    fields: {},
  };

  if (kind === 'unsupported') return base;

  const buffer = await readEntryAsArrayBuffer(entry);

  if (kind === 'image') {
    const ext = entry.extension.toLowerCase();
    if (ext === 'jpg' || ext === 'jpeg') {
      const exif = parseJpegExif(buffer);
      base.exif = exif;
      const camera = [exif.make, exif.model].filter(Boolean).join(' ').trim();
      if (camera) {
        base.fields.camera = camera;
        base.summary.push(`Câmera: ${camera}`);
      }
      if (exif.dateTime) {
        base.fields.dateTime = exif.dateTime;
        base.summary.push(`Data EXIF: ${exif.dateTime}`);
      }
      if (exif.software) {
        base.fields.creator = exif.software;
        base.summary.push(`Software: ${exif.software}`);
      }
      if (exif.hasGps && exif.gpsLat !== undefined && exif.gpsLng !== undefined) {
        base.fields.gps = `${exif.gpsLat}, ${exif.gpsLng}`;
        base.summary.push(`GPS: ${exif.gpsLat}, ${exif.gpsLng}`);
      }
      if (exif.hasExif || exif.markerCount > 0) {
        base.hasSensitiveMetadata = true;
        if (base.summary.length === 0) {
          base.summary.push(`${exif.markerCount} bloco(s) de metadados EXIF/COM`);
        }
      }
    } else {
      // Check PNG text chunks (tEXt / iTXt / zTXt / eXIf)
      const bytes = new Uint8Array(buffer);
      const ascii = new TextDecoder('latin1').decode(
        bytes.subarray(0, Math.min(bytes.length, 65536))
      );
      const hasPngMeta = /tEXt|iTXt|zTXt|eXIf|EXIF|XML:com\.adobe/i.test(ascii);
      if (hasPngMeta) {
        base.hasSensitiveMetadata = true;
        base.summary.push('Blocos de texto/metadados embutidos (tEXt/XMP/EXIF)');
      }
    }
    return base;
  }

  if (kind === 'pdf') {
    const pdfDoc = await (await import('pdf-lib')).PDFDocument.load(buffer, {
      ignoreEncryption: true,
      updateMetadata: false,
    });
    const title = pdfDoc.getTitle() || '';
    const author = pdfDoc.getAuthor() || '';
    const subject = pdfDoc.getSubject() || '';
    const keywords = pdfDoc.getKeywords() || '';
    const creator = pdfDoc.getCreator() || '';
    const producer = pdfDoc.getProducer() || '';

    base.fields = {
      title,
      author,
      subject,
      keywords,
      creator: [creator, producer].filter(Boolean).join(' / '),
    };
    if (author) base.summary.push(`Autor: ${author}`);
    if (title) base.summary.push(`Título: ${title}`);
    if (creator || producer) base.summary.push(`Software: ${creator || producer}`);
    if (keywords) base.summary.push(`Palavras-chave: ${keywords}`);
    base.hasSensitiveMetadata = Boolean(
      author || title || subject || keywords || creator || producer
    );
    return base;
  }

  if (kind === 'docx') {
    const zip = await (await import('jszip')).default.loadAsync(buffer);
    const coreFile = zip.file('docProps/core.xml');
    const appFile = zip.file('docProps/app.xml');
    if (coreFile) {
      const coreXml = await coreFile.async('string');
      base.fields.title = extractXmlTagValue(coreXml, 'dc:title');
      base.fields.author = extractXmlTagValue(coreXml, 'dc:creator');
      base.fields.subject = extractXmlTagValue(coreXml, 'dc:subject');
      base.fields.keywords = extractXmlTagValue(coreXml, 'cp:keywords');
      base.fields.lastModifiedBy = extractXmlTagValue(
        coreXml,
        'cp:lastModifiedBy'
      );
      base.fields.revision = extractXmlTagValue(coreXml, 'cp:revision');
    }
    if (appFile) {
      const appXml = await appFile.async('string');
      base.fields.company = extractXmlTagValue(appXml, 'Company');
      base.fields.creator = extractXmlTagValue(appXml, 'Application');
    }
    if (base.fields.author) base.summary.push(`Autor: ${base.fields.author}`);
    if (base.fields.lastModifiedBy) {
      base.summary.push(`Última edição por: ${base.fields.lastModifiedBy}`);
    }
    if (base.fields.company) {
      base.summary.push(`Empresa: ${base.fields.company}`);
    }
    if (base.fields.revision) {
      base.summary.push(`Revisão #${base.fields.revision}`);
    }
    base.hasSensitiveMetadata = Boolean(
      base.fields.author ||
        base.fields.lastModifiedBy ||
        base.fields.company ||
        base.fields.title ||
        base.fields.keywords
    );
    return base;
  }

  return base;
}

export async function sanitizeFileMetadata(
  entry: LocalEntry,
  options: SanitizeEditOptions
): Promise<SanitizeResult> {
  const kind = classifySanitizerKind(entry.extension);
  const removedFields: string[] = [];

  if (kind === 'image') {
    const ext = entry.extension.toLowerCase();
    const file = await readEntryFile(entry);
    if (ext === 'jpg' || ext === 'jpeg') {
      const ab = await file.arrayBuffer();
      const { cleaned, removedSegments } = stripJpegMetadataLossless(
        new Uint8Array(ab)
      );
      if (removedSegments > 0) {
        removedFields.push(`${removedSegments} segmento(s) EXIF/GPS/IPTC/COM`);
      }
      const copy = new Uint8Array(cleaned.byteLength);
      copy.set(cleaned);
      const blob = new Blob([copy], { type: 'image/jpeg' });
      return {
        blob,
        mimeType: 'image/jpeg',
        removedFields,
        originalSize: file.size,
        cleanedSize: blob.size,
      };
    }
    const blob = await stripImageMetadataViaCanvas(file, entry.mimeType);
    removedFields.push('Metadados de imagem (EXIF/XMP/tEXt)');
    return {
      blob,
      mimeType: blob.type || entry.mimeType,
      removedFields,
      originalSize: file.size,
      cleanedSize: blob.size,
    };
  }

  if (kind === 'pdf') {
    const ab = await readEntryAsArrayBuffer(entry);
    const pdfDoc = await (await import('pdf-lib')).PDFDocument.load(ab, { ignoreEncryption: true });
    const titleVal = options.stripAll ? '' : (options.title ?? '');
    const authorVal = options.stripAll ? '' : (options.author ?? '');
    const subjectVal = options.stripAll ? '' : (options.subject ?? '');
    const kwVal = options.stripAll ? '' : (options.keywords ?? '');

    pdfDoc.setTitle(titleVal);
    pdfDoc.setAuthor(authorVal);
    pdfDoc.setSubject(subjectVal);
    pdfDoc.setKeywords(
      kwVal
        ? kwVal
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean)
        : []
    );
    pdfDoc.setCreator('');
    pdfDoc.setProducer('');
    removedFields.push('Autor, Criador, Produtor e histórico PDF');

    const bytes = await pdfDoc.save({ useObjectStreams: true });
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: 'application/pdf' });
    return {
      blob,
      mimeType: 'application/pdf',
      removedFields,
      originalSize: ab.byteLength,
      cleanedSize: blob.size,
    };
  }

  if (kind === 'docx') {
    const ab = await readEntryAsArrayBuffer(entry);
    const zip = await (await import('jszip')).default.loadAsync(ab);

    const coreFile = zip.file('docProps/core.xml');
    if (coreFile) {
      let coreXml = await coreFile.async('string');
      coreXml = replaceOrClearXmlTag(
        coreXml,
        'dc:title',
        options.stripAll ? '' : (options.title ?? '')
      );
      coreXml = replaceOrClearXmlTag(
        coreXml,
        'dc:creator',
        options.stripAll ? '' : (options.author ?? '')
      );
      coreXml = replaceOrClearXmlTag(
        coreXml,
        'dc:subject',
        options.stripAll ? '' : (options.subject ?? '')
      );
      coreXml = replaceOrClearXmlTag(
        coreXml,
        'cp:keywords',
        options.stripAll ? '' : (options.keywords ?? '')
      );
      coreXml = replaceOrClearXmlTag(coreXml, 'cp:lastModifiedBy', '');
      coreXml = replaceOrClearXmlTag(coreXml, 'cp:revision', '1');
      zip.file('docProps/core.xml', coreXml);
      removedFields.push('Autor, Último Editor, Revisões (core.xml)');
    }

    const appFile = zip.file('docProps/app.xml');
    if (appFile) {
      let appXml = await appFile.async('string');
      appXml = replaceOrClearXmlTag(
        appXml,
        'Company',
        options.stripAll ? '' : (options.company ?? '')
      );
      appXml = replaceOrClearXmlTag(appXml, 'Manager', '');
      appXml = replaceOrClearXmlTag(appXml, 'Application', '');
      zip.file('docProps/app.xml', appXml);
      removedFields.push('Empresa, Gerente, Aplicativo (app.xml)');
    }

    const blob = await zip.generateAsync({
      type: 'blob',
      mimeType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      compression: 'DEFLATE',
    });
    return {
      blob,
      mimeType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      removedFields,
      originalSize: ab.byteLength,
      cleanedSize: blob.size,
    };
  }

  throw new Error('Formato não suportado para sanitização de metadados.');
}
