import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Bell,
  FileStack,
  ArchiveRestore,
  CalendarDays,
  Check,
  CheckSquare,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  MoreHorizontal,
  MoveRight,
  Paperclip,
  Pencil,
  Share2,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { ExtendedFileSystemDirectoryHandle } from '../../types/files';
import { deleteAttachment, readAttachment, saveAttachment } from '../../services/organizerStore';
import {
  INBOX,
  REPEAT_LABEL,
  REMINDER_OPTIONS,
  templateFromCard,
  copyCard,
  formatShortDate,
  moveCard,
  newId,
  removeCard,
  sortedColumns,
  upsertCard,
  cardsInColumn,
  type LabelColor,
  type OrgCard,
  type OrgData,
  type RepeatRule,
} from '../../utils/organizer';
import { ColorPicker, ColorSelect, coverClass, fieldClass, labelClass, MenuItem, Popover, useFolderImage, type Notify, type Update } from './shared';

interface Props {
  card: OrgCard;
  data: OrgData;
  folder: ExtendedFileSystemDirectoryHandle;
  update: Update;
  notify: Notify;
  onClose: () => void;
}

export function CardDialog({ card, data, folder, update, notify, onClose }: Props) {
  const [menu, setMenu] = useState<'main' | 'move' | 'cover' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [item, setItem] = useState('');
  const [newLabel, setNewLabel] = useState<{ name: string; color: LabelColor }>({ name: '', color: 'violet' });
  const [editingLabelId, setEditingLabelId] = useState<string | null>(null);
  const [managingLabels, setManagingLabels] = useState(false);
  const [moveTo, setMoveTo] = useState({ board: card.boardId || data.activeBoardId, col: card.columnId });
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const patch = (p: Partial<OrgCard>) => update((d) => upsertCard(d, { ...card, ...p }));

  const board = data.boards.find((b) => b.id === card.boardId);
  const coverImg = useFolderImage(card.coverImage);
  const hasCover = Boolean(coverImg || card.cover);
  const listTitle = card.columnId === INBOX ? 'Caixa de entrada' : board?.columns.find((c) => c.id === card.columnId)?.title ?? '';

  // Focus the title once when the card opens (not on every keystroke elsewhere).
  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.focus();
    const len = el.value.length;
    try {
      el.setSelectionRange(len, len);
    } catch {
      // ignore
    }
  }, []);

  // Automatically adjust title textarea height so long names never get clipped at the top
  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(36, el.scrollHeight)}px`;
  }, [card.title]);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !menu) {
        e.stopImmediatePropagation();
        closeRef.current();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [menu]);

  const addFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (!list.length) return;
    try {
      const added: OrgCard['attachments'] = [];
      for (const f of list) {
        const path = await saveAttachment(folder, card.id, f);
        added.push({ id: newId(), name: path.split('/').pop() || f.name, path, size: f.size, type: f.type, addedAt: Date.now() });
      }
      update((d) => {
        const cur = d.cards.find((c) => c.id === card.id);
        return cur ? upsertCard(d, { ...cur, attachments: [...cur.attachments, ...added] }) : d;
      });
    } catch (err) {
      notify({ type: 'error', title: 'Não foi possível anexar', description: err instanceof Error ? err.message : undefined });
    }
  };

  const openAttachment = async (path: string) => {
    try {
      const file = await readAttachment(folder, path);
      const url = URL.createObjectURL(file);
      window.open(url, '_blank', 'noopener');
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      notify({ type: 'error', title: 'Anexo não encontrado na pasta do organizador' });
    }
  };

  const share = async () => {
    const lines = [
      card.title,
      card.date ? `Data: ${formatShortDate(card.date)}${card.time ? ` ${card.time}` : ''}` : '',
      card.description,
      ...card.checklist.map((i) => `${i.done ? '☑' : '☐'} ${i.text}`),
    ].filter(Boolean);
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      notify({ type: 'success', title: 'Cartão copiado como texto', description: 'Cole onde quiser compartilhar.' });
    } catch {
      notify({ type: 'error', title: 'Não foi possível copiar' });
    }
    setMenu(null);
  };

  const lbl = 'flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-100 mb-2';
  const imageAttachments = card.attachments.filter((a) => a.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif|bmp)$/i.test(a.name));
  const checked = card.checklist.filter((i) => i.done).length;

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center p-0 sm:p-6 overflow-y-auto">
      <div className="fixed inset-0 bg-slate-950/60" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ld-card-title"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setDragOver(true);
          }
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          setDragOver(false);
          void addFiles(e.dataTransfer.files);
        }}
        className={`relative w-full sm:max-w-3xl min-h-full sm:min-h-0 bg-white dark:bg-slate-900 sm:rounded-2xl shadow-2xl overflow-visible ${dragOver ? 'ring-4 ring-blue-500' : ''}`}
      >
        <div
          className={`relative bg-cover bg-center ${coverImg ? 'h-44' : card.cover ? `h-24 ${coverClass(card.cover)}` : 'h-14 bg-slate-100 dark:bg-slate-800'} sm:rounded-t-2xl`}
          style={coverImg ? { backgroundImage: `url(${coverImg})` } : undefined}
        >
          <span className={`absolute left-4 top-4 text-xs font-semibold px-2 py-1 rounded ${hasCover ? 'bg-black/45 text-white' : 'bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-100'}`}>{listTitle}</span>
          <div className="absolute right-3 top-3 flex items-center gap-1">
            <button type="button" onClick={() => setMenu(menu === 'cover' ? null : 'cover')} aria-label="Capa do cartão" aria-expanded={menu === 'cover'} className={`p-2 rounded-full ${hasCover ? 'text-white bg-black/30 hover:bg-black/45' : 'hover:bg-slate-200 dark:hover:bg-slate-700'}`}>
              <ImageIcon className="w-4 h-4" />
            </button>
            <button type="button" onClick={() => setMenu(menu === 'main' ? null : 'main')} aria-label="Ações do cartão" aria-expanded={menu === 'main'} className={`p-2 rounded-full ${hasCover ? 'text-white bg-black/30 hover:bg-black/45' : 'hover:bg-slate-200 dark:hover:bg-slate-700'}`}>
              <MoreHorizontal className="w-4 h-4" />
            </button>
            <button type="button" onClick={onClose} aria-label="Fechar" className={`p-2 rounded-full ${hasCover ? 'text-white bg-black/30 hover:bg-black/45' : 'hover:bg-slate-200 dark:hover:bg-slate-700'}`}>
              <X className="w-4 h-4" />
            </button>
          </div>
          {menu === 'cover' && (
            <Popover title="Capa" onClose={() => setMenu(null)} className="right-3 top-12">
              <ColorPicker label="Cor da capa" value={card.coverImage ? undefined : card.cover} onPick={(c) => patch({ cover: c, coverImage: undefined })} />
              <p className="mt-3 mb-1 text-xs font-semibold text-slate-600 dark:text-slate-300">Imagem (dos anexos)</p>
              {imageAttachments.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">Anexe uma imagem ao cartão para usá-la como capa.</p>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {imageAttachments.map((a) => (
                    <CoverChoice key={a.id} path={a.path} name={a.name} active={card.coverImage === a.path} onPick={() => patch({ coverImage: a.path })} />
                  ))}
                </div>
              )}
              <button type="button" onClick={() => { patch({ cover: undefined, coverImage: undefined }); setMenu(null); }} className="mt-3 w-full h-8 rounded-md text-sm hover:bg-slate-100 dark:hover:bg-slate-800">
                Remover capa
              </button>
            </Popover>
          )}
          {menu === 'main' && (
            <Popover title="Ações" onClose={() => setMenu(null)} className="right-3 top-12">
              <MenuItem icon={<Copy className="w-4 h-4" />} onClick={() => { update((d) => copyCard(d, card.id)); setMenu(null); notify({ type: 'success', title: 'Cartão copiado' }); }}>
                Copiar
              </MenuItem>
              <MenuItem
                icon={<FileStack className="w-4 h-4" />}
                onClick={() => {
                  update((d) => ({ ...d, updatedAt: Date.now(), templates: [...d.templates, templateFromCard(card)] }));
                  setMenu(null);
                  notify({ type: 'success', title: 'Modelo salvo', description: `“${card.title}” aparece em “Usar modelo” ao adicionar cartões.` });
                }}
              >
                Salvar como modelo
              </MenuItem>
              <MenuItem icon={<MoveRight className="w-4 h-4" />} onClick={() => setMenu('move')}>
                Mover…
              </MenuItem>
              <MenuItem icon={<Share2 className="w-4 h-4" />} onClick={() => void share()}>
                Compartilhar (copiar texto)
              </MenuItem>
              <hr className="my-1 border-slate-200 dark:border-slate-700" />
              {card.archived ? (
                <MenuItem icon={<ArchiveRestore className="w-4 h-4" />} onClick={() => { patch({ archived: false }); setMenu(null); }}>
                  Restaurar para o quadro
                </MenuItem>
              ) : (
                <MenuItem icon={<Archive className="w-4 h-4" />} onClick={() => { patch({ archived: true }); setMenu(null); onClose(); }}>
                  Arquivar
                </MenuItem>
              )}
              <MenuItem icon={<Trash2 className="w-4 h-4" />} danger onClick={() => { setMenu(null); setConfirmDelete(true); }}>
                Excluir…
              </MenuItem>
            </Popover>
          )}
          {menu === 'move' && (
            <Popover title="Mover cartão" onClose={() => setMenu(null)} className="right-3 top-12">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  update((d) => moveCard(d, card.id, moveTo.col === INBOX ? '' : moveTo.board, moveTo.col, cardsInColumn(d, moveTo.board, moveTo.col).length));
                  setMenu(null);
                }}
                className="space-y-2"
              >
                <label className="block text-xs">
                  Quadro
                  <select
                    value={moveTo.col === INBOX ? INBOX : moveTo.board}
                    onChange={(e) => {
                      if (e.target.value === INBOX) setMoveTo({ board: '', col: INBOX });
                      else {
                        const b = data.boards.find((x) => x.id === e.target.value)!;
                        setMoveTo({ board: b.id, col: sortedColumns(b)[0].id });
                      }
                    }}
                    className={`${fieldClass} w-full mt-1`}
                  >
                    {data.boards.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                    <option value={INBOX}>Caixa de entrada</option>
                  </select>
                </label>
                {moveTo.col !== INBOX && (
                  <label className="block text-xs">
                    Lista
                    <select value={moveTo.col} onChange={(e) => setMoveTo({ ...moveTo, col: e.target.value })} className={`${fieldClass} w-full mt-1`}>
                      {sortedColumns(data.boards.find((b) => b.id === moveTo.board) ?? data.boards[0]).map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.title}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <button type="submit" className="h-8 px-3 rounded-md bg-blue-600 text-white text-sm font-medium">
                  Mover
                </button>
              </form>
            </Popover>
          )}
        </div>

        <div className="p-4 sm:p-6 space-y-5">
          {card.archived && (
            <p className="rounded-lg bg-amber-100 text-amber-950 dark:bg-amber-500/20 dark:text-amber-100 px-3 py-2 text-sm">Este cartão está arquivado. Use ⋯ › Restaurar para devolvê-lo ao quadro.</p>
          )}
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={() => patch({ done: !card.done })}
              aria-pressed={card.done}
              aria-label={card.done ? 'Marcar como não concluído' : 'Marcar como concluído'}
              className={`mt-1.5 w-6 h-6 shrink-0 rounded-full border-2 flex items-center justify-center ${card.done ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-slate-400'}`}
            >
              {card.done && <Check className="w-4 h-4" />}
            </button>
            <label htmlFor="ld-card-title" className="sr-only">
              Título do cartão
            </label>
            <textarea
              id="ld-card-title"
              ref={titleRef}
              rows={1}
              value={card.title}
              onChange={(e) => {
                patch({ title: e.target.value.replace(/\n/g, ' ') });
                e.currentTarget.style.height = 'auto';
                e.currentTarget.style.height = `${Math.max(36, e.currentTarget.scrollHeight)}px`;
              }}
              placeholder="Nome do cartão"
              className="flex-1 min-w-0 resize-none overflow-hidden bg-transparent text-xl font-semibold leading-snug text-slate-900 dark:text-slate-50 rounded-md px-1.5 py-0.5 border border-transparent hover:border-slate-300 dark:hover:border-slate-700 focus:border-blue-500 focus:bg-slate-50/70 dark:focus:bg-slate-800/60 focus:outline-none"
            />
            <button type="button" onClick={() => patch({ important: !card.important })} aria-pressed={card.important} aria-label="Data importante" title="Data importante" className={`p-1.5 rounded-lg ${card.important ? 'text-amber-500' : 'text-slate-400 hover:text-amber-500'}`}>
              <Star className={`w-5 h-5 ${card.important ? 'fill-amber-500' : ''}`} />
            </button>
          </div>

          <section aria-labelledby="ld-card-labels">
            <div className="flex items-center justify-between gap-2 mb-2">
              <h3 id="ld-card-labels" className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-100">
                <Tag className="w-4 h-4" aria-hidden="true" /> Etiquetas
              </h3>
              {data.labels.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setManagingLabels((v) => !v);
                    setEditingLabelId(null);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  <Pencil className="w-3 h-3" aria-hidden="true" />
                  {managingLabels ? 'Concluir edição de etiquetas' : 'Editar ou excluir etiquetas'}
                </button>
              )}
            </div>

            {managingLabels ? (
              <div className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 p-3 mb-2">
                {data.labels.map((l) => (
                  <div key={l.id} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                    <label className="sr-only" htmlFor={`ld-card-edit-lbl-${l.id}`}>
                      Nome da etiqueta {l.name}
                    </label>
                    <input
                      id={`ld-card-edit-lbl-${l.id}`}
                      value={l.name}
                      placeholder="Nome da etiqueta"
                      onChange={(e) =>
                        update((d) => ({
                          ...d,
                          updatedAt: Date.now(),
                          labels: d.labels.map((x) => (x.id === l.id ? { ...x, name: e.target.value.slice(0, 60) } : x)),
                        }))
                      }
                      className={`flex-1 min-w-[140px] h-8 rounded-md px-2.5 text-xs font-semibold ${labelClass(l.color)} focus:outline-2 focus:outline-blue-500`}
                    />
                    <ColorSelect
                      id={`ld-card-edit-lbl-color-${l.id}`}
                      label={`Cor de ${l.name}`}
                      className="w-40"
                      value={l.color}
                      onChange={(c) =>
                        update((d) => ({
                          ...d,
                          updatedAt: Date.now(),
                          labels: d.labels.map((x) => (x.id === l.id ? { ...x, color: c } : x)),
                        }))
                      }
                    />
                    <button
                      type="button"
                      onClick={() =>
                        update((d) => ({
                          ...d,
                          updatedAt: Date.now(),
                          labels: d.labels.filter((x) => x.id !== l.id),
                          cards: d.cards.map((c) => ({ ...c, labelIds: c.labelIds.filter((x) => x !== l.id) })),
                        }))
                      }
                      aria-label={`Excluir etiqueta ${l.name}`}
                      title={`Excluir etiqueta ${l.name}`}
                      className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md border border-red-200 dark:border-red-900/60 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Excluir</span>
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {data.labels.map((l) => {
                  const on = card.labelIds.includes(l.id);
                  const isEditingThis = editingLabelId === l.id;
                  if (isEditingThis) {
                    return (
                      <div
                        key={l.id}
                        className="inline-flex flex-wrap items-center gap-1.5 p-1.5 rounded-lg border border-blue-300 dark:border-blue-700 bg-slate-50 dark:bg-slate-800"
                      >
                        <input
                          autoFocus
                          value={l.name}
                          onChange={(e) =>
                            update((d) => ({
                              ...d,
                              updatedAt: Date.now(),
                              labels: d.labels.map((x) => (x.id === l.id ? { ...x, name: e.target.value.slice(0, 60) } : x)),
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === 'Escape') {
                              e.preventDefault();
                              setEditingLabelId(null);
                            }
                          }}
                          className={`h-7 w-36 rounded px-2 text-xs font-semibold ${labelClass(l.color)}`}
                        />
                        <ColorSelect
                          label={`Cor de ${l.name}`}
                          className="w-36"
                          value={l.color}
                          onChange={(c) =>
                            update((d) => ({
                              ...d,
                              updatedAt: Date.now(),
                              labels: d.labels.map((x) => (x.id === l.id ? { ...x, color: c } : x)),
                            }))
                          }
                        />
                        <button
                          type="button"
                          onClick={() => {
                            update((d) => ({
                              ...d,
                              updatedAt: Date.now(),
                              labels: d.labels.filter((x) => x.id !== l.id),
                              cards: d.cards.map((c) => ({ ...c, labelIds: c.labelIds.filter((x) => x !== l.id) })),
                            }));
                            setEditingLabelId(null);
                          }}
                          aria-label={`Excluir etiqueta ${l.name}`}
                          title="Excluir etiqueta"
                          className="p-1 rounded text-red-600 hover:bg-red-100 dark:hover:bg-red-950/50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingLabelId(null)}
                          className="px-2 h-7 rounded bg-blue-600 text-white text-xs font-medium"
                        >
                          OK
                        </button>
                      </div>
                    );
                  }
                  return (
                    <div
                      key={l.id}
                      className={`inline-flex items-center rounded-md overflow-hidden ${labelClass(l.color)} ${
                        on ? 'ring-2 ring-offset-2 ring-blue-500 dark:ring-offset-slate-900' : ''
                      }`}
                    >
                      <button
                        type="button"
                        aria-pressed={on}
                        onClick={() => patch({ labelIds: on ? card.labelIds.filter((x) => x !== l.id) : [...card.labelIds, l.id] })}
                        className="h-8 pl-3 pr-2 text-sm font-semibold hover:brightness-110 flex items-center"
                      >
                        {on && <Check className="inline w-3.5 h-3.5 mr-1" aria-hidden="true" />}
                        {l.name}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingLabelId(l.id)}
                        aria-label={`Editar etiqueta ${l.name}`}
                        title={`Editar ou excluir etiqueta "${l.name}"`}
                        className="h-8 px-1.5 opacity-75 hover:opacity-100 hover:bg-black/15 flex items-center justify-center border-l border-black/10"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          update((d) => ({
                            ...d,
                            updatedAt: Date.now(),
                            labels: d.labels.filter((x) => x.id !== l.id),
                            cards: d.cards.map((c) => ({ ...c, labelIds: c.labelIds.filter((x) => x !== l.id) })),
                          }))
                        }
                        aria-label={`Apagar etiqueta ${l.name}`}
                        title={`Apagar etiqueta "${l.name}"`}
                        className="h-8 px-1.5 opacity-75 hover:opacity-100 hover:bg-black/20 flex items-center justify-center border-l border-black/10"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newLabel.name.trim()) return;
                const id = newId();
                update((d) => upsertCard({ ...d, labels: [...d.labels, { id, name: newLabel.name.trim(), color: newLabel.color }] }, { ...card, labelIds: [...card.labelIds, id] }));
                setNewLabel({ ...newLabel, name: '' });
              }}
              className="mt-2 flex flex-wrap gap-2"
            >
              <label htmlFor="ld-card-new-label" className="sr-only">
                Nova etiqueta
              </label>
              <input id="ld-card-new-label" value={newLabel.name} onChange={(e) => setNewLabel({ ...newLabel, name: e.target.value })} placeholder="Nova etiqueta" className={`${fieldClass} w-40`} />
              <label htmlFor="ld-card-new-label-color" className="sr-only">
                Cor da etiqueta
              </label>
              <ColorSelect id="ld-card-new-label-color" label="Cor da etiqueta" className="w-44" value={newLabel.color} onChange={(c) => setNewLabel({ ...newLabel, color: c })} />
              <button type="submit" disabled={!newLabel.name.trim()} className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-600 text-sm disabled:opacity-40">
                Criar
              </button>
            </form>
          </section>

          <section aria-labelledby="ld-card-dates">
            <h3 id="ld-card-dates" className={lbl}>
              <CalendarDays className="w-4 h-4" aria-hidden="true" /> Datas
            </h3>
            <div className="grid gap-3 sm:grid-cols-4">
              <label className="block sm:col-span-1">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Data</span>
                <input
                  type="date"
                  value={card.date ?? ''}
                  onChange={(e) => {
                    const v = e.target.value || undefined;
                    patch(v ? { date: v, ...(card.endDate && card.endDate <= v ? { endDate: undefined } : {}) } : { date: undefined, time: undefined, endDate: undefined, repeat: 'none' });
                  }}
                  className={`${fieldClass} w-full`}
                />
              </label>
              <label className="block">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Horário</span>
                <input type="time" value={card.time ?? ''} disabled={!card.date} onChange={(e) => patch({ time: e.target.value || undefined })} className={`${fieldClass} w-full disabled:opacity-50`} />
              </label>
              <label className="block">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Até (vários dias)</span>
                <input type="date" min={card.date} value={card.endDate ?? ''} disabled={!card.date} onChange={(e) => patch({ endDate: e.target.value && e.target.value > (card.date ?? '') ? e.target.value : undefined })} className={`${fieldClass} w-full disabled:opacity-50`} />
              </label>
              <label className="block">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Repetir</span>
                <select value={card.repeat} disabled={!card.date} onChange={(e) => patch({ repeat: e.target.value as RepeatRule })} className={`${fieldClass} w-full disabled:opacity-50`}>
                  {(Object.keys(REPEAT_LABEL) as RepeatRule[]).map((r) => (
                    <option key={r} value={r}>
                      {REPEAT_LABEL[r]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="mt-3 flex items-center gap-2 text-sm">
              <Bell className="w-4 h-4 text-slate-500" aria-hidden="true" />
              <span className="text-xs text-slate-600 dark:text-slate-300" aria-hidden="true">Lembrete</span>
              <select aria-label="Lembrete" value={card.reminder ?? ''} disabled={!card.date} onChange={(e) => patch({ reminder: e.target.value === '' ? undefined : Number(e.target.value) })} className={`${fieldClass} flex-1 sm:flex-none sm:w-56 disabled:opacity-50`}>
                <option value="">Sem lembrete</option>
                {REMINDER_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                    {!card.time && o.value < 1440 ? ' (das 9h)' : ''}
                  </option>
                ))}
              </select>
            </label>
            {card.date && card.columnId === INBOX && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Está na caixa de entrada; use ⋯ › Mover para levar ao quadro.</p>}
          </section>

          <section aria-labelledby="ld-card-desc">
            <h3 id="ld-card-desc" className={lbl}>
              Descrição
            </h3>
            <label htmlFor="ld-card-desc-text" className="sr-only">
              Descrição
            </label>
            <textarea id="ld-card-desc-text" rows={4} value={card.description} onChange={(e) => patch({ description: e.target.value })} placeholder="Adicione uma descrição mais detalhada…" className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 p-3 text-sm text-slate-900 dark:text-slate-100" />
          </section>

          <section aria-labelledby="ld-card-check">
            <h3 id="ld-card-check" className={lbl}>
              <CheckSquare className="w-4 h-4" aria-hidden="true" /> Checklist {card.checklist.length > 0 && <span className="font-normal text-slate-500">({checked}/{card.checklist.length})</span>}
            </h3>
            {card.checklist.length > 0 && (
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 mb-2" aria-hidden="true">
                <div className={`h-1.5 rounded-full ${checked === card.checklist.length ? 'bg-emerald-600' : 'bg-blue-600'}`} style={{ width: `${(checked / card.checklist.length) * 100}%` }} />
              </div>
            )}
            <ul className="space-y-1.5">
              {card.checklist.map((it) => (
                <li key={it.id} className="flex items-center gap-2">
                  <input type="checkbox" checked={it.done} aria-label={it.text} onChange={() => patch({ checklist: card.checklist.map((x) => (x.id === it.id ? { ...x, done: !x.done } : x)) })} className="accent-blue-600 w-4 h-4 shrink-0 cursor-pointer" />
                  <input
                    type="text"
                    value={it.text}
                    aria-label={`Editar item ${it.text}`}
                    onChange={(e) =>
                      patch({
                        checklist: card.checklist.map((x) => (x.id === it.id ? { ...x, text: e.target.value } : x)),
                      })
                    }
                    className={`flex-1 min-w-0 bg-transparent rounded px-1.5 py-0.5 text-sm border border-transparent hover:border-slate-200 dark:hover:border-slate-700 focus:border-blue-500 focus:bg-white dark:focus:bg-slate-950 focus:outline-none ${
                      it.done ? 'line-through text-slate-500' : 'text-slate-800 dark:text-slate-100'
                    }`}
                  />
                  <button type="button" onClick={() => patch({ checklist: card.checklist.filter((x) => x.id !== it.id) })} aria-label={`Remover ${it.text}`} className="p-1 text-slate-400 hover:text-red-600">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </li>
              ))}
            </ul>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!item.trim()) return;
                patch({ checklist: [...card.checklist, { id: newId(), text: item.trim(), done: false }] });
                setItem('');
              }}
              className="mt-2 flex gap-2"
            >
              <label htmlFor="ld-card-check-new" className="sr-only">
                Novo item da checklist
              </label>
              <input id="ld-card-check-new" value={item} onChange={(e) => setItem(e.target.value)} placeholder="Adicionar um item" className={`${fieldClass} min-w-0 flex-1`} />
              <button type="submit" disabled={!item.trim()} className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-600 text-sm disabled:opacity-40">
                Adicionar
              </button>
            </form>
          </section>

          <section aria-labelledby="ld-card-files">
            <h3 id="ld-card-files" className={lbl}>
              <Paperclip className="w-4 h-4" aria-hidden="true" /> Anexos
            </h3>
            {card.attachments.length > 0 && (
              <ul className="space-y-2 mb-2">
                {card.attachments.map((a) => (
                  <li key={a.id} className="flex items-center gap-3">
                    <AttachmentThumb folder={folder} path={a.path} type={a.type} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium truncate">{a.name}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">Adicionado em {new Date(a.addedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</p>
                    </div>
                    <button type="button" onClick={() => void openAttachment(a.path)} aria-label={`Abrir ${a.name}`} className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                      <ExternalLink className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        update((d) => {
                          const cur = d.cards.find((c) => c.id === card.id);
                          return cur ? upsertCard(d, { ...cur, attachments: cur.attachments.filter((x) => x.id !== a.id), ...(cur.coverImage === a.path ? { coverImage: undefined } : {}) }) : d;
                        });
                        void deleteAttachment(folder, a.path);
                      }}
                      aria-label={`Remover ${a.name}`}
                      className="p-2 rounded-lg text-slate-500 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <button type="button" onClick={() => fileInput.current?.click()} className="h-9 px-3 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-sm">
              Anexar arquivo
            </button>
            <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">ou arraste arquivos para cá</span>
            <input ref={fileInput} type="file" multiple hidden onChange={(e) => e.target.files && void addFiles(e.target.files)} />
          </section>

          <div className="flex items-center gap-2 pt-3 border-t border-slate-200 dark:border-slate-700">
            {confirmDelete ? (
              <>
                <span className="text-sm">Excluir este cartão de vez?</span>
                <button
                  type="button"
                  onClick={() => {
                    for (const a of card.attachments) void deleteAttachment(folder, a.path);
                    update((d) => removeCard(d, card.id));
                    onClose();
                  }}
                  className="h-9 px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-medium"
                >
                  Excluir
                </button>
                <button type="button" onClick={() => setConfirmDelete(false)} className="h-9 px-3 rounded-lg text-sm">
                  Cancelar
                </button>
              </>
            ) : (
              <span className="text-xs text-slate-500 dark:text-slate-400">As alterações são salvas automaticamente.</span>
            )}
            <button type="button" onClick={onClose} className="ml-auto h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium">
              Concluir
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function AttachmentThumb({ folder, path, type }: { folder: ExtendedFileSystemDirectoryHandle; path: string; type: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!type.startsWith('image/')) return;
    let u = '';
    void readAttachment(folder, path)
      .then((f) => {
        u = URL.createObjectURL(f);
        setUrl(u);
      })
      .catch(() => {});
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [folder, path, type]);
  return url ? (
    <img src={url} alt="" className="w-16 h-12 rounded-md object-cover bg-slate-200 dark:bg-slate-700" />
  ) : (
    <span className="w-16 h-12 rounded-md bg-slate-200 dark:bg-slate-700 flex items-center justify-center text-[10px] font-semibold uppercase text-slate-600 dark:text-slate-300">
      {path.split('.').pop()?.slice(0, 4)}
    </span>
  );
}

function CoverChoice({ path, name, active, onPick }: { path: string; name: string; active: boolean; onPick: () => void }) {
  const url = useFolderImage(path);
  return (
    <button type="button" onClick={onPick} aria-pressed={active} aria-label={`Usar ${name} como capa`} className={`h-14 rounded-md overflow-hidden bg-slate-200 dark:bg-slate-700 ${active ? 'ring-2 ring-offset-2 ring-blue-500 dark:ring-offset-slate-900' : ''}`}>
      {url && <img src={url} alt="" className="w-full h-full object-cover" />}
    </button>
  );
}
