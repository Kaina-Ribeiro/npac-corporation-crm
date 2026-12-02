import { expect, test, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

// NPAC-86 (Gabriel, 30/11/2026): sem a renda, o lead sai de Criando Relacionamento também para Em
// follow-up e Sem Perfil, "assim se o lead não responder podemos marcar um novo follow". As outras
// etapas seguem com "(informe a renda)". O cadastro continua só em Criando Relacionamento.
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
  await page.waitForURL(/\/dashboard/);
}

test('ficha: lead sem renda vai para Em follow-up e Sem Perfil; o resto fica travado', async ({
  page,
}) => {
  await login(page, 'ale@npac.com.br');
  const res = await page.request.post('/api/leads', {
    data: {
      name: 'Lead sem renda follow',
      instagram: `@sem.renda.${Date.now()}`,
      incomeBand: 'DESCOBRINDO',
      source: 'BIO',
    },
  });
  expect(res.ok()).toBe(true);
  const id = ((await res.json()) as { id: string }).id;
  await page.goto(`/leads/${id}`);
  const move = page.getByLabel('Mover para', { exact: true });
  await expect(move.locator('option[value="EM_FOLLOW"]')).toBeEnabled();
  await expect(move.locator('option[value="PERDIDO"]')).toBeEnabled();
  for (const key of ['AGENDADO_DIRETO', 'AGENDADO_FOLLOW', 'AGENDOU_PAGAMENTO'])
    await expect(move.locator(`option[value="${key}"]`)).toBeDisabled();
  await expect(move.locator('option[value="AGENDADO_DIRETO"]')).toHaveText(
    'Agendado Direto (informe a renda)',
  );
  for (const largura of [1440, 375]) {
    await page.setViewportSize({ width: largura, height: largura < 768 ? 812 : 900 });
    await page.screenshot({ path: `test-results/npac-86-ficha-${largura}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });

  await move.selectOption('EM_FOLLOW');
  await expect(page.getByText('Em Follow-up · Descobrindo renda · SDR Ale')).toBeVisible();

  // Sem Perfil pede o motivo, como sempre.
  await move.selectOption('PERDIDO');
  const mover = page.locator('form', { has: move });
  await mover.getByLabel('Motivo', { exact: true }).selectOption('NAO_RESPONDEU');
  await mover.getByRole('button', { name: 'Mover', exact: true }).click();
  await expect(page.getByText('Sem Perfil · Descobrindo renda · SDR Ale')).toBeVisible();
});

// Igor, 30/11/2026, "8A": no cadastro também.
test('cadastro: lead novo sem renda entra em Em follow-up; Agendado fica travado', async ({
  page,
}) => {
  await login(page, 'ale@npac.com.br');
  await page.goto('/leads/new');
  const stage = page.getByLabel('Etapa', { exact: true });
  await stage.selectOption('EM_FOLLOW');
  await page.getByLabel('Faixa de renda', { exact: true }).selectOption('DESCOBRINDO');
  // Escolher Descobrindo renda não tira o lead de Em follow-up.
  await expect(stage).toHaveValue('EM_FOLLOW');
  await expect(stage.locator('option[value="PERDIDO"]')).toBeEnabled();
  await expect(stage.locator('option[value="AGENDADO_DIRETO"]')).toBeDisabled();
  await expect(stage.locator('option[value="AGENDADO_DIRETO"]')).toHaveText(
    'Agendado Direto (informe a renda)',
  );
  await page.getByLabel('Nome', { exact: true }).fill('Lead sem renda no cadastro');
  await page.getByLabel('Instagram', { exact: true }).fill(`@sem.renda.cad.${Date.now()}`);
  await page.getByLabel('Origem', { exact: true }).selectOption('BIO');
  await page.getByRole('button', { name: 'Cadastrar lead', exact: true }).click();
  await page.waitForURL(/\/leads\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Em Follow-up · Descobrindo renda · SDR Ale')).toBeVisible();
});
