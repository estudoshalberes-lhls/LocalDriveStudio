import { useContext, useMemo, useRef, useState } from 'react';
import { saveAttachment, deleteAttachment } from '../../services/organizerStore';
import { Archive, ArchiveRestore, Check, Download, Inbox, Layers, Plus, Tag, Trash2 } from 'lucide-react';
import {
  BOARD_BACKGROUNDS,
  INBOX,
  cardsInColumn,
  createBoard,
  filterActive,
  formatShortDate,
  moveCard,
  newCard,
  newId,
  sortedColumns,
  toIcs,
  updateBoard,
  upsertCard,
  type CardFilter,
  type DueFilter,
  type LabelColor,
  type OrgBoard,
  type OrgCard,
  type OrgData,
  type OrgLabel,
} from '../../utils/organizer';
import { BG_CLASS, BG_NAME, CardTile, ColorPicker, ColorSelect, FolderContext, boardBgClass, useFolderImage, DND_CARD, fieldClass, hasType, labelClass, MenuItem, Popover, type Update } from './shared';
import { AddCard } from './BoardView';

// ============================================================================ Table
export function TableView({ data, board, visible, labels, onOpenCard, update }: { data: OrgData; board: OrgBoard; visible: (c: OrgCard) => boolean; labels: Map<string, OrgLabel>; onOpenCard: (id: string) => void; update: Update }) {
  const [sort, setSort] = useState<'list' | 'date' | 'title'>('list');
  const cols = sortedColumns(board);
  const colIndex = new Map(cols.map((c, i) => [c.id, i]));
  const rows = useMemo(() => {
    const list = data.cards.filter((c) => c.boardId === board.id && !c.archived && colIndex.has(c.columnId) && visible(c));
    return list.sort((a, b) =>
      sort === 'title'
        ? a.title.localeCompare(b.title, 'pt-BR')
        : sort === 'date'
          ? (a.date ?? '9999').localeCompare(b.date ?? '9999') || (a.time ?? '').localeCompare(b.time ?? '')
          : colIndex.get(a.columnId)! - colIndex.get(b.columnId)! || a.order - b.order
    );
  }, [board.id, colIndex, data.cards, sort, visible]);
  const th = (key: typeof sort, label: string) => (
    <th scope="col" className="text-left font-semibold px-3 py-2" aria-sort={sort === key ? 'ascending' : 'none'}>
      <button type="button" onClick={() => setSort(key)} className="hover:underline">
        {label}
      </button>
    </th>
  );
  return (
    <div className="flex-1 min-h-0 overflow-auto p-3 sm:p-4">
      <div className="rounded-xl bg-white dark:bg-slate-900 shadow-md overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
            <tr>
              <th scope="col" className="w-10 px-3 py-2">
                <span className="sr-only">Concluído</span>
              </th>
              {th('title', 'Cartão')}
              {th('list', 'Lista')}
              <th scope="col" className="text-left font-semibold px-3 py-2">
                Etiquetas
              </th>
              {th('date', 'Data')}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-slate-500 dark:text-slate-400">
                  Nenhum cartão.
                </td>
              </tr>
            )}
            {rows.map((c) => (
              <tr key={c.id} className="border-t border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60">
                <td className="px-3 py-2">
                  <input type="checkbox" checked={c.done} onChange={() => update((d) => upsertCard(d, { ...c, done: !c.done }))} aria-label={`Concluído: ${c.title}`} className="accent-blue-600 w-4 h-4" />
                </td>
                <td className="px-3 py-2">
                  <button type="button" onClick={() => onOpenCard(c.id)} className={`text-left hover:underline ${c.done ? 'line-through text-slate-500' : ''}`}>
                    {c.title}
                  </button>
                </td>
                <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{cols.find((x) => x.id === c.columnId)?.title}</td>
                <td className="px-3 py-2">
                  <span className="flex flex-wrap gap-1">
                    {c.labelIds.map((id) => {
                      const l = labels.get(id);
                      return l ? (
                        <span key={id} className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${labelClass(l.color)}`}>
                          {l.name}
                        </span>
                      ) : null;
                    })}
                  </span>
                </td>
                <td className="px-3 py-2 tabular-nums text-slate-700 dark:text-slate-200">{c.date ? `${formatShortDate(c.date)}${c.time ? ` ${c.time}` : ''}` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ============================================================================ Filter
const DUE_OPTIONS: Array<[DueFilter, string, string]> = [
  ['none', 'Sem datas', 'bg-slate-400'],
  ['overdue', 'Atrasado', 'bg-red-600'],
  ['day', 'A ser entregue em um dia', 'bg-amber-400'],
  ['week', 'A ser entregue em uma semana', 'bg-slate-500'],
  ['month', 'A ser entregue em um mês', 'bg-slate-500'],
];

export function FilterPanel({ filter, onChange, labels, onClose }: { filter: CardFilter; onChange: (f: CardFilter) => void; labels: OrgLabel[]; onClose: () => void }) {
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const sec = 'text-xs font-semibold text-slate-600 dark:text-slate-300 mt-3 mb-1';
  return (
    <Popover title="Filtrar" onClose={onClose} className="right-2 top-12 w-80">
      <label htmlFor="ld-filter-text" className={sec}>
        Palavra-chave
      </label>
      <input id="ld-filter-text" value={filter.text} onChange={(e) => onChange({ ...filter, text: e.target.value })} placeholder="Insira uma palavra-chave…" className={`${fieldClass} w-full`} />
      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">Pesquise cartões, etiquetas, descrições e checklists.</p>
      <p className={sec}>Status do cartão</p>
      {(
        [
          ['done', 'Marcado como concluído'],
          ['open', 'Não marcado como concluído'],
        ] as const
      ).map(([v, label]) => (
        <label key={v} className="flex items-center gap-2 py-1 text-sm">
          <input type="checkbox" checked={filter.status === v} onChange={(e) => onChange({ ...filter, status: e.target.checked ? v : 'all' })} className="accent-blue-600" />
          {label}
        </label>
      ))}
      <p className={sec}>Data de entrega</p>
      {DUE_OPTIONS.map(([v, label, dot]) => (
        <label key={v} className="flex items-center gap-2 py-1 text-sm">
          <input type="checkbox" checked={filter.due.includes(v)} onChange={() => onChange({ ...filter, due: toggle(filter.due, v) })} className="accent-blue-600" />
          <span className={`w-2.5 h-2.5 rounded-full ${dot}`} aria-hidden="true" />
          {label}
        </label>
      ))}
      <p className={sec}>Etiquetas</p>
      <label className="flex items-center gap-2 py-1 text-sm">
        <input type="checkbox" checked={filter.noLabels} onChange={(e) => onChange({ ...filter, noLabels: e.target.checked })} className="accent-blue-600" />
        <Tag className="w-3.5 h-3.5" aria-hidden="true" /> Sem etiquetas
      </label>
      {labels.map((l) => (
        <label key={l.id} className="flex items-center gap-2 py-1 text-sm">
          <input type="checkbox" checked={filter.labelIds.includes(l.id)} onChange={() => onChange({ ...filter, labelIds: toggle(filter.labelIds, l.id) })} className="accent-blue-600" />
          <span className={`flex-1 h-7 rounded px-2 flex items-center text-xs font-semibold ${labelClass(l.color)}`}>{l.name}</span>
        </label>
      ))}
      {filterActive(filter) && (
        <button type="button" onClick={() => onChange({ text: '', status: 'all', due: [], labelIds: [], noLabels: false })} className="mt-3 w-full h-8 rounded-md bg-slate-100 dark:bg-slate-800 text-sm">
          Limpar filtros
        </button>
      )}
    </Popover>
  );
}

// ============================================================================ Board menu
export function BoardMenu({
  data,
  board,
  update,
  onClose,
  onOpenCard,
}: {
  data: OrgData;
  board: OrgBoard;
  update: Update;
  onClose: () => void;
  onOpenCard: (id: string) => void;
}) {
  const [page, setPage] = useState<'main' | 'labels' | 'archived' | 'background'>('main');
  const [labelDraft, setLabelDraft] = useState<{ name: string; color: LabelColor }>({ name: '', color: 'blue' });
  const allCollapsed = sortedColumns(board).every((c) => c.collapsed);
  const download = (name: string, text: string, type: string) => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  const archivedCards = data.cards.filter((c) => c.archived && c.boardId === board.id);
  const archivedLists = board.columns.filter((c) => c.archived);
  const title = page === 'labels' ? 'Etiquetas' : page === 'archived' ? 'Itens arquivados' : page === 'background' ? 'Plano de fundo' : 'Menu';

  return (
    <Popover title={title} onClose={onClose} className="right-2 top-12 w-80">
      {page === 'main' && (
        <>
          <MenuItem icon={<Tag className="w-4 h-4" />} onClick={() => setPage('labels')}>
            Etiquetas
          </MenuItem>
          <MenuItem icon={<Archive className="w-4 h-4" />} onClick={() => setPage('archived')}>
            Itens arquivados
          </MenuItem>
          <MenuItem icon={<Layers className="w-4 h-4" />} onClick={() => setPage('background')}>
            Plano de fundo
          </MenuItem>
          <hr className="my-1 border-slate-200 dark:border-slate-700" />
          <MenuItem onClick={() => update((d) => updateBoard(d, board.id, (b) => ({ ...b, columns: b.columns.map((c) => ({ ...c, collapsed: !allCollapsed })) })))}>
            {allCollapsed ? 'Expandir todas as listas' : 'Recolher todas as listas'}
          </MenuItem>
          <MenuItem
            onClick={() => {
              const name = window.prompt('Nome do quadro', board.name);
              if (name?.trim()) update((d) => updateBoard(d, board.id, (b) => ({ ...b, name: name.trim() })));
            }}
          >
            Renomear quadro
          </MenuItem>
          <hr className="my-1 border-slate-200 dark:border-slate-700" />
          <MenuItem icon={<Download className="w-4 h-4" />} onClick={() => download('organizador.ics', toIcs(data), 'text/calendar')}>
            Exportar agenda (.ics)
          </MenuItem>
          <MenuItem icon={<Download className="w-4 h-4" />} onClick={() => window.print()}>
            Imprimir
          </MenuItem>
          {data.boards.length > 1 && (
            <MenuItem
              icon={<Trash2 className="w-4 h-4" />}
              danger
              onClick={() => {
                const n = data.cards.filter((c) => c.boardId === board.id).length;
                if (!window.confirm(`Excluir o quadro “${board.name}” e seus ${n} cartões?`)) return;
                update((d) => {
                  const boards = d.boards.filter((b) => b.id !== board.id);
                  return { ...d, updatedAt: Date.now(), boards, activeBoardId: boards[0].id, cards: d.cards.filter((c) => c.boardId !== board.id) };
                });
                onClose();
              }}
            >
              Excluir quadro
            </MenuItem>
          )}
        </>
      )}
      {page === 'labels' && (
        <div className="space-y-2">
          {data.labels.map((l) => (
            <div key={l.id} className="flex items-center gap-1.5">
              <label className="sr-only" htmlFor={`ld-lbl-${l.id}`}>
                Nome da etiqueta
              </label>
              <input
                id={`ld-lbl-${l.id}`}
                value={l.name}
                onChange={(e) => update((d) => ({ ...d, updatedAt: Date.now(), labels: d.labels.map((x) => (x.id === l.id ? { ...x, name: e.target.value.slice(0, 60) } : x)) }))}
                className={`flex-1 min-w-0 h-8 rounded px-2 text-xs font-semibold ${labelClass(l.color)}`}
              />
              <label className="sr-only" htmlFor={`ld-lblc-${l.id}`}>
                Cor
              </label>
              <ColorSelect id={`ld-lblc-${l.id}`} label={`Cor de ${l.name}`} className="w-36" value={l.color} onChange={(c) => update((d) => ({ ...d, updatedAt: Date.now(), labels: d.labels.map((x) => (x.id === l.id ? { ...x, color: c } : x)) }))} />
              <button
                type="button"
                aria-label={`Excluir etiqueta ${l.name}`}
                onClick={() => update((d) => ({ ...d, updatedAt: Date.now(), labels: d.labels.filter((x) => x.id !== l.id), cards: d.cards.map((c) => ({ ...c, labelIds: c.labelIds.filter((x) => x !== l.id) })) }))}
                className="p-1.5 rounded text-slate-500 hover:text-red-600"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!labelDraft.name.trim()) return;
              update((d) => ({ ...d, updatedAt: Date.now(), labels: [...d.labels, { id: newId(), name: labelDraft.name.trim(), color: labelDraft.color }] }));
              setLabelDraft({ ...labelDraft, name: '' });
            }}
            className="flex gap-1.5 pt-2 border-t border-slate-200 dark:border-slate-700"
          >
            <label htmlFor="ld-lbl-new" className="sr-only">
              Nova etiqueta
            </label>
            <input id="ld-lbl-new" value={labelDraft.name} onChange={(e) => setLabelDraft({ ...labelDraft, name: e.target.value })} placeholder="Nova etiqueta" className={`${fieldClass} h-8 flex-1 min-w-0`} />
            <label htmlFor="ld-lbl-new-c" className="sr-only">
              Cor
            </label>
            <ColorSelect id="ld-lbl-new-c" label="Cor da nova etiqueta" className="w-36" value={labelDraft.color} onChange={(c) => setLabelDraft({ ...labelDraft, color: c })} />
            <button type="submit" aria-label="Criar etiqueta" className="h-8 w-8 rounded bg-blue-600 text-white flex items-center justify-center">
              <Plus className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}
      {page === 'archived' && (
        <div className="space-y-2">
          {archivedCards.length === 0 && archivedLists.length === 0 && <p className="text-sm text-slate-500 dark:text-slate-400">Nada arquivado.</p>}
          {archivedLists.map((l) => (
            <div key={l.id} className="flex items-center gap-2 text-sm">
              <span className="flex-1 truncate">Lista: {l.title}</span>
              <button type="button" onClick={() => update((d) => updateBoard(d, board.id, (b) => ({ ...b, columns: b.columns.map((c) => (c.id === l.id ? { ...c, archived: false } : c)) })))} className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800" aria-label={`Restaurar lista ${l.title}`}>
                <ArchiveRestore className="w-4 h-4" />
              </button>
            </div>
          ))}
          {archivedCards.map((c) => (
            <div key={c.id} className="flex items-center gap-2 text-sm">
              <button type="button" onClick={() => onOpenCard(c.id)} className="flex-1 text-left truncate hover:underline">
                {c.title}
              </button>
              <button type="button" onClick={() => update((d) => upsertCard(d, { ...c, archived: false }))} className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800" aria-label={`Restaurar ${c.title}`}>
                <ArchiveRestore className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}
      {page === 'background' && <BackgroundPicker board={board} update={update} />}
    </Popover>
  );
}

function BackgroundPicker({ board, update }: { board: OrgBoard; update: Update }) {
  const folder = useContext(FolderContext);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const setBg = (p: Partial<OrgBoard>) => update((d) => updateBoard(d, board.id, (b) => ({ ...b, ...p })));
  const photo = useFolderImage(board.backgroundImage);
  const pickPhoto = async (file?: File) => {
    if (!file || !folder) return;
    if (!file.type.startsWith('image/')) return;
    setBusy(true);
    try {
      const old = board.backgroundImage;
      const path = await saveAttachment(folder, `fundo-${board.id}`, file);
      setBg({ backgroundImage: path });
      if (old) void deleteAttachment(folder, old);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">Foto</p>
      {board.backgroundImage && photo && <img src={photo} alt="Foto atual do fundo" className="w-full h-24 object-cover rounded-lg" />}
      <div className="flex gap-2">
        <button type="button" disabled={busy || !folder} onClick={() => input.current?.click()} className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-50">
          {board.backgroundImage ? 'Trocar foto…' : 'Escolher foto…'}
        </button>
        {board.backgroundImage && (
          <button
            type="button"
            onClick={() => {
              if (folder && board.backgroundImage) void deleteAttachment(folder, board.backgroundImage);
              setBg({ backgroundImage: undefined });
            }}
            className="h-9 px-3 rounded-lg text-sm hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Remover foto
          </button>
        )}
        <input ref={input} type="file" accept="image/*" hidden onChange={(e) => void pickPhoto(e.target.files?.[0])} />
      </div>
      <p className="text-[11px] text-slate-500 dark:text-slate-400">A foto fica guardada na pasta do organizador.</p>

      <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">Degradês</p>
      <div className="grid grid-cols-2 gap-2">
        {BOARD_BACKGROUNDS.map((bg) => {
          const on = !board.backgroundImage && board.background === bg;
          return (
            <button key={bg} type="button" onClick={() => setBg({ background: bg, backgroundImage: undefined })} aria-pressed={on} className={`h-12 rounded-lg ${BG_CLASS[bg]} text-white text-xs font-semibold flex items-end p-1.5 ${on ? 'ring-2 ring-offset-2 ring-blue-500 dark:ring-offset-slate-900' : ''}`}>
              {BG_NAME[bg]}
              {on && <Check className="w-3.5 h-3.5 ml-auto" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">Cor sólida</p>
      <ColorPicker
        label="Cor sólida do fundo"
        value={!board.backgroundImage && board.background.startsWith('#') ? (board.background as LabelColor) : undefined}
        onPick={(c) => {
          const hex = c.startsWith('#') ? c : PRESET_HEX[c as keyof typeof PRESET_HEX];
          setBg({ background: hex as `#${string}`, backgroundImage: undefined });
        }}
      />
    </div>
  );
}

/** Solid board colors for the preset swatches. */
const PRESET_HEX = { blue: '#2f5bd3', green: '#15803d', amber: '#d97706', red: '#b91c1c', violet: '#6d28d9', pink: '#be185d', teal: '#0f766e', slate: '#475569' } as const;

function BoardSwatch({ board }: { board: OrgBoard }) {
  const photo = useFolderImage(board.backgroundImage);
  return photo ? <img src={photo} alt="" className="w-10 h-8 rounded-md object-cover" /> : <span className={`w-10 h-8 rounded-md ${boardBgClass(board.background)}`} aria-hidden="true" />;
}

// ============================================================================ Boards
export function BoardSwitcher({ data, update, onClose }: { data: OrgData; update: Update; onClose: () => void }) {
  const [name, setName] = useState('');
  return (
    <Popover title="Mudar de quadros" onClose={onClose} className="bottom-14 left-1/2 -translate-x-1/2 w-80">
      <ul className="space-y-1">
        {data.boards.map((b) => (
          <li key={b.id}>
            <button
              type="button"
              aria-current={b.id === data.activeBoardId ? 'true' : undefined}
              onClick={() => {
                update((d) => ({ ...d, activeBoardId: b.id }));
                onClose();
              }}
              className={`w-full flex items-center gap-3 p-1.5 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-slate-800 ${b.id === data.activeBoardId ? 'bg-slate-100 dark:bg-slate-800' : ''}`}
            >
              <BoardSwatch board={b} />
              <span className="flex-1 text-sm font-medium truncate">{b.name}</span>
              <span className="text-xs text-slate-500 dark:text-slate-400">{data.cards.filter((c) => c.boardId === b.id && !c.archived).length}</span>
            </button>
          </li>
        ))}
      </ul>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          const bg = BOARD_BACKGROUNDS[data.boards.length % BOARD_BACKGROUNDS.length];
          const b = createBoard(name.trim(), bg);
          update((d) => ({ ...d, updatedAt: Date.now(), boards: [...d.boards, b], activeBoardId: b.id }));
          setName('');
          onClose();
        }}
        className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-700 flex gap-2"
      >
        <label htmlFor="ld-new-board" className="sr-only">
          Nome do novo quadro
        </label>
        <input id="ld-new-board" value={name} onChange={(e) => setName(e.target.value)} placeholder="Novo quadro" className={`${fieldClass} flex-1 min-w-0`} />
        <button type="submit" disabled={!name.trim()} className="h-9 px-3 rounded-lg bg-blue-600 text-white text-sm font-medium disabled:opacity-40">
          Criar
        </button>
      </form>
    </Popover>
  );
}

// ============================================================================ Inbox
export function InboxPanel({ data, labels, today, update, onOpenCard }: { data: OrgData; labels: Map<string, OrgLabel>; today: string; update: Update; onOpenCard: (id: string) => void }) {
  const cards = cardsInColumn(data, '', INBOX);
  const [over, setOver] = useState(false);
  return (
    <section
      aria-label="Caixa de entrada"
      onDragOver={(e) => {
        if (!hasType(e, DND_CARD)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const id = e.dataTransfer.getData(DND_CARD);
        if (!id) return;
        e.preventDefault();
        update((d) => moveCard(d, id, '', INBOX, cardsInColumn(d, '', INBOX).length));
      }}
      className={`h-full flex flex-col rounded-xl bg-white dark:bg-slate-900 border shadow-sm min-w-0 ${over ? 'border-blue-500' : 'border-slate-200 dark:border-slate-800'}`}
    >
      <div className="flex items-center gap-2 p-3 border-b border-slate-200 dark:border-slate-800">
        <Inbox className="w-4 h-4" aria-hidden="true" />
        <h2 className="text-sm font-semibold">Caixa de entrada</h2>
        <span className="text-xs text-slate-500 dark:text-slate-400">{cards.length}</span>
      </div>
      <p className="px-3 pt-2 text-xs text-slate-500 dark:text-slate-400">Anote rápido o que surgir. Depois arraste para uma lista do quadro ou para um dia do planejador.</p>
      <ol className="flex-1 min-h-0 overflow-y-auto p-2 space-y-2">
        {cards.map((c) => (
          <li key={c.id}>
            <CardTile
              card={c}
              labels={labels}
              today={today}
              onOpen={() => onOpenCard(c.id)}
              onToggleDone={() => update((d) => upsertCard(d, { ...c, done: !c.done }))}
              onToggleChecklistItem={(itemId) =>
                update((d) =>
                  upsertCard(d, {
                    ...c,
                    checklist: c.checklist.map((it) => (it.id === itemId ? { ...it, done: !it.done } : it)),
                  })
                )
              }
            />
          </li>
        ))}
      </ol>
      <AddCard label="Adicionar à caixa de entrada" onAdd={(title) => update((d) => upsertCard(d, newCard('', INBOX, { title })))} />
    </section>
  );
}
