import { useState } from 'react';
import { Archive, ChevronsLeftRight, ChevronsRightLeft, FileStack, MoreHorizontal, Palette, Plus, X } from 'lucide-react';
import {
  cardFromTemplate,
  cardsInColumn,
  moveCard,
  moveColumn,
  newCard,
  newId,
  sortedColumns,
  updateBoard,
  upsertCard,
  type LabelColor,
  type OrgBoard,
  type OrgCard,
  type OrgData,
  type OrgLabel,
  type OrgTemplate,
} from '../../utils/organizer';
import { CardTile, ColorPicker, boardIsLight, coverClass, DND_CARD, DND_LIST, fieldClass, hasType, MenuItem, Popover, type Update } from './shared';

interface Props {
  data: OrgData;
  board: OrgBoard;
  visible: (c: OrgCard) => boolean;
  labels: Map<string, OrgLabel>;
  today: string;
  update: Update;
  onOpenCard: (id: string) => void;
}

export function BoardView({ data, board, visible, labels, today, update, onOpenCard }: Props) {
  const [dropCard, setDropCard] = useState<{ col: string; index: number } | null>(null);
  const [dropList, setDropList] = useState<number | null>(null);
  const [newList, setNewList] = useState('');
  const [addingList, setAddingList] = useState(false);
  const columns = sortedColumns(board);

  const toggleDone = (c: OrgCard) => update((d) => upsertCard(d, { ...c, done: !c.done }));

  return (
    <div
      className="flex-1 min-h-0 flex gap-3 overflow-x-auto overflow-y-hidden p-3 sm:p-4 items-start"
      onDragOver={(e) => {
        if (!hasType(e, DND_LIST)) return;
        e.preventDefault();
      }}
      onDrop={(e) => {
        const id = e.dataTransfer.getData(DND_LIST);
        if (!id) return;
        e.preventDefault();
        update((d) => moveColumn(d, board.id, id, dropList ?? columns.length));
        setDropList(null);
      }}
    >
      {columns.map((col, colIndex) => {
        const all = cardsInColumn(data, board.id, col.id);
        const cards = all.filter(visible);
        const over = col.wipLimit !== undefined && all.length > col.wipLimit;
        if (col.collapsed) {
          return (
            <section
              key={col.id}
              aria-label={`Lista ${col.title} (recolhida), ${all.length} cartões`}
              draggable
              onDragStart={(e) => e.dataTransfer.setData(DND_LIST, col.id)}
              onDragOver={(e) => {
                if (hasType(e, DND_LIST)) setDropList(colIndex);
                if (hasType(e, DND_CARD)) e.preventDefault();
              }}
              onDrop={(e) => {
                const id = e.dataTransfer.getData(DND_CARD);
                if (!id) return;
                e.preventDefault();
                e.stopPropagation();
                update((d) => moveCard(d, id, board.id, col.id, all.length));
              }}
              className={`shrink-0 w-11 rounded-xl ${over ? 'bg-amber-200 dark:bg-amber-900' : 'bg-slate-100 dark:bg-slate-900'} shadow-md py-2 flex flex-col items-center gap-2 ${dropList === colIndex ? 'outline outline-2 outline-white' : ''}`}
            >
              <button
                type="button"
                onClick={() => update((d) => updateBoard(d, board.id, (b) => ({ ...b, columns: b.columns.map((c) => (c.id === col.id ? { ...c, collapsed: false } : c)) })))}
                aria-label={`Expandir lista ${col.title}`}
                className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
              >
                <ChevronsLeftRight className="w-4 h-4" />
              </button>
              <span className="[writing-mode:vertical-rl] text-sm font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                {col.title} <span className="font-normal text-slate-500 dark:text-slate-400">{all.length}</span>
              </span>
            </section>
          );
        }
        return (
          <section
            key={col.id}
            aria-label={`Lista ${col.title}, ${cards.length} ${cards.length === 1 ? 'cartão' : 'cartões'}`}
            onDragOver={(e) => {
              if (hasType(e, DND_LIST)) {
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                setDropList(e.clientX < r.left + r.width / 2 ? colIndex : colIndex + 1);
                return;
              }
              if (!hasType(e, DND_CARD)) return;
              e.preventDefault();
              if (!dropCard || dropCard.col !== col.id) setDropCard({ col: col.id, index: cards.length });
            }}
            onDragLeave={(e) => {
              if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropCard(null);
            }}
            onDrop={(e) => {
              const id = e.dataTransfer.getData(DND_CARD);
              if (!id) return;
              e.preventDefault();
              e.stopPropagation();
              // Index among visible cards → index among all cards of the list.
              const vIndex = dropCard?.col === col.id ? dropCard.index : cards.length;
              const anchor = cards[vIndex];
              const index = anchor ? all.findIndex((c) => c.id === anchor.id) : all.length;
              update((d) => moveCard(d, id, board.id, col.id, index));
              setDropCard(null);
            }}
            className={`relative shrink-0 w-[272px] max-h-full flex flex-col rounded-xl shadow-md ${over ? 'bg-amber-100 dark:bg-amber-950' : 'bg-slate-100 dark:bg-slate-900'} ${dropList === colIndex ? 'before:absolute before:-left-2 before:top-0 before:bottom-0 before:w-1 before:rounded before:bg-white' : ''}`}
          >
            <ListHeader board={board} colId={col.id} count={all.length} over={over} update={update} />
            <ol className="flex-1 min-h-[8px] overflow-y-auto px-2 space-y-2 pb-1">
              {cards.map((c, i) => (
                <li
                  key={c.id}
                  onDragOver={(e) => {
                    if (!hasType(e, DND_CARD)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                    const index = e.clientY < r.top + r.height / 2 ? i : i + 1;
                    if (dropCard?.col !== col.id || dropCard.index !== index) setDropCard({ col: col.id, index });
                  }}
                >
                  {dropCard?.col === col.id && dropCard.index === i && <div className="h-10 rounded-lg bg-slate-300/70 dark:bg-slate-700 mb-2" aria-hidden="true" />}
                  <CardTile
                    card={c}
                    labels={labels}
                    today={today}
                    onOpen={() => onOpenCard(c.id)}
                    onToggleDone={() => toggleDone(c)}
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
              {dropCard?.col === col.id && dropCard.index === cards.length && <li className="h-10 rounded-lg bg-slate-300/70 dark:bg-slate-700" aria-hidden="true" />}
            </ol>
            <AddCard onAdd={(title) => update((d) => upsertCard(d, newCard(board.id, col.id, { title })))} templates={data.templates} onTemplate={(t) => update((d) => upsertCard(d, cardFromTemplate(t, board.id, col.id)))} />
          </section>
        );
      })}

      {addingList ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newList.trim()) return;
            update((d) => updateBoard(d, board.id, (b) => ({ ...b, columns: [...b.columns, { id: newId(), title: newList.trim(), order: b.columns.length }] })));
            setNewList('');
          }}
          className="shrink-0 w-[272px] rounded-xl bg-slate-100 dark:bg-slate-900 p-2 space-y-2 shadow-md"
        >
          <label htmlFor="ld-org-new-list" className="sr-only">
            Nome da lista
          </label>
          <input id="ld-org-new-list" autoFocus value={newList} onChange={(e) => setNewList(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setAddingList(false)} placeholder="Nome da lista" className={`${fieldClass} w-full`} />
          <div className="flex gap-2">
            <button type="submit" className="h-8 px-3 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium">
              Adicionar lista
            </button>
            <button type="button" onClick={() => setAddingList(false)} aria-label="Cancelar" className="h-8 w-8 rounded-md hover:bg-slate-200 dark:hover:bg-slate-800 flex items-center justify-center">
              <X className="w-4 h-4" />
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setAddingList(true)}
          className={`shrink-0 w-[272px] flex items-center gap-2 rounded-xl backdrop-blur font-medium text-sm px-3 py-3 ${boardIsLight(board) ? 'bg-slate-900/10 hover:bg-slate-900/20 text-slate-900' : 'bg-black/30 hover:bg-black/40 text-white'}`}
        >
          <Plus className="w-4 h-4" aria-hidden="true" /> Adicionar outra lista
        </button>
      )}
    </div>
  );
}

function ListHeader({ board, colId, count, over, update }: { board: OrgBoard; colId: string; count: number; over: boolean; update: Update }) {
  const col = board.columns.find((c) => c.id === colId)!;
  const [menu, setMenu] = useState<'main' | 'limit' | 'color' | null>(null);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(col.title);
  const [limit, setLimit] = useState(String(col.wipLimit ?? ''));
  const patchCol = (p: Partial<typeof col>) => update((d) => updateBoard(d, board.id, (b) => ({ ...b, columns: b.columns.map((c) => (c.id === colId ? { ...c, ...p } : c)) })));
  const cols = sortedColumns(board);
  const idx = cols.findIndex((c) => c.id === colId);

  return (
    <div className="relative">
      {col.color && <div className={`h-2 rounded-t-xl ${coverClass(col.color)}`} aria-hidden="true" />}
      <div
        className="flex items-center gap-1 px-3 pt-2.5 pb-2 cursor-grab active:cursor-grabbing"
        draggable={!editing}
        onDragStart={(e) => {
          e.dataTransfer.setData(DND_LIST, colId);
          e.dataTransfer.effectAllowed = 'move';
        }}
      >
        {editing ? (
          <form
            className="flex-1"
            onSubmit={(e) => {
              e.preventDefault();
              if (title.trim()) patchCol({ title: title.trim() });
              setEditing(false);
            }}
          >
            <label htmlFor={`ld-list-title-${colId}`} className="sr-only">
              Nome da lista
            </label>
            <input
              id={`ld-list-title-${colId}`}
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={(e) => (e.currentTarget.form as HTMLFormElement).requestSubmit()}
              onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
              className={`${fieldClass} w-full h-8 font-semibold`}
            />
          </form>
        ) : (
          <h3 className="flex-1 min-w-0">
            <button type="button" onClick={() => { setTitle(col.title); setEditing(true); }} className="w-full text-left text-sm font-semibold text-slate-800 dark:text-slate-100 truncate rounded px-1 -mx-1 hover:bg-slate-200 dark:hover:bg-slate-800" title="Renomear lista">
              {col.title}
            </button>
          </h3>
        )}
        <span
          className={`text-xs tabular-nums px-1.5 rounded ${over ? 'bg-amber-400 text-slate-950 font-semibold' : 'text-slate-500 dark:text-slate-400'}`}
          title={col.wipLimit ? `Limite de ${col.wipLimit} cartões` : undefined}
        >
          {col.wipLimit ? `${count} / ${col.wipLimit}` : count}
        </span>
        <button type="button" onClick={() => patchCol({ collapsed: true })} aria-label={`Recolher lista ${col.title}`} className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300">
          <ChevronsRightLeft className="w-4 h-4" />
        </button>
        <button type="button" onClick={() => setMenu(menu ? null : 'main')} aria-label={`Ações da lista ${col.title}`} aria-expanded={Boolean(menu)} className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300">
          <MoreHorizontal className="w-4 h-4" />
        </button>
      </div>
      {menu === 'main' && (
        <Popover title="Ações da lista" onClose={() => setMenu(null)} className="right-0 top-10">
          <MenuItem onClick={() => setMenu('limit')}>Limite de cartões…</MenuItem>
          <MenuItem icon={<Palette className="w-4 h-4" />} onClick={() => setMenu('color')}>
            Cor da lista…
          </MenuItem>
          {idx > 0 && <MenuItem onClick={() => { update((d) => moveColumn(d, board.id, colId, idx - 1)); setMenu(null); }}>Mover para a esquerda</MenuItem>}
          {idx < cols.length - 1 && <MenuItem onClick={() => { update((d) => moveColumn(d, board.id, colId, idx + 1)); setMenu(null); }}>Mover para a direita</MenuItem>}
          <hr className="my-1 border-slate-200 dark:border-slate-700" />
          <MenuItem
            icon={<Archive className="w-4 h-4" />}
            onClick={() => {
              update((d) => ({ ...d, updatedAt: Date.now(), cards: d.cards.map((c) => (c.boardId === board.id && c.columnId === colId ? { ...c, archived: true } : c)) }));
              setMenu(null);
            }}
          >
            Arquivar todos os cartões desta lista
          </MenuItem>
          {cols.length > 1 && (
            <MenuItem
              icon={<Archive className="w-4 h-4" />}
              onClick={() => {
                patchCol({ archived: true });
                setMenu(null);
              }}
            >
              Arquivar esta lista
            </MenuItem>
          )}
        </Popover>
      )}
      {menu === 'limit' && (
        <Popover title="Limite de cartões" onClose={() => setMenu(null)} className="right-0 top-10">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const n = Math.floor(Number(limit));
              patchCol({ wipLimit: n > 0 ? n : undefined });
              setMenu(null);
            }}
            className="space-y-2"
          >
            <p className="text-xs text-slate-600 dark:text-slate-300">A lista fica destacada quando passar desse número de cartões.</p>
            <label htmlFor={`ld-limit-${colId}`} className="sr-only">
              Número máximo de cartões
            </label>
            <input id={`ld-limit-${colId}`} type="number" min={0} value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="Sem limite" className={`${fieldClass} w-full`} />
            <div className="flex gap-2">
              <button type="submit" className="h-8 px-3 rounded-md bg-blue-600 text-white text-sm font-medium">
                Salvar
              </button>
              <button type="button" onClick={() => { patchCol({ wipLimit: undefined }); setMenu(null); }} className="h-8 px-3 rounded-md text-sm hover:bg-slate-100 dark:hover:bg-slate-800">
                Remover limite
              </button>
            </div>
          </form>
        </Popover>
      )}
      {menu === 'color' && (
        <Popover title="Cor da lista" onClose={() => setMenu(null)} className="right-0 top-10">
          <ColorPicker label="Cor da lista" value={col.color} onPick={(c: LabelColor) => patchCol({ color: c })} />
          <button type="button" onClick={() => { patchCol({ color: undefined }); setMenu(null); }} className="mt-2 w-full h-8 rounded-md text-sm hover:bg-slate-100 dark:hover:bg-slate-800">
            Sem cor
          </button>
        </Popover>
      )}
    </div>
  );
}

export function AddCard({ onAdd, label = 'Adicionar um cartão', templates = [], onTemplate }: { onAdd: (title: string) => void; label?: string; templates?: OrgTemplate[]; onTemplate?: (t: OrgTemplate) => void }) {
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [text, setText] = useState('');
  if (!open) {
    return (
      <div className="m-2 mt-1">
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => setOpen(true)} className="flex-1 flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800">
            <Plus className="w-4 h-4" aria-hidden="true" /> {label}
          </button>
          {onTemplate && templates.length > 0 && (
            <button type="button" onClick={() => setPicking((p) => !p)} aria-expanded={picking} aria-label="Usar modelo" title="Usar modelo" className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800">
              <FileStack className="w-4 h-4" />
            </button>
          )}
        </div>
        {picking && onTemplate && (
          <ul aria-label="Modelos de cartão" className="mt-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1 shadow">
            {templates.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => { onTemplate(t); setPicking(false); }} className="w-full text-left px-2 py-1.5 rounded-md text-sm hover:bg-slate-100 dark:hover:bg-slate-800 truncate">
                  {t.name}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) onAdd(text.trim());
        setText('');
      }}
      className="m-2 mt-1 space-y-1.5"
    >
      <label className="sr-only" htmlFor="ld-org-add-card">
        Título do cartão
      </label>
      <textarea
        id="ld-org-add-card"
        autoFocus
        rows={2}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          e.currentTarget.style.height = 'auto';
          e.currentTarget.style.height = `${Math.max(56, e.currentTarget.scrollHeight)}px`;
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            (e.currentTarget.form as HTMLFormElement).requestSubmit();
          }
          if (e.key === 'Escape') {
            setText('');
            setOpen(false);
          }
        }}
        placeholder="Insira um título completo para o cartão…"
        className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 p-2 text-sm text-slate-900 dark:text-slate-100 leading-snug resize-y min-h-[56px]"
      />
      <div className="flex gap-2">
        <button type="submit" className="h-8 px-3 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium">
          Adicionar cartão
        </button>
        <button
          type="button"
          onClick={() => {
            setText('');
            setOpen(false);
          }}
          aria-label="Cancelar"
          className="h-8 w-8 rounded-md hover:bg-slate-200 dark:hover:bg-slate-800 flex items-center justify-center"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </form>
  );
}
