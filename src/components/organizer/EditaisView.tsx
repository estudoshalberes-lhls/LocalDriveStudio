import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookMarked,
  BookOpenCheck,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  FilePlus2,
  FileText,
  GraduationCap,
  ListChecks,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  BOLETO_STATUS_LABEL,
  EDITAL_DATE_KIND_LABEL,
  EDITAL_DATE_KIND_ORDER,
  EDITAL_STATUS_LABEL,
  EDITAL_STATUS_ORDER,
  LABEL_COLORS,
  MASTERY_LABEL,
  MASTERY_ORDER,
  addDays,
  allShiftSchedules,
  collectEditalDates,
  countdownLabel,
  createSpacedReviews,
  daysUntil,
  editalEffectiveDates,
  editalNextExamDate,
  editalProgress,
  examShiftConflict,
  formatLongDate,
  formatShortDate,
  isEditalConcluded,
  newId,
  normalizeEditalSearch,
  parseEditalPointsText,
  searchEditalPoints,
  type BoletoStatus,
  type EditalDateKind,
  type EditalExamDate,
  type EditalPoint,
  type EditalStatus,
  type LabelColor,
  type OrgData,
  type OrgEdital,
  type OrgExam,
  type StudySubject,
  type TopicMastery,
} from '../../utils/organizer';
import { coverClass, fieldClass, hexOf, type Notify, type Update } from './shared';

interface Props {
  data: OrgData;
  today: string;
  update: Update;
  onNotify: Notify;
  onOpenExams?: () => void;
}

const EDITAIS_DRAFT_KEY = 'ld-editais-drafts-v1';

interface EditalFormDraft {
  pointSubject: string;
  pointCode: string;
  pointTitle: string;
  bulkDefaultSubject: string;
  bulkText: string;
}

function loadEditalDrafts(): Record<string, EditalFormDraft> {
  try {
    const raw = JSON.parse(sessionStorage.getItem(EDITAIS_DRAFT_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function saveEditalDrafts(map: Record<string, EditalFormDraft>) {
  try {
    sessionStorage.setItem(EDITAIS_DRAFT_KEY, JSON.stringify(map));
  } catch {
    // ignore storage limits
  }
}

type EditalSubView = 'editais' | 'pontos' | 'datas';

const MASTERY_BTN: Record<TopicMastery, string> = {
  nao_visto: 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.06]',
  estudado: 'bg-blue-500/12 text-blue-700 dark:text-blue-300',
  revisado: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  dominado: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
};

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

export function EditaisView({ data, today, update, onNotify, onOpenExams }: Props) {
  const editais = data.editais ?? [];
  const schedules = useMemo(() => allShiftSchedules(data), [data]);

  const [subView, setSubView] = useState<EditalSubView>('editais');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<EditalStatus | 'all'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(() => editais[0]?.id ?? null);
  const [creating, setCreating] = useState(false);

  // Cross-edital point search filters
  const [pointsEditalFilter, setPointsEditalFilter] = useState<string>('all');
  const [pointsSubjectFilter, setPointsSubjectFilter] = useState<string>('');
  const [pointsMasteryFilter, setPointsMasteryFilter] = useState<TopicMastery | 'all'>('all');

  // Cross-edital dates timeline filters
  const [dateScope, setDateScope] = useState<'upcoming' | 'all' | 'past'>('upcoming');
  const [dateKindFilter, setDateKindFilter] = useState<EditalDateKind | 'all'>('all');

  // Inside active edital filters
  const [localPointQuery, setLocalPointQuery] = useState('');
  const [localSubjectFilter, setLocalSubjectFilter] = useState<string>('');
  const [localMasteryFilter, setLocalMasteryFilter] = useState<TopicMastery | 'all'>('all');

  // Create edital draft
  const [draft, setDraft] = useState({
    title: '',
    institution: '',
    board: '',
    role: '',
    vacancies: '',
    salary: '',
    registrationFee: '',
    status: 'aberto' as EditalStatus,
    color: 'blue' as LabelColor,
    openingDate: '',
    boletoDueDate: '',
    boletoStatus: 'pendente' as BoletoStatus,
    examDate: addDays(today, 45),
    examTime: '08:00',
    location: '',
    prelimAnswerDate: '',
    finalResultDate: '',
    initialPoints: '',
    splitSemicolon: false,
  });

  // Add date form inside active edital
  const [dateFormOpen, setDateFormOpen] = useState(false);
  const [dateDraft, setDateDraft] = useState({
    label: 'Prova Objetiva',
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

  // Single point add inside active edital
  const [pointSubject, setPointSubject] = useState('');
  const [pointCode, setPointCode] = useState('');
  const [pointTitle, setPointTitle] = useState('');

  // Inline edit launched point (used inside active edital & cross-edital search)
  const [editingPointKey, setEditingPointKey] = useState<string | null>(null);
  const [pointEditDraft, setPointEditDraft] = useState({
    subject: '',
    code: '',
    title: '',
    notes: '',
  });

  // Inline rename discipline group inside active edital
  const [editingDisciplineKey, setEditingDisciplineKey] = useState<string | null>(null);
  const [disciplineDraft, setDisciplineDraft] = useState('');

  // Bulk points importer inside active edital
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkDefaultSubject, setBulkDefaultSubject] = useState('');
  const [bulkSplitSemicolon, setBulkSplitSemicolon] = useState(false);
  const [bulkReplaceExisting, setBulkReplaceExisting] = useState(false);
  const [bulkText, setBulkText] = useState('');

  const bulkPreview = useMemo(
    () => (bulkText.trim() ? parseEditalPointsText(bulkText, bulkDefaultSubject || 'Geral', bulkSplitSemicolon) : []),
    [bulkText, bulkDefaultSubject, bulkSplitSemicolon]
  );

  const totalPointsCount = useMemo(
    () => editais.reduce((acc, ed) => acc + ed.points.length, 0),
    [editais]
  );

  const upcomingDatesCount = useMemo(
    () => collectEditalDates(editais, { scope: 'upcoming', todayIso: today }).length,
    [editais, today]
  );

  const subjects = data.subjects ?? [];

  const allSubjectsList = useMemo(() => {
    const map = new Map<string, string>();
    for (const ed of editais) {
      for (const p of ed.points) {
        const clean = p.subject.trim();
        if (clean && !map.has(clean.toLowerCase())) map.set(clean.toLowerCase(), clean);
      }
    }
    return [...map.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [editais]);

  // Filtered editais list (for Meus editais master list)
  const filteredEditais = useMemo(() => {
    const words = normalizeEditalSearch(query).split(/\s+/).filter(Boolean);
    return [...editais]
      .filter((ed) => statusFilter === 'all' || ed.status === statusFilter)
      .filter((ed) => {
        if (words.length === 0) return true;
        const datesHay = editalEffectiveDates(ed)
          .map(({ item }) => {
            const [y, m, d] = item.date.split('-');
            return `${item.label} ${item.date} ${d}/${m}/${y} ${item.location ?? ''}`;
          })
          .join(' ');
        const pointsHay = ed.points.map((p) => `${p.subject} ${p.code ?? ''} ${p.title}`).join(' ');
        const hay = normalizeEditalSearch(
          `${ed.title} ${ed.institution} ${ed.board ?? ''} ${ed.role ?? ''} ${datesHay} ${pointsHay}`
        );
        return words.every((w) => hay.includes(w));
      })
      .sort((a, b) => {
        const aDone = isEditalConcluded(a.status) ? 1 : 0;
        const bDone = isEditalConcluded(b.status) ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        const aNext = editalNextExamDate(a, today)?.date ?? '9999-99-99';
        const bNext = editalNextExamDate(b, today)?.date ?? '9999-99-99';
        return aNext.localeCompare(bNext) || a.title.localeCompare(b.title, 'pt-BR');
      });
  }, [editais, query, statusFilter, today]);

  const activeEdital = useMemo(
    () => editais.find((e) => e.id === selectedId) ?? filteredEditais[0] ?? null,
    [editais, filteredEditais, selectedId]
  );

  // Cross-edital point search results
  const crossPointMatches = useMemo(
    () =>
      searchEditalPoints(editais, {
        query,
        editalId: pointsEditalFilter,
        subject: pointsSubjectFilter,
        mastery: pointsMasteryFilter,
        todayIso: today,
      }),
    [editais, query, pointsEditalFilter, pointsSubjectFilter, pointsMasteryFilter, today]
  );

  // Cross-edital exam dates timeline
  const crossDateEntries = useMemo(
    () =>
      collectEditalDates(editais, {
        query,
        kind: dateKindFilter,
        scope: dateScope,
        todayIso: today,
      }),
    [editais, query, dateKindFilter, dateScope, today]
  );

  const patchEdital = (id: string, fn: (ed: OrgEdital) => OrgEdital) => {
    const now = Date.now();
    update((d) => ({
      ...d,
      updatedAt: now,
      editais: (d.editais ?? []).map((ed) => (ed.id === id ? { ...fn(ed), updatedAt: now } : ed)),
    }));
  };

  const handleCreateEdital = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.title.trim()) return;
    const now = Date.now();
    const parsedInitial = draft.initialPoints.trim()
      ? parseEditalPointsText(draft.initialPoints, 'Geral', draft.splitSemicolon)
      : [];

    const created: OrgEdital = {
      id: newId(),
      title: draft.title.trim().slice(0, 200),
      institution: draft.institution.trim().slice(0, 120) || 'Concurso',
      ...(draft.board.trim() ? { board: draft.board.trim().slice(0, 80) } : {}),
      ...(draft.role.trim() ? { role: draft.role.trim().slice(0, 120) } : {}),
      ...(draft.vacancies.trim() ? { vacancies: draft.vacancies.trim().slice(0, 60) } : {}),
      ...(draft.salary.trim() ? { salary: draft.salary.trim().slice(0, 60) } : {}),
      ...(draft.registrationFee.trim() ? { registrationFee: draft.registrationFee.trim().slice(0, 60) } : {}),
      status: draft.status,
      color: draft.color,
      ...(draft.openingDate ? { openingDate: draft.openingDate } : {}),
      ...(draft.boletoDueDate ? { boletoDueDate: draft.boletoDueDate } : {}),
      ...(draft.boletoStatus === 'pago' || draft.boletoDueDate || draft.registrationFee.trim()
        ? { boletoStatus: draft.boletoStatus }
        : {}),
      ...(draft.examDate ? { examDate: draft.examDate } : {}),
      ...(draft.examTime ? { examTime: draft.examTime } : {}),
      ...(draft.location.trim() ? { location: draft.location.trim().slice(0, 140) } : {}),
      ...(draft.prelimAnswerDate ? { prelimAnswerDate: draft.prelimAnswerDate } : {}),
      ...(draft.finalResultDate ? { finalResultDate: draft.finalResultDate } : {}),
      dates: [],
      points: parsedInitial.slice(0, 3000).map((p) => ({
        id: newId(),
        subject: p.subject,
        ...(p.code ? { code: p.code } : {}),
        title: p.title,
        mastery: 'nao_visto',
      })),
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
        title: `Edital salvo com alerta de ${conflict.kind === 'mesmo_dia' ? 'plantão' : 'pós-plantão'}`,
        description: `A data da prova de "${created.title}" coincide com ${conflict.shiftName}.`,
      });
    } else {
      onNotify({
        type: 'success',
        title: 'Edital cadastrado',
        description:
          created.points.length > 0
            ? `${created.title} · ${created.points.length} ponto(s) importado(s).`
            : created.title,
      });
    }

    setSelectedId(created.id);
    setSubView('editais');
    setCreating(false);
    setDraft({
      title: '',
      institution: '',
      board: '',
      role: '',
      vacancies: '',
      salary: '',
      registrationFee: '',
      status: 'aberto',
      color: 'blue',
      openingDate: '',
      boletoDueDate: '',
      boletoStatus: 'pendente',
      examDate: addDays(today, 45),
      examTime: '08:00',
      location: '',
      prelimAnswerDate: '',
      finalResultDate: '',
      initialPoints: '',
      splitSemicolon: false,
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

  const handleToggleConcluded = (ed: OrgEdital) => {
    const nextStatus: EditalStatus = isEditalConcluded(ed.status) ? 'inscrito' : 'concluido';
    patchEdital(ed.id, (cur) => ({ ...cur, status: nextStatus }));
    onNotify({
      type: nextStatus === 'concluido' ? 'success' : 'info',
      title: nextStatus === 'concluido' ? 'Concurso marcado como concluído' : 'Concurso reaberto',
      description:
        nextStatus === 'concluido'
          ? `"${ed.title}" foi movido para o final da lista e ocultado dos alertas ativos.`
          : `"${ed.title}" voltou para os concursos ativos.`,
    });
  };

  const handleDeleteEdital = (ed: OrgEdital) => {
    const now = Date.now();
    update((d) => ({
      ...d,
      updatedAt: now,
      editais: (d.editais ?? []).filter((x) => x.id !== ed.id),
    }));
    if (selectedId === ed.id) setSelectedId(null);
    onNotify({ type: 'info', title: 'Edital removido', description: ed.title });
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

    const conflict = examShiftConflict({ date: item.date }, schedules);
    if (conflict && item.kind === 'prova') {
      onNotify({
        type: 'warning',
        title: 'Data adicionada com conflito de plantão',
        description: `${item.label} (${formatShortDate(item.date)}) cai em ${conflict.kind === 'mesmo_dia' ? 'dia de' : 'pós-'}plantão (${conflict.shiftName}).`,
      });
    } else {
      onNotify({ type: 'success', title: 'Data adicionada ao calendário', description: `${item.label} · ${formatShortDate(item.date)}` });
    }
    setDateFormOpen(false);
    setDateDraft({
      label: 'Prova Discursiva',
      kind: 'prova',
      date: addDays(today, 45),
      time: '08:00',
      location: '',
    });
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
        if (editingDateId === `${ed.id}-opening-date`) {
          return { ...ed, openingDate: dateEditDraft.date };
        }
        if (editingDateId === `${ed.id}-boleto-date`) {
          return { ...ed, boletoDueDate: dateEditDraft.date };
        }
        if (editingDateId === `${ed.id}-prelim-gabarito`) {
          return { ...ed, prelimAnswerDate: dateEditDraft.date };
        }
        if (editingDateId === `${ed.id}-final-result`) {
          return { ...ed, finalResultDate: dateEditDraft.date };
        }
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
    onNotify({ type: 'success', title: 'Data atualizada no edital e calendário' });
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

  const handleAddSinglePoint = (editalId: string, e: React.FormEvent) => {
    e.preventDefault();
    if (!pointTitle.trim()) return;
    const subj = pointSubject.trim().slice(0, 80) || 'Geral';
    const point: EditalPoint = {
      id: newId(),
      subject: subj,
      ...(pointCode.trim() ? { code: pointCode.trim().slice(0, 24) } : {}),
      title: pointTitle.trim().slice(0, 240),
      mastery: 'nao_visto',
    };
    patchEdital(editalId, (ed) => ({ ...ed, points: [...ed.points, point] }));
    setPointCode('');
    setPointTitle('');
  };

  const handleBulkImportPoints = (editalId: string) => {
    if (bulkPreview.length === 0) return;
    const toAdd: EditalPoint[] = bulkPreview.slice(0, 3000).map((p) => ({
      id: newId(),
      subject: p.subject,
      ...(p.code ? { code: p.code } : {}),
      title: p.title,
      mastery: 'nao_visto',
    }));
    const replaced = bulkReplaceExisting;
    patchEdital(editalId, (ed) => ({
      ...ed,
      points: replaced ? toAdd : [...ed.points, ...toAdd],
    }));
    setBulkText('');
    setBulkReplaceExisting(false);
    setBulkOpen(false);
    onNotify({
      type: 'success',
      title: replaced
        ? `Edital atualizado com ${toAdd.length} ponto(s)`
        : `${toAdd.length} ponto(s) adicionado(s) ao edital`,
    });
  };

  const handleStartEditPoint = (editalId: string, point: EditalPoint) => {
    setEditingPointKey(`${editalId}:${point.id}`);
    setPointEditDraft({
      subject: point.subject,
      code: point.code ?? '',
      title: point.title,
      notes: point.notes ?? '',
    });
  };

  const handleSaveEditPoint = (editalId: string, pointId: string, e: React.FormEvent) => {
    e.preventDefault();
    if (!pointEditDraft.title.trim()) return;
    const cleanSubject = pointEditDraft.subject.trim().slice(0, 80) || 'Geral';
    const cleanCode = pointEditDraft.code.trim().slice(0, 24) || undefined;
    const cleanTitle = pointEditDraft.title.trim().slice(0, 240);
    const cleanNotes = pointEditDraft.notes.trim().slice(0, 600) || undefined;

    patchEdital(editalId, (ed) => ({
      ...ed,
      points: ed.points.map((p) =>
        p.id === pointId
          ? {
              ...p,
              subject: cleanSubject,
              code: cleanCode,
              title: cleanTitle,
              notes: cleanNotes,
            }
          : p
      ),
    }));
    setEditingPointKey(null);
    onNotify({ type: 'success', title: 'Conteúdo do edital atualizado' });
  };

  const handleSaveDisciplineRename = (editalId: string, oldSubject: string, e: React.FormEvent) => {
    e.preventDefault();
    const nextName = disciplineDraft.trim().slice(0, 80);
    if (!nextName) return;
    const oldNorm = oldSubject.trim().toLowerCase();
    patchEdital(editalId, (ed) => ({
      ...ed,
      points: ed.points.map((p) =>
        (p.subject.trim() || 'Geral').toLowerCase() === oldNorm ? { ...p, subject: nextName } : p
      ),
    }));
    setEditingDisciplineKey(null);
    onNotify({ type: 'success', title: 'Disciplina renomeada', description: `${oldSubject} → ${nextName}` });
  };

  const findLinkedSubjectForPoint = (point: EditalPoint): StudySubject | undefined => {
    if (point.linkedSubjectId) {
      const byId = subjects.find((s) => s.id === point.linkedSubjectId);
      if (byId) return byId;
    }
    const norm = point.title.trim().toLowerCase();
    return subjects.find((s) => s.name.trim().toLowerCase() === norm);
  };

  const findSubjectForDiscipline = (subjectName: string): StudySubject | undefined => {
    const norm = subjectName.trim().toLowerCase();
    return subjects.find((s) => s.name.trim().toLowerCase() === norm);
  };

  const subjectHasStudyHistory = (d: OrgData, subjectId: string): boolean =>
    (d.studyBlocks ?? []).some((b) => b.subjectId === subjectId) ||
    (d.studyReviews ?? []).some((r) => r.subjectId === subjectId) ||
    (d.studySessions ?? []).some((s) => s.subjectId === subjectId);

  const handleTogglePointAsSubject = (edital: OrgEdital, point: EditalPoint) => {
    const existing = findLinkedSubjectForPoint(point);
    const now = Date.now();
    if (existing) {
      let keptHistory = false;
      update((d) => {
        keptHistory = subjectHasStudyHistory(d, existing.id);
        return {
          ...d,
          updatedAt: now,
          subjects: keptHistory ? (d.subjects ?? []) : (d.subjects ?? []).filter((s) => s.id !== existing.id),
          editais: (d.editais ?? []).map((ed) =>
            ed.id === edital.id
              ? {
                  ...ed,
                  updatedAt: now,
                  points: ed.points.map((p) =>
                    p.id === point.id ? { ...p, linkedSubjectId: undefined } : p
                  ),
                }
              : ed
          ),
        };
      });
      onNotify({
        type: 'info',
        title: 'Vínculo de matéria removido',
        description: keptHistory
          ? `"${existing.name}" foi mantida no Cronograma por possuir sessões ou blocos.`
          : `"${existing.name}" removida das matérias.`,
      });
      return;
    }

    const created: StudySubject = {
      id: newId(),
      name: point.title.slice(0, 100),
      color: edital.color,
      weeklyGoalMinutes: 120,
      priority: point.priority ?? 'alta',
      sourceEditalId: edital.id,
      notes: `${edital.title} · ${point.subject}`.slice(0, 1000),
      createdAt: now,
    };

    update((d) => ({
      ...d,
      updatedAt: now,
      subjects: [...(d.subjects ?? []), created],
      editais: (d.editais ?? []).map((ed) =>
        ed.id === edital.id
          ? {
              ...ed,
              updatedAt: now,
              points: ed.points.map((p) =>
                p.id === point.id ? { ...p, linkedSubjectId: created.id } : p
              ),
            }
          : ed
      ),
    }));
    onNotify({
      type: 'success',
      title: 'Conteúdo marcado como matéria',
      description: `"${created.name}" adicionada na aba Cronograma.`,
    });
  };

  const handleToggleDisciplineAsSubject = (edital: OrgEdital, disciplineName: string) => {
    const existing = findSubjectForDiscipline(disciplineName);
    const now = Date.now();
    if (existing) {
      let keptHistory = false;
      update((d) => {
        keptHistory = subjectHasStudyHistory(d, existing.id);
        return {
          ...d,
          updatedAt: now,
          subjects: keptHistory ? (d.subjects ?? []) : (d.subjects ?? []).filter((s) => s.id !== existing.id),
          editais: (d.editais ?? []).map((ed) =>
            ed.id === edital.id
              ? {
                  ...ed,
                  updatedAt: now,
                  points: ed.points.map((p) =>
                    p.linkedSubjectId === existing.id ? { ...p, linkedSubjectId: undefined } : p
                  ),
                }
              : ed
          ),
        };
      });
      onNotify({
        type: 'info',
        title: 'Disciplina desmarcada como matéria',
        description: keptHistory
          ? `"${existing.name}" foi mantida no Cronograma por possuir registros de estudo.`
          : `"${existing.name}" removida das matérias.`,
      });
      return;
    }

    const created: StudySubject = {
      id: newId(),
      name: disciplineName.trim().slice(0, 100) || 'Geral',
      color: edital.color,
      weeklyGoalMinutes: 180,
      priority: 'alta',
      sourceEditalId: edital.id,
      notes: `Edital: ${edital.title}`.slice(0, 1000),
      createdAt: now,
    };

    update((d) => ({
      ...d,
      updatedAt: now,
      subjects: [...(d.subjects ?? []), created],
    }));
    onNotify({
      type: 'success',
      title: 'Disciplina marcada como matéria',
      description: `"${created.name}" adicionada na aba Cronograma.`,
    });
  };

  const handleSchedulePointReviews = (edital: OrgEdital, point: EditalPoint) => {
    const label = `${point.subject}: ${point.title}`.slice(0, 200);
    const exists = (data.studyReviews ?? []).some(
      (r) => r.topic.toLowerCase() === label.toLowerCase() && !r.done
    );
    if (exists) {
      onNotify({ type: 'info', title: 'Revisões já agendadas', description: `Este ponto já possui revisões pendentes no cronograma.` });
      return;
    }
    const reviews = createSpacedReviews(label, today, newId);
    const now = Date.now();
    update((d) => ({
      ...d,
      updatedAt: now,
      studyReviews: [...(d.studyReviews ?? []), ...reviews],
      editais: (d.editais ?? []).map((ed) =>
        ed.id === edital.id
          ? {
              ...ed,
              updatedAt: now,
              points: ed.points.map((p) =>
                p.id === point.id && p.mastery === 'nao_visto' ? { ...p, mastery: 'estudado' } : p
              ),
            }
          : ed
      ),
    }));
    onNotify({
      type: 'success',
      title: 'Revisões espaçadas criadas',
      description: `"${point.title}" agendado para +1, +7, +15 e +30 dias.`,
    });
  };

  const handleSyncToExams = (edital: OrgEdital) => {
    if (onOpenExams) {
      onOpenExams();
      onNotify({
        type: 'info',
        title: 'Concurso já integrado em Provas',
        description: `"${edital.title}" e todas as suas datas aparecem automaticamente na aba Provas.`,
      });
      return;
    }
    const nextDate = editalNextExamDate(edital, today);
    if (!nextDate) {
      onNotify({ type: 'warning', title: 'Cadastre uma data de prova primeiro', description: 'Adicione ao menos uma data no edital para gerar a prova.' });
      return;
    }
    const now = Date.now();
    const examTitle = `${edital.title}${edital.board ? ` (${edital.board})` : ''}`.slice(0, 200);
    const duplicate = (data.exams ?? []).find(
      (ex) => ex.title.toLowerCase() === examTitle.toLowerCase() && ex.date === nextDate.date
    );
    if (duplicate) {
      onNotify({ type: 'info', title: 'Prova já cadastrada', description: `"${examTitle}" já está na aba Provas.` });
      return;
    }
    const newExam: OrgExam = {
      id: newId(),
      title: examTitle,
      date: nextDate.date,
      ...(nextDate.time ? { time: nextDate.time } : {}),
      ...(nextDate.location ? { location: nextDate.location.slice(0, 120) } : {}),
      status: 'agendada',
      reminder: 1440,
      notes: [edital.institution, edital.role, edital.notes].filter(Boolean).join(' · ').slice(0, 4000) || undefined,
      topics: [],
      createdAt: now,
      updatedAt: now,
    };
    update((d) => ({
      ...d,
      updatedAt: now,
      exams: [...(d.exams ?? []), newExam],
    }));
    onNotify({
      type: 'success',
      title: 'Enviado para a aba Provas',
      description: `"${examTitle}" disponível em ${formatShortDate(nextDate.date)}.`,
    });
  };

  const activeDraftId = activeEdital?.id ?? null;
  const activeEditalHasNoPoints = (activeEdital?.points.length ?? 0) === 0;
  const prevDraftIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!activeDraftId || prevDraftIdRef.current === activeDraftId) return;
    prevDraftIdRef.current = activeDraftId;
    const saved = loadEditalDrafts()[activeDraftId];
    if (saved) {
      setPointSubject(saved.pointSubject ?? '');
      setPointCode(saved.pointCode ?? '');
      setPointTitle(saved.pointTitle ?? '');
      setBulkDefaultSubject(saved.bulkDefaultSubject ?? '');
      setBulkText(saved.bulkText ?? '');
      setBulkOpen(Boolean(saved.bulkText?.trim()) || activeEditalHasNoPoints);
    } else {
      setPointSubject('');
      setPointCode('');
      setPointTitle('');
      setBulkDefaultSubject('');
      setBulkText('');
      setBulkOpen(activeEditalHasNoPoints);
    }
    setBulkReplaceExisting(false);
  }, [activeDraftId, activeEditalHasNoPoints]);

  useEffect(() => {
    if (!activeDraftId) return;
    const all = loadEditalDrafts();
    if (!pointSubject && !pointCode && !pointTitle && !bulkDefaultSubject && !bulkText) {
      if (all[activeDraftId]) {
        delete all[activeDraftId];
        saveEditalDrafts(all);
      }
      return;
    }
    all[activeDraftId] = {
      pointSubject,
      pointCode,
      pointTitle,
      bulkDefaultSubject,
      bulkText,
    };
    saveEditalDrafts(all);
  }, [activeDraftId, bulkDefaultSubject, bulkText, pointCode, pointSubject, pointTitle]);

  // Active edital computed data
  const activeProgress = activeEdital ? editalProgress(activeEdital) : null;
  const activeDates = useMemo(
    () => (activeEdital ? editalEffectiveDates(activeEdital) : []),
    [activeEdital]
  );
  const activeSubjects = useMemo(
    () => (activeProgress ? activeProgress.bySubject.map((s) => s.subject) : []),
    [activeProgress]
  );

  const activeFilteredPointsBySubject = useMemo(() => {
    if (!activeEdital) return [] as Array<{ subject: string; points: EditalPoint[] }>;
    const words = normalizeEditalSearch(localPointQuery).split(/\s+/).filter(Boolean);
    const subjNorm = normalizeEditalSearch(localSubjectFilter);
    const groups = new Map<string, { subject: string; points: EditalPoint[] }>();

    for (const p of activeEdital.points) {
      if (localMasteryFilter !== 'all' && p.mastery !== localMasteryFilter) continue;
      if (subjNorm && normalizeEditalSearch(p.subject) !== subjNorm) continue;
      if (words.length > 0) {
        const hay = normalizeEditalSearch(`${p.subject} ${p.code ?? ''} ${p.title} ${p.notes ?? ''}`);
        if (!words.every((w) => hay.includes(w))) continue;
      }
      const label = p.subject.trim() || 'Geral';
      const key = label.toLowerCase();
      const cur = groups.get(key) ?? { subject: label, points: [] };
      cur.points.push(p);
      groups.set(key, cur);
    }
    return [...groups.values()].sort((a, b) => a.subject.localeCompare(b.subject, 'pt-BR'));
  }, [activeEdital, localPointQuery, localSubjectFilter, localMasteryFilter]);

  return (
    <div className="flex-1 min-h-0 flex flex-col ld-glass-main ld-animate-view overflow-hidden">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center gap-2.5 px-4 py-3 border-b border-slate-200/75 dark:border-white/[0.08]">
        <div
          role="tablist"
          aria-label="Modos de editais"
          className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100/90 dark:bg-white/[0.06]"
        >
          {(
            [
              ['editais', 'Meus editais', editais.length, <BookMarked key="e" className="w-3.5 h-3.5" aria-hidden="true" />],
              ['pontos', 'Pesquisar pontos', totalPointsCount, <ListChecks key="p" className="w-3.5 h-3.5" aria-hidden="true" />],
              ['datas', 'Datas das provas', upcomingDatesCount, <CalendarDays key="d" className="w-3.5 h-3.5" aria-hidden="true" />],
            ] as const
          ).map(([id, label, count, icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={subView === id}
              onClick={() => setSubView(id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                subView === id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {icon}
              <span>{label}</span>
              <span className="font-mono text-[11px] opacity-70 tabular-nums">{count}</span>
            </button>
          ))}
        </div>

        <label className="relative flex-1 min-w-[200px] max-w-md">
          <span className="sr-only">Pesquisar concursos, pontos do edital, bancas ou datas</span>
          <Search
            className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              subView === 'pontos'
                ? 'Pesquisar ponto em todos os concursos (ex.: licitações, ECG)...'
                : subView === 'datas'
                  ? 'Pesquisar concurso, banca, local ou data (dd/mm/aaaa)...'
                  : 'Pesquisar concurso, órgão, banca, ponto ou data...'
            }
            className="w-full h-8 pl-8 pr-2.5 rounded-lg border ld-search-glass text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
        </label>

        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="ml-auto inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold ld-btn-primary whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          Novo edital
        </button>
      </div>

      {/* Inline Creation Form */}
      {creating && (
        <form
          onSubmit={handleCreateEdital}
          className="px-4 py-3.5 border-b border-slate-200/75 dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.03] ld-animate-slide-down space-y-3 overflow-y-auto max-h-[65vh]"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Cadastrar novo edital de concurso
            </h3>
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              Cancelar
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <label className="block sm:col-span-2">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Nome do concurso / edital *</span>
              <input
                required
                autoFocus
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                placeholder="Ex.: TRT 2ª Região — Analista Judiciário ou ENARE"
                className={`${fieldClass} w-full`}
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Órgão / Instituição</span>
              <input
                value={draft.institution}
                onChange={(e) => setDraft({ ...draft, institution: e.target.value })}
                placeholder="Ex.: TRT-2, Ebserh, USP, PF"
                className={`${fieldClass} w-full`}
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Banca</span>
              <input
                value={draft.board}
                onChange={(e) => setDraft({ ...draft, board: e.target.value })}
                placeholder="Ex.: FGV, Cebraspe, FCC, Vunesp"
                className={`${fieldClass} w-full`}
              />
            </label>

            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Cargo / Especialidade</span>
              <input
                value={draft.role}
                onChange={(e) => setDraft({ ...draft, role: e.target.value })}
                placeholder="Ex.: Clínica Médica, Auditor, Técnico"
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
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Vagas</span>
              <input
                value={draft.vacancies}
                onChange={(e) => setDraft({ ...draft, vacancies: e.target.value })}
                placeholder="Ex.: 50 ou 12 + CR"
                className={`${fieldClass} w-full`}
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Salário</span>
              <input
                value={draft.salary}
                onChange={(e) => setDraft({ ...draft, salary: e.target.value })}
                placeholder="Ex.: R$ 8.500,00"
                className={`${fieldClass} w-full`}
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Taxa de inscrição</span>
              <input
                value={draft.registrationFee}
                onChange={(e) => setDraft({ ...draft, registrationFee: e.target.value })}
                placeholder="Ex.: R$ 120,00"
                className={`${fieldClass} w-full`}
              />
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
            <div className="block">
              <div className="flex items-center justify-between gap-2 mb-1">
                <label htmlFor="ld-new-edital-boleto" className="text-xs text-slate-600 dark:text-slate-300">
                  Dia do boleto / pagamento
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      boletoStatus: draft.boletoStatus === 'pago' ? 'pendente' : 'pago',
                    })
                  }
                  aria-pressed={draft.boletoStatus === 'pago'}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold transition-colors ${
                    draft.boletoStatus === 'pago'
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {draft.boletoStatus === 'pago' ? 'Pago ✓' : 'Pendente'}
                </button>
              </div>
              <input
                id="ld-new-edital-boleto"
                type="date"
                value={draft.boletoDueDate}
                onChange={(e) => setDraft({ ...draft, boletoDueDate: e.target.value })}
                className={`${fieldClass} w-full tabular-nums`}
              />
            </div>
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
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Horário</span>
                <input
                  type="time"
                  value={draft.examTime}
                  onChange={(e) => setDraft({ ...draft, examTime: e.target.value })}
                  className={`${fieldClass} w-full tabular-nums`}
                />
              </label>
              <label className="block">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Local</span>
                <input
                  value={draft.location}
                  onChange={(e) => setDraft({ ...draft, location: e.target.value })}
                  placeholder="Cidade / Local"
                  className={`${fieldClass} w-full`}
                />
              </label>
            </div>
          </div>

          {/* Color picker row */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-600 dark:text-slate-300">Cor de identificação:</span>
            <div className="inline-flex items-center gap-1.5">
              {LABEL_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setDraft({ ...draft, color: c })}
                  aria-label={`Cor ${c}`}
                  aria-pressed={draft.color === c}
                  className={`w-5 h-5 rounded-full ${coverClass(c)} transition-transform ${
                    draft.color === c ? 'ring-2 ring-offset-2 ring-blue-600 dark:ring-offset-slate-900 scale-110' : 'opacity-80 hover:opacity-100'
                  }`}
                />
              ))}
            </div>
          </div>

          {/* Optional initial bulk syllabus paste */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="ld-new-edital-points" className="text-xs text-slate-600 dark:text-slate-300">
                Pontos do edital (opcional — cole agora ou adicione depois)
              </label>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.splitSemicolon}
                  onChange={(e) => setDraft({ ...draft, splitSemicolon: e.target.checked })}
                  className="accent-blue-600"
                />
                Separar itens por ponto e vírgula (;)
              </label>
            </div>
            <textarea
              id="ld-new-edital-points"
              rows={3}
              value={draft.initialPoints}
              onChange={(e) => setDraft({ ...draft, initialPoints: e.target.value })}
              placeholder={
                'Use cabeçalhos com dois-pontos para separar disciplinas:\nPORTUGUÊS:\n1. Interpretação de texto\n2. Concordância verbal e nominal\nDIREITO CONSTITUCIONAL:\n1. Princípios fundamentais'
              }
              className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 p-2.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
            />
          </div>

          {draft.examDate && examShiftConflict({ date: draft.examDate }, schedules) && (
            <p className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              Atenção: a data da prova coincide com{' '}
              {examShiftConflict({ date: draft.examDate }, schedules)?.kind === 'mesmo_dia'
                ? `um plantão (${examShiftConflict({ date: draft.examDate }, schedules)?.shiftName}).`
                : `um pós-plantão (${examShiftConflict({ date: draft.examDate }, schedules)?.shiftName}).`}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <button type="submit" className="h-9 px-4 rounded-lg text-xs font-semibold ld-btn-primary">
              Salvar edital
            </button>
          </div>
        </form>
      )}

      {/* Main Content Area */}
      {editais.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
          <BookMarked className="w-10 h-10 text-slate-400 dark:text-slate-500 mb-3" aria-hidden="true" />
          <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            Central de Editais e Concursos
          </h3>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 max-w-md">
            Cadastre editais completos com órgão, banca, datas de provas e conteúdo programático por disciplina. Pesquise rapidamente qualquer ponto entre todos os seus concursos e acompanhe as datas no calendário.
          </p>
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="mt-5 inline-flex items-center gap-2 h-9 px-4 rounded-lg text-xs font-semibold ld-btn-primary"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Cadastrar primeiro edital
          </button>
        </div>
      ) : subView === 'pontos' ? (
        /* ==================== SUBVIEW 2: CROSS-CONCURSO POINT SEARCH ==================== */
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b border-slate-200/70 dark:border-white/[0.07] bg-slate-50/60 dark:bg-white/[0.02]">
            <select
              value={pointsEditalFilter}
              onChange={(e) => setPointsEditalFilter(e.target.value)}
              aria-label="Filtrar por concurso"
              className={`${fieldClass} h-8 text-xs`}
            >
              <option value="all">Todos os concursos ({editais.length})</option>
              {editais.map((ed) => (
                <option key={ed.id} value={ed.id}>
                  {ed.title}
                </option>
              ))}
            </select>

            <select
              value={pointsSubjectFilter}
              onChange={(e) => setPointsSubjectFilter(e.target.value)}
              aria-label="Filtrar por disciplina"
              className={`${fieldClass} h-8 text-xs`}
            >
              <option value="">Todas as disciplinas</option>
              {allSubjectsList.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            <div
              role="group"
              aria-label="Filtrar por domínio"
              className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100/90 dark:bg-white/[0.06]"
            >
              {(['all', ...MASTERY_ORDER] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPointsMasteryFilter(m)}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                    pointsMasteryFilter === m
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {m === 'all' ? 'Todos' : MASTERY_LABEL[m]}
                </button>
              ))}
            </div>

            <span className="ml-auto text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {crossPointMatches.length} {crossPointMatches.length === 1 ? 'ponto encontrado' : 'pontos encontrados'}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-200/65 dark:divide-white/[0.06]">
            {crossPointMatches.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  Nenhum ponto encontrado com esses critérios.
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Tente outro termo de pesquisa ou limpe os filtros de disciplina e domínio.
                </p>
              </div>
            ) : (
              crossPointMatches.map(({ edital, point, nextExamDate }) => {
                const editKey = `${edital.id}:${point.id}`;
                const isEditing = editingPointKey === editKey;
                const linkedSub = findLinkedSubjectForPoint(point);

                return isEditing ? (
                  <form
                    key={editKey}
                    onSubmit={(e) => handleSaveEditPoint(edital.id, point.id, e)}
                    className="px-4 py-3 bg-white/70 dark:bg-white/[0.04] space-y-2"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <input
                        value={pointEditDraft.subject}
                        onChange={(e) => setPointEditDraft({ ...pointEditDraft, subject: e.target.value })}
                        placeholder="Disciplina"
                        aria-label="Disciplina"
                        className={`${fieldClass} sm:col-span-3 text-xs`}
                      />
                      <input
                        value={pointEditDraft.code}
                        onChange={(e) => setPointEditDraft({ ...pointEditDraft, code: e.target.value })}
                        placeholder="Item"
                        aria-label="Item ou código"
                        className={`${fieldClass} sm:col-span-2 text-xs font-mono`}
                      />
                      <input
                        required
                        autoFocus
                        value={pointEditDraft.title}
                        onChange={(e) => setPointEditDraft({ ...pointEditDraft, title: e.target.value })}
                        placeholder="Título do ponto..."
                        aria-label="Título do ponto"
                        className={`${fieldClass} sm:col-span-7 text-xs`}
                      />
                      <input
                        value={pointEditDraft.notes}
                        onChange={(e) => setPointEditDraft({ ...pointEditDraft, notes: e.target.value })}
                        placeholder="Observações (opcional)..."
                        aria-label="Observações do ponto"
                        className={`${fieldClass} sm:col-span-8 text-xs`}
                      />
                      <div className="sm:col-span-4 flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingPointKey(null)}
                          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                          Cancelar
                        </button>
                        <button
                          type="submit"
                          className="inline-flex items-center gap-1 h-8 px-3 rounded-md text-xs font-semibold ld-btn-primary"
                        >
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          Salvar
                        </button>
                      </div>
                    </div>
                  </form>
                ) : (
                  <div
                    key={editKey}
                    className="px-4 py-3 flex flex-wrap items-center gap-3 hover:bg-white/50 dark:hover:bg-white/[0.02] transition-colors"
                  >
                    <div className="min-w-0 flex-1 basis-[260px]">
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        <span className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-200">
                          <span className={`w-2 h-2 rounded-xs shrink-0 ${coverClass(edital.color)}`} aria-hidden="true" />
                          {edital.title}
                        </span>
                        {edital.board && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{edital.board}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-slate-600 dark:text-slate-300">{point.subject}</span>
                        {nextExamDate && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-blue-700 dark:text-blue-300">
                              {formatShortDate(nextExamDate.date)} ({countdownLabel(nextExamDate.date, today)})
                            </span>
                          </>
                        )}
                      </div>
                      <p className="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100">
                        {point.code && (
                          <span className="font-mono text-xs text-slate-500 dark:text-slate-400 mr-1.5">
                            {point.code}
                          </span>
                        )}
                        {point.title}
                      </p>
                      {point.notes && (
                        <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{point.notes}</p>
                      )}
                    </div>

                    {/* Inline mastery control */}
                    <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100/80 dark:bg-white/[0.05]">
                      {MASTERY_ORDER.map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() =>
                            patchEdital(edital.id, (ed) => ({
                              ...ed,
                              points: ed.points.map((x) => (x.id === point.id ? { ...x, mastery: m } : x)),
                            }))
                          }
                          className={`px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                            point.mastery === m
                              ? `${MASTERY_BTN[m]} font-semibold`
                              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                          }`}
                        >
                          {MASTERY_LABEL[m]}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleTogglePointAsSubject(edital, point)}
                      title={linkedSub ? 'Remover vínculo com Matérias do Cronograma' : 'Marcar este ponto como Matéria de estudo'}
                      className={`inline-flex items-center gap-1 h-7 px-2 rounded-md border text-[11px] font-medium transition-colors whitespace-nowrap ${
                        linkedSub
                          ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                          : 'border-slate-200/80 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-300 hover:bg-blue-500/10'
                      }`}
                    >
                      <BookOpenCheck className="w-3 h-3" aria-hidden="true" />
                      {linkedSub ? 'Matéria ✓' : 'Matéria'}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSchedulePointReviews(edital, point)}
                      title="Agendar revisões espaçadas (+1, +7, +15 e +30 dias)"
                      className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-slate-200/80 dark:border-white/10 text-[11px] text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-300 hover:bg-blue-500/10 transition-colors whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3" aria-hidden="true" />
                      Revisões
                    </button>

                    <button
                      type="button"
                      onClick={() => handleStartEditPoint(edital.id, point)}
                      aria-label={`Editar ponto ${point.title}`}
                      title="Editar conteúdo do ponto"
                      className="p-1.5 rounded-md text-slate-400 hover:text-blue-700 dark:hover:text-blue-300 hover:bg-blue-500/10 transition-colors"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(edital.id);
                        setSubView('editais');
                      }}
                      className="h-7 px-2.5 rounded-md text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-500/10 transition-colors whitespace-nowrap"
                    >
                      Abrir edital
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : subView === 'datas' ? (
        /* ==================== SUBVIEW 3: CHRONOLOGICAL EXAM DATES TIMELINE ==================== */
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b border-slate-200/70 dark:border-white/[0.07] bg-slate-50/60 dark:bg-white/[0.02]">
            <div
              role="group"
              aria-label="Período das datas"
              className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100/90 dark:bg-white/[0.06]"
            >
              {(
                [
                  ['upcoming', 'Próximas'],
                  ['all', 'Todas'],
                  ['past', 'Passadas'],
                ] as const
              ).map(([sc, label]) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => setDateScope(sc)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    dateScope === sc
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div
              role="group"
              aria-label="Tipo de data"
              className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100/90 dark:bg-white/[0.06]"
            >
              {(['all', ...EDITAL_DATE_KIND_ORDER] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setDateKindFilter(k)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    dateKindFilter === k
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {k === 'all' ? 'Todos os tipos' : EDITAL_DATE_KIND_LABEL[k]}
                </button>
              ))}
            </div>

            <span className="ml-auto text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {crossDateEntries.length} {crossDateEntries.length === 1 ? 'data encontrada' : 'datas encontradas'}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-200/65 dark:divide-white/[0.06]">
            {crossDateEntries.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  Nenhuma data encontrada para este filtro.
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Adicione datas de provas e etapas dentro de cada edital para acompanhá-las aqui e no calendário.
                </p>
              </div>
            ) : (
              crossDateEntries.map(({ edital, dateItem, daysLeft }) => {
                const conflict = dateItem.kind === 'prova' ? examShiftConflict({ date: dateItem.date }, schedules) : null;
                const urgent = daysLeft >= 0 && daysLeft <= 7 && dateItem.kind === 'prova';
                return (
                  <div
                    key={`${edital.id}:${dateItem.id}`}
                    className="px-4 py-3.5 flex flex-wrap items-center gap-4 hover:bg-white/50 dark:hover:bg-white/[0.02] transition-colors"
                  >
                    <div className="w-28 shrink-0">
                      <p className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
                        {formatShortDate(dateItem.date)}
                      </p>
                      <p
                        className={`font-mono text-xs font-semibold tabular-nums ${
                          daysLeft < 0
                            ? 'text-slate-400 dark:text-slate-500'
                            : urgent
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-blue-700 dark:text-blue-300'
                        }`}
                      >
                        {countdownLabel(dateItem.date, today)}
                      </p>
                    </div>

                    <div className="min-w-0 flex-1 basis-[240px]">
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
                        <span className={`font-semibold ${DATE_KIND_COLOR[dateItem.kind]}`}>
                          {EDITAL_DATE_KIND_LABEL[dateItem.kind]}
                        </span>
                        <span aria-hidden="true" className="text-slate-400">
                          ·
                        </span>
                        <span className="font-semibold text-slate-900 dark:text-slate-100">{dateItem.label}</span>
                        {dateItem.kind === 'pagamento' && (
                          <button
                            type="button"
                            onClick={() => handleToggleBoletoStatus(edital)}
                            aria-pressed={edital.boletoStatus === 'pago'}
                            title="Alternar pagamento do boleto entre Pendente e Pago"
                            className={`ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold transition-colors ${
                              edital.boletoStatus === 'pago'
                                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:bg-rose-500/15'
                            }`}
                          >
                            {edital.boletoStatus === 'pago' ? 'Pago ✓' : 'Pendente'}
                          </button>
                        )}
                      </div>
                      <p className="mt-0.5 text-sm font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5 truncate">
                        <span className={`w-2 h-2 rounded-xs shrink-0 ${coverClass(edital.color)}`} aria-hidden="true" />
                        <span className="truncate">{edital.title}</span>
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        <span>{formatLongDate(dateItem.date)}</span>
                        {dateItem.time && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{dateItem.time}</span>
                          </>
                        )}
                        {edital.board && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Banca {edital.board}</span>
                          </>
                        )}
                        {dateItem.kind === 'pagamento' && edital.registrationFee && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Taxa {edital.registrationFee}</span>
                          </>
                        )}
                        {dateItem.location && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{dateItem.location}</span>
                          </>
                        )}
                      </div>
                      {conflict && daysLeft >= 0 && (
                        <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                          <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                          {conflict.kind === 'mesmo_dia'
                            ? `Conflito direto com plantão (${conflict.shiftName})`
                            : `Dia de pós-plantão (${conflict.shiftName})`}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(edital.id);
                        setSubView('editais');
                      }}
                      className="h-8 px-3 rounded-lg text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-500/10 transition-colors whitespace-nowrap shrink-0"
                    >
                      Ver edital
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : (
        /* ==================== SUBVIEW 1: MEUS EDITAIS (MASTER-DETAIL) ==================== */
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/75 dark:divide-white/[0.08] overflow-hidden">
          {/* Left Column: Editais List */}
          <div className="lg:col-span-5 xl:col-span-4 flex flex-col min-h-0 overflow-hidden">
            <div className="px-3 py-2 border-b border-slate-200/65 dark:border-white/[0.06] flex items-center gap-1 overflow-x-auto">
              {(['all', ...EDITAL_STATUS_ORDER] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                    statusFilter === st
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  {st === 'all' ? 'Todos' : EDITAL_STATUS_LABEL[st]}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-200/60 dark:divide-white/[0.06]">
              {filteredEditais.length === 0 ? (
                <div className="p-6 text-center space-y-2">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Nenhum edital encontrado com este filtro.
                  </p>
                  {query.trim() && (
                    <button
                      type="button"
                      onClick={() => setSubView('pontos')}
                      className="text-xs font-medium text-blue-700 dark:text-blue-300 hover:underline"
                    >
                      Pesquisar “{query.trim()}” nos pontos →
                    </button>
                  )}
                </div>
              ) : (
                filteredEditais.map((ed) => {
                  const prog = editalProgress(ed);
                  const nextDate = editalNextExamDate(ed, today);
                  const concluded = isEditalConcluded(ed.status);
                  const conflict =
                    nextDate && nextDate.kind === 'prova' && !concluded
                      ? examShiftConflict({ date: nextDate.date }, schedules)
                      : null;
                  const diff = nextDate ? daysUntil(nextDate.date, today) : null;
                  const urgent = diff !== null && diff >= 0 && diff <= 7 && !concluded;
                  const isSelected = activeEdital?.id === ed.id;

                  return (
                    <button
                      key={ed.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(ed.id);
                        setLocalPointQuery('');
                        setLocalSubjectFilter('');
                        setLocalMasteryFilter('all');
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
                          {(ed.vacancies || ed.salary || ed.registrationFee || ed.boletoDueDate || ed.boletoStatus === 'pago') && (
                            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              {ed.vacancies && <span>Vagas: {ed.vacancies}</span>}
                              {ed.salary && <span>Salário: {ed.salary}</span>}
                              {ed.registrationFee && <span>Taxa: {ed.registrationFee}</span>}
                              {(ed.boletoDueDate || ed.boletoStatus === 'pago') && (
                                <span
                                  className={`font-semibold ${
                                    ed.boletoStatus === 'pago'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-rose-700 dark:text-rose-300'
                                  }`}
                                >
                                  Boleto {ed.boletoStatus === 'pago' ? 'Pago ✓' : 'Pendente'}
                                </span>
                              )}
                            </p>
                          )}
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
                                {formatShortDate(nextDate.date).slice(0, 5)}
                              </p>
                            </>
                          ) : (
                            <span className={`text-[11px] font-medium ${STATUS_TEXT[ed.status]}`}>
                              {EDITAL_STATUS_LABEL[ed.status]}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Progress line */}
                      <div className="mt-2.5 flex items-center gap-2">
                        <div className="flex-1 h-1.5 rounded-full bg-slate-200/80 dark:bg-white/10 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${prog.pct}%`,
                              backgroundColor: hexOf(ed.color),
                            }}
                          />
                        </div>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                          {prog.total > 0 ? `${prog.pct}% · ${prog.mastered}/${prog.total} pts` : 'Sem pontos'}
                        </span>
                      </div>

                      {conflict && (
                        <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                          <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                          {conflict.kind === 'mesmo_dia'
                            ? `Conflito com ${conflict.shiftName}`
                            : `Pós-plantão (${conflict.shiftName})`}
                        </p>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Column: Active Edital Workspace */}
          <div className="lg:col-span-7 xl:col-span-8 overflow-y-auto p-5 space-y-6">
            {activeEdital && activeProgress ? (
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
                      aria-label="Nome do concurso ou edital"
                      className="w-full font-display text-xl font-semibold text-slate-900 dark:text-slate-50 bg-transparent border border-transparent hover:border-slate-300/70 dark:hover:border-white/15 focus:border-blue-500/60 focus:bg-white/60 dark:focus:bg-white/[0.04] rounded-md px-1.5 -mx-1.5 py-0.5 focus:outline-none transition-colors"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleConcluded(activeEdital)}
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
                      onClick={() => handleSyncToExams(activeEdital)}
                      title="Abrir este concurso na aba Provas"
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200/80 dark:border-white/10 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap"
                    >
                      <GraduationCap className="w-3.5 h-3.5" aria-hidden="true" />
                      Ver em Provas
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteEdital(activeEdital)}
                      className="p-2 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 transition-colors"
                      title="Excluir edital"
                      aria-label={`Excluir edital ${activeEdital.title}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Editable Metadata Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <label className="block col-span-2">
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      Nome do concurso / edital *
                    </span>
                    <input
                      required
                      value={activeEdital.title}
                      onChange={(e) =>
                        patchEdital(activeEdital.id, (ed) => ({
                          ...ed,
                          title: e.target.value.slice(0, 200),
                        }))
                      }
                      onBlur={() => {
                        if (!activeEdital.title.trim()) {
                          patchEdital(activeEdital.id, (ed) => ({ ...ed, title: 'Edital sem título' }));
                        }
                      }}
                      placeholder="Ex.: TRT 2ª Região — Analista Judiciário"
                      className={`${fieldClass} w-full text-xs font-medium`}
                    />
                  </label>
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
                  <label className="block">
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Vagas</span>
                    <input
                      value={activeEdital.vacancies ?? ''}
                      onChange={(e) =>
                        patchEdital(activeEdital.id, (ed) => ({
                          ...ed,
                          vacancies: e.target.value.slice(0, 60) || undefined,
                        }))
                      }
                      placeholder="Ex.: 50 ou 12 + CR"
                      className={`${fieldClass} w-full text-xs tabular-nums`}
                    />
                  </label>
                  <label className="block">
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Salário</span>
                    <input
                      value={activeEdital.salary ?? ''}
                      onChange={(e) =>
                        patchEdital(activeEdital.id, (ed) => ({
                          ...ed,
                          salary: e.target.value.slice(0, 60) || undefined,
                        }))
                      }
                      placeholder="Ex.: R$ 8.500,00"
                      className={`${fieldClass} w-full text-xs tabular-nums`}
                    />
                  </label>
                  <label className="block col-span-1 sm:col-span-2">
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Taxa de inscrição</span>
                    <input
                      value={activeEdital.registrationFee ?? ''}
                      onChange={(e) =>
                        patchEdital(activeEdital.id, (ed) => ({
                          ...ed,
                          registrationFee: e.target.value.slice(0, 60) || undefined,
                        }))
                      }
                      placeholder="Ex.: R$ 120,00"
                      className={`${fieldClass} w-full text-xs tabular-nums`}
                    />
                  </label>
                  <div className="block col-span-1 sm:col-span-2">
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Boleto da inscrição</span>
                    <button
                      type="button"
                      onClick={() => handleToggleBoletoStatus(activeEdital)}
                      aria-pressed={activeEdital.boletoStatus === 'pago'}
                      className={`w-full h-9 px-3 rounded-lg border text-xs font-semibold flex items-center justify-between transition-colors ${
                        activeEdital.boletoStatus === 'pago'
                          ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                          : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:bg-rose-500/15'
                      }`}
                    >
                      <span>{BOLETO_STATUS_LABEL[activeEdital.boletoStatus ?? 'pendente']}</span>
                      <span className="text-[11px] font-medium opacity-80">
                        {activeEdital.boletoStatus === 'pago' ? '✓ Marcar pendente' : 'Marcar pago'}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Section 1: Datas do Concurso & Calendário Automático */}
                <section aria-labelledby="ld-edital-dates" className="space-y-3 pt-2 border-t border-slate-200/70 dark:border-white/[0.08]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 id="ld-edital-dates" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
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

                  {/* Dedicated 5-date milestone inputs */}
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
                          htmlFor="ld-active-edital-boleto"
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
                        id="ld-active-edital-boleto"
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

                  {activeDates.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 py-1">
                      Preencha as datas acima ou clique em “Adicionar etapa extra” para acompanhar o cronograma aqui e no calendário.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200/65 dark:divide-white/[0.06] border-y border-slate-200/65 dark:border-white/[0.06]">
                      {activeDates.map(({ item, synthetic }) => {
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
                              {conflict && diff >= 0 && (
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

                {/* Section 2: Pontos do Edital (Conteúdo Programático) */}
                <section aria-labelledby="ld-edital-points" className="space-y-3 pt-2 border-t border-slate-200/70 dark:border-white/[0.08]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 id="ld-edital-points" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Pontos do edital (Conteúdo programático)
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {activeProgress.total === 0
                          ? 'Cole todo o edital de uma única vez abaixo ou adicione os pontos manualmente.'
                          : `${activeProgress.pct}% concluído · ${activeProgress.mastered} de ${activeProgress.total} dominados · ${activeProgress.bySubject.length} ${activeProgress.bySubject.length === 1 ? 'disciplina' : 'disciplinas'}`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setBulkOpen((v) => !v)}
                      className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap ${
                        bulkOpen
                          ? 'border-slate-300 dark:border-white/15 bg-slate-100 dark:bg-white/[0.08] text-slate-700 dark:text-slate-200'
                          : 'border-blue-500/35 bg-blue-500/10 text-blue-700 dark:text-blue-300 hover:bg-blue-500/15'
                      }`}
                    >
                      <FilePlus2 className="w-3.5 h-3.5" aria-hidden="true" />
                      {bulkOpen ? 'Fechar importação completa' : 'Colar todo o edital de uma vez'}
                    </button>
                  </div>

                  {activeProgress.total > 0 && (
                    <div className="h-2 w-full rounded-full bg-slate-200/80 dark:bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${activeProgress.pct}%`,
                          backgroundColor: hexOf(activeEdital.color),
                        }}
                      />
                    </div>
                  )}

                  {/* Full Edital Bulk Importer */}
                  {bulkOpen && (
                    <div className="space-y-2.5 p-3.5 rounded-xl border border-slate-200/75 dark:border-white/[0.08] bg-white/55 dark:bg-white/[0.03]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label htmlFor="ld-active-edital-bulk-points" className="text-xs font-medium text-slate-700 dark:text-slate-200">
                          Pontos do edital (cole todo o conteúdo de uma única vez ou adicione ponto a ponto abaixo)
                        </label>
                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={bulkSplitSemicolon}
                            onChange={(e) => setBulkSplitSemicolon(e.target.checked)}
                            className="accent-blue-600"
                          />
                          Separar itens por ponto e vírgula (;)
                        </label>
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="flex-1 min-w-[200px]">
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            Disciplina padrão (caso não haja cabeçalhos com dois-pontos no texto)
                          </span>
                          <input
                            value={bulkDefaultSubject}
                            onChange={(e) => setBulkDefaultSubject(e.target.value)}
                            list="ld-edital-subjects-list"
                            placeholder="Ex.: Direito Administrativo, Português, Clínica Médica..."
                            className={`${fieldClass} w-full text-xs`}
                          />
                        </label>
                        {activeEdital.points.length > 0 && (
                          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 pt-4 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={bulkReplaceExisting}
                              onChange={(e) => setBulkReplaceExisting(e.target.checked)}
                              className="accent-blue-600"
                            />
                            Substituir os {activeEdital.points.length} pontos atuais
                          </label>
                        )}
                      </div>
                      <textarea
                        id="ld-active-edital-bulk-points"
                        rows={5}
                        value={bulkText}
                        onChange={(e) => setBulkText(e.target.value)}
                        placeholder={
                          'Use cabeçalhos com dois-pontos para separar disciplinas:\nPORTUGUÊS:\n1. Interpretação de texto\n2. Concordância verbal e nominal\nDIREITO CONSTITUCIONAL:\n1. Princípios fundamentais'
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 p-2.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {bulkPreview.length > 0
                            ? `${bulkPreview.length} ponto(s) detectado(s) em ${new Set(bulkPreview.map((x) => x.subject)).size} disciplina(s)`
                            : 'Cole o texto completo do edital acima para visualizar a contagem.'}
                        </span>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setBulkOpen(false)}
                            className="h-8 px-3 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                          >
                            Fechar
                          </button>
                          <button
                            type="button"
                            disabled={bulkPreview.length === 0}
                            onClick={() => handleBulkImportPoints(activeEdital.id)}
                            className="h-8 px-3 rounded-lg text-xs font-semibold ld-btn-primary disabled:opacity-50"
                          >
                            {bulkReplaceExisting ? 'Substituir edital' : 'Adicionar tudo ao edital'}{' '}
                            {bulkPreview.length > 0 ? `(${bulkPreview.length})` : ''}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Quick single point add */}
                  <datalist id="ld-edital-subjects-list">
                    {activeSubjects.map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                  <form onSubmit={(e) => handleAddSinglePoint(activeEdital.id, e)} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <input
                      value={pointSubject}
                      onChange={(e) => setPointSubject(e.target.value)}
                      list="ld-edital-subjects-list"
                      placeholder="Disciplina (ex.: Português)"
                      aria-label="Disciplina do ponto"
                      className={`${fieldClass} sm:col-span-3 text-xs`}
                    />
                    <input
                      value={pointCode}
                      onChange={(e) => setPointCode(e.target.value)}
                      placeholder="Item (1.2)"
                      aria-label="Código ou número do item"
                      className={`${fieldClass} sm:col-span-2 text-xs font-mono`}
                    />
                    <input
                      value={pointTitle}
                      onChange={(e) => setPointTitle(e.target.value)}
                      placeholder="Descrição do ponto do edital..."
                      aria-label="Descrição do ponto"
                      className={`${fieldClass} sm:col-span-5 text-xs`}
                    />
                    <button
                      type="submit"
                      disabled={!pointTitle.trim()}
                      className="sm:col-span-2 h-9 px-3 rounded-lg text-xs font-semibold ld-btn-primary disabled:opacity-50 whitespace-nowrap"
                    >
                      Adicionar
                    </button>
                  </form>
                  {pointTitle.trim() && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300">
                      Clique em <strong>Adicionar</strong> ou pressione Enter para gravar este ponto no edital.
                    </p>
                  )}

                  {/* Local filter bar for points inside this edital */}
                  {activeEdital.points.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <label className="relative flex-1 min-w-[180px] max-w-xs">
                        <span className="sr-only">Pesquisar ponto neste edital</span>
                        <Search
                          className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          type="search"
                          value={localPointQuery}
                          onChange={(e) => setLocalPointQuery(e.target.value)}
                          placeholder="Filtrar pontos deste edital..."
                          className="w-full h-8 pl-8 pr-2.5 rounded-lg border ld-search-glass text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
                        />
                      </label>

                      {activeSubjects.length > 1 && (
                        <select
                          value={localSubjectFilter}
                          onChange={(e) => setLocalSubjectFilter(e.target.value)}
                          aria-label="Filtrar disciplina"
                          className={`${fieldClass} h-8 text-xs`}
                        >
                          <option value="">Todas disciplinas ({activeSubjects.length})</option>
                          {activeProgress.bySubject.map((s) => (
                            <option key={s.subject} value={s.subject}>
                              {s.subject} ({s.mastered}/{s.total})
                            </option>
                          ))}
                        </select>
                      )}

                      <div
                        role="group"
                        aria-label="Filtrar domínio neste edital"
                        className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100/90 dark:bg-white/[0.06]"
                      >
                        {(['all', ...MASTERY_ORDER] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setLocalMasteryFilter(m)}
                            className={`px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                              localMasteryFilter === m
                                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                            }`}
                          >
                            {m === 'all' ? 'Todos' : MASTERY_LABEL[m]}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Grouped Points List */}
                  {activeEdital.points.length > 0 && (
                    activeFilteredPointsBySubject.length === 0 ? (
                      <p className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                        Nenhum ponto corresponde ao filtro atual.
                      </p>
                    ) : (
                      <div className="space-y-4">
                        {activeFilteredPointsBySubject.map((group) => {
                          const subProg = activeProgress.bySubject.find(
                            (s) => s.subject.toLowerCase() === group.subject.toLowerCase()
                          );
                          const disciplineSubject = findSubjectForDiscipline(group.subject);
                          const isRenamingDisc = editingDisciplineKey === group.subject.toLowerCase();

                          return (
                            <div key={group.subject} className="space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-slate-200/75 dark:border-white/[0.08]">
                                {isRenamingDisc ? (
                                  <form
                                    onSubmit={(e) => handleSaveDisciplineRename(activeEdital.id, group.subject, e)}
                                    className="flex items-center gap-1.5 flex-1 min-w-[200px]"
                                  >
                                    <input
                                      required
                                      autoFocus
                                      value={disciplineDraft}
                                      onChange={(e) => setDisciplineDraft(e.target.value)}
                                      aria-label="Novo nome da disciplina"
                                      className={`${fieldClass} h-7 text-xs flex-1 max-w-xs`}
                                    />
                                    <button
                                      type="submit"
                                      className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-semibold ld-btn-primary"
                                    >
                                      <Check className="w-3 h-3" aria-hidden="true" />
                                      Salvar
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingDisciplineKey(null)}
                                      className="h-7 px-2 rounded-md text-[11px] text-slate-500 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                                    >
                                      Cancelar
                                    </button>
                                  </form>
                                ) : (
                                  <div className="flex items-center gap-1.5">
                                    <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                                      <FileText className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                                      {group.subject}
                                    </h4>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingDisciplineKey(group.subject.toLowerCase());
                                        setDisciplineDraft(group.subject);
                                      }}
                                      aria-label={`Editar nome da disciplina ${group.subject}`}
                                      title="Renomear disciplina"
                                      className="p-1 rounded text-slate-400 hover:text-blue-700 dark:hover:text-blue-300 hover:bg-blue-500/10 transition-colors"
                                    >
                                      <Pencil className="w-3 h-3" />
                                    </button>
                                  </div>
                                )}

                                <div className="flex items-center gap-2 shrink-0">
                                  {subProg && (
                                    <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                      {subProg.pct}% · {subProg.mastered}/{subProg.total} dominados
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleToggleDisciplineAsSubject(activeEdital, group.subject)}
                                    title={
                                      disciplineSubject
                                        ? 'Desmarcar disciplina como matéria no Cronograma'
                                        : 'Marcar esta disciplina como matéria na aba Cronograma'
                                    }
                                    className={`inline-flex items-center gap-1 h-6 px-2 rounded-md border text-[11px] font-medium transition-colors whitespace-nowrap ${
                                      disciplineSubject
                                        ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                        : 'border-slate-200/80 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-300 hover:bg-blue-500/10'
                                    }`}
                                  >
                                    <BookOpenCheck className="w-3 h-3" aria-hidden="true" />
                                    {disciplineSubject ? 'Matéria ✓' : 'Marcar como matéria'}
                                  </button>
                                </div>
                              </div>

                              <div className="divide-y divide-slate-200/55 dark:divide-white/[0.05]">
                                {group.points.map((point) => {
                                  const editKey = `${activeEdital.id}:${point.id}`;
                                  const isEditing = editingPointKey === editKey;
                                  const linkedSub = findLinkedSubjectForPoint(point);

                                  return isEditing ? (
                                    <form
                                      key={point.id}
                                      onSubmit={(e) => handleSaveEditPoint(activeEdital.id, point.id, e)}
                                      className="py-2.5 px-2 my-1 rounded-lg bg-white/60 dark:bg-white/[0.04] border border-slate-200/75 dark:border-white/[0.08] space-y-2"
                                    >
                                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                                        <input
                                          value={pointEditDraft.subject}
                                          onChange={(e) =>
                                            setPointEditDraft({ ...pointEditDraft, subject: e.target.value })
                                          }
                                          list="ld-edital-subjects-list"
                                          placeholder="Disciplina"
                                          aria-label="Disciplina do ponto"
                                          className={`${fieldClass} sm:col-span-3 text-xs`}
                                        />
                                        <input
                                          value={pointEditDraft.code}
                                          onChange={(e) =>
                                            setPointEditDraft({ ...pointEditDraft, code: e.target.value })
                                          }
                                          placeholder="Item"
                                          aria-label="Código do item"
                                          className={`${fieldClass} sm:col-span-2 text-xs font-mono`}
                                        />
                                        <input
                                          required
                                          autoFocus
                                          value={pointEditDraft.title}
                                          onChange={(e) =>
                                            setPointEditDraft({ ...pointEditDraft, title: e.target.value })
                                          }
                                          placeholder="Descrição do ponto..."
                                          aria-label="Descrição do ponto"
                                          className={`${fieldClass} sm:col-span-7 text-xs`}
                                        />
                                        <input
                                          value={pointEditDraft.notes}
                                          onChange={(e) =>
                                            setPointEditDraft({ ...pointEditDraft, notes: e.target.value })
                                          }
                                          placeholder="Observações / referências (opcional)..."
                                          aria-label="Observações do ponto"
                                          className={`${fieldClass} sm:col-span-8 text-xs`}
                                        />
                                        <div className="sm:col-span-4 flex items-center justify-end gap-1.5">
                                          <button
                                            type="button"
                                            onClick={() => setEditingPointKey(null)}
                                            className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                                          >
                                            <X className="w-3.5 h-3.5" aria-hidden="true" />
                                            Cancelar
                                          </button>
                                          <button
                                            type="submit"
                                            className="inline-flex items-center gap-1 h-8 px-3 rounded-md text-xs font-semibold ld-btn-primary"
                                          >
                                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                            Salvar
                                          </button>
                                        </div>
                                      </div>
                                    </form>
                                  ) : (
                                    <div key={point.id} className="py-2 flex flex-wrap items-center gap-2 text-xs">
                                      <div className="flex-1 min-w-[180px] text-slate-900 dark:text-slate-100">
                                        {point.code && (
                                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 mr-1.5">
                                            {point.code}
                                          </span>
                                        )}
                                        <span className={point.mastery === 'dominado' ? 'font-medium' : ''}>
                                          {point.title}
                                        </span>
                                        {point.notes && (
                                          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                            {point.notes}
                                          </p>
                                        )}
                                      </div>

                                      {/* Mastery segmented control */}
                                      <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100/80 dark:bg-white/[0.05]">
                                        {MASTERY_ORDER.map((m) => (
                                          <button
                                            key={m}
                                            type="button"
                                            onClick={() =>
                                              patchEdital(activeEdital.id, (ed) => ({
                                                ...ed,
                                                points: ed.points.map((x) =>
                                                  x.id === point.id ? { ...x, mastery: m } : x
                                                ),
                                              }))
                                            }
                                            className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                                              point.mastery === m
                                                ? `${MASTERY_BTN[m]} font-semibold`
                                                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                                            }`}
                                          >
                                            {MASTERY_LABEL[m]}
                                          </button>
                                        ))}
                                      </div>

                                      <button
                                        type="button"
                                        onClick={() => handleTogglePointAsSubject(activeEdital, point)}
                                        title={
                                          linkedSub
                                            ? 'Remover vínculo com Matérias do Cronograma'
                                            : 'Marcar este conteúdo como Matéria no Cronograma'
                                        }
                                        className={`inline-flex items-center gap-1 h-7 px-2 rounded-md border text-[11px] font-medium transition-colors whitespace-nowrap ${
                                          linkedSub
                                            ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                            : 'border-slate-200/80 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-300 hover:bg-blue-500/10'
                                        }`}
                                      >
                                        <BookOpenCheck className="w-3 h-3" aria-hidden="true" />
                                        {linkedSub ? 'Matéria ✓' : 'Matéria'}
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() => handleSchedulePointReviews(activeEdital, point)}
                                        title="Agendar revisões espaçadas (+1, +7, +15 e +30 dias)"
                                        className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-slate-200/80 dark:border-white/10 text-[11px] text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-300 hover:bg-blue-500/10 transition-colors whitespace-nowrap"
                                      >
                                        <RotateCcw className="w-3 h-3" aria-hidden="true" />
                                        Revisões
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() => handleStartEditPoint(activeEdital.id, point)}
                                        aria-label={`Editar ponto ${point.title}`}
                                        title="Editar ponto"
                                        className="p-1.5 rounded-md text-slate-400 hover:text-blue-700 dark:hover:text-blue-300 hover:bg-blue-500/10 transition-colors"
                                      >
                                        <Pencil className="w-3.5 h-3.5" />
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() =>
                                          patchEdital(activeEdital.id, (ed) => ({
                                            ...ed,
                                            points: ed.points.filter((x) => x.id !== point.id),
                                          }))
                                        }
                                        aria-label={`Remover ponto ${point.title}`}
                                        className="p-1.5 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 transition-colors"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )
                  )}
                </section>

                {/* Notes */}
                <section aria-labelledby="ld-edital-notes" className="space-y-1.5 pt-2 border-t border-slate-200/70 dark:border-white/[0.08]">
                  <label htmlFor="ld-edital-notes" className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Observações do edital
                  </label>
                  <textarea
                    id="ld-edital-notes"
                    rows={3}
                    value={activeEdital.notes ?? ''}
                    onChange={(e) =>
                      patchEdital(activeEdital.id, (ed) => ({
                        ...ed,
                        notes: e.target.value.slice(0, 4000) || undefined,
                      }))
                    }
                    placeholder="Regras da prova, critérios de desempate, pesos por bloco, documentação necessária..."
                    className="w-full rounded-lg border border-slate-200/80 dark:border-white/10 bg-white/60 dark:bg-white/[0.03] p-2.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
                  />
                </section>
              </>
            ) : (
              <div className="flex-1 h-full flex flex-col items-center justify-center text-center text-slate-500 dark:text-slate-400 py-12">
                <CheckCircle2 className="w-8 h-8 mb-2 opacity-60" aria-hidden="true" />
                <p className="text-sm">Selecione um edital na lista ao lado para gerenciar datas e pontos.</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
