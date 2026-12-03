import { expect, test, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

/**
 * Balões do ganho no Dashboard de quem tem venda ou reunião que não paga: boleto (NPAC-96) e o próprio
 * lead (NPAC-98). O balão dizia "Nenhuma venda feita no período" para quem tinha venda.
 */
const owner = ownerSql(E2E_DB);
const WIDTHS = [375, 768, 1024, 1440] as const;
const SEM_VENDA = 'Nenhuma venda feita no período';
const SEM_VALOR = 'Nenhuma venda com valor a receber no período';

const leads: string[] = [];
test.beforeEach(async () => {
  await owner`truncate rate_limit`;
});
test.afterEach(async () => {
  await owner`update deals set reversed_at = now(), reversed_by = created_by where lead_id = any(${leads}::uuid[]) and reversed_at is null`;
  await owner`update leads set deleted_at = now() where id = any(${leads}::uuid[])`;
  await owner`update "user" set can_prospect = false where email = 'sonia@npac.com.br'`;
  leads.length = 0;
});
test.afterAll(async () => closeTestConnections());

async function login(page: Page, usuario: string) {
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(usuario);
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL(/\/dashboard/);
}

/** Lead de quem está logado, com a reunião da Sônia já realizada. */
async function leadComReuniao(page: Page, name: string) {
  const res = await page.request.post('/api/leads', {
    data: {
      name,
      instagram: `@semvalor.${Date.now()}`,
      incomeBand: 'R8_15K',
      source: 'BIO',
    },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const id = ((await res.json()) as { id: string }).id;
  leads.push(id);
  const [s] = await owner<{ id: string }[]>`
    select id from "user" where email = 'sonia@npac.com.br'`;
  const feita = await page.request.post('/api/meetings/done', {
    data: {
      leadId: id,
      closerId: s!.id,
      scheduledAt: new Date(Date.now() - 60_000).toISOString(),
      origin: 'DIRETO',
    },
  });
  expect(feita.ok(), await feita.text()).toBe(true);
  return { id, sonia: s!.id };
}

const versao = async (id: string) =>
  (await owner<{ version: number }[]>`select version from leads where id = ${id}`)[0]!.version;
const produto = async () =>
  (await owner<{ id: string }[]>`select id from products where code = 'NACAO_PADRAO'`)[0]!.id;
const venda = (page: Page) => page.locator('[data-card="sale-bonus"]');
const reuniao = (page: Page) => page.locator('[data-card="meeting-value"]');

async function fotos(page: Page, nome: string) {
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    await venda(page).scrollIntoViewIfNeeded();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      `${nome} ${w}px sem rolagem lateral`,
    ).toBe(true);
    await venda(page).screenshot({ path: `test-results/${nome}-venda-${w}.png` });
    await reuniao(page).screenshot({ path: `test-results/${nome}-reuniao-${w}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

test('SDR só com venda no boleto lê que nenhuma tem valor a receber', async ({ page }) => {
  await login(page, 'igor');
  // Sem venda nenhuma, a frase de sempre.
  await expect(venda(page).getByText(SEM_VENDA, { exact: true })).toBeVisible();
  const { id } = await leadComReuniao(page, 'Lead do boleto sem valor');
  const r = await page.request.post(`/api/leads/${id}/sale-mark`, {
    data: { version: await versao(id), productId: await produto(), method: 'BANK_SLIP' },
  });
  expect(r.ok(), await r.text()).toBe(true);
  await page.goto('/dashboard');
  await expect(venda(page).getByText(SEM_VALOR, { exact: true })).toBeVisible();
  await expect(venda(page).getByText(SEM_VENDA, { exact: true })).toHaveCount(0);
  // A reunião paga: o balão dela fica como estava.
  await expect(reuniao(page)).toContainText('1 realizada');
  await expect(reuniao(page)).not.toContainText('sem valor a receber');
});

test('SDR e Closer com a venda do próprio lead marcada e ainda não registrada lê a mesma frase', async ({
  page,
}) => {
  await owner`update "user" set can_prospect = true where email = 'sonia@npac.com.br'`;
  await login(page, 'sonia');
  await expect(venda(page).getByText(SEM_VENDA, { exact: true })).toBeVisible();
  const { id } = await leadComReuniao(page, 'Lead próprio a registrar');
  const r = await page.request.post(`/api/leads/${id}/sale-mark`, {
    data: { version: await versao(id), productId: await produto(), method: 'PIX' },
  });
  expect(r.ok(), await r.text()).toBe(true);
  await page.goto('/dashboard');
  await expect(venda(page).getByText(SEM_VALOR, { exact: true })).toBeVisible();
  await expect(venda(page).getByText(SEM_VENDA, { exact: true })).toHaveCount(0);
  await fotos(page, 'venda-a-registrar');
});

test('SDR e Closer só com o próprio lead lê que a venda e a reunião não têm valor a receber', async ({
  page,
}) => {
  await owner`update "user" set can_prospect = true where email = 'sonia@npac.com.br'`;
  await login(page, 'sonia');
  const { id, sonia } = await leadComReuniao(page, 'Lead próprio sem valor');
  const r = await page.request.post('/api/finance/deals', {
    data: {
      leadId: id,
      productId: await produto(),
      closerId: sonia,
      version: await versao(id),
      totalCents: 250_000,
      method: 'PIX',
      requestKey: crypto.randomUUID(),
    },
  });
  expect(r.ok(), await r.text()).toBe(true);
  await page.goto('/dashboard');
  await expect(venda(page).getByText(SEM_VALOR, { exact: true })).toBeVisible();
  await expect(reuniao(page)).toContainText('1 realizada nos seus leads, sem valor a receber');
  await fotos(page, 'venda-sem-valor');
});
