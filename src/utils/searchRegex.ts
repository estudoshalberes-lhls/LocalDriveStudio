export function buildSearchRegex(
  pattern: string,
  opts: { isRegex: boolean; caseSensitive: boolean; wholeWord: boolean }
): RegExp {
  const source = opts.isRegex
    ? pattern
    : pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const wrapped = opts.wholeWord ? `\\b(?:${source})\\b` : source;
  const flags = opts.caseSensitive ? 'g' : 'gi';
  return new RegExp(wrapped, flags);
}
