export type DiffRowKind = 'same' | 'added' | 'removed' | 'changed';

export interface SideBySideDiffRow {
  leftLineNo: number | null;
  rightLineNo: number | null;
  leftText: string;
  rightText: string;
  kind: DiffRowKind;
}

export interface TextDiffResult {
  rows: SideBySideDiffRow[];
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
}

/**
 * Computes a clean side-by-side line diff using LCS (with a fast guard for very large files).
 */
export function computeSideBySideDiff(
  oldText: string,
  newText: string
): TextDiffResult {
  const oldLines = oldText.replace(/\r\n/g, '\n').split('\n');
  const newLines = newText.replace(/\r\n/g, '\n').split('\n');

  const MAX_LCS_LINES = 1200;
  if (oldLines.length > MAX_LCS_LINES || newLines.length > MAX_LCS_LINES) {
    // Fast linear line comparison fallback for huge files
    const maxLen = Math.max(oldLines.length, newLines.length);
    const rows: SideBySideDiffRow[] = [];
    let addedCount = 0;
    let removedCount = 0;
    let unchangedCount = 0;

    for (let i = 0; i < maxLen; i++) {
      const l = i < oldLines.length ? oldLines[i] : null;
      const r = i < newLines.length ? newLines[i] : null;
      if (l !== null && r !== null && l === r) {
        unchangedCount += 1;
        rows.push({
          leftLineNo: i + 1,
          rightLineNo: i + 1,
          leftText: l,
          rightText: r,
          kind: 'same',
        });
      } else if (l !== null && r !== null) {
        removedCount += 1;
        addedCount += 1;
        rows.push({
          leftLineNo: i + 1,
          rightLineNo: i + 1,
          leftText: l,
          rightText: r,
          kind: 'changed',
        });
      } else if (l !== null) {
        removedCount += 1;
        rows.push({
          leftLineNo: i + 1,
          rightLineNo: null,
          leftText: l,
          rightText: '',
          kind: 'removed',
        });
      } else if (r !== null) {
        addedCount += 1;
        rows.push({
          leftLineNo: null,
          rightLineNo: i + 1,
          leftText: '',
          rightText: r,
          kind: 'added',
        });
      }
    }
    return { rows, addedCount, removedCount, unchangedCount };
  }

  const m = oldLines.length;
  const n = newLines.length;
  const dp: Uint32Array[] = Array.from(
    { length: m + 1 },
    () => new Uint32Array(n + 1)
  );

  for (let i = m - 1; i >= 0; i--) {
    const row = dp[i];
    const nextRow = dp[i + 1];
    for (let j = n - 1; j >= 0; j--) {
      if (oldLines[i] === newLines[j]) {
        row[j] = nextRow[j + 1] + 1;
      } else {
        row[j] = nextRow[j] >= row[j + 1] ? nextRow[j] : row[j + 1];
      }
    }
  }

  const rawOps: Array<{
    type: 'same' | 'removed' | 'added';
    lineNo: number;
    text: string;
  }> = [];

  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      rawOps.push({ type: 'same', lineNo: i + 1, text: oldLines[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rawOps.push({ type: 'removed', lineNo: i + 1, text: oldLines[i] });
      i += 1;
    } else {
      rawOps.push({ type: 'added', lineNo: j + 1, text: newLines[j] });
      j += 1;
    }
  }
  while (i < m) {
    rawOps.push({ type: 'removed', lineNo: i + 1, text: oldLines[i] });
    i += 1;
  }
  while (j < n) {
    rawOps.push({ type: 'added', lineNo: j + 1, text: newLines[j] });
    j += 1;
  }

  // Pair adjacent removed + added blocks into clean side-by-side rows
  const rows: SideBySideDiffRow[] = [];
  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = 0;
  let leftCounter = 0;
  let rightCounter = 0;

  let k = 0;
  while (k < rawOps.length) {
    if (rawOps[k].type === 'same') {
      leftCounter += 1;
      rightCounter += 1;
      unchangedCount += 1;
      rows.push({
        leftLineNo: leftCounter,
        rightLineNo: rightCounter,
        leftText: rawOps[k].text,
        rightText: rawOps[k].text,
        kind: 'same',
      });
      k += 1;
      continue;
    }

    const removedBlock: string[] = [];
    const addedBlock: string[] = [];
    while (k < rawOps.length && rawOps[k].type !== 'same') {
      if (rawOps[k].type === 'removed') removedBlock.push(rawOps[k].text);
      else addedBlock.push(rawOps[k].text);
      k += 1;
    }

    const pairs = Math.max(removedBlock.length, addedBlock.length);
    for (let p = 0; p < pairs; p++) {
      const hasL = p < removedBlock.length;
      const hasR = p < addedBlock.length;
      if (hasL) {
        leftCounter += 1;
        removedCount += 1;
      }
      if (hasR) {
        rightCounter += 1;
        addedCount += 1;
      }
      rows.push({
        leftLineNo: hasL ? leftCounter : null,
        rightLineNo: hasR ? rightCounter : null,
        leftText: hasL ? removedBlock[p] : '',
        rightText: hasR ? addedBlock[p] : '',
        kind: hasL && hasR ? 'changed' : hasL ? 'removed' : 'added',
      });
    }
  }

  return { rows, addedCount, removedCount, unchangedCount };
}
