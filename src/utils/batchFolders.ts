import { validateEntryName } from './fileHelpers';

export interface ParsedBatchFolders {
  /** Normalized unique folder paths in creation order (each item may have nested segments like "2026/01 - Janeiro"). */
  paths: string[];
  /** Validation errors per invalid line. */
  errors: string[];
}

export interface BatchFolderPreset {
  id: string;
  label: string;
  description: string;
  lines: string[];
}

export const BATCH_FOLDER_PRESETS: BatchFolderPreset[] = [
  {
    id: 'months',
    label: 'Meses (01 a 12)',
    description: '12 pastas numeradas de Janeiro a Dezembro',
    lines: [
      '01 - Janeiro',
      '02 - Fevereiro',
      '03 - Março',
      '04 - Abril',
      '05 - Maio',
      '06 - Junho',
      '07 - Julho',
      '08 - Agosto',
      '09 - Setembro',
      '10 - Outubro',
      '11 - Novembro',
      '12 - Dezembro',
    ],
  },
  {
    id: 'study',
    label: 'Estudos',
    description: 'Aulas, Apostilas, Exercícios, Provas e Resumos',
    lines: ['01 - Aulas', '02 - Apostilas', '03 - Exercícios', '04 - Provas', '05 - Resumos'],
  },
  {
    id: 'project',
    label: 'Projeto completo',
    description: 'Documentos, Planilhas, Mídia, Referências e Entrega',
    lines: [
      '01 - Documentos',
      '02 - Planilhas',
      '03 - Mídia/Fotos',
      '03 - Mídia/Vídeos',
      '04 - Referências',
      '05 - Entrega Final',
    ],
  },
  {
    id: 'quarters',
    label: 'Trimestres (Q1–Q4)',
    description: 'Quatro pastas trimestrais',
    lines: ['Q1 - 1º Trimestre', 'Q2 - 2º Trimestre', 'Q3 - 3º Trimestre', 'Q4 - 4º Trimestre'],
  },
];

/**
 * Parses a multi-line (or semicolon-separated) list of folder names/paths.
 * Supports nested paths like "Estudos/Biologia" and deduplicates case-insensitively.
 */
export function parseBatchFolderInput(raw: string): ParsedBatchFolders {
  const lines = raw
    .split(/\r?\n|;/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const paths: string[] = [];
  const seen = new Set<string>();
  const errors: string[] = [];

  for (const rawLine of lines) {
    const normalized = rawLine
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '')
      .replace(/\/{2,}/g, '/');

    if (!normalized) continue;

    const segments = normalized.split('/').map((seg) => seg.trim());
    let lineError: string | null = null;

    for (const seg of segments) {
      if (!seg) {
        lineError = `Caminho inválido em "${rawLine}".`;
        break;
      }
      const err = validateEntryName(seg);
      if (err) {
        lineError = `"${rawLine}": ${err}`;
        break;
      }
    }

    if (lineError) {
      errors.push(lineError);
      continue;
    }

    const cleanPath = segments.join('/');
    const dedupeKey = cleanPath.toLowerCase();
    if (!seen.has(dedupeKey)) {
      seen.add(dedupeKey);
      paths.push(cleanPath);
    }
  }

  return { paths, errors };
}

/**
 * Generates a numbered folder sequence (e.g. "Aula 01" .. "Aula 10").
 */
export function generateNumberedFolders(
  prefix: string,
  start: number,
  count: number,
  padDigits = 2
): string[] {
  const safePrefix = prefix.trim() || 'Pasta';
  const safeStart = Number.isFinite(start) ? Math.max(0, Math.floor(start)) : 1;
  const safeCount = Number.isFinite(count)
    ? Math.max(1, Math.min(200, Math.floor(count)))
    : 5;
  const safePad = Math.max(1, Math.min(4, Math.floor(padDigits)));

  const out: string[] = [];
  for (let i = 0; i < safeCount; i++) {
    const num = String(safeStart + i).padStart(safePad, '0');
    out.push(`${safePrefix} ${num}`);
  }
  return out;
}
