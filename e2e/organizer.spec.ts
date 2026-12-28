import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * The folder picker is an OS dialog: here it returns a folder of the
 * browser's private file system (same File System Access API as a real HD).
 */
async function stubFolderPicker(page: Page, name: string) {
  await page.addInitScript((folder) => {
    (window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      return await root.getDirectoryHandle(folder, { create: true });
    };
  }, name);
}

async function readSaved(page: Page, name: string) {
  return await page.evaluate(async (folder) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
    const file = await (await dir.getFileHandle('organizador.json')).getFile();
    const names: string[] = [];
    for await (const h of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) names.push(h.name);
    return { data: JSON.parse(await file.text()), names: names.sort() };
  }, name);
}

async function openOrganizerTab(page: Page, isMobile: boolean, label: string) {
  if (isMobile) {
    await page.getByRole('button', { name: 'Visualizações' }).click();
    await page.getByRole('dialog', { name: 'Seções do organizador' }).getByRole('button', { name: new RegExp(`^${label}`) }).click();
  } else {
    await page.getByRole('tablist', { name: 'Seções do organizador' }).getByRole('tab', { name: label, exact: true }).click();
  }
}

async function openOrganizer(page: Page, isMobile: boolean) {
  await page.goto('/');
  if (isMobile) await page.getByRole('navigation', { name: 'Navegação principal' }).getByRole('button', { name: 'Mais' }).click();
  // Organizador lives inside the collapsed "Mais ferramentas" sidebar section.
  await page.getByRole('button', { name: 'Mais ferramentas' }).locator('visible=true').first().click();
  await page.getByRole('button', { name: 'Organizador', exact: true }).locator('visible=true').first().click();
  await page.getByRole('button', { name: /Escolher pasta do organizador/ }).click();
  await expect(page.getByRole('region', { name: /^Quadro Meu quadro/ })).toBeVisible();
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const tomorrow = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Real HTML5 drag events (Playwright's dragTo scrolls mid-drag in horizontal boards). */
async function dragCard(page: Page, cardTitle: string, targetSelector: string) {
  await page.evaluate(
    ([title, sel]) => {
      const src = [...document.querySelectorAll('[draggable="true"]')].find((el) => el.textContent?.includes(title))!;
      const dst = document.querySelector(sel)!;
      const dt = new DataTransfer();
      src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
      dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    },
    [cardTitle, targetSelector]
  );
}

test('organizador: quadro, cartão completo, salvar e acessibilidade', async ({ page, isMobile }) => {
  await stubFolderPicker(page, 'OrgA');
  await openOrganizer(page, isMobile);

  const todo = page.getByRole('region', { name: /^Lista A fazer/ });
  await todo.getByRole('button', { name: 'Adicionar um cartão' }).click();
  await page.getByLabel('Título do cartão').fill('Estudar para a prova');
  await page.getByLabel('Título do cartão').press('Enter');
  await expect(todo.getByRole('button', { name: 'Abrir cartão Estudar para a prova' })).toBeVisible();

  await todo.getByRole('button', { name: 'Abrir cartão Estudar para a prova' }).click();
  const dialog = page.getByRole('dialog', { name: /Título do cartão|Estudar/ }).first();
  await dialog.getByLabel('Data', { exact: true }).fill(today());
  await dialog.getByLabel('Horário').fill('14:30');
  await dialog.getByRole('button', { name: 'Estudos', exact: true }).click();
  await dialog.getByRole('button', { name: 'Data importante' }).click();
  await dialog.getByLabel('Novo item da checklist').fill('Capítulo 3');
  await dialog.getByRole('button', { name: 'Adicionar', exact: true }).click();
  await page.waitForTimeout(400);
  const dialogA11y = await new AxeBuilder({ page }).include('[aria-labelledby="ld-card-title"]').withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(dialogA11y.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ').slice(0, 300)}`)).toEqual([]);
  await dialog.getByRole('button', { name: 'Concluir' }).click();

  // Done from the tile
  await todo.getByRole('button', { name: 'Marcar “Estudar para a prova” como concluído' }).click({ force: true });

  await page.waitForTimeout(1200);
  const saved = await readSaved(page, 'OrgA');
  expect(saved.names).toEqual(expect.arrayContaining(['backups', 'calendario.ics', 'organizador.json']));
  expect(saved.data.version).toBe(2);
  const card = saved.data.cards.find((c: { title: string }) => c.title === 'Estudar para a prova');
  expect(card).toMatchObject({ date: today(), time: '14:30', important: true, labelIds: ['estudos'], done: true });
  expect(card.checklist[0]).toMatchObject({ text: 'Capítulo 3', done: false });

  await page.waitForTimeout(500);
  const a11y = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(a11y.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ').slice(0, 300)}`)).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - (window.visualViewport?.width ?? window.innerWidth));
  expect(overflow).toBeLessThanOrEqual(1);

  // Leave and come back: remembered folder, data read back from disk.
  // Not on GitHub's CI runner: restoring a remembered *browser-internal* test
  // folder (stand-in for a real HD folder) closes that runner's browser.
  if (!process.env.CI) {
    if (isMobile) await page.getByRole('navigation', { name: 'Navegação principal' }).getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^Notas de estudo/ }).locator('visible=true').first().click();
    if (isMobile) await page.getByRole('navigation', { name: 'Navegação principal' }).getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: 'Organizador', exact: true }).locator('visible=true').first().click();
    await expect(page.getByRole('button', { name: 'Abrir cartão Estudar para a prova' })).toBeVisible();
  }
});

test('organizador: planejador cria cartão no quadro, arrastar e soltar, plantões, filtro, caixa de entrada e quadros', async ({ page, isMobile }) => {
  test.skip(isMobile, 'painéis lado a lado e arrastar com o mouse: computador');
  await stubFolderPicker(page, 'OrgB');
  await openOrganizer(page, false);
  const todo = page.getByRole('region', { name: /^Lista A fazer/ });

  // Planner: adding on a day creates the card on the board with that date
  const todaySection = page.locator(`section[data-day="${today()}"]`);
  await todaySection.hover();
  await todaySection.getByRole('button', { name: /^Adicionar em Hoje/ }).click();
  await todaySection.getByLabel(/Novo item em Hoje/).fill('Dentista');
  await todaySection.getByRole('button', { name: 'Adicionar', exact: true }).click();
  await expect(todo.getByRole('button', { name: 'Abrir cartão Dentista' })).toBeVisible();
  await expect(todaySection.getByRole('button', { name: /^Dentista/ })).toBeVisible();

  // Drag a board card to a planner day (gives it that date)
  await todo.getByRole('button', { name: 'Adicionar um cartão' }).click();
  await page.getByLabel('Título do cartão').fill('Pagar conta de luz');
  await page.getByLabel('Título do cartão').press('Enter');
  const tomorrow = await page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  await dragCard(page, 'Pagar conta de luz', `section[data-day="${tomorrow}"]`);
  await expect(page.locator(`section[data-day="${tomorrow}"]`).getByRole('button', { name: /^Pagar conta de luz/ })).toBeVisible();

  // Drag between lists
  await dragCard(page, 'Pagar conta de luz', 'section[aria-label^="Lista Fazendo"]');
  await expect(page.getByRole('region', { name: /^Lista Fazendo, 1 cartão/ })).toBeVisible();

  // Collapse / expand a list, WIP limit badge
  await page.getByRole('button', { name: 'Recolher lista Fazendo' }).click();
  await expect(page.getByRole('region', { name: /Lista Fazendo \(recolhida\)/ })).toBeVisible();
  await page.getByRole('button', { name: 'Expandir lista Fazendo' }).click();

  // Filter by keyword
  await page.getByRole('button', { name: 'Filtrar cartões' }).click();
  await page.getByLabel('Palavra-chave').fill('dentista');
  await page.keyboard.press('Escape');
  await expect(todo.getByRole('button', { name: 'Abrir cartão Dentista' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Abrir cartão Pagar conta de luz' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Filtrar cartões' }).click();
  await page.getByRole('button', { name: 'Limpar filtros' }).click();
  await page.keyboard.press('Escape');

  // Plantões: alternating weeks Mon/Wed/Fri + Tue/Thu
  await openOrganizerTab(page, false, 'Plantões');
  await page.getByLabel('Usar escala cíclica que se repete').check();
  await page.getByLabel('Semana 1 inicia em').fill('2026-11-30');
  // Go to December 2026 to check the pattern
  const boardArea = page.getByRole('region', { name: /^Quadro Meu quadro/ });
  for (let i = 0; i < 24 && !(await boardArea.getByText('Dezembro de 2026', { exact: true }).isVisible()); i += 1) {
    const now = await boardArea
      .locator('span')
      .filter({ hasText: /^(Janeiro|Fevereiro|Março|Abril|Maio|Junho|Julho|Agosto|Setembro|Outubro|Novembro|Dezembro) de \d{4}$/ })
      .first()
      .innerText();
    const y = Number(now.slice(-4));
    await boardArea.getByRole('button', { name: y > 2026 ? 'Mês anterior' : 'Próximo mês' }).first().click();
  }
  await expect(page.getByRole('button', { name: /segunda-feira, 7 de dezembro de 2026: livre/i })).toBeVisible();
  await expect(page.getByRole('button', { name: /terça-feira, 8 de dezembro de 2026: Plantão/i })).toBeVisible();
  await expect(page.getByRole('button', { name: /segunda-feira, 14 de dezembro de 2026: Plantão/i })).toBeVisible();
  // Mark a single day by hand
  await page.getByRole('button', { name: /domingo, 13 de dezembro de 2026: livre/i }).click();
  await expect(page.getByRole('button', { name: /domingo, 13 de dezembro de 2026: Plantão \(extra\)/i })).toBeVisible();
  const shiftsA11y = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(shiftsA11y.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ').slice(0, 300)}`)).toEqual([]);

  // Table view
  await openOrganizerTab(page, false, 'Tabela');
  await expect(page.getByRole('table')).toContainText('Dentista');
  await openOrganizerTab(page, false, 'Quadro');

  // Inbox → board
  await page.getByRole('navigation', { name: 'Painéis do organizador' }).getByRole('button', { name: /Caixa de entrada/ }).click();
  const inbox = page.getByRole('region', { name: 'Caixa de entrada' });
  await inbox.getByRole('button', { name: 'Adicionar à caixa de entrada' }).click();
  await page.getByLabel('Título do cartão').fill('Ideia solta');
  await page.getByLabel('Título do cartão').press('Enter');
  await expect(inbox.getByRole('button', { name: 'Abrir cartão Ideia solta' })).toBeVisible();
  await dragCard(page, 'Ideia solta', 'section[aria-label^="Lista A fazer"]');
  await expect(todo.getByRole('button', { name: 'Abrir cartão Ideia solta' })).toBeVisible();

  // Another board
  await page.getByRole('button', { name: /Mudar de quadros/ }).click();
  await page.getByLabel('Nome do novo quadro').fill('Casa');
  await page.getByRole('button', { name: 'Criar', exact: true }).click();
  await expect(page.getByRole('region', { name: /^Quadro Casa/ })).toBeVisible();

  await page.waitForTimeout(1200);
  const saved = await readSaved(page, 'OrgB');
  expect(saved.data.boards.map((b: { name: string }) => b.name)).toEqual(['Meu quadro', 'Casa']);
  expect(saved.data.shifts).toMatchObject({ enabled: true, cycleStart: '2026-11-30', weeks: [[1, 3, 5], [2, 4]] });
  expect(saved.data.shifts.extra).toContain('2026-12-13');
  const dentista = saved.data.cards.find((c: { title: string }) => c.title === 'Dentista');
  expect(dentista.date).toBe(today());
});

test('organizador: fundo com cor livre e foto, capa de cartão com imagem', async ({ page, isMobile }) => {
  await stubFolderPicker(page, 'OrgC');
  await openOrganizer(page, isMobile);
  const board = page.getByRole('region', { name: /^Quadro Meu quadro/ });

  // Solid light color → dark header text
  await page.getByRole('button', { name: 'Menu do quadro' }).click();
  await page.getByRole('button', { name: /^Plano de fundo/ }).click();
  await page.getByLabel('Cor sólida do fundo').locator('..').locator('input[type="color"]').fill('#f5f0e1');
  await expect(page.getByRole('button', { name: 'Menu do quadro' })).not.toHaveCSS('color', 'rgb(255, 255, 255)');

  // Photo background
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles('e2e/fixtures/imagens/foto.png');
  await expect(page.getByRole('img', { name: 'Foto atual do fundo' })).toBeVisible();
  await expect(board).toHaveAttribute('style', /background-image: url\("?blob:/);
  await page.keyboard.press('Escape');

  // Card with an image attachment used as cover
  const todo = page.getByRole('region', { name: /^Lista A fazer/ });
  await todo.getByRole('button', { name: 'Adicionar um cartão' }).click();
  await page.getByLabel('Título do cartão').fill('Viagem');
  await page.getByLabel('Título do cartão').press('Enter');
  await todo.getByRole('button', { name: 'Abrir cartão Viagem' }).click();
  const dialog = page.locator('[aria-labelledby="ld-card-title"]');
  await dialog.locator('input[type="file"]').setInputFiles('e2e/fixtures/imagens/foto.png');
  await expect(dialog.getByText('foto.png').first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Capa do cartão' }).click();
  await dialog.getByRole('button', { name: 'Usar foto.png como capa' }).click();
  await expect(dialog.getByRole('button', { name: 'Usar foto.png como capa' })).toHaveAttribute('aria-pressed', 'true');

  await page.waitForTimeout(300);
  const a11y = await new AxeBuilder({ page }).include('[aria-labelledby="ld-card-title"]').withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(a11y.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ').slice(0, 300)}`)).toEqual([]);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  await page.waitForTimeout(1200);
  const saved = await readSaved(page, 'OrgC');
  const b = saved.data.boards[0];
  expect(b.background).toBe('#f5f0e1');
  expect(b.backgroundImage).toMatch(/^anexos\/fundo-.+\/foto\.png$/);
  const card = saved.data.cards.find((c: { title: string }) => c.title === 'Viagem');
  expect(card.coverImage).toMatch(/^anexos\/.+\/foto\.png$/);
  await expect(todo.getByRole('button', { name: 'Abrir cartão Viagem' }).locator('xpath=..').locator('img')).toBeVisible();
});

test('organizador: lembrete, modelo, automação, plantões com horas e troca, busca global e senha', async ({ page, isMobile }) => {
  await stubFolderPicker(page, 'OrgD');
  await openOrganizer(page, isMobile);
  const todo = page.getByRole('region', { name: /^Lista A fazer/ });

  // Card with a reminder, saved as a template
  await todo.getByRole('button', { name: 'Adicionar um cartão' }).click();
  await page.getByLabel('Título do cartão').fill('Consulta');
  await page.getByLabel('Título do cartão').press('Enter');
  await todo.getByRole('button', { name: 'Abrir cartão Consulta' }).click();
  const dialog = page.locator('[aria-labelledby="ld-card-title"]');
  // Tomorrow 23:59 with a 1h-before reminder: always in the future. Today
  // 23:59 made the reminder (22:59) already past when CI ran after 22:59
  // runner time, so "Próximos 14 dias" correctly listed nothing.
  await dialog.getByLabel('Data', { exact: true }).fill(tomorrow());
  await dialog.getByLabel('Horário').fill('23:59');
  await dialog.getByLabel('Lembrete').selectOption({ label: '1 hora antes' });
  const desc = dialog.locator('#ld-card-desc-text');
  await desc.click();
  await desc.pressSequentially('Levar exames');
  await expect(desc).toBeFocused();
  await expect(desc).toHaveValue('Levar exames');
  await dialog.getByRole('button', { name: 'Ações do cartão' }).click();
  await dialog.getByRole('button', { name: 'Salvar como modelo' }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // New card from the template
  if (await todo.getByRole('button', { name: 'Cancelar' }).isVisible()) await todo.getByRole('button', { name: 'Cancelar' }).click();
  await todo.getByRole('button', { name: 'Usar modelo' }).click();
  await todo.getByRole('list', { name: 'Modelos de cartão' }).getByRole('button', { name: 'Consulta' }).click();
  await expect(todo.getByRole('button', { name: 'Abrir cartão Consulta' })).toHaveCount(2);

  // Settings: reminders listed, automation on
  await page.getByRole('button', { name: 'Lembretes, modelos, automações e senha' }).click();
  const settings = page.getByRole('dialog', { name: 'Organizador' });
  await settings.getByRole('button', { name: /Lembretes/ }).click();
  await expect(page.getByRole('dialog', { name: 'Lembretes' }).getByText('Consulta')).toBeVisible();
  const a11y = await new AxeBuilder({ page }).include('[role="dialog"][aria-label="Lembretes"]').withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(a11y.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ').slice(0, 300)}`)).toEqual([]);
  await page.getByRole('button', { name: 'Voltar' }).click();
  await page.getByRole('button', { name: /Automações do quadro/ }).click();
  await page.getByLabel('Ao mover um cartão para a lista…').selectOption({ label: 'Feito → marcar como concluído' });
  await page.keyboard.press('Escape');

  // Main search (Ctrl+K) finds organizer cards
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder('Ir para arquivo, pasta, operação em lote ou comando...').fill('consulta');
  await page.getByRole('button', { name: /^Consulta .*Meu quadro › A fazer/ }).first().click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');

  // Plantões: hours and a swap
  await openOrganizerTab(page, isMobile, 'Plantões');
  await page.getByLabel('Usar escala cíclica que se repete').check();
  await page.getByLabel('Início', { exact: true }).fill('19:00');
  await page.getByLabel('Fim', { exact: true }).fill('07:00');
  const shiftName = page.getByRole('region', { name: /^Quadro Meu quadro/ }).getByLabel('Nome da escala', { exact: true });
  await shiftName.fill('');
  await shiftName.pressSequentially('UTI');
  await expect(shiftName).toHaveValue('UTI');
  await expect(page.getByText('Duração: 12 h (vira a noite).')).toBeVisible();
  await expect(page.getByRole('region', { name: /^Resumo de / })).toContainText('h');
  await page.getByLabel('Peguei o dia').fill(today());
  await page.getByLabel('Com quem').fill('Ana');
  await page.getByRole('button', { name: 'Registrar troca' }).click();
  await expect(page.getByText('Com Ana')).toBeVisible();
  const shiftsA11y = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(shiftsA11y.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ').slice(0, 300)}`)).toEqual([]);

  await page.waitForTimeout(1200);
  let saved = await readSaved(page, 'OrgD');
  expect(saved.data.templates).toHaveLength(1);
  expect(saved.data.cards.find((c: { reminder?: number }) => c.reminder === 60)).toBeTruthy();
  expect(saved.data.boards[0].automations.doneListId).toBeTruthy();
  expect(saved.data.shifts).toMatchObject({ name: 'UTI', startTime: '19:00', endTime: '07:00' });
  expect(saved.data.shifts.swaps[0]).toMatchObject({ took: today(), with: 'Ana' });

  // Password: file becomes unreadable without it; lock and unlock
  await page.getByRole('button', { name: 'Lembretes, modelos, automações e senha' }).click();
  await page.getByRole('button', { name: /^Senha/ }).click();
  const pwDialog = page.getByRole('dialog', { name: 'Senha' });
  await pwDialog.locator('input[type="password"]').nth(0).fill('segredo123');
  await pwDialog.getByLabel('Repita a senha').fill('segredo123');
  await page.getByRole('button', { name: 'Proteger com senha' }).click();
  await expect(page.getByRole('button', { name: 'Bloquear agora' })).toBeVisible();
  await page.waitForTimeout(800);
  saved = await readSaved(page, 'OrgD');
  expect(saved.data.format).toBe('localdrive-organizador-protegido');
  expect(JSON.stringify(saved.data)).not.toContain('Consulta');
  expect(saved.names).not.toContain('calendario.ics');
  await page.getByRole('button', { name: 'Bloquear agora' }).click();
  await page.getByLabel('Senha do organizador').fill('errada');
  await page.getByRole('button', { name: 'Desbloquear' }).click();
  await expect(page.getByRole('alert')).toContainText('Senha incorreta');
  await page.getByLabel('Senha do organizador').fill('segredo123');
  await page.getByRole('button', { name: 'Desbloquear' }).click();
  await expect(page.getByRole('region', { name: /^Quadro Meu quadro/ })).toBeVisible();
});

test('organizador: calendário em cima, integrado ao quadro', async ({ page, isMobile }) => {
  await stubFolderPicker(page, 'OrgE');
  await openOrganizer(page, isMobile);
  const cal = page.getByRole('region', { name: /dezembro|janeiro|fevereiro|março|abril|maio|junho|julho|agosto|setembro|outubro|novembro/i }).filter({ has: page.getByRole('button', { name: 'Ocultar calendário' }) });
  await expect(cal).toBeVisible();

  // Add on today's date in the "Fazendo" list → appears on the board with the date
  await cal.getByLabel('Adicionar item neste dia').fill('Reunião do plantão');
  await cal.getByRole('combobox', { name: /Lista no quadro/ }).selectOption({ label: 'Fazendo' });
  await cal.getByLabel('Horário (opcional)').fill('08:30');
  await cal.getByRole('button', { name: 'Adicionar', exact: true }).click();
  await expect(cal.getByRole('button', { name: /08:30 Reunião do plantão/ }).first()).toBeVisible();
  const doing = page.getByRole('region', { name: /^Lista Fazendo/ });
  await expect(doing.getByRole('button', { name: 'Abrir cartão Reunião do plantão' })).toBeVisible();

  // A card made on the board, dragged onto a day of the calendar, gets that date
  const todo = page.getByRole('region', { name: /^Lista A fazer/ });
  await todo.getByRole('button', { name: 'Adicionar um cartão' }).click();
  await page.getByLabel('Título do cartão').fill('Levar exames');
  await page.getByLabel('Título do cartão').press('Enter');
  await dragCard(page, 'Levar exames', `[data-day="${today()}"]`);
  await expect(cal.getByRole('checkbox', { name: 'Marcar “Levar exames” como feito' })).toBeVisible();

  // Marking an on-call day from the calendar
  await cal.getByRole('button', { name: 'Marcar plantão' }).click();
  await expect(cal.getByRole('button', { name: 'Desmarcar plantão' })).toBeVisible();

  const a11y = await new AxeBuilder({ page }).include('[aria-labelledby="ld-org-cal-title"]').withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(a11y.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ').slice(0, 300)}`)).toEqual([]);

  await page.waitForTimeout(1200);
  const saved = await readSaved(page, 'OrgE');
  const r = saved.data.cards.find((c: { title: string }) => c.title === 'Reunião do plantão');
  const col = saved.data.boards[0].columns.find((c: { title: string }) => c.title === 'Fazendo');
  expect(r).toMatchObject({ date: today(), time: '08:30', columnId: col.id });
  expect(saved.data.cards.find((c: { title: string }) => c.title === 'Levar exames').date).toBe(today());
  expect(saved.data.shifts.extra).toContain(today());

  // Can be hidden (remembered)
  await cal.getByRole('button', { name: 'Ocultar calendário' }).click();
  await expect(page.getByRole('button', { name: 'Mostrar calendário' })).toBeVisible();
});
