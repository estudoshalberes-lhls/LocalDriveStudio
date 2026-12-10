import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  GraduationCap,
  MapPin,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  EDITAL_DATE_KIND_LABEL,
  EDITAL_DATE_KIND_ORDER,
  EDITAL_STATUS_LABEL,
  EDITAL_STATUS_ORDER,
  EXAM_STATUS_LABEL,
  LABEL_COLORS,
  addDays,
  allShiftSchedules,
  countdownLabel,
  daysUntil,
  editalEffectiveDates,
  editalNextExamDate,
  examShiftConflict,
  formatLongDate,
  formatShortDate,
  isEditalConcluded,
  newId,
  normalizeEditalSearch,
  type BoletoStatus,
  type EditalDateKind,
  type EditalExamDate,
  type EditalStatus,
  type ExamStatus,
  type LabelColor,
  type OrgData,
  type OrgEdital,
  type OrgExam,
} from '../../utils/organizer';
import { coverClass, fieldClass, type Notify, type Update } from './shared';

interface Props {
  data: OrgData;
  today: string;
  update: Update;
  onNotify: Notify;
}

type ExamFilter = 'all' | 'upcoming' | 'concluida';

type ListEntry =
  | { kind: 'edital'; key: string; edital: OrgEdital }
  | { kind: 'exam'; key: string; exam: OrgExam };

const DATE_KIND_COLOR: Record<EditalDateKind, string> = {
  prova: 'text-amber-700 dark:text-amber-300',
  inscricao: 'text-sky-700 dark:text-sky-300',
  pagamento: 'text-rose-700 dark:text-rose-300',
  gabarito: 'text-indigo-700 dark:text-indigo-300',
  etapa: 'text-violet-700 dark:text-violet-300',
  resultado: 'text-emerald-700 dark:text-emerald-300',
};

const STATUS_TEXT: Record<EditalStatus, string> = {
  aberto: 'text-blue-700 dark:text-blue-300',
  inscrito: 'text-emerald-700 dark:text-emerald-400',
  previsto: 'text-amber-700 dark:text-amber-300',
  concluido: 'text-emerald-700 dark:text-emerald-400',
  encerrado: 'text-slate-500 dark:text-slate-400',
};

function editalImportantDatesSummary(ed: OrgEdital): Array<{ shortLabel: string; date: string; colorClass: string }> {
  const out: Array<{ shortLabel: string; date: string; colorClass: string }> = [];
  if (ed.openingDate) out.push({ shortLabel: 'Abertura', date: ed.openingDate, colorClass: DATE_KIND_COLOR.inscricao });
  if (ed.boletoDueDate) {
    out.push({
      shortLabel: ed.boletoStatus === 'pago' ? 'Boleto (Pago ✓)' : 'Boleto',
      date: ed.boletoDueDate,
      colorClass: ed.boletoStatus === 'pago' ? 'text-emerald-700 dark:text-emerald-400' : DATE_KIND_COLOR.pagamento,
    });
  }
  if (ed.examDate) out.push({ shortLabel: 'Prova', date: ed.examDate, colorClass: DATE_KIND_COLOR.prova });
  if (ed.prelimAnswerDate) out.push({ shortLabel: 'Gabarito', date: ed.prelimAnswerDate, colorClass: DATE_KIND_COLOR.gabarito });
  if (ed.finalResultDate) out.push({ shortLabel: 'Resultado', date: ed.finalResultDate, colorClass: DATE_KIND_COLOR.resultado });
  for (const extra of ed.dates) {
    if (extra.kind === 'prova' && extra.date === ed.examDate) continue;
    out.push({ shortLabel: extra.label, date: extra.date, colorClass: DATE_KIND_COLOR[extra.kind] });
  }
  return out;
}

export function ExamsView({ data, today, update, onNotify }: Props) {
  const editais = data.editais ?? [];
  const rawExams = data.exams ?? [];
  const schedules = useMemo(() => allShiftSchedules(data), [data]);

  // Hide legacy mirrored OrgExam rows when the matching OrgEdital already exists
  const standaloneExams = useMemo(() => {
    return rawExams.filter((ex) => {
      const exTitleNorm = normalizeEditalSearch(ex.title);
      const isMirrored = editais.some((ed) => {
        const base = normalizeEditalSearch(ed.title);
        const withBoard = normalizeEditalSearch(`${ed.title}${ed.board ? ` (${ed.board})` : ''}`);
        if (exTitleNorm !== base && exTitleNorm !== withBoard) return false;
        const dates = editalEffectiveDates(ed).map((d) => d.item.date);
        return dates.length === 0 || dates.includes(ex.date);
      });
      return !isMirrored;
    });
  }, [editais, rawExams]);

  const [filter, setFilter] = useState<ExamFilter>('all');
  const [query, setQuery] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(() => {
    if (editais.length > 0) return `edital:${editais[0].id}`;
    if (standaloneExams.length > 0) return `exam:${standaloneExams[0].id}`;
    return null;
  });
  const [creating, setCreating] = useState(false);

  // Create new concurso / prova form state
  const [draft, setDraft] = useState({
    title: '',
    institution: '',
    board: '',
    role: '',
    status: 'previsto' as EditalStatus,
    color: 'blue' as LabelColor,
    openingDate: '',
    boletoDueDate: '',
    examDate: addDays(today, 30),
    prelimAnswerDate: '',
    finalResultDate: '',
    examTime: '08:00',
    location: '',
  });

  // Add extra stage date inside active edital
  const [dateFormOpen, setDateFormOpen] = useState(false);
  const [dateDraft, setDateDraft] = useState({
    label: 'Prova Discursiva',
    kind: 'prova' as EditalDateKind,
    date: addDays(today, 30),
    time: '08:00',
    location: '',
  });

  // Inline edit date inside active edital
  const [editingDateId, setEditingDateId] = useState<string | null>(null);
  const [editingDateSynthetic, setEditingDateSynthetic] = useState(false);
  const [dateEditDraft, setDateEditDraft] = useState({
    label: '',
    kind: 'prova' as EditalDateKind,
    date: '',
    time: '',
    location: '',
  });

  const filteredEntries = useMemo<ListEntry[]>(() => {
    const words = normalizeEditalSearch(query).split(/\s+/).filter(Boolean);
    const entries: Array<{ entry: ListEntry; concluded: boolean; sortDate: string; title: string }> = [];

    for (const ed of editais) {
      const concluded = isEditalConcluded(ed.status);
      const nextDate = editalNextExamDate(ed, today)?.date ?? '';
      const datesList = editalEffectiveDates(ed);
      const hasUpcoming = datesList.some((d) => d.item.date >= today);
      if (filter === 'upcoming' && (concluded || (!hasUpcoming && datesList.length > 0))) continue;
      if (filter === 'concluida' && !concluded) continue;

      if (words.length > 0) {
        const datesHay = datesList
          .map(({ item }) => {
            const [y, m, d] = item.date.split('-');
            return `${item.label} ${item.date} ${d}/${m}/${y} ${item.location ?? ''}`;
          })
          .join(' ');
        const hay = normalizeEditalSearch(
          `${ed.title} ${ed.institution} ${ed.board ?? ''} ${ed.role ?? ''} ${ed.location ?? ''} ${datesHay}`
        );
        if (!words.every((w) => hay.includes(w))) continue;
      }

      entries.push({
        entry: { kind: 'edital', key: `edital:${ed.id}`, edital: ed },
        concluded,
        sortDate: nextDate || '9999-99-99',
        title: ed.title,
      });
    }

    for (const ex of standaloneExams) {
      const concluded = ex.status === 'concluida';
      if (filter === 'upcoming' && (concluded || ex.date < today)) continue;
      if (filter === 'concluida' && !concluded) continue;

      if (words.length > 0) {
        const [y, m, d] = ex.date.split('-');
        const hay = normalizeEditalSearch(`${ex.title} ${ex.location ?? ''} ${ex.date} ${d}/${m}/${y}`);
        if (!words.every((w) => hay.includes(w))) continue;
      }

      entries.push({
        entry: { kind: 'exam', key: `exam:${ex.id}`, exam: ex },
        concluded,
        sortDate: ex.date || '9999-99-99',
        title: ex.title,
      });
    }

    entries.sort((a, b) => {
      if (a.concluded !== b.concluded) return Number(a.concluded) - Number(b.concluded);
      if (!a.concluded) return a.sortDate.localeCompare(b.sortDate) || a.title.localeCompare(b.title, 'pt-BR');
      return b.sortDate.localeCompare(a.sortDate) || a.title.localeCompare(b.title, 'pt-BR');
    });

    return entries.map((x) => x.entry);
  }, [editais, filter, query, standaloneExams, today]);

  const activeEntry = useMemo<ListEntry | null>(() => {
    if (selectedKey) {
      if (selectedKey.startsWith('edital:')) {
        const id = selectedKey.slice('edital:'.length);
        const found = editais.find((e) => e.id === id);
        if (found) return { kind: 'edital', key: selectedKey, edital: found };
      } else if (selectedKey.startsWith('exam:')) {
        const id = selectedKey.slice('exam:'.length);
        const found = standaloneExams.find((e) => e.id === id);
        if (found) return { kind: 'exam', key: selectedKey, exam: found };
      }
    }
    return filteredEntries[0] ?? null;
  }, [editais, filteredEntries, selectedKey, standaloneExams]);

  const patchEdital = (id: string, fn: (ed: OrgEdital) => OrgEdital) => {
    const now = Date.now();
    update((d) => ({
      ...d,
      updatedAt: now,
      editais: (d.editais ?? []).map((ed) => (ed.id === id ? { ...fn(ed), updatedAt: now } : ed)),
    }));
  };

  const patchExam = (id: string, fn: (ex: OrgExam) => OrgExam) => {
    const now = Date.now();
    update((d) => ({
      ...d,
      updatedAt: now,
      exams: (d.exams ?? []).map((ex) => (ex.id === id ? { ...fn(ex), updatedAt: now } : ex)),
    }));
  };

  const handleCreateConcurso = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.title.trim()) return;
    const now = Date.now();
    const created: OrgEdital = {
      id: newId(),
      title: draft.title.trim().slice(0, 200),
      institution: draft.institution.trim().slice(0, 120) || 'Concurso',
      ...(draft.board.trim() ? { board: draft.board.trim().slice(0, 80) } : {}),
      ...(draft.role.trim() ? { role: draft.role.trim().slice(0, 120) } : {}),
      status: draft.status,
      color: draft.color,
      ...(draft.openingDate ? { openingDate: draft.openingDate } : {}),
      ...(draft.boletoDueDate ? { boletoDueDate: draft.boletoDueDate } : {}),
      ...(draft.examDate ? { examDate: draft.examDate } : {}),
      ...(draft.prelimAnswerDate ? { prelimAnswerDate: draft.prelimAnswerDate } : {}),
      ...(draft.finalResultDate ? { finalResultDate: draft.finalResultDate } : {}),
      ...(draft.examTime ? { examTime: draft.examTime } : {}),
      ...(draft.location.trim() ? { location: draft.location.trim().slice(0, 140) } : {}),
      dates: [],
      points: [],
      createdAt: now,
      updatedAt: now,
    };

    update((d) => ({
      ...d,
      updatedAt: now,
      editais: [...(d.editais ?? []), created],
    }));

    const conflict = draft.examDate ? examShiftConflict({ date: draft.examDate }, schedules) : null;
    if (conflict) {
      onNotify({
        type: 'warning',
        title: `Prova agendada com alerta de ${conflict.kind === 'mesmo_dia' ? 'plantão' : 'pós-plantão'}`,
        description: `"${created.title}" coincide com ${conflict.shiftName}.`,
      });
    } else {
      onNotify({ type: 'success', title: 'Concurso / prova cadastrada', description: created.title });
    }

    setSelectedKey(`edital:${created.id}`);
    setCreating(false);
    setDraft({
      title: '',
      institution: '',
      board: '',
      role: '',
      status: 'previsto',
      color: 'blue',
      openingDate: '',
      boletoDueDate: '',
      examDate: addDays(today, 30),
      prelimAnswerDate: '',
      finalResultDate: '',
      examTime: '08:00',
      location: '',
    });
  };

  const handleToggleBoletoStatus = (ed: OrgEdital) => {
    const nextStatus: BoletoStatus = ed.boletoStatus === 'pago' ? 'pendente' : 'pago';
    patchEdital(ed.id, (cur) => ({ ...cur, boletoStatus: nextStatus }));
    onNotify({
      type: nextStatus === 'pago' ? 'success' : 'info',
      title: nextStatus === 'pago' ? 'Boleto marcado como pago' : 'Boleto marcado como pendente',
      description: ed.title,
    });
  };

  const handleToggleConcludedEdital = (ed: OrgEdital) => {
    const nextStatus: EditalStatus = isEditalConcluded(ed.status) ? 'inscrito' : 'concluido';
    patchEdital(ed.id, (cur) => ({ ...cur, status: nextStatus }));
    onNotify({
      type: nextStatus === 'concluido' ? 'success' : 'info',
      title: nextStatus === 'concluido' ? 'Concurso marcado como concluído' : 'Concurso reaberto',
      description: ed.title,
    });
  };

  const handleDeleteEdital = (ed: OrgEdital) => {
    const now = Date.now();
    update((d) => ({
      ...d,
      updatedAt: now,
      editais: (d.editais ?? []).filter((x) => x.id !== ed.id),
    }));
    if (selectedKey === `edital:${ed.id}`) setSelectedKey(null);
    onNotify({ type: 'info', title: 'Concurso removido', description: ed.title });
  };

  const handleDeleteExam = (exam: OrgExam) => {
    const now = Date.now();
    update((d) => ({
      ...d,
      updatedAt: now,
      exams: (d.exams ?? []).filter((x) => x.id !== exam.id),
      studyReviews: (d.studyReviews ?? []).filter((r) => r.examId !== exam.id),
    }));
    if (selectedKey === `exam:${exam.id}`) setSelectedKey(null);
    onNotify({ type: 'info', title: 'Prova removida', description: exam.title });
  };

  const handleAddDate = (editalId: string, e: React.FormEvent) => {
    e.preventDefault();
    if (!dateDraft.date || !dateDraft.label.trim()) return;
    const item: EditalExamDate = {
      id: newId(),
      label: dateDraft.label.trim().slice(0, 120),
      date: dateDraft.date,
      ...(dateDraft.time ? { time: dateDraft.time } : {}),
      ...(dateDraft.location.trim() ? { location: dateDraft.location.trim().slice(0, 140) } : {}),
      kind: dateDraft.kind,
    };
    patchEdital(editalId, (ed) => ({
      ...ed,
      examDate: item.kind === 'prova' && !ed.examDate ? item.date : ed.examDate,
      dates: [...ed.dates, item],
    }));
    setDateFormOpen(false);
    setDateDraft({
      label: 'Prova Discursiva',
      kind: 'prova',
      date: addDays(today, 45),
      time: '08:00',
      location: '',
    });
    onNotify({ type: 'success', title: 'Etapa adicionada ao calendário', description: `${item.label} · ${formatShortDate(item.date)}` });
  };

  const handleStartEditDate = (item: EditalExamDate, synthetic: boolean) => {
    setEditingDateId(item.id);
    setEditingDateSynthetic(synthetic);
    setDateEditDraft({
      label: item.label,
      kind: item.kind,
      date: item.date,
      time: item.time ?? '',
      location: item.location ?? '',
    });
  };

  const handleSaveEditDate = (edital: OrgEdital, e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDateId || !dateEditDraft.date || !dateEditDraft.label.trim()) return;
    const cleanLabel = dateEditDraft.label.trim().slice(0, 120);
    const cleanLoc = dateEditDraft.location.trim().slice(0, 140) || undefined;
    const cleanTime = dateEditDraft.time || undefined;

    patchEdital(edital.id, (ed) => {
      if (editingDateSynthetic) {
        if (editingDateId === `${ed.id}-opening-date`) return { ...ed, openingDate: dateEditDraft.date };
        if (editingDateId === `${ed.id}-boleto-date`) return { ...ed, boletoDueDate: dateEditDraft.date };
        if (editingDateId === `${ed.id}-prelim-gabarito`) return { ...ed, prelimAnswerDate: dateEditDraft.date };
        if (editingDateId === `${ed.id}-final-result`) return { ...ed, finalResultDate: dateEditDraft.date };
        return {
          ...ed,
          examDate: dateEditDraft.date,
          examTime: cleanTime,
          location: cleanLoc,
        };
      }
      return {
        ...ed,
        dates: ed.dates.map((d) =>
          d.id === editingDateId
            ? {
                ...d,
                label: cleanLabel,
                kind: dateEditDraft.kind,
                date: dateEditDraft.date,
                ...(cleanTime ? { time: cleanTime } : { time: undefined }),
                ...(cleanLoc ? { location: cleanLoc } : { location: undefined }),
              }
            : d
        ),
      };
    });
    setEditingDateId(null);
    onNotify({ type: 'success', title: 'Data atualizada e sincronizada no calendário' });
  };

  const handleRemoveDate = (edital: OrgEdital, item: EditalExamDate, synthetic: boolean) => {
    patchEdital(edital.id, (ed) => {
      if (synthetic) {
        if (item.id === `${ed.id}-opening-date`) return { ...ed, openingDate: undefined };
        if (item.id === `${ed.id}-boleto-date`) return { ...ed, boletoDueDate: undefined };
        if (item.id === `${ed.id}-prelim-gabarito`) return { ...ed, prelimAnswerDate: undefined };
        if (item.id === `${ed.id}-final-result`) return { ...ed, finalResultDate: undefined };
        return { ...ed, examDate: undefined, examTime: undefined };
      }
      const nextDates = ed.dates.filter((d) => d.id !== item.id);
      const clearMain = ed.examDate === item.date && item.kind === 'prova';
      return {
        ...ed,
        ...(clearMain ? { examDate: nextDates.find((d) => d.kind === 'prova')?.date } : {}),
        dates: nextDates,
      };
    });
  };

  const activeEdital = activeEntry?.kind === 'edital' ? activeEntry.edital : null;
  const activeExam = activeEntry?.kind === 'exam' ? activeEntry.exam : null;
  const activeEditalDates = useMemo(
    () => (activeEdital ? editalEffectiveDates(activeEdital) : []),
    [activeEdital]
  );

  const totalCount = editais.length + standaloneExams.length;

  return (
    <div className="flex-1 min-h-0 flex flex-col ld-glass-main ld-animate-view overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2.5 px-4 py-3 border-b border-slate-200/75 dark:border-white/[0.08]">
        <div role="tablist" aria-label="Filtrar provas e concursos" className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100/90 dark:bg-white/[0.06]">
          {(
            [
              ['all', 'Todas'],
              ['upcoming', 'Próximas'],
              ['concluida', 'Concluídas'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={filter === id}
              onClick={() => setFilter(id)}
              className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                filter === id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="relative flex-1 min-w-[180px] max-w-xs">
          <span className="sr-only">Buscar concurso, banca ou data</span>
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar concurso, órgão, banca ou data..."
            className="w-full h-8 pl-8 pr-2.5 rounded-lg border ld-search-glass text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
        </label>

        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="ml-auto inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold ld-btn-primary whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          Nova prova
        </button>
      </div>

      {/* Inline creation drawer */}
      {creating && (
        <form
          onSubmit={handleCreateConcurso}
          className="px-4 py-3.5 border-b border-slate-200/75 dark:border-white/[0.08] bg-white/55 dark:bg-white/[0.03] ld-animate-slide-down space-y-3 overflow-y-auto max-h-[55vh]"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Cadastrar novo concurso / prova</h3>
            <button type="button" onClick={() => setCreating(false)} className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">
              Cancelar
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <label className="block sm:col-span-2">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Nome do concurso / prova *</span>
              <input
                required
                autoFocus
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                placeholder="Ex.: Polícia Militar de Alagoas"
                className={`${fieldClass} w-full`}
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Órgão / Instituição</span>
              <input
                value={draft.institution}
                onChange={(e) => setDraft({ ...draft, institution: e.target.value })}
                placeholder="Ex.: PM, TRT-2, PF"
                className={`${fieldClass} w-full`}
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Banca</span>
              <input
                value={draft.board}
                onChange={(e) => setDraft({ ...draft, board: e.target.value })}
                placeholder="Ex.: Cebraspe, FGV"
                className={`${fieldClass} w-full`}
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Cargo / Especialidade</span>
              <input
                value={draft.role}
                onChange={(e) => setDraft({ ...draft, role: e.target.value })}
                placeholder="Ex.: Soldado, Analista"
                className={`${fieldClass} w-full`}
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Situação</span>
              <select
                value={draft.status}
                onChange={(e) => setDraft({ ...draft, status: e.target.value as EditalStatus })}
                className={`${fieldClass} w-full`}
              >
                {EDITAL_STATUS_ORDER.map((st) => (
                  <option key={st} value={st}>
                    {EDITAL_STATUS_LABEL[st]}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Dia de abertura</span>
              <input
                type="date"
                value={draft.openingDate}
                onChange={(e) => setDraft({ ...draft, openingDate: e.target.value })}
                className={`${fieldClass} w-full tabular-nums`}
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Dia do boleto / pagamento</span>
              <input
                type="date"
                value={draft.boletoDueDate}
                onChange={(e) => setDraft({ ...draft, boletoDueDate: e.target.value })}
                className={`${fieldClass} w-full tabular-nums`}
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Dia da prova</span>
              <input
                type="date"
                value={draft.examDate}
                onChange={(e) => setDraft({ ...draft, examDate: e.target.value })}
                className={`${fieldClass} w-full tabular-nums`}
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Gabarito preliminar</span>
              <input
                type="date"
                value={draft.prelimAnswerDate}
                onChange={(e) => setDraft({ ...draft, prelimAnswerDate: e.target.value })}
                className={`${fieldClass} w-full tabular-nums`}
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Resultado definitivo</span>
              <input
                type="date"
                value={draft.finalResultDate}
                onChange={(e) => setDraft({ ...draft, finalResultDate: e.target.value })}
                className={`${fieldClass} w-full tabular-nums`}
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Horário prova</span>
                <input
                  type="time"
                  value={draft.examTime}
                  onChange={(e) => setDraft({ ...draft, examTime: e.target.value })}
                  className={`${fieldClass} w-full tabular-nums`}
                />
              </label>
              <label className="block">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Local prova</span>
                <input
                  value={draft.location}
                  onChange={(e) => setDraft({ ...draft, location: e.target.value })}
                  placeholder="Cidade / Local"
                  className={`${fieldClass} w-full`}
                />
              </label>
            </div>
            <div className="sm:col-span-2 flex items-end gap-2 pb-1">
              <span className="text-xs text-slate-600 dark:text-slate-300">Cor:</span>
              {LABEL_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setDraft({ ...draft, color: c })}
                  aria-label={`Cor ${c}`}
                  className={`w-5 h-5 rounded-full ${coverClass(c)} ${draft.color === c ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white' : 'opacity-70 hover:opacity-100'}`}
                />
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button type="submit" className="h-9 px-4 rounded-lg text-xs font-semibold ld-btn-primary">
              Salvar prova
            </button>
          </div>
        </form>
      )}

      {/* Body */}
      {totalCount === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
          <GraduationCap className="w-10 h-10 text-slate-400 dark:text-slate-500 mb-3" aria-hidden="true" />
          <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            Central de Provas e Concursos
          </h3>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 max-w-md">
            Todos os editais cadastrados aparecem automaticamente aqui com as datas importantes, calendário sincronizado e espaço para suas anotações, bibliografia e estratégia.
          </p>
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="mt-5 inline-flex items-center gap-2 h-9 px-4 rounded-lg text-xs font-semibold ld-btn-primary"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Cadastrar primeira prova
          </button>
        </div>
      ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/75 dark:divide-white/[0.08] overflow-hidden">
          {/* Left: Concursos & Provas List */}
          <div className="lg:col-span-5 xl:col-span-4 overflow-y-auto divide-y divide-slate-200/60 dark:divide-white/[0.06]">
            {filteredEntries.length === 0 ? (
              <p className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Nenhuma prova ou concurso encontrado com este filtro.
              </p>
            ) : (
              filteredEntries.map((entry) => {
                const isSelected = activeEntry?.key === entry.key;

                if (entry.kind === 'edital') {
                  const ed = entry.edital;
                  const concluded = isEditalConcluded(ed.status);
                  const nextDate = editalNextExamDate(ed, today);
                  const diff = nextDate ? daysUntil(nextDate.date, today) : null;
                  const urgent = diff !== null && diff >= 0 && diff <= 7 && !concluded;
                  const importantDates = editalImportantDatesSummary(ed);
                  const conflict =
                    nextDate && nextDate.kind === 'prova' && !concluded
                      ? examShiftConflict({ date: nextDate.date }, schedules)
                      : null;

                  return (
                    <button
                      key={entry.key}
                      type="button"
                      onClick={() => {
                        setSelectedKey(entry.key);
                        setEditingDateId(null);
                      }}
                      className={`w-full text-left px-4 py-3.5 transition-colors ${
                        isSelected ? 'ld-row-selected' : 'ld-row-hover'
                      } ${concluded ? 'opacity-75' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className={`w-2 h-2 rounded-xs shrink-0 ${coverClass(ed.color)}`} aria-hidden="true" />
                            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {ed.title}
                            </p>
                            {concluded && (
                              <CheckCircle2
                                className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0"
                                aria-label="Concurso concluído"
                              />
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                            {[ed.institution, ed.board, ed.role].filter(Boolean).join(' · ')}
                          </p>
                        </div>

                        <div className="text-right shrink-0">
                          {concluded ? (
                            <span className={`text-[11px] font-semibold ${STATUS_TEXT[ed.status]}`}>
                              {EDITAL_STATUS_LABEL[ed.status]}
                            </span>
                          ) : nextDate ? (
                            <>
                              <p
                                className={`font-mono text-xs font-semibold tabular-nums ${
                                  urgent
                                    ? 'text-red-600 dark:text-red-400'
                                    : 'text-blue-700 dark:text-blue-300'
                                }`}
                              >
                                {countdownLabel(nextDate.date, today)}
                              </p>
                              <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                {formatShortDate(nextDate.date)}
                              </p>
                            </>
                          ) : (
                            <span className={`text-[11px] font-medium ${STATUS_TEXT[ed.status]}`}>
                              {EDITAL_STATUS_LABEL[ed.status]}
                            </span>
                          )}
                        </div>
                      </div>

                      {importantDates.length > 0 && (
                        <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] tabular-nums">
                          {importantDates.slice(0, 5).map((d, idx) => (
                            <span key={`${d.shortLabel}-${d.date}-${idx}`} className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300">
                              <span className={`font-semibold ${d.colorClass}`}>{d.shortLabel}:</span>
                              <span className="font-mono">{formatShortDate(d.date)}</span>
                            </span>
                          ))}
                        </div>
                      )}

                      {conflict && (
                        <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                          <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                          {conflict.kind === 'mesmo_dia'
                            ? `Mesmo dia de ${conflict.shiftName}`
                            : `Dia de pós-plantão (${conflict.shiftName})`}
                        </p>
                      )}
                    </button>
                  );
                }

                // Standalone OrgExam card
                const ex = entry.exam;
                const diff = daysUntil(ex.date, today);
                const urgent = ex.status !== 'concluida' && diff >= 0 && diff <= 3;
                const conflict = ex.status !== 'concluida' ? examShiftConflict(ex, schedules) : null;

                return (
                  <button
                    key={entry.key}
                    type="button"
                    onClick={() => {
                      setSelectedKey(entry.key);
                      setEditingDateId(null);
                    }}
                    className={`w-full text-left px-4 py-3.5 transition-colors ${
                      isSelected ? 'ld-row-selected' : 'ld-row-hover'
                    } ${ex.status === 'concluida' ? 'opacity-75' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {ex.title}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          <span>{formatShortDate(ex.date)}</span>
                          {ex.time && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{ex.time}</span>
                            </>
                          )}
                          {ex.location && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate">{ex.location}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <span
                        className={`font-mono text-xs font-semibold tabular-nums shrink-0 ${
                          ex.status === 'concluida'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : urgent
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-blue-700 dark:text-blue-300'
                        }`}
                      >
                        {ex.status === 'concluida' ? 'Concluída' : countdownLabel(ex.date, today)}
                      </span>
                    </div>
                    {conflict && (
                      <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                        <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                        {conflict.kind === 'mesmo_dia'
                          ? `Mesmo dia de ${conflict.shiftName}`
                          : `Dia de pós-plantão (${conflict.shiftName})`}
                      </p>
                    )}
                  </button>
                );
              })
            )}
          </div>

          {/* Right: Active Concurso / Prova Detail — Strictly matches screenshot + Strategy notes */}
          <div className="lg:col-span-7 xl:col-span-8 overflow-y-auto p-5 space-y-6">
            {activeEdital ? (
              <>
                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200/70 dark:border-white/[0.08]">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
                        <span className={`w-2.5 h-2.5 rounded-xs ${coverClass(activeEdital.color)}`} aria-hidden="true" />
                        {activeEdital.institution}
                      </span>
                      {activeEdital.board && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Banca {activeEdital.board}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className={`font-semibold ${STATUS_TEXT[activeEdital.status]}`}>
                        {EDITAL_STATUS_LABEL[activeEdital.status]}
                      </span>
                    </div>
                    <input
                      value={activeEdital.title}
                      onChange={(e) =>
                        patchEdital(activeEdital.id, (ed) => ({ ...ed, title: e.target.value.slice(0, 200) }))
                      }
                      onBlur={() => {
                        if (!activeEdital.title.trim()) {
                          patchEdital(activeEdital.id, (ed) => ({ ...ed, title: 'Edital sem título' }));
                        }
                      }}
                      aria-label="Nome do concurso ou prova"
                      className="w-full font-display text-xl font-semibold text-slate-900 dark:text-slate-50 bg-transparent border border-transparent hover:border-slate-300/70 dark:hover:border-white/15 focus:border-blue-500/60 focus:bg-white/60 dark:focus:bg-white/[0.04] rounded-md px-1.5 -mx-1.5 py-0.5 focus:outline-none transition-colors"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleConcludedEdital(activeEdital)}
                      title={
                        isEditalConcluded(activeEdital.status)
                          ? 'Reabrir concurso para os editais ativos'
                          : 'Marcar este concurso como já concluído'
                      }
                      className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                        isEditalConcluded(activeEdital.status)
                          ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                          : 'border-slate-200/80 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:bg-emerald-500/10 hover:text-emerald-700 dark:hover:text-emerald-300'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      {isEditalConcluded(activeEdital.status) ? 'Concluído ✓' : 'Marcar concluído'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteEdital(activeEdital)}
                      className="p-2 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 transition-colors"
                      title="Excluir concurso"
                      aria-label={`Excluir concurso ${activeEdital.title}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Metadata Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <label className="block">
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Órgão / Instituição</span>
                    <input
                      value={activeEdital.institution}
                      onChange={(e) =>
                        patchEdital(activeEdital.id, (ed) => ({
                          ...ed,
                          institution: e.target.value.slice(0, 120),
                        }))
                      }
                      className={`${fieldClass} w-full text-xs`}
                    />
                  </label>
                  <label className="block">
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Banca</span>
                    <input
                      value={activeEdital.board ?? ''}
                      onChange={(e) =>
                        patchEdital(activeEdital.id, (ed) => ({
                          ...ed,
                          board: e.target.value.slice(0, 80) || undefined,
                        }))
                      }
                      placeholder="Ex.: FGV, Cebraspe"
                      className={`${fieldClass} w-full text-xs`}
                    />
                  </label>
                  <label className="block">
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Cargo / Especialidade</span>
                    <input
                      value={activeEdital.role ?? ''}
                      onChange={(e) =>
                        patchEdital(activeEdital.id, (ed) => ({
                          ...ed,
                          role: e.target.value.slice(0, 120) || undefined,
                        }))
                      }
                      placeholder="Ex.: Analista, Residência"
                      className={`${fieldClass} w-full text-xs`}
                    />
                  </label>
                  <label className="block">
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Situação</span>
                    <select
                      value={activeEdital.status}
                      onChange={(e) =>
                        patchEdital(activeEdital.id, (ed) => ({
                          ...ed,
                          status: e.target.value as EditalStatus,
                        }))
                      }
                      className={`${fieldClass} w-full text-xs`}
                    >
                      {EDITAL_STATUS_ORDER.map((st) => (
                        <option key={st} value={st}>
                          {EDITAL_STATUS_LABEL[st]}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {/* Datas do concurso e calendário automático */}
                <section aria-labelledby="ld-exam-concurso-dates" className="space-y-3 pt-2 border-t border-slate-200/70 dark:border-white/[0.08]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 id="ld-exam-concurso-dates" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Datas do concurso e calendário automático
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Abertura, boleto, prova, gabarito preliminar e resultados sincronizam automaticamente no calendário e .ics.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDateFormOpen((v) => !v)}
                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-slate-200/80 dark:border-white/10 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-500/10 transition-colors whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      {dateFormOpen ? 'Fechar' : 'Adicionar etapa extra'}
                    </button>
                  </div>

                  {/* Dedicated milestone dates box */}
                  <div className="p-3 rounded-xl border border-slate-200/75 dark:border-white/[0.08] bg-white/45 dark:bg-white/[0.025] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    <label className="block">
                      <span className="block text-[11px] font-medium text-sky-700 dark:text-sky-300 mb-1">
                        Dia de abertura
                      </span>
                      <input
                        type="date"
                        value={activeEdital.openingDate ?? ''}
                        onChange={(e) =>
                          patchEdital(activeEdital.id, (ed) => ({
                            ...ed,
                            openingDate: e.target.value || undefined,
                          }))
                        }
                        className={`${fieldClass} w-full text-xs tabular-nums`}
                      />
                    </label>
                    <div className="block">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label
                          htmlFor="ld-exam-concurso-boleto"
                          className="text-[11px] font-medium text-rose-700 dark:text-rose-300"
                        >
                          Dia do boleto / pagamento
                        </label>
                        <button
                          type="button"
                          onClick={() => handleToggleBoletoStatus(activeEdital)}
                          aria-pressed={activeEdital.boletoStatus === 'pago'}
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold transition-colors ${
                            activeEdital.boletoStatus === 'pago'
                              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:bg-rose-500/15'
                          }`}
                        >
                          {activeEdital.boletoStatus === 'pago' ? 'Pago ✓' : 'Pendente'}
                        </button>
                      </div>
                      <input
                        id="ld-exam-concurso-boleto"
                        type="date"
                        value={activeEdital.boletoDueDate ?? ''}
                        onChange={(e) =>
                          patchEdital(activeEdital.id, (ed) => ({
                            ...ed,
                            boletoDueDate: e.target.value || undefined,
                          }))
                        }
                        className={`${fieldClass} w-full text-xs tabular-nums`}
                      />
                    </div>
                    <label className="block">
                      <span className="block text-[11px] font-medium text-amber-700 dark:text-amber-300 mb-1">
                        Dia da prova
                      </span>
                      <input
                        type="date"
                        value={activeEdital.examDate ?? ''}
                        onChange={(e) =>
                          patchEdital(activeEdital.id, (ed) => ({
                            ...ed,
                            examDate: e.target.value || undefined,
                          }))
                        }
                        className={`${fieldClass} w-full text-xs tabular-nums`}
                      />
                    </label>
                    <label className="block">
                      <span className="block text-[11px] font-medium text-indigo-700 dark:text-indigo-300 mb-1">
                        Gabarito preliminar
                      </span>
                      <input
                        type="date"
                        value={activeEdital.prelimAnswerDate ?? ''}
                        onChange={(e) =>
                          patchEdital(activeEdital.id, (ed) => ({
                            ...ed,
                            prelimAnswerDate: e.target.value || undefined,
                          }))
                        }
                        className={`${fieldClass} w-full text-xs tabular-nums`}
                      />
                    </label>
                    <label className="block">
                      <span className="block text-[11px] font-medium text-emerald-700 dark:text-emerald-300 mb-1">
                        Resultado definitivo
                      </span>
                      <input
                        type="date"
                        value={activeEdital.finalResultDate ?? ''}
                        onChange={(e) =>
                          patchEdital(activeEdital.id, (ed) => ({
                            ...ed,
                            finalResultDate: e.target.value || undefined,
                          }))
                        }
                        className={`${fieldClass} w-full text-xs tabular-nums`}
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Horário prova</span>
                        <input
                          type="time"
                          value={activeEdital.examTime ?? ''}
                          onChange={(e) =>
                            patchEdital(activeEdital.id, (ed) => ({
                              ...ed,
                              examTime: e.target.value || undefined,
                            }))
                          }
                          className={`${fieldClass} w-full text-xs tabular-nums`}
                        />
                      </label>
                      <label className="block">
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Local prova</span>
                        <input
                          value={activeEdital.location ?? ''}
                          onChange={(e) =>
                            patchEdital(activeEdital.id, (ed) => ({
                              ...ed,
                              location: e.target.value.slice(0, 140) || undefined,
                            }))
                          }
                          placeholder="Cidade / Local"
                          className={`${fieldClass} w-full text-xs`}
                        />
                      </label>
                    </div>
                  </div>

                  {dateFormOpen && (
                    <form
                      onSubmit={(e) => handleAddDate(activeEdital.id, e)}
                      className="p-3 rounded-xl border border-slate-200/75 dark:border-white/[0.08] bg-white/50 dark:bg-white/[0.03] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5"
                    >
                      <label className="block">
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Tipo</span>
                        <select
                          value={dateDraft.kind}
                          onChange={(e) => {
                            const kind = e.target.value as EditalDateKind;
                            setDateDraft({
                              ...dateDraft,
                              kind,
                              label:
                                kind === 'prova'
                                  ? 'Prova Discursiva'
                                  : kind === 'inscricao'
                                    ? 'Prazo de Inscrição'
                                    : kind === 'pagamento'
                                      ? 'Vencimento do Boleto'
                                      : kind === 'gabarito'
                                        ? 'Gabarito Preliminar'
                                        : kind === 'resultado'
                                          ? 'Resultado Definitivo'
                                          : 'Etapa / Títulos',
                            });
                          }}
                          className={`${fieldClass} w-full text-xs`}
                        >
                          {EDITAL_DATE_KIND_ORDER.map((k) => (
                            <option key={k} value={k}>
                              {EDITAL_DATE_KIND_LABEL[k]}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block sm:col-span-2 lg:col-span-2">
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Descrição *</span>
                        <input
                          required
                          value={dateDraft.label}
                          onChange={(e) => setDateDraft({ ...dateDraft, label: e.target.value })}
                          placeholder="Ex.: Prova Prática, Recurso do Gabarito..."
                          className={`${fieldClass} w-full text-xs`}
                        />
                      </label>
                      <label className="block">
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Data *</span>
                        <input
                          required
                          type="date"
                          value={dateDraft.date}
                          onChange={(e) => setDateDraft({ ...dateDraft, date: e.target.value })}
                          className={`${fieldClass} w-full text-xs tabular-nums`}
                        />
                      </label>
                      <label className="block">
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Horário</span>
                        <input
                          type="time"
                          value={dateDraft.time}
                          onChange={(e) => setDateDraft({ ...dateDraft, time: e.target.value })}
                          className={`${fieldClass} w-full text-xs tabular-nums`}
                        />
                      </label>
                      <label className="block sm:col-span-2 lg:col-span-3">
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Local (opcional)</span>
                        <input
                          value={dateDraft.location}
                          onChange={(e) => setDateDraft({ ...dateDraft, location: e.target.value })}
                          placeholder="Ex.: Campus Central, Escola Estadual..."
                          className={`${fieldClass} w-full text-xs`}
                        />
                      </label>
                      <div className="sm:col-span-2 lg:col-span-2 flex items-end justify-end gap-2">
                        <button
                          type="submit"
                          className="h-9 px-3.5 rounded-lg text-xs font-semibold ld-btn-primary whitespace-nowrap"
                        >
                          Salvar data
                        </button>
                      </div>
                    </form>
                  )}

                  {activeEditalDates.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 py-1">
                      Preencha as datas acima ou clique em “Adicionar etapa extra” para acompanhar o cronograma aqui e no calendário.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200/65 dark:divide-white/[0.06] border-y border-slate-200/65 dark:border-white/[0.06]">
                      {activeEditalDates.map(({ item, synthetic }) => {
                        const diff = daysUntil(item.date, today);
                        const conflict = item.kind === 'prova' ? examShiftConflict({ date: item.date }, schedules) : null;
                        const isEditingThisDate = editingDateId === item.id;

                        if (isEditingThisDate) {
                          return (
                            <form
                              key={item.id}
                              onSubmit={(e) => handleSaveEditDate(activeEdital, e)}
                              className="py-2.5 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end bg-white/55 dark:bg-white/[0.03] px-2 rounded-lg"
                            >
                              {!editingDateSynthetic && (
                                <select
                                  value={dateEditDraft.kind}
                                  onChange={(e) =>
                                    setDateEditDraft({ ...dateEditDraft, kind: e.target.value as EditalDateKind })
                                  }
                                  aria-label="Tipo de data"
                                  className={`${fieldClass} sm:col-span-2 text-xs`}
                                >
                                  {EDITAL_DATE_KIND_ORDER.map((k) => (
                                    <option key={k} value={k}>
                                      {EDITAL_DATE_KIND_LABEL[k]}
                                    </option>
                                  ))}
                                </select>
                              )}
                              <input
                                required
                                disabled={editingDateSynthetic}
                                value={dateEditDraft.label}
                                onChange={(e) => setDateEditDraft({ ...dateEditDraft, label: e.target.value })}
                                aria-label="Descrição da data"
                                className={`${fieldClass} ${
                                  editingDateSynthetic ? 'sm:col-span-4 opacity-80' : 'sm:col-span-3'
                                } text-xs`}
                              />
                              <input
                                required
                                type="date"
                                value={dateEditDraft.date}
                                onChange={(e) => setDateEditDraft({ ...dateEditDraft, date: e.target.value })}
                                aria-label="Data"
                                className={`${fieldClass} sm:col-span-3 text-xs tabular-nums`}
                              />
                              <input
                                type="time"
                                value={dateEditDraft.time}
                                onChange={(e) => setDateEditDraft({ ...dateEditDraft, time: e.target.value })}
                                aria-label="Horário"
                                className={`${fieldClass} sm:col-span-2 text-xs tabular-nums`}
                              />
                              <div className="sm:col-span-2 flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => setEditingDateId(null)}
                                  className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                                  aria-label="Cancelar edição da data"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="submit"
                                  className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md text-xs font-semibold ld-btn-primary"
                                >
                                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                  Salvar
                                </button>
                              </div>
                            </form>
                          );
                        }

                        return (
                          <div key={item.id} className="py-2.5 flex flex-wrap items-center gap-3 text-xs">
                            <div className="w-24 shrink-0 font-mono tabular-nums">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                {formatShortDate(item.date)}
                              </span>
                            </div>
                            <span
                              className={`w-16 shrink-0 font-mono font-semibold tabular-nums ${
                                item.kind === 'pagamento' && activeEdital.boletoStatus === 'pago'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : diff < 0
                                    ? 'text-slate-400'
                                    : diff <= 7 && (item.kind === 'prova' || item.kind === 'pagamento')
                                      ? 'text-red-600 dark:text-red-400'
                                      : 'text-blue-700 dark:text-blue-300'
                              }`}
                            >
                              {item.kind === 'pagamento' && activeEdital.boletoStatus === 'pago'
                                ? 'Pago ✓'
                                : countdownLabel(item.date, today)}
                            </span>
                            <div className="min-w-0 flex-1">
                              <span className={`font-semibold ${DATE_KIND_COLOR[item.kind]}`}>
                                {EDITAL_DATE_KIND_LABEL[item.kind]}
                              </span>
                              <span className="mx-1.5 text-slate-400" aria-hidden="true">
                                ·
                              </span>
                              <span className="font-medium text-slate-900 dark:text-slate-100">{item.label}</span>
                              {item.kind === 'pagamento' && (
                                <button
                                  type="button"
                                  onClick={() => handleToggleBoletoStatus(activeEdital)}
                                  aria-pressed={activeEdital.boletoStatus === 'pago'}
                                  title="Alternar boleto entre Pendente e Pago"
                                  className={`ml-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold transition-colors ${
                                    activeEdital.boletoStatus === 'pago'
                                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                      : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:bg-rose-500/15'
                                  }`}
                                >
                                  {activeEdital.boletoStatus === 'pago' ? 'Pago ✓' : 'Pendente'}
                                </button>
                              )}
                              <span className="ml-2 text-slate-500 dark:text-slate-400 tabular-nums">
                                {item.time && (
                                  <span className="inline-flex items-center gap-0.5 mr-2">
                                    <Clock className="w-3 h-3" aria-hidden="true" />
                                    {item.time}
                                  </span>
                                )}
                                {item.location && (
                                  <span className="inline-flex items-center gap-0.5">
                                    <MapPin className="w-3 h-3" aria-hidden="true" />
                                    {item.location}
                                  </span>
                                )}
                              </span>
                              {conflict && diff >= 0 && !isEditalConcluded(activeEdital.status) && (
                                <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                                  <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                                  {conflict.kind === 'mesmo_dia'
                                    ? `Conflito com plantão (${conflict.shiftName})`
                                    : `Dia de pós-plantão (${conflict.shiftName})`}
                                </p>
                              )}
                            </div>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleStartEditDate(item, synthetic)}
                                aria-label={`Editar data ${item.label}`}
                                title="Editar data"
                                className="p-1.5 rounded-md text-slate-400 hover:text-blue-700 dark:hover:text-blue-300 hover:bg-blue-500/10 transition-colors"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveDate(activeEdital, item, synthetic)}
                                aria-label={`Remover data ${item.label}`}
                                className="p-1.5 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Anotações, bibliografia e estratégia da prova */}
                <section className="space-y-1.5 pt-2 border-t border-slate-200/70 dark:border-white/[0.08]">
                  <label htmlFor="ld-exam-strategy-notes" className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Anotações, bibliografia e estratégia da prova
                  </label>
                  <textarea
                    id="ld-exam-strategy-notes"
                    rows={5}
                    value={activeEdital.examNotes ?? ''}
                    onChange={(e) =>
                      patchEdital(activeEdital.id, (ed) => ({
                        ...ed,
                        examNotes: e.target.value.slice(0, 8000) || undefined,
                      }))
                    }
                    placeholder="Ex.: Focar na banca Cebraspe (certas e erradas), revisar caderno de erros, bibliografia principal e estratégia de tempo de prova..."
                    className="w-full rounded-xl border border-slate-200/80 dark:border-white/[0.1] bg-white/60 dark:bg-white/[0.03] p-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </section>
              </>
            ) : activeExam ? (
              <>
                {/* Standalone Exam clean view matching minimal layout + strategy notes */}
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200/70 dark:border-white/[0.08]">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      <span>{EXAM_STATUS_LABEL[activeExam.status]}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono font-semibold text-blue-700 dark:text-blue-300 tabular-nums">
                        {countdownLabel(activeExam.date, today)}
                      </span>
                    </div>
                    <input
                      value={activeExam.title}
                      onChange={(e) => patchExam(activeExam.id, (ex) => ({ ...ex, title: e.target.value.slice(0, 200) }))}
                      aria-label="Título da prova"
                      className="w-full font-display text-xl font-semibold text-slate-900 dark:text-slate-50 bg-transparent border-none p-0 focus:outline-none focus:ring-0"
                    />
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <CalendarDays className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                        {formatLongDate(activeExam.date)}
                      </span>
                      {activeExam.time && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                          {activeExam.time}
                        </span>
                      )}
                      {activeExam.location && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                          {activeExam.location}
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleDeleteExam(activeExam)}
                    className="p-2 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 transition-colors"
                    title="Excluir prova"
                    aria-label={`Excluir prova ${activeExam.title}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <label className="block">
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Situação</span>
                    <select
                      value={activeExam.status}
                      onChange={(e) => patchExam(activeExam.id, (ex) => ({ ...ex, status: e.target.value as ExamStatus }))}
                      className={`${fieldClass} w-full text-xs`}
                    >
                      {(['agendada', 'em_revisao', 'concluida'] as const).map((st) => (
                        <option key={st} value={st}>
                          {EXAM_STATUS_LABEL[st]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Dia da prova</span>
                    <input
                      type="date"
                      value={activeExam.date}
                      onChange={(e) => e.target.value && patchExam(activeExam.id, (ex) => ({ ...ex, date: e.target.value }))}
                      className={`${fieldClass} w-full text-xs tabular-nums`}
                    />
                  </label>
                  <label className="block">
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Horário prova</span>
                    <input
                      type="time"
                      value={activeExam.time ?? ''}
                      onChange={(e) => patchExam(activeExam.id, (ex) => ({ ...ex, time: e.target.value || undefined }))}
                      className={`${fieldClass} w-full text-xs tabular-nums`}
                    />
                  </label>
                  <label className="block">
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Local prova</span>
                    <input
                      value={activeExam.location ?? ''}
                      onChange={(e) => patchExam(activeExam.id, (ex) => ({ ...ex, location: e.target.value.slice(0, 120) || undefined }))}
                      placeholder="Cidade / Local"
                      className={`${fieldClass} w-full text-xs`}
                    />
                  </label>
                </div>

                <section className="space-y-1.5 pt-2 border-t border-slate-200/70 dark:border-white/[0.08]">
                  <label htmlFor="ld-exam-notes" className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Anotações, bibliografia e estratégia da prova
                  </label>
                  <textarea
                    id="ld-exam-notes"
                    rows={5}
                    value={activeExam.notes ?? ''}
                    onChange={(e) => patchExam(activeExam.id, (ex) => ({ ...ex, notes: e.target.value.slice(0, 4000) || undefined }))}
                    placeholder="Ex.: Focar em diretrizes SBC 2025, revisar caderno de erros e questões dos últimos 3 anos..."
                    className="w-full rounded-xl border border-slate-200/80 dark:border-white/[0.1] bg-white/60 dark:bg-white/[0.03] p-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </section>
              </>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center text-slate-500 dark:text-slate-400 py-16">
                <Check className="w-8 h-8 mb-2 opacity-40" aria-hidden="true" />
                <p className="text-sm">Selecione um concurso ou prova ao lado para visualizar as datas e anotações.</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
