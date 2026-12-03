import { expect, test, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

// NPAC-105 (Igor, 02/12/2026): "criei o lead, ele ficou em criando relacionamento e quando agendei a
// reunião ele continuou na aba criando relacionamento". O "Agendar reunião" da ficha leva o lead para o
// Agendado, na ficha e no Pipeline. Com CAPTURAS=<pasta>, guarda as telas de antes e depois.
const owner = ownerSql(E2E_DB);
const PASTA = process.env.CAPTURAS;

test.beforeEach(async () => {
  await owner`truncate rate_limit`;
});
test.afterAll(async () => closeTestConnections());

async function login(page: Page, usuario: string) {
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(usuario);
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL(/\/dashboard/);
}
const unico = () => `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
const foto = async (page: Page, nome: string) => {
  if (PASTA) await page.screenshot({ path: `${PASTA}/${nome}.png`, fullPage: true });
};

async function novoLead(page: Page, nome: string) {
  const res = await page.request.post('/api/leads', {
    data: { name: nome, instagram: `@ficha.${unico()}`, incomeBand: 'R8_15K', source: 'BIO' },
  });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { id: string }).id;
}

async function agendar(page: Page) {
  const amanha = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const form = page.locator('form', {
    has: page.getByRole('button', { name: 'Agendar reunião', exact: true }),
  });
  await form.getByLabel('Closer da reunião').selectOption({ label: 'Sônia' });
  await form.getByLabel('Horário da reunião (Brasília)').fill(`${amanha}T15:00`);
  await form.getByRole('button', { name: 'Agendar reunião', exact: true }).click();
  await expect(page.getByText('Agendada', { exact: true }).first()).toBeVisible();
}
const origem = (page: Page) => page.getByLabel('Origem do agendamento');
const noPipeline = (page: Page, nome: string) =>
  page.getByLabel(`Mover ${nome} para`).filter({ visible: true });

test('de Criando Relacionamento, agendar pela ficha leva para Agendado Direto', async ({
  page,
}) => {
  await login(page, 'igor');
  const nome = `Ficha direto ${unico()}`;
  const id = await novoLead(page, nome);
  await page.goto(`/leads/${id}`);
  await expect(page.getByText('Criando Relacionamento · P1 · SDR Igor')).toBeVisible();
  await expect(origem(page)).toHaveValue('DIRETO');
  await foto(page, 'ficha-antes');

  await agendar(page);
  await expect(page.getByText('Agendado Direto · P1 · SDR Igor')).toBeVisible();
  await expect(page.getByText('Etapa alterada', { exact: true }).first()).toBeVisible();
  await foto(page, 'ficha-depois');

  await page.goto('/pipeline');
  await expect(noPipeline(page, nome)).toHaveValue('AGENDADO_DIRETO');
  await foto(page, 'pipeline-depois');
});

test('de Em follow-up, a origem já vem "Follow-up" e o lead vai para Agendado do Follow', async ({
  page,
}) => {
  await login(page, 'igor');
  const nome = `Ficha follow ${unico()}`;
  const id = await novoLead(page, nome);
  await owner`update leads set stage_id = (select id from pipeline_stages where key = 'EM_FOLLOW')
    where id = ${id}`;
  await page.goto(`/leads/${id}`);
  await expect(origem(page)).toHaveValue('FOLLOW');

  await agendar(page);
  await page.goto('/pipeline');
  await expect(noPipeline(page, nome)).toHaveValue('AGENDADO_FOLLOW');
});
