import { expect, test, type Locator, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

// NPAC-87 (Igor, 30/11/2026, "11C, 12A, 13A, 14B"): a liderança marca, em Admin → Etapas, para que serve
// a etapa que criou. A "Ligações" recebe o "Ligar para a pessoa" do Concluir tarefa e aceita lead sem renda.
const owner = ownerSql(E2E_DB);
const KEY = 'C_E2E87001';

test.beforeEach(async () => {
  await owner`truncate rate_limit`;
});
test.afterAll(async () => {
  await owner`update leads set stage_id = (select id from pipeline_stages where key = 'SONDAGEM')
    where stage_id = (select id from pipeline_stages where key = ${KEY})`;
  await owner`delete from pipeline_stages where key = ${KEY}`;
  await closeTestConnections();
});

async function login(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(email.split('@')[0]!);
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL(/\/dashboard/);
}

const unico = () => `${Date.now()}${Math.floor(Math.random() * 1e6)}`;

/** Clica até a janelinha abrir (o clique antes da hidratação se perde). */
async function abrirJanelinha(page: Page, botao: Locator) {
  const janela = page.getByRole('dialog', { name: 'Concluir tarefa' });
  await expect(async () => {
    if (!(await janela.isVisible())) await botao.click({ timeout: 1000 });
    await expect(janela).toBeVisible({ timeout: 1000 });
  }).toPass();
  return janela;
}

test('Head marca a Ligações; "Ligar para a pessoa" leva o lead para ela', async ({ page }) => {
  await owner`delete from pipeline_stages where key = ${KEY}`;
  await owner`insert into pipeline_stages (key, label, position)
    values (${KEY}, 'Ligações', (select max(position) + 1 from pipeline_stages))`;

  // Admin → Etapas: as caixas só aparecem na etapa da liderança.
  await login(page, 'ronaldo@npac.com.br');
  await page.goto('/admin');
  await page.getByRole('tab', { name: 'Etapas' }).click();
  // A caixa da etapa: o `div` mais de dentro com o campo do nome dela e as opções.
  const card = page
    .locator('div', { has: page.getByLabel(new RegExp(`\\. ${KEY}$`)) })
    .filter({ has: page.getByLabel('Aceita lead sem renda') })
    .last();
  const ligar = card.getByLabel('“Ligar para a pessoa” leva para esta etapa');
  const semRenda = card.getByLabel('Aceita lead sem renda');
  await expect(page.getByLabel('“Ligar para a pessoa” leva para esta etapa')).toHaveCount(1);
  await ligar.check();
  await expect(ligar).toBeChecked();
  // O "Salvo" aparece no canto; o aviso do topo empurrava a tela e o clique seguinte errava a caixa.
  await expect(page.locator('.toast-region')).toContainText('Salvo');
  await expect(page.getByText('Etapa atualizada')).toHaveCount(0);
  await semRenda.check();
  await expect(semRenda).toBeChecked();
  for (const largura of [1440, 375]) {
    await page.setViewportSize({ width: largura, height: largura < 768 ? 812 : 900 });
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/npac-87-admin-etapas-${largura}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  const [s] = await owner<{ call_target: boolean; unknown_income: boolean }[]>`
    select call_target, unknown_income from pipeline_stages where key = ${KEY}`;
  expect(s).toEqual({ call_target: true, unknown_income: true });

  // SDR: Concluir tarefa → "Ligar para a pessoa" leva para Ligações.
  await page.context().clearCookies();
  await login(page, 'ale@npac.com.br');
  const sufixo = unico();
  const lead = await page.request.post('/api/leads', {
    data: {
      name: `Lead ligação ${sufixo}`,
      instagram: `@ligacao.${sufixo}`,
      incomeBand: 'R5_8K',
      source: 'BIO',
    },
  });
  expect(lead.ok()).toBe(true);
  const id = ((await lead.json()) as { id: string }).id;
  const titulo = `Ligar ${sufixo}`;
  expect(
    (
      await page.request.post(`/api/leads/${id}/tasks`, {
        data: { title: titulo, dueAt: new Date(Date.now() - 3_600_000).toISOString() },
      })
    ).ok(),
  ).toBe(true);
  await page.goto(`/leads/${id}`);
  const tarefas = page.locator('section', {
    has: page.getByRole('heading', { name: /^Tarefas$/ }),
  });
  const janela = await abrirJanelinha(
    page,
    tarefas.getByRole('button', { name: `Concluir ${titulo}` }),
  );
  await janela.getByLabel('O que aconteceu', { exact: true }).fill('Não atendeu, ligo amanhã');
  await janela.locator('label', { hasText: 'Ligar para a pessoa' }).click();
  const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(
    Date.now() + 86_400_000,
  );
  await janela
    .getByLabel('Data e hora da ligação (Brasília)', { exact: true })
    .fill(`${dia}T10:00`);
  await janela.getByRole('button', { name: 'Concluir', exact: true }).click();
  await expect(janela).toBeHidden();
  await expect(page.getByRole('heading', { level: 1 }).locator('+ p')).toContainText('Ligações');

  // Lead sem renda: Ligações aparece liberada no "Mover para".
  const semRendaLead = await page.request.post('/api/leads', {
    data: {
      name: `Lead sem renda ${sufixo}`,
      instagram: `@sr.${sufixo}`,
      incomeBand: 'DESCOBRINDO',
      source: 'BIO',
    },
  });
  const srId = ((await semRendaLead.json()) as { id: string }).id;
  await page.goto(`/leads/${srId}`);
  const mover = page.getByLabel('Mover para', { exact: true });
  await expect(mover.locator(`option[value="${KEY}"]`)).toBeEnabled();
  await expect(mover.locator('option[value="AGENDOU_PAGAMENTO"]')).toBeDisabled();
});
