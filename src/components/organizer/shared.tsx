import { useEffect, useRef, type ReactNode } from 'react';
import { AlignLeft, CheckCircle2, CheckSquare, Circle, Clock, Paperclip, Repeat, Star, X } from 'lucide-react';
import {
  REPEAT_LABEL,
  formatShortDate,
  type BoardBackground,
  type LabelColor,
  type OrgCard,
  type OrgData,
  type OrgLabel,
} from '../../utils/organizer';

export type Update = (fn: (d: OrgData) => OrgData) => void;
export type Notify = (t: { type: 'success' | 'error' | 'warning' | 'info'; title: string; description?: string }) => void;

export const DND_CARD = 'application/x-ld-card';
export const DND_LIST = 'application/x-ld-list';
export const hasType = (e: React.DragEvent, t: string) => e.dataTransfer.types.includes(t);

export const LABEL_CLASS: Record<LabelColor, string> = {
  blue: 'bg-blue-600 text-white',
  green: 'bg-emerald-600 text-white',
  amber: 'bg-amber-500 text-slate-950',
  red: 'bg-red-600 text-white',
  violet: 'bg-violet-600 text-white',
  pink: 'bg-pink-600 text-white',
  teal: 'bg-teal-600 text-white',
  slate: 'bg-slate-500 text-white',
};
export const COVER_CLASS: Record<LabelColor, string> = {
  blue: 'bg-blue-600',
  green: 'bg-emerald-600',
  amber: 'bg-amber-500',
  red: 'bg-red-600',
  violet: 'bg-violet-600',
  pink: 'bg-pink-600',
  teal: 'bg-teal-600',
  slate: 'bg-slate-500',
};
export const SOFT_CLASS: Record<LabelColor, string> = {
  blue: 'bg-blue-100 text-blue-900 dark:bg-blue-500/20 dark:text-blue-100',
  green: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-100',
  amber: 'bg-amber-100 text-amber-950 dark:bg-amber-500/20 dark:text-amber-100',
  red: 'bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-100',
  violet: 'bg-violet-100 text-violet-900 dark:bg-violet-500/25 dark:text-violet-100',
  pink: 'bg-pink-100 text-pink-900 dark:bg-pink-500/20 dark:text-pink-100',
  teal: 'bg-teal-100 text-teal-900 dark:bg-teal-500/20 dark:text-teal-100',
  slate: 'bg-slate-200 text-slate-800 dark:bg-slate-600/40 dark:text-slate-100',
};
export const COLOR_NAME: Record<LabelColor, string> = {
  blue: 'Azul',
  green: 'Verde',
  amber: 'Amarelo',
  red: 'Vermelho',
  violet: 'Roxo',
  pink: 'Rosa',
  teal: 'Verde-água',
  slate: 'Cinza',
};
export const BG_CLASS: Record<BoardBackground, string> = {
  ocean: 'bg-gradient-to-br from-sky-700 via-cyan-600 to-teal-500',
  sunset: 'bg-gradient-to-br from-rose-500 via-orange-400 to-amber-300',
  forest: 'bg-gradient-to-br from-emerald-800 via-green-600 to-lime-500',
  graphite: 'bg-gradient-to-br from-slate-800 via-slate-700 to-slate-500',
  lavender: 'bg-gradient-to-br from-indigo-600 via-violet-500 to-fuchsia-400',
  sand: 'bg-gradient-to-br from-stone-500 via-amber-600 to-yellow-500',
};
export const BG_NAME: Record<BoardBackground, string> = {
  ocean: 'Oceano',
  sunset: 'Pôr do sol',
  forest: 'Floresta',
  graphite: 'Grafite',
  lavender: 'Lavanda',
  sand: 'Areia',
};

export const fieldClass = 'h-9 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 px-2.5 text-sm text-slate-900 dark:text-slate-100';

/** Small floating panel (menus, filter, pickers) that closes on outside click / Esc. */
export function Popover({
  title,
  onClose,
  children,
  className = '',
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        onClose();
      }
    };
    const t = window.setTimeout(() => document.addEventListener('pointerdown', onDown), 0);
    window.addEventListener('keydown', onKey, true);
    ref.current?.querySelector<HTMLElement>('input, button:not([aria-label="Fechar"]), select')?.focus();
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onClose]);
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={title}
      className={`absolute z-50 w-72 max-w-[calc(100vw-1rem)] max-h-[70vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-3 text-slate-900 dark:text-slate-100 ${className}`}
    >
      <div className="flex items-center mb-2">
        <p className="flex-1 text-center text-sm font-semibold text-slate-600 dark:text-slate-300">{title}</p>
        <button type="button" onClick={onClose} aria-label="Fechar" className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800">
          <X className="w-4 h-4" />
        </button>
      </div>
      {children}
    </div>
  );
}

export function MenuItem({ icon, children, onClick, danger }: { icon?: ReactNode; children: ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full flex items-center gap-3 px-2 py-2 rounded-lg text-sm text-left hover:bg-slate-100 dark:hover:bg-slate-800 ${danger ? 'text-red-600 dark:text-red-400' : ''}`}
    >
      {icon && <span className="w-4 h-4 shrink-0 flex items-center justify-center text-slate-500 dark:text-slate-400">{icon}</span>}
      {children}
    </button>
  );
}

/** The card as shown in a list (and in the inbox). */
export function CardTile({
  card,
  labels,
  today,
  onOpen,
  onToggleDone,
  compact,
}: {
  card: OrgCard;
  labels: Map<string, OrgLabel>;
  today: string;
  onOpen: () => void;
  onToggleDone: () => void;
  compact?: boolean;
}) {
  const checked = card.checklist.filter((i) => i.done).length;
  const end = card.endDate ?? card.date;
  const overdue = !card.done && end && card.repeat === 'none' && end < today;
  const soon = !card.done && card.date && !overdue && card.date <= today;
  return (
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(DND_CARD, card.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      className="group relative rounded-lg bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 shadow-sm hover:ring-2 hover:ring-blue-500 cursor-pointer overflow-hidden"
    >
      {card.cover && <div className={`h-8 ${COVER_CLASS[card.cover]}`} aria-hidden="true" />}
      <button type="button" onClick={onOpen} className="absolute inset-0 w-full h-full z-0" aria-label={`Abrir cartão ${card.title}`} />
      <div className="relative z-10 pointer-events-none p-2.5">
        {card.labelIds.length > 0 && (
          <span className="flex flex-wrap gap-1 mb-1.5">
            {card.labelIds.map((id) => {
              const l = labels.get(id);
              return l ? (
                <span key={id} className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${LABEL_CLASS[l.color]}`}>
                  {l.name}
                </span>
              ) : null;
            })}
          </span>
        )}
        <span className="flex items-start gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleDone();
            }}
            aria-label={card.done ? `Marcar “${card.title}” como não concluído` : `Marcar “${card.title}” como concluído`}
            aria-pressed={card.done}
            className={`pointer-events-auto mt-0.5 shrink-0 rounded-full ${card.done ? 'text-emerald-600' : 'text-slate-400 opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`}
          >
            {card.done ? <CheckCircle2 className="w-4 h-4" /> : <Circle className="w-4 h-4" />}
          </button>
          <span className={`text-sm leading-snug break-words ${card.done ? 'text-slate-500 dark:text-slate-400' : 'text-slate-900 dark:text-slate-100'}`}>
            {card.important && <Star className="inline w-3.5 h-3.5 mr-1 -mt-0.5 text-amber-500 fill-amber-500" aria-label="Data importante" />}
            {card.title}
          </span>
        </span>
        {!compact && (card.date || card.description || card.checklist.length > 0 || card.attachments.length > 0 || card.repeat !== 'none') && (
          <span className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            {card.date && (
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded ${
                  card.done ? 'bg-emerald-600 text-white' : overdue ? 'bg-red-600 text-white' : soon ? 'bg-amber-400 text-slate-950' : ''
                }`}
              >
                <Clock className="w-3 h-3" aria-hidden="true" />
                {formatShortDate(card.date).slice(0, 5)}
                {card.endDate ? `–${formatShortDate(card.endDate).slice(0, 5)}` : ''}
                {card.time ? ` ${card.time}` : ''}
              </span>
            )}
            {card.repeat !== 'none' && <Repeat className="w-3.5 h-3.5" aria-label={REPEAT_LABEL[card.repeat]} />}
            {card.description && <AlignLeft className="w-3.5 h-3.5" aria-label="Tem descrição" />}
            {card.attachments.length > 0 && (
              <span className="inline-flex items-center gap-0.5">
                <Paperclip className="w-3.5 h-3.5" aria-hidden="true" />
                {card.attachments.length}
                <span className="sr-only"> anexos</span>
              </span>
            )}
            {card.checklist.length > 0 && (
              <span className={`inline-flex items-center gap-0.5 px-1 rounded ${checked === card.checklist.length ? 'bg-emerald-600 text-white' : ''}`}>
                <CheckSquare className="w-3.5 h-3.5" aria-hidden="true" />
                {checked}/{card.checklist.length}
              </span>
            )}
          </span>
        )}
      </div>
    </div>
  );
}
