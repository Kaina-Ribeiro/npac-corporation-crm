import { expect, test, type Locator, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

// NPAC-91 (Igor, 01/12/2026, "1A, 2A, 3A" e "1A, 2A, 3B"): no-show é resultado da reunião, não etapa.
// O SDR marca No-show e escolhe o próximo passo; o closer marca direto e o lead vai para Em follow-up;
// Realizada abre o "Mover para". O card do Pipeline mostra "No-show DD/MM" e não há coluna No-show.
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

const unico = () => `${Date.now()}${Math.floor(Math.random() * 1e6)}`;

/** Lead do Ale em Agendado Direto com uma reunião da Sônia que já passou, sem resultado. */
async function leadComReuniao(nome: string) {
  const [ale] = await owner<
    { id: string }[]
  >`select id from "user" where email = 'ale@npac.com.br'`;
  const [lead] = await owner<{ id: string }[]>`
    insert into leads (name, instagram, income_band, tier, source, sdr_id, stage_id, created_by)
    values (${nome}, ${`noshow.${unico()}`}, 'R8_15K', 'P1', 'BIO', ${ale!.id},
      (select id from pipeline_stages where key = 'AGENDADO_DIRETO'), ${ale!.id})
    returning id`;
  const [m] = await owner<{ scheduled_at: Date }[]>`
    insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by)
    select ${lead!.id}, c.id, date_trunc('minute', now()) - interval '2 hours', 'DIRETO', ${ale!.id}
    from "user" c where c.email = 'sonia@npac.com.br'
    returning scheduled_at`;
  const dia = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
  }).format(m!.scheduled_at);
  return { id: lead!.id, dia };
}

const stageOf = async (id: string) =>
  (
    await owner<{ key: string }[]>`
      select s.key from leads l join pipeline_stages s on s.id = l.stage_id where l.id = ${id}`
  )[0]!.key;

/** Amanhã às 10:00 de Brasília, no formato do campo. */
function amanha() {
  const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(
    Date.now() + 86_400_000,
  );
  return `${dia}T10:00`;
}

const section = (page: Page, title: RegExp) =>
  page.locator('section', { has: page.getByRole('heading', { name: title }) });

/** Clica até a reação aparecer (o clique antes da hidratação se perde). */
async function clicarAte(botao: Locator, depois: Locator) {
  await expect(async () => {
    if (!(await depois.isVisible())) await botao.click({ timeout: 1000 });
    await expect(depois).toBeVisible({ timeout: 1000 });
  }).toPass();
}

test('ficha: No-show pede o próximo passo e o lead vai para Em follow-up', async ({ page }) => {
  const { id, dia } = await leadComReuniao('Faltou na Ficha');
  await login(page, 'ale@npac.com.br');
  await page.goto(`/leads/${id}`);
  const reunioes = section(page, /^Reuniões$/);
  const janela = page.getByRole('dialog', { name: 'Próximo passo' });
  await clicarAte(reunioes.getByRole('button', { name: 'No-show', exact: true }), janela);
  // "Novo follow-up" já vem escolhido; fechar não salva nada.
  await expect(janela.getByRole('radio', { name: 'Novo follow-up' })).toBeChecked();
  await page.screenshot({ path: 'test-results/no-show-janela.png' });
  await janela.getByRole('button', { name: 'Cancelar' }).click();
  await expect(janela).toBeHidden();
  expect(await stageOf(id)).toBe('AGENDADO_DIRETO');

  await clicarAte(reunioes.getByRole('button', { name: 'No-show', exact: true }), janela);
  await janela.getByLabel('Nova data de contato (Brasília)').fill(amanha());
  await janela.getByRole('button', { name: 'Salvar' }).click();
  await expect(janela).toBeHidden();
  await expect(page.getByText(/^Em Follow-up ·/)).toBeVisible();
  await expect(reunioes.getByText('No-show', { exact: true })).toBeVisible();
  expect(await stageOf(id)).toBe('EM_FOLLOW');

  // Pipeline: sem a coluna No-show, e o card com a marca do dia.
  await page.goto('/pipeline');
  await expect(page.getByRole('heading', { name: /^No-Show/ })).toHaveCount(0);
  const card = page.locator('article', { hasText: 'Faltou na Ficha' }).filter({ visible: true });
  await expect(card.getByText(`No-show ${dia}`)).toBeVisible();
  await page.screenshot({ path: 'test-results/no-show-pipeline.png' });
});

test('ficha: Lead perdido leva para Sem Perfil', async ({ page }) => {
  const { id } = await leadComReuniao('Faltou e Desistiu');
  await login(page, 'ale@npac.com.br');
  await page.goto(`/leads/${id}`);
  const janela = page.getByRole('dialog', { name: 'Próximo passo' });
  await clicarAte(
    section(page, /^Reuniões$/).getByRole('button', { name: 'No-show', exact: true }),
    janela,
  );
  await janela.getByText('Lead perdido', { exact: true }).click();
  await expect(janela.getByText('O lead vai para Sem Perfil.')).toBeVisible();
  await janela.getByRole('button', { name: 'Salvar' }).click();
  await expect(janela).toBeHidden();
  await expect.poll(() => stageOf(id)).toBe('PERDIDO');
});

test('Hoje do closer: No-show marca direto e o lead vai para Em follow-up', async ({ page }) => {
  const { id } = await leadComReuniao('Faltou com a Sônia');
  await login(page, 'sonia@npac.com.br');
  await page.goto('/hoje');
  const row = page
    .locator('[data-lead-row]', { hasText: 'Faltou com a Sônia' })
    .filter({ visible: true })
    .first();
  const noShow = row.getByRole('button', { name: 'No-show', exact: true });
  await clicarAte(row.getByRole('button', { name: 'Ação rápida' }), noShow);
  await noShow.click();
  await expect(page.getByRole('dialog', { name: 'Próximo passo' })).toHaveCount(0);
  await expect.poll(() => stageOf(id)).toBe('EM_FOLLOW');
});

test('Realizada abre o "Mover para"; o lead fica no Agendado com o aviso', async ({ page }) => {
  const { id, dia } = await leadComReuniao('Veio na Reunião');
  await login(page, 'ale@npac.com.br');
  await page.goto(`/leads/${id}`);
  const aviso = page.getByText('Para onde vai o lead agora?');
  await clicarAte(
    section(page, /^Reuniões$/).getByRole('button', { name: 'Realizada', exact: true }),
    aviso,
  );
  await expect(page.getByLabel('Mover para', { exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Agora não' }).click();
  // Continua no Agendado: o aviso fica (com o dia), sem o "Agora não".
  await expect(page.getByText(`Reunião realizada em ${dia}.`)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Agora não' })).toHaveCount(0);
  expect(await stageOf(id)).toBe('AGENDADO_DIRETO');
  await page.screenshot({ path: 'test-results/realizada-mover-para.png' });

  await page.goto('/pipeline');
  const card = page.locator('article', { hasText: 'Veio na Reunião' }).filter({ visible: true });
  await expect(card.getByText(`Reunião realizada ${dia}`)).toBeVisible();
});

test('capturas: janelinha e aviso em 375, 768, 1024 e 1440 px, sem rolar para o lado', async ({
  page,
}) => {
  const { id } = await leadComReuniao('Capturas do No-show');
  await login(page, 'ale@npac.com.br');
  for (const largura of [375, 768, 1024, 1440]) {
    await page.setViewportSize({ width: largura, height: largura < 768 ? 812 : 900 });
    await page.goto(`/leads/${id}`);
    const janela = page.getByRole('dialog', { name: 'Próximo passo' });
    await clicarAte(
      section(page, /^Reuniões$/).getByRole('button', { name: 'No-show', exact: true }),
      janela,
    );
    await janela.getByText('Remarcar reunião', { exact: true }).click();
    await expect(janela.getByRole('radio', { name: 'Remarcar reunião' })).toBeChecked();
    await expect(janela.getByLabel('Closer da reunião')).toBeVisible();
    const caixa = await janela.boundingBox();
    expect(caixa!.x).toBeGreaterThanOrEqual(0);
    expect(caixa!.x + caixa!.width).toBeLessThanOrEqual(largura);
    await page.screenshot({
      path: `test-results/no-show-janela-${largura}.png`,
      animations: 'disabled',
    });
    await janela.getByRole('button', { name: 'Cancelar' }).click();
    await expect(janela).toBeHidden();
    const lateral = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(lateral, `rolagem lateral em ${largura}`).toBeLessThanOrEqual(0);
  }
});

test('Hoje: Realizada pergunta para onde vai o lead; "Mover para" abre a ficha no campo', async ({
  page,
}) => {
  const { id } = await leadComReuniao('Veio pelo Hoje');
  await login(page, 'ale@npac.com.br');
  await page.goto('/hoje');
  const row = page
    .locator('[data-lead-row]', { hasText: 'Veio pelo Hoje' })
    .filter({ visible: true })
    .first();
  const realizada = row.getByRole('button', { name: 'Realizada', exact: true });
  await clicarAte(row.getByRole('button', { name: 'Ação rápida' }), realizada);
  await realizada.click();
  const janela = page.getByRole('dialog', { name: 'Reunião realizada' });
  await expect(janela.getByText('Para onde vai o lead agora?')).toBeVisible();
  await janela.getByRole('button', { name: 'Mover para' }).click();
  await page.waitForURL(new RegExp(`/leads/${id}$`));
  await expect(page.getByLabel('Mover para', { exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Agora não' })).toBeVisible();
  expect(await stageOf(id)).toBe('AGENDADO_DIRETO');
});
