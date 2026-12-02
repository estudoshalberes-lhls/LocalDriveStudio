/**
 * Turns raw browser file-reading errors (often English DOMException text)
 * into a Portuguese explanation that says what happened and what to do.
 * Messages that are already in Portuguese and not about reading are kept.
 */
export function humanizeFileReadError(raw: unknown): string {
  const text =
    typeof raw === 'string'
      ? raw
      : raw instanceof Error
        ? `${raw.name}: ${raw.message}`
        : String(raw ?? '');
  if (/NotReadableError|could not be read|requested file could not/i.test(text)) {
    return 'O arquivo mudou, foi movido ou apagado depois que a pasta foi aberta. Abra a pasta de novo para ler a versão atual.';
  }
  if (/NotFoundError|could not be found|A requested file or directory/i.test(text)) {
    return 'O arquivo não foi encontrado. Ele pode ter sido movido, renomeado ou apagado.';
  }
  if (/NotAllowedError|SecurityError|permission|denied|insecure/i.test(text)) {
    return 'O navegador não deu permissão para ler este arquivo. Conecte a pasta de novo e permita o acesso.';
  }
  if (/QuotaExceededError|out of memory|Array buffer allocation failed/i.test(text)) {
    return 'O arquivo é grande demais para abrir neste navegador. Tente baixá-lo e abrir em outro programa.';
  }
  return text;
}
