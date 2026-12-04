import { useState } from 'react';
import { Bell, BellOff, ChevronLeft, ChevronRight, FileStack, Lock, Trash2, Wand2 } from 'lucide-react';
import { sortedColumns, upcomingReminders, updateBoard, type BoardAutomations, type OrgBoard, type OrgData } from '../../utils/organizer';
import { askNotificationPermission, notificationState } from '../../services/organizerBackground';
import { fieldClass, MenuItem, Popover, type Update } from './shared';

type Page = 'home' | 'reminders' | 'templates' | 'automations' | 'password';

const fmt = (ms: number) => new Date(ms).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

export function SettingsPanel({
  data,
  board,
  update,
  locked,
  onSetPassword,
  onLockNow,
  onOpenCard,
  onClose,
}: {
  data: OrgData;
  board: OrgBoard;
  update: Update;
  locked: boolean;
  onSetPassword: (pw: string | null) => Promise<void>;
  onLockNow: () => void;
  onOpenCard: (id: string) => void;
  onClose: () => void;
}) {
  const [page, setPage] = useState<Page>('home');
  const [perm, setPerm] = useState(notificationState());
  const [pw, setPw] = useState({ a: '', b: '', busy: false, err: '' });
  const titles: Record<Page, string> = { home: 'Organizador', reminders: 'Lembretes', templates: 'Modelos de cartão', automations: 'Automações do quadro', password: 'Senha' };
  const next = upcomingReminders(data, Date.now(), 14, 0).slice(0, 8);
  const auto = board.automations ?? {};
  const setAuto = (patch: Partial<BoardAutomations>) =>
    update((d) =>
      updateBoard(d, board.id, (b) => {
        const merged: BoardAutomations = { ...(b.automations ?? {}), ...patch };
        for (const k of Object.keys(merged) as Array<keyof BoardAutomations>) if (merged[k] === undefined || merged[k] === '' || merged[k] === 0) delete merged[k];
        return { ...b, automations: Object.keys(merged).length ? merged : undefined };
      })
    );
  const cols = sortedColumns(board);
  const back = (
    <button type="button" onClick={() => setPage('home')} className="mb-2 inline-flex items-center gap-1 text-xs text-blue-700 dark:text-blue-300 hover:underline">
      <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" /> Voltar
    </button>
  );

  return (
    <Popover title={titles[page]} onClose={onClose} className="right-2 top-12 w-80">
      {page === 'home' && (
        <div className="space-y-0.5">
          {(
            [
              ['reminders', 'Lembretes', perm === 'granted' ? 'Notificações ativadas' : 'Notificações desativadas', <Bell key="r" className="w-4 h-4" />],
              ['templates', 'Modelos de cartão', `${data.templates.length} modelo${data.templates.length === 1 ? '' : 's'}`, <FileStack key="t" className="w-4 h-4" />],
              ['automations', 'Automações do quadro', Object.keys(auto).length ? `${Object.keys(auto).length} regra(s) ativa(s)` : 'Nenhuma regra', <Wand2 key="a" className="w-4 h-4" />],
              ['password', 'Senha', locked ? 'Protegido por senha' : 'Sem senha', <Lock key="p" className="w-4 h-4" />],
            ] as const
          ).map(([p, label, sub, icon]) => (
            <MenuItem key={p} icon={icon} onClick={() => setPage(p)}>
              <span className="flex-1">
                <span className="block">{label}</span>
                <span className="block text-xs text-slate-500 dark:text-slate-400">{sub}</span>
              </span>
              <ChevronRight className="w-4 h-4 text-slate-400" aria-hidden="true" />
            </MenuItem>
          ))}
        </div>
      )}

      {page === 'reminders' && (
        <div className="space-y-3 text-sm">
          {back}
          {perm === 'unsupported' ? (
            <p className="text-slate-600 dark:text-slate-300">Este navegador não mostra notificações. Os lembretes aparecem dentro do programa.</p>
          ) : perm === 'granted' ? (
            <p className="flex items-center gap-2 text-green-700 dark:text-green-400">
              <Bell className="w-4 h-4" aria-hidden="true" /> Notificações do sistema ativadas.
            </p>
          ) : (
            <>
              <p className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                <BellOff className="w-4 h-4 shrink-0" aria-hidden="true" />
                {perm === 'denied' ? 'As notificações foram bloqueadas. Libere nas configurações do sistema; enquanto isso, os lembretes aparecem dentro do programa.' : 'Ative para receber avisos do Windows mesmo com o programa minimizado na bandeja.'}
              </p>
              {perm === 'default' && (
                <button type="button" onClick={() => void askNotificationPermission().then(setPerm)} className="h-9 w-full rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium">
                  Ativar notificações
                </button>
              )}
            </>
          )}
          <p className="text-xs text-slate-500 dark:text-slate-400">Escolha o lembrete dentro de cada cartão (campo “Lembrete”) e na aba Plantões. Os avisos funcionam enquanto o programa estiver aberto ou na bandeja.</p>
          <div>
            <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Próximos 14 dias</p>
            {next.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">Nenhum lembrete marcado.</p>
            ) : (
              <ul className="space-y-1">
                {next.map((r) => (
                  <li key={r.key}>
                    <button type="button" disabled={!r.cardId} onClick={() => r.cardId && onOpenCard(r.cardId)} className="w-full text-left rounded-lg px-2 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:hover:bg-transparent">
                      <span className="block font-medium truncate">{r.title}</span>
                      <span className="block text-xs text-slate-500 dark:text-slate-400">Aviso: {fmt(r.at)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {page === 'templates' && (
        <div className="space-y-2 text-sm">
          {back}
          <p className="text-xs text-slate-500 dark:text-slate-400">Para criar um modelo, abra um cartão e use “Salvar como modelo”. Para usar, clique no ícone de modelos ao lado de “Adicionar um cartão”.</p>
          {data.templates.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">Nenhum modelo ainda.</p>
          ) : (
            <ul className="space-y-1">
              {data.templates.map((t) => (
                <li key={t.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 bg-slate-50 dark:bg-slate-800/60">
                  <span className="flex-1 min-w-0">
                    <span className="block font-medium truncate">{t.name}</span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">{t.checklist.length} itens na checklist</span>
                  </span>
                  <button type="button" aria-label={`Excluir modelo ${t.name}`} onClick={() => update((d) => ({ ...d, updatedAt: Date.now(), templates: d.templates.filter((x) => x.id !== t.id) }))} className="p-1.5 rounded text-slate-500 hover:text-red-600">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {page === 'automations' && (
        <div className="space-y-3 text-sm">
          {back}
          <p className="text-xs text-slate-500 dark:text-slate-400">Regras do quadro “{board.name}”, aplicadas sozinhas a cada mudança.</p>
          <label className="block">
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Ao mover um cartão para a lista…</span>
            <select value={auto.doneListId ?? ''} onChange={(e) => setAuto({ doneListId: e.target.value || undefined })} className={`${fieldClass} w-full`}>
              <option value="">(desligado)</option>
              {cols.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} → marcar como concluído
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Arquivar cartões concluídos depois de…</span>
            <select value={auto.archiveDoneDays ?? 0} onChange={(e) => setAuto({ archiveDoneDays: Number(e.target.value) || undefined })} className={`${fieldClass} w-full`}>
              <option value={0}>(desligado)</option>
              {[1, 3, 7, 14, 30].map((n) => (
                <option key={n} value={n}>
                  {n} dia{n > 1 ? 's' : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Quando a data passar sem concluir, mover para…</span>
            <select value={auto.overdueListId ?? ''} onChange={(e) => setAuto({ overdueListId: e.target.value || undefined })} className={`${fieldClass} w-full`}>
              <option value="">(desligado)</option>
              {cols.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {page === 'password' && (
        <div className="space-y-3 text-sm">
          {back}
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Com senha, o arquivo organizador.json e as cópias de segurança ficam criptografados (AES-256) e o calendario.ics deixa de ser criado. Os anexos e fotos continuam como arquivos normais na pasta. <strong>Sem a senha não há como recuperar os dados.</strong>
          </p>
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (pw.a.length < 4) return setPw({ ...pw, err: 'Use pelo menos 4 caracteres.' });
              if (pw.a !== pw.b) return setPw({ ...pw, err: 'As senhas não são iguais.' });
              setPw({ ...pw, busy: true, err: '' });
              void onSetPassword(pw.a).then(() => setPw({ a: '', b: '', busy: false, err: '' }));
            }}
          >
            <label className="block">
              <span className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">{locked ? 'Nova senha' : 'Senha'}</span>
              <input type="password" autoComplete="new-password" value={pw.a} onChange={(e) => setPw({ ...pw, a: e.target.value, err: '' })} className={`${fieldClass} w-full`} />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Repita a senha</span>
              <input type="password" autoComplete="new-password" value={pw.b} onChange={(e) => setPw({ ...pw, b: e.target.value, err: '' })} className={`${fieldClass} w-full`} />
            </label>
            {pw.err && (
              <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                {pw.err}
              </p>
            )}
            <button type="submit" disabled={pw.busy} className="h-9 w-full rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium disabled:opacity-60">
              {pw.busy ? 'Salvando…' : locked ? 'Trocar senha' : 'Proteger com senha'}
            </button>
          </form>
          {locked && (
            <div className="flex gap-2">
              <button type="button" onClick={onLockNow} className="flex-1 h-9 rounded-lg border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800">
                Bloquear agora
              </button>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('Remover a senha? O organizador volta a ser salvo sem proteção.')) void onSetPassword(null);
                }}
                className="flex-1 h-9 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10"
              >
                Remover senha
              </button>
            </div>
          )}
        </div>
      )}
    </Popover>
  );
}
