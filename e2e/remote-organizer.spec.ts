import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createDefaultData, newCard, toIsoDate, addDays } from '../src/utils/organizer';

test('celular: agenda do organizador', async ({ page }) => {
  const d = createDefaultData();
  const b = d.boards[0];
  const t = toIsoDate(new Date());
  d.cards = [
    newCard(b.id, b.columns[0].id, { title: 'Consulta médica', date: t, time: '14:00', important: true }),
    newCard(b.id, b.columns[0].id, { title: 'Pagar conta', date: addDays(t, -2) }),
    newCard(b.id, b.columns[0].id, { title: 'Estudar', date: addDays(t, 1), checklist: [{ id: '1', text: 'Cap 1', done: false }] }),
    newCard(b.id, b.columns[0].id, { title: 'Ideias' }),
  ];
  d.shifts = { ...d.shifts, enabled: true, cycleStart: t, weeks: [[1, 3, 5], [2, 4]], startTime: '19:00', endTime: '07:00', rate: 500 };
  let saved = '';
  await page.route('**/api/remote/session', (r) => r.fulfill({ json: { computer: 'PC-CASA', shares: [], organizer: true, secure: { port: 3001, active: false } } }));
  await page.route('**/api/remote/organizer', (r) => {
    if (r.request().method() === 'PUT') {
      saved = r.request().postDataJSON().text;
      return r.fulfill({ json: { ok: true, mtime: 2 } });
    }
    return r.fulfill({ json: { text: JSON.stringify(d), mtime: 1 } });
  });
  await page.goto('/remoto');
  await page.getByRole('button', { name: 'Agenda' }).click();
  await expect(page.getByText('Consulta médica')).toBeVisible();
  const a11y = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(a11y.violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target.join(' ')).join(' | ').slice(0, 200))).toEqual([]);
  await page.getByRole('button', { name: 'Novo' }).click();
  await page.getByLabel('Título').fill('Comprar remédio');
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect.poll(() => saved).toContain('Comprar remédio');
  await page.getByRole('button', { name: 'Ativar' }).click();
});
