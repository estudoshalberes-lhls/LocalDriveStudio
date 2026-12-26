export interface TypeAheadItem {
  id: string;
  name: string;
}

export function normalizeTypeAheadText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Finds the best matching item for instant Type-to-Select keyboard navigation.
 *
 * - Prefers prefix matches (`name.startsWith(query)`), falling back to substring matches.
 * - If the user repeatedly taps the same single character (e.g. pressing "r" twice),
 *   cycles smoothly through all items starting with that character starting after `currentId`.
 */
export function findTypeAheadMatch<T extends TypeAheadItem>(
  items: readonly T[],
  query: string,
  currentId: string | null = null,
  cycleSingleChar = false
): T | null {
  const needle = normalizeTypeAheadText(query);
  if (!needle || items.length === 0) return null;

  const prefixMatches = items.filter((item) =>
    normalizeTypeAheadText(item.name).startsWith(needle)
  );

  if (prefixMatches.length > 0) {
    if (cycleSingleChar && needle.length === 1 && currentId) {
      const idx = prefixMatches.findIndex((item) => item.id === currentId);
      if (idx !== -1) {
        return prefixMatches[(idx + 1) % prefixMatches.length];
      }
    }
    return prefixMatches[0];
  }

  const containsMatch = items.find((item) =>
    normalizeTypeAheadText(item.name).includes(needle)
  );
  return containsMatch ?? null;
}

/**
 * Updates the rolling type-ahead buffer given a new typed key and timestamp.
 * Automatically resets after `resetMs` (default 900ms) and detects single-letter cycling.
 */
export function advanceTypeAheadBuffer(
  prevBuffer: string,
  prevTimestamp: number,
  key: string,
  now: number,
  resetMs = 900
): { buffer: string; cycleSingleChar: boolean } {
  const expired = now - prevTimestamp > resetMs;
  const base = expired ? '' : prevBuffer;
  const normKey = normalizeTypeAheadText(key);

  // Pressing the exact same single letter repeatedly cycles through matches
  if (
    !expired &&
    base.length === 1 &&
    normKey.length === 1 &&
    normalizeTypeAheadText(base) === normKey
  ) {
    return { buffer: base, cycleSingleChar: true };
  }

  return { buffer: `${base}${key}`, cycleSingleChar: false };
}
