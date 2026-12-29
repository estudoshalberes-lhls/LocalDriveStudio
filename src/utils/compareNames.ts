/**
 * Name order of the file lists ("arquivo2" before "arquivo10", accents and case
 * ignored). One collator for all comparisons: `localeCompare` with options
 * builds a new one on every call, which froze folders with thousands of files.
 */
export const compareNames = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' }).compare;
