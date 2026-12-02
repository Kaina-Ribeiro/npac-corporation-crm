import { expect, test, type Locator, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

/**
 * NPAC-96 (Igor, 01/12/2026, "1C, 2A, 3A, 4A"): venda no boleto não dá a renda extra do SDR, só o
 * valor da reunião realizada. O "Marcar venda" pede a forma de pagamento; no boleto, a venda conta
 * para o SDR e fica fora do "Valor a receber por venda feita".
 */
const owner = ownerSql(E2E_DB);
const WIDTHS = [375, 768, 1024, 1440] as const;

test.beforeEach(async () => {
  await owner`truncate rate_limit`;
});
// O lead fica em "Venda a registrar" da Sônia: sai no fim para não contar no Hoje e no Pipeline de outros testes.
const created: string[] = [];
test.afterEach(async () => {
  if (created.length)
    await owner`update leads set deleted_at = now() where id = any(${created}::uuid[])`;
  created.length = 0;
});
test.afterAll(async () => closeTestConnections());

async function login(page: Page, usuario: string) {
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(usuario);
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL(/\/dashboard/);
}

async function shots(page: Page, file: string, alvo: Locator) {
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    // No celular a barra de baixo cobre o fim da tela: o formulário fica no meio.
    await alvo.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      `${file} ${w}px sem rolagem lateral`,
    ).toBe(true);
    await page.screenshot({ path: `test-results/${file}-${w}.png`, animations: 'disabled' });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

type Painel = { metrics: { sales: number }; saleBonus: { cents: number; count: number } };
const painel = async (page: Page) =>
  (await (
    await page.request.post('/api/reports/search', { data: { period: 'MONTH' } })
  ).json()) as Painel;

test('SDR marca a venda no boleto: aviso no formulário, a venda conta e a renda extra não', async ({
  page,
}) => {
  await owner`update products set sdr_bonus_cents = 1000 where code = 'NACAO_PADRAO'`;
  await login(page, 'murilo');
  const antes = await painel(page);

  // Lead do Murilo com reunião da Sônia já realizada.
  const res = await page.request.post('/api/leads', {
    data: {
      name: 'Lead da venda no boleto',
      instagram: `@boleto.${Date.now()}`,
      incomeBand: 'R8_15K',
      source: 'BIO',
    },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const id = ((await res.json()) as { id: string }).id;
  created.push(id);
  await owner`insert into meetings (lead_id, closer_id, scheduled_at, origin, outcome, outcome_at, created_by)
    select ${id}, c.id, now() - interval '2 hours', 'DIRETO', 'DONE', now() - interval '1 hour', s.id
    from "user" c, "user" s where c.email = 'sonia@npac.com.br' and s.email = 'murilo@npac.com.br'`;

  await page.goto(`/leads/${id}`);
  const reunioes = page.locator('section', {
    has: page.getByRole('heading', { name: 'Reuniões' }),
  });
  await reunioes.getByRole('button', { name: 'Marcar venda', exact: true }).click();
  const form = page.getByRole('form', { name: 'Marcar venda' });
  await form.getByLabel('Produto vendido', { exact: true }).selectOption({ label: 'Nação Padrão' });
  const forma = form.getByLabel('Forma de pagamento', { exact: true });
  // Começa sem forma escolhida: o SDR tem de escolher.
  await expect(forma).toHaveValue('');
  const formas = (await forma.locator('option').allTextContents()).map((t) => t.trim());
  expect(formas).toEqual([
    'Escolha a forma de pagamento',
    'Pix',
    'Cartão',
    'Boleto parcelado',
    'Parcial: já pago + parcelas',
  ]);
  const aviso = form.getByText('No boleto, a venda conta, mas sem a renda extra do SDR.');
  await expect(aviso).toHaveCount(0);
  await forma.selectOption('BANK_SLIP');
  await expect(aviso).toBeVisible();
  await shots(page, 'boleto-marcar', form);
  await form.getByRole('button', { name: 'Marcar venda', exact: true }).click();
  await expect(page.getByText('Venda a registrar', { exact: true }).first()).toBeVisible();

  const [m] = await owner<{ bonus: number; forma: string }[]>`
    select bonus_cents as bonus, method as forma from sdr_sale_marks
    where lead_id = ${id} and canceled_at is null`;
  expect(m).toEqual({ bonus: 0, forma: 'BANK_SLIP' });
  // A venda conta para o SDR; o balão da renda extra não muda.
  const depois = await painel(page);
  expect(depois.metrics.sales).toBe(antes.metrics.sales + 1);
  expect(depois.saleBonus).toMatchObject({
    cents: antes.saleBonus.cents,
    count: antes.saleBonus.count,
  });
});
