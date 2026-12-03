import { expect, test, type Locator, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

// NPAC-107 (Igor, 03/12/2026, "1A, 2A, 3A"): cancelar a única reunião devolve o lead para Em follow-up,
// "Remarcado" pede a nova data na hora e mover para Sem Perfil cancela a reunião marcada (com o aviso).
// A troca de SDR (4A) não tem tela própria: está no teste da API.
const owner = ownerSql(E2E_DB);

test.beforeEach(async () => {
  await owner`truncate rate_limit`;
});
test.afterAll(async () => closeTestConnections());

async function login(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(email.split('@')[0]!);
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL(/\/(dashboard|hoje)/);
}

/** Lead do Ale em Agendado Direto com reuniões da Sônia (`horas` a partir de agora; negativo = já passou). */
async function leadComReunioes(nome: string, horas: number[]) {
  const [ale] = await owner<
    { id: string }[]
  >`select id from "user" where email = 'ale@npac.com.br'`;
  const [lead] = await owner<{ id: string }[]>`
    insert into leads (name, instagram, income_band, tier, source, sdr_id, stage_id, created_by)
    values (${nome}, ${`segue.${Date.now()}${Math.floor(Math.random() * 1e6)}`}, 'R8_15K', 'P1', 'BIO',
      ${ale!.id}, (select id from pipeline_stages where key = 'AGENDADO_DIRETO'), ${ale!.id})
    returning id`;
  for (const h of horas)
    await owner`
      insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by)
      select ${lead!.id}, c.id, date_trunc('minute', now()) + make_interval(hours => ${h}), 'DIRETO', ${ale!.id}
      from "user" c where c.email = 'sonia@npac.com.br'`;
  return lead!.id;
}

const stageOf = async (id: string) =>
  (
    await owner<{ key: string }[]>`
      select s.key from leads l join pipeline_stages s on s.id = l.stage_id where l.id = ${id}`
  )[0]!.key;
const meetingsOf = async (id: string) =>
  (
    await owner<{ outcome: string | null; canceled: boolean }[]>`
      select outcome, canceled_at is not null as canceled from meetings
      where lead_id = ${id} order by scheduled_at`
  ).map((m) => (m.canceled ? 'cancelada' : (m.outcome ?? 'marcada')));

/** Amanhã às 10:00 de Brasília, no formato do campo. */
function amanha() {
  const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(
    Date.now() + 86_400_000,
  );
  return `${dia}T10:00`;
}
const reunioes = (page: Page) =>
  page.locator('section', { has: page.getByRole('heading', { name: /^Reuniões$/ }) });

/** Clica até a reação aparecer (o clique antes da hidratação se perde). */
async function clicarAte(botao: Locator, depois: Locator) {
  await expect(async () => {
    if (!(await depois.isVisible())) await botao.click({ timeout: 1000 });
    await expect(depois).toBeVisible({ timeout: 1000 });
  }).toPass();
}
/** Escolhe a etapa no "Mover para" até o campo dela aparecer. */
async function moverPara(page: Page, etapa: string, depois: Locator) {
  await expect(async () => {
    await page.getByLabel('Mover para', { exact: true }).selectOption({ label: etapa });
    await expect(depois).toBeVisible({ timeout: 1000 });
  }).toPass();
}

test('SDR cancela a única reunião: o lead volta para Em follow-up', async ({ page }) => {
  const id = await leadComReunioes('Cancelou a Única', [26]);
  await login(page, 'ale@npac.com.br');
  await page.goto(`/leads/${id}`);
  await clicarAte(
    reunioes(page).getByRole('button', { name: 'Cancelar reunião' }),
    page.getByText(/^Em Follow-up ·/),
  );
  await expect(reunioes(page).getByText('Cancelada', { exact: true })).toBeVisible();
  expect(await stageOf(id)).toBe('EM_FOLLOW');
});

test('SDR marca Remarcado: a janelinha pede a nova data e o closer', async ({ page }) => {
  const id = await leadComReunioes('Pediu Outro Dia', [-2]);
  await login(page, 'ale@npac.com.br');
  await page.goto(`/leads/${id}`);
  const janela = page.getByRole('dialog', { name: 'Remarcar reunião' });
  const botao = reunioes(page).getByRole('button', { name: 'Remarcado', exact: true });
  await clicarAte(botao, janela);
  await expect(janela.getByRole('radio')).toHaveCount(0);
  await expect(janela.getByText('Remarcado', { exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/remarcado-janela.png' });
  // Fechar não salva nada.
  await janela.getByRole('button', { name: 'Cancelar' }).click();
  await expect(janela).toBeHidden();
  expect(await meetingsOf(id)).toEqual(['marcada']);

  await clicarAte(botao, janela);
  await janela.getByLabel('Data e hora da reunião (Brasília)').fill(amanha());
  // O closer da reunião que não aconteceu já vem escolhido.
  await expect(janela.getByLabel('Closer da reunião').locator('option:checked')).toHaveText(
    /Sônia/,
  );
  await janela.getByRole('button', { name: 'Salvar' }).click();
  await expect(janela).toBeHidden();
  await expect(page.getByText(/^Agendado do Follow ·/)).toBeVisible();
  await expect(reunioes(page).getByText('Remarcada', { exact: true })).toBeVisible();
  expect(await meetingsOf(id)).toEqual(['RESCHEDULED', 'marcada']);
  expect(await stageOf(id)).toBe('AGENDADO_FOLLOW');
});

test('Remarcado com a nova reunião já marcada salva direto', async ({ page }) => {
  const id = await leadComReunioes('Já Marcou Outra', [-2, 26]);
  await login(page, 'ale@npac.com.br');
  await page.goto(`/leads/${id}`);
  await clicarAte(
    reunioes(page).getByRole('button', { name: 'Remarcado', exact: true }),
    reunioes(page).getByText('Remarcada', { exact: true }),
  );
  await expect(page.getByRole('dialog', { name: 'Remarcar reunião' })).toHaveCount(0);
  expect(await meetingsOf(id)).toEqual(['RESCHEDULED', 'marcada']);
});

test('Sem Perfil avisa e cancela a reunião marcada, na ficha e no Pipeline', async ({ page }) => {
  const id = await leadComReunioes('Sem Perfil da Ficha', [26]);
  const outro = await leadComReunioes('Sem Perfil do Pipeline', [27]);
  await login(page, 'ale@npac.com.br');
  await page.goto(`/leads/${id}`);
  const aviso = page.getByText(/^A reunião marcada será cancelada: /).filter({ visible: true });
  await moverPara(page, 'Sem Perfil', aviso);
  await page.screenshot({ path: 'test-results/sem-perfil-ficha.png' });
  await page
    .getByLabel('Motivo', { exact: true })
    .filter({ visible: true })
    .selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Mover', exact: true }).click();
  await expect(page.getByText(/^Sem Perfil ·/)).toBeVisible();
  expect(await meetingsOf(id)).toEqual(['cancelada']);
  expect(await stageOf(id)).toBe('PERDIDO');

  await page.goto('/pipeline');
  const card = page
    .locator('article', { hasText: 'Sem Perfil do Pipeline' })
    .filter({ visible: true });
  const janela = page.getByRole('dialog', { name: /^Mover Sem Perfil do Pipeline para/ });
  await expect(async () => {
    await card.getByRole('combobox').selectOption({ label: 'Sem Perfil' });
    await expect(janela).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(janela.getByText(/^A reunião marcada será cancelada: /)).toBeVisible();
  await page.screenshot({ path: 'test-results/sem-perfil-pipeline.png' });
  await janela.getByLabel('Motivo', { exact: true }).selectOption({ index: 1 });
  await janela.getByRole('button', { name: 'Mover', exact: true }).click();
  await expect(janela).toBeHidden();
  expect(await meetingsOf(outro)).toEqual(['cancelada']);
});

test('closer: cancelar ou mover para Sem Perfil sai da ficha', async ({ page }) => {
  const cancelou = await leadComReunioes('Closer Cancelou', [26]);
  const perdeu = await leadComReunioes('Closer Perdeu', [27]);
  await login(page, 'sonia@npac.com.br');

  // Sem outra reunião com o lead, o closer deixa de vê-lo: volta ao Pipeline, não a um 404.
  await page.goto(`/leads/${cancelou}`);
  await expect(async () => {
    if (!page.url().includes('/pipeline'))
      await reunioes(page)
        .getByRole('button', { name: 'Cancelar reunião' })
        .click({ timeout: 1000 });
    await page.waitForURL(/\/pipeline/, { timeout: 2000 });
  }).toPass();
  expect(await stageOf(cancelou)).toBe('EM_FOLLOW');

  await page.goto(`/leads/${perdeu}`);
  await moverPara(
    page,
    'Sem Perfil',
    page.getByText(/^A reunião marcada será cancelada: /).filter({ visible: true }),
  );
  await page
    .getByLabel('Motivo', { exact: true })
    .filter({ visible: true })
    .selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Mover', exact: true }).click();
  await page.waitForURL(/\/pipeline/);
  expect(await stageOf(perdeu)).toBe('PERDIDO');
  expect(await meetingsOf(perdeu)).toEqual(['cancelada']);
});

// NPAC-108 (Igor, 03/12/2026, "1A"): quando é o closer que marca, ele mesmo põe a nova data.
test('closer marca Remarcado: põe só a nova data e a reunião fica com ele', async ({ page }) => {
  const id = await leadComReunioes('Closer Remarcou', [-2]);
  await login(page, 'sonia@npac.com.br');
  await page.goto(`/leads/${id}`);
  const janela = page.getByRole('dialog', { name: 'Remarcar reunião' });
  await clicarAte(reunioes(page).getByRole('button', { name: 'Remarcado', exact: true }), janela);
  await expect(janela.getByRole('combobox')).toHaveCount(0);
  await janela.getByLabel('Data e hora da reunião (Brasília)').fill(amanha());
  await janela.getByRole('button', { name: 'Salvar' }).click();
  await expect(janela).toBeHidden();
  await expect(page.getByText(/^Agendado do Follow ·/)).toBeVisible();
  expect(await meetingsOf(id)).toEqual(['RESCHEDULED', 'marcada']);
  const [nova] = await owner<{ username: string }[]>`
    select u.username from meetings m join "user" u on u.id = m.closer_id
    where m.lead_id = ${id} and m.outcome is null`;
  expect(nova!.username).toBe('sonia');
});

test('closer: com a nova reunião já marcada com outro closer, Remarcado não pede data', async ({
  page,
}) => {
  const id = await leadComReunioes('Já Remarcaram', [-2, 30]);
  await owner`
    update meetings set closer_id = (select id from "user" where username = 'ronaldo')
    where lead_id = ${id} and scheduled_at > now()`;
  await login(page, 'sonia@npac.com.br');
  await page.goto(`/leads/${id}`);
  await clicarAte(
    reunioes(page).getByRole('button', { name: 'Remarcado', exact: true }),
    reunioes(page).getByText('Remarcada', { exact: true }),
  );
  await expect(page.getByRole('dialog', { name: 'Remarcar reunião' })).toHaveCount(0);
  expect(await meetingsOf(id)).toEqual(['RESCHEDULED', 'marcada']);
});
