import { expect, test, type Page } from '@playwright/test';
import { rotuloMes, somarMes } from '@npac/shared/dashboard-mes';
import { brasiliaDay } from '@npac/shared/screen-prefs';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

// NPAC-88 (Igor, 30/11/2026, "1A, 2A"): "Outro mês" no Dashboard escolhe um mês já fechado. A lista
// vai até o primeiro mês com dado (1A); o mês escolhido vale no mesmo dia e, no dia seguinte, o
// Dashboard abre no mês atual (2A). Capturas: CAPTURAS=<pasta> … e2e/dashboard-mes.spec.ts.
const owner = ownerSql(E2E_DB);
const PASTA = process.env.CAPTURAS;
const hoje = brasiliaDay();
const atual = hoje.slice(0, 7);
const passado = somarMes(atual, -1);
const retrasado = somarMes(atual, -2);
const nome = `Lead do mês retrasado ${Date.now()}`;

async function login(page: Page, usuario: string) {
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(usuario);
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL(/\/dashboard/);
}

/** Leads criados no mês (dias de Brasília) que a liderança enxerga: todos. */
async function leadsNoMes(mes: string, sdr?: string) {
  const [r] = await owner<{ n: string }[]>`
    select count(*) as n from leads l join "user" u on u.id = l.sdr_id
    where l.deleted_at is null and l.created_at >= ${`${mes}-01T00:00:00-03:00`}
      and l.created_at < ${`${somarMes(mes, 1)}-01T00:00:00-03:00`}
      and (${sdr ?? null}::text is null or u.email = ${sdr ?? null})`;
  return Number(r!.n);
}

const outroMes = (page: Page) => page.getByRole('combobox', { name: 'Outro mês' });
const periodo = (page: Page) => page.getByRole('group', { name: 'Período' });
const leadsNovos = (page: Page) =>
  page.locator('article', { hasText: 'Leads novos' }).locator('p.text-3xl');
/** O "Hoje" no fim da linha dos balões pretos (texto do gráfico, não o botão). */
const hojeNoGrafico = (page: Page) => page.locator('svg text', { hasText: /^Hoje$/ });

test.beforeAll(async () => {
  await owner`
    insert into leads (name, instagram, income_band, source, tier, stage_id, sdr_id, created_by, created_at)
    select ${nome}, ${`mes.retrasado.${Date.now()}`}, 'R8_15K', 'BIO', 'P1', s.id, u.id, u.id,
           ${`${retrasado}-10T12:00:00-03:00`}
    from "user" u join pipeline_stages s on s.key = 'SONDAGEM' where u.email = 'ale@npac.com.br'`;
});
test.beforeEach(async () => {
  await owner`truncate rate_limit`;
});
test.afterAll(async () => {
  await owner`delete from leads where name = ${nome}`;
  await closeTestConnections();
});

test('a liderança escolhe um mês fechado, recarrega e no dia seguinte volta ao mês atual', async ({
  page,
  context,
}) => {
  await login(page, 'ana');
  const select = outroMes(page);
  await expect(select).toBeVisible();
  // 1A: do mês passado até o primeiro com dado, o mais recente primeiro.
  const opcoes = await select
    .locator('option:not([value=""])')
    .evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  expect(opcoes.slice(0, 2)).toEqual([passado, retrasado]);
  await expect(hojeNoGrafico(page).first()).toBeVisible();

  await select.selectOption(retrasado);
  await expect(select).toHaveValue(retrasado);
  await expect(select).toBeEnabled();
  for (const b of await periodo(page).getByRole('button').all())
    await expect(b).toHaveAttribute('aria-pressed', 'false');
  await expect(leadsNovos(page)).toHaveText(String(await leadsNoMes(retrasado)));
  // Mês fechado: a linha termina no último dia do mês, sem o "Hoje".
  await expect(hojeNoGrafico(page)).toHaveCount(0);
  // Pré-vendas diz o mês escolhido no subtítulo.
  await expect(page.locator('section, article', { hasText: 'Pré-vendas' }).last()).toContainText(
    rotuloMes(retrasado, hoje),
  );

  // Mesmo dia: recarregar mantém o mês (2A).
  await page.reload();
  await expect(outroMes(page)).toHaveValue(retrasado);
  await expect(leadsNovos(page)).toHaveText(String(await leadsNoMes(retrasado)));

  if (PASTA)
    for (const width of [1440, 1024, 768]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${PASTA}/dashboard-mes-${width}.png` });
    }

  // Dia seguinte: o cookie com o dia de ontem não vale; o Dashboard abre no mês atual.
  const [cookie] = (await context.cookies()).filter((c) => c.name.startsWith('npac_f_dash_'));
  expect(decodeURIComponent(cookie!.value)).toContain(`mes=${retrasado}`);
  await context.addCookies([
    {
      ...cookie!,
      value: cookie!.value.replace(encodeURIComponent(hoje), encodeURIComponent('2000-01-01')),
    },
  ]);
  await page.reload();
  await expect(outroMes(page)).toHaveValue('');
  await expect(periodo(page).getByRole('button').last()).toHaveAttribute('aria-pressed', 'true');
  await expect(leadsNovos(page)).toHaveText(String(await leadsNoMes(atual)));
});

test('voltar ao mês atual pelo botão do mês', async ({ page }) => {
  await login(page, 'ana');
  await outroMes(page).selectOption(passado);
  await expect(outroMes(page)).toHaveValue(passado);
  await expect(outroMes(page)).toBeEnabled();
  await periodo(page).getByRole('button').last().click();
  await expect(periodo(page).getByRole('button').last()).toHaveAttribute('aria-pressed', 'true');
  await expect(outroMes(page)).toHaveValue('');
  await expect(hojeNoGrafico(page).first()).toBeVisible();
});

test('o SDR vê os meses e os números dele', async ({ page }) => {
  await login(page, 'ale');
  await outroMes(page).selectOption(retrasado);
  await expect(outroMes(page)).toHaveValue(retrasado);
  await expect(leadsNovos(page)).toHaveText(String(await leadsNoMes(retrasado, 'ale@npac.com.br')));
  await expect(page.getByText('Valor a receber por reunião realizada').first()).toBeVisible();
  await expect(hojeNoGrafico(page)).toHaveCount(0);
});
