export type AppShortcutId =
  | 'commandPalette'
  | 'searchFiles'
  | 'quickSearchSlash'
  | 'openShortcutsModal'
  | 'renameEntry'
  | 'newFolder'
  | 'altCChord'
  | 'selectAll'
  | 'copyEntries'
  | 'cutEntries'
  | 'pasteEntries'
  | 'undoOperation'
  | 'quickLookSpace'
  | 'refreshFolder'
  | 'focusMode'
  | 'batchRename'
  | 'batchFindReplace'
  | 'batchImageProcess';

export type AppShortcutCategory =
  | 'Navegação e Busca'
  | 'Operações em Lote'
  | 'Arquivos e Edição'
  | 'Visualização e Painéis';

export interface AppShortcutDefinition {
  id: AppShortcutId;
  category: AppShortcutCategory;
  label: string;
  description: string;
  defaultCombo: string;
  chordFollowUpHint?: string;
}

export const APP_SHORTCUT_DEFINITIONS: AppShortcutDefinition[] = [
  {
    id: 'commandPalette',
    category: 'Navegação e Busca',
    label: 'Paleta de Comandos',
    description: 'Abre a busca global de comandos, operações em lote e arquivos.',
    defaultCombo: 'Ctrl+K',
  },
  {
    id: 'searchFiles',
    category: 'Navegação e Busca',
    label: 'Buscar Arquivos e Conteúdo',
    description: 'Foca e seleciona a barra superior de pesquisa por nome ou conteúdo.',
    defaultCombo: 'Ctrl+F',
  },
  {
    id: 'quickSearchSlash',
    category: 'Navegação e Busca',
    label: 'Foco Rápido na Pesquisa',
    description: 'Salta diretamente para o campo de busca quando fora de campos de texto.',
    defaultCombo: '/',
  },
  {
    id: 'openShortcutsModal',
    category: 'Navegação e Busca',
    label: 'Central de Atalhos do Aplicativo',
    description: 'Abre o painel interativo para consultar e personalizar todos os atalhos.',
    defaultCombo: 'Ctrl+/',
  },
  {
    id: 'batchRename',
    category: 'Operações em Lote',
    label: 'Renomear em Lote',
    description: 'Abre o estúdio de renomeação em massa com padrões, numeração e sufixos.',
    defaultCombo: 'Ctrl+Shift+R',
  },
  {
    id: 'batchFindReplace',
    category: 'Operações em Lote',
    label: 'Busca e Substituição em Lote',
    description: 'Pesquisa e substitui texto ou Regex simultaneamente em múltiplos arquivos.',
    defaultCombo: 'Ctrl+Shift+H',
  },
  {
    id: 'batchImageProcess',
    category: 'Operações em Lote',
    label: 'Processamento de Imagens em Lote',
    description: 'Converte formato (WebP/PNG/JPEG), redimensiona e comprime imagens em massa.',
    defaultCombo: 'Ctrl+Shift+I',
  },
  {
    id: 'renameEntry',
    category: 'Arquivos e Edição',
    label: 'Renomear Item Selecionado',
    description: 'Renomeia o arquivo ou pasta atualmente focado ou selecionado.',
    defaultCombo: 'F2',
  },
  {
    id: 'newFolder',
    category: 'Arquivos e Edição',
    label: 'Criar Nova Pasta',
    description: 'Cria uma nova pasta dentro do diretório local ativo.',
    defaultCombo: 'Ctrl+Shift+N',
  },
  {
    id: 'altCChord',
    category: 'Arquivos e Edição',
    label: 'Acorde de Criação e Upload Rápido',
    description: 'Pressione o atalho base seguido de F (Nova pasta), U (Upload arquivo) ou I (Upload pasta).',
    defaultCombo: 'Alt+C',
    chordFollowUpHint: 'seguido de F, U ou I',
  },
  {
    id: 'selectAll',
    category: 'Arquivos e Edição',
    label: 'Selecionar Todos os Itens',
    description: 'Seleciona todos os arquivos e pastas visíveis no diretório atual.',
    defaultCombo: 'Ctrl+A',
  },
  {
    id: 'copyEntries',
    category: 'Arquivos e Edição',
    label: 'Copiar Itens Selecionados',
    description: 'Copia os arquivos ou pastas selecionados para a área de transferência interna.',
    defaultCombo: 'Ctrl+C',
  },
  {
    id: 'cutEntries',
    category: 'Arquivos e Edição',
    label: 'Recortar Itens Selecionados',
    description: 'Prepara os itens selecionados para movimentação ao colar.',
    defaultCombo: 'Ctrl+X',
  },
  {
    id: 'pasteEntries',
    category: 'Arquivos e Edição',
    label: 'Colar na Pasta Atual',
    description: 'Cola ou move os itens da área de transferência para a pasta aberta.',
    defaultCombo: 'Ctrl+V',
  },
  {
    id: 'undoOperation',
    category: 'Arquivos e Edição',
    label: 'Desfazer Última Operação',
    description: 'Reverte exclusão para lixeira, renomeação ou movimentação recente.',
    defaultCombo: 'Ctrl+Z',
  },
  {
    id: 'quickLookSpace',
    category: 'Visualização e Painéis',
    label: 'Pré-visualização Rápida (Quick Look)',
    description: 'Abre a prévia instantânea do arquivo selecionado ou alterna o painel de detalhes.',
    defaultCombo: 'Space',
  },
  {
    id: 'focusMode',
    category: 'Visualização e Painéis',
    label: 'Alternar Modo Foco',
    description: 'Oculta ou restaura a barra lateral e o painel de detalhes para máxima área útil.',
    defaultCombo: 'Ctrl+Shift+F',
  },
  {
    id: 'refreshFolder',
    category: 'Visualização e Painéis',
    label: 'Atualizar Pasta Local',
    description: 'Recarrega os arquivos do disco local sem reiniciar o aplicativo.',
    defaultCombo: 'F5',
  },
];

export const CUSTOM_SHORTCUTS_STORAGE_KEY = 'localdrive_custom_shortcuts_v1';

export type ShortcutMap = Record<AppShortcutId, string>;

export function getDefaultShortcutMap(): ShortcutMap {
  const map = {} as ShortcutMap;
  for (const def of APP_SHORTCUT_DEFINITIONS) {
    map[def.id] = def.defaultCombo;
  }
  return map;
}

export function normalizeComboString(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const parts = trimmed
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);

  let ctrl = false;
  let alt = false;
  let shift = false;
  let keyPart = '';

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === 'ctrl' || lower === 'control' || lower === 'cmd' || lower === 'meta') {
      ctrl = true;
    } else if (lower === 'alt' || lower === 'option') {
      alt = true;
    } else if (lower === 'shift') {
      shift = true;
    } else if (lower === 'space' || lower === 'espaço' || part === ' ') {
      keyPart = 'Space';
    } else if (lower === 'escape' || lower === 'esc') {
      keyPart = 'Escape';
    } else if (/^f([1-9]|1[0-2])$/i.test(part)) {
      keyPart = part.toUpperCase();
    } else if (part.length === 1) {
      keyPart = part.toUpperCase();
    } else {
      keyPart = part.charAt(0).toUpperCase() + part.slice(1);
    }
  }

  if (!keyPart) return '';
  const tokens: string[] = [];
  if (ctrl) tokens.push('Ctrl');
  if (alt) tokens.push('Alt');
  if (shift) tokens.push('Shift');
  tokens.push(keyPart);
  return tokens.join('+');
}

export function loadCustomShortcuts(): ShortcutMap {
  const defaults = getDefaultShortcutMap();
  if (typeof window === 'undefined' || !window.localStorage) {
    return defaults;
  }
  try {
    const raw = window.localStorage.getItem(CUSTOM_SHORTCUTS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Record<AppShortcutId, string>>;
    if (!parsed || typeof parsed !== 'object') return defaults;
    const merged: ShortcutMap = { ...defaults };
    for (const def of APP_SHORTCUT_DEFINITIONS) {
      const candidate = parsed[def.id];
      if (typeof candidate === 'string' && candidate.trim().length > 0) {
        const normalized = normalizeComboString(candidate);
        if (normalized) {
          merged[def.id] = normalized;
        }
      }
    }
    return merged;
  } catch {
    return defaults;
  }
}

export function saveCustomShortcuts(shortcuts: ShortcutMap): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      CUSTOM_SHORTCUTS_STORAGE_KEY,
      JSON.stringify(shortcuts)
    );
  } catch {
    // ignore storage quota errors
  }
}

const MODIFIER_ONLY_KEYS = new Set([
  'Control',
  'Shift',
  'Alt',
  'Meta',
  'OS',
  'CapsLock',
]);

export function formatKeyboardEventToCombo(
  e: Pick<
    KeyboardEvent,
    'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'
  >
): string | null {
  if (MODIFIER_ONLY_KEYS.has(e.key)) {
    return null;
  }

  const ctrl = Boolean(e.ctrlKey || e.metaKey);
  const alt = Boolean(e.altKey);
  const shift = Boolean(e.shiftKey);

  let keyLabel = '';
  if (e.code === 'Space' || e.key === ' ') {
    keyLabel = 'Space';
  } else if (e.key === '/' || e.code === 'Slash' || e.code === 'IntlRo') {
    keyLabel = '/';
  } else if (/^F([1-9]|1[0-2])$/i.test(e.key)) {
    keyLabel = e.key.toUpperCase();
  } else if (e.key === 'Escape') {
    keyLabel = 'Escape';
  } else if (e.key === 'Backspace') {
    keyLabel = 'Backspace';
  } else if (e.key === 'Delete') {
    keyLabel = 'Delete';
  } else if (e.key === 'Enter') {
    keyLabel = 'Enter';
  } else if (e.key.length === 1) {
    keyLabel = e.key.toUpperCase();
  } else {
    return null;
  }

  const tokens: string[] = [];
  if (ctrl) tokens.push('Ctrl');
  if (alt) tokens.push('Alt');
  if (shift && keyLabel !== '?') tokens.push('Shift');
  tokens.push(keyLabel);

  return tokens.join('+');
}

export function matchesShortcutCombo(
  e: Pick<
    KeyboardEvent,
    'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'
  >,
  targetCombo: string
): boolean {
  const normalizedTarget = normalizeComboString(targetCombo);
  if (!normalizedTarget) return false;
  const eventCombo = formatKeyboardEventToCombo(e);
  if (!eventCombo) return false;
  return normalizeComboString(eventCombo) === normalizedTarget;
}

export function detectShortcutConflict(
  shortcuts: ShortcutMap,
  targetId: AppShortcutId,
  candidateCombo: string
): AppShortcutDefinition | null {
  const normalized = normalizeComboString(candidateCombo);
  if (!normalized) return null;
  for (const def of APP_SHORTCUT_DEFINITIONS) {
    if (def.id === targetId) continue;
    if (normalizeComboString(shortcuts[def.id]) === normalized) {
      return def;
    }
  }
  return null;
}

export function formatShortcutDisplayTokens(combo: string): string[] {
  const normalized = normalizeComboString(combo);
  if (!normalized) return [];
  return normalized.split('+').map((token) =>
    token === 'Space' ? 'Espaço' : token
  );
}
