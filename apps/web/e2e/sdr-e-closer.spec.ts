import { expect, test, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

// NPAC-90 (Igor, 30/11/2026, "1A, 2A"): a pessoa é SDR e Closer ao mesmo tempo sem virar Head. O
// Igor pediu pelo Murilo; aqui a Sônia (Closer) atua também como SDR.
const owner = ownerSql(E2E_DB);

test.beforeEach(async () => {
  await owner`truncate rate_limit`;
});
test.afterEach(async () => {
  await owner`update "user" set can_prospect = false where email = 'sonia@npac.com.br'`;
});
test.afterAll(async () => closeTestConnections());

async function login(page: Page, usuario: string) {
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(usuario);
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL(/\/dashboard/);
}

const menu = (page: Page) => page.getByRole('navigation', { name: 'Navegação lateral' });

test('a Diretoria marca "Atua como SDR" no Closer, e a pessoa cadastra lead e vê o ganho de SDR', async ({
  page,
  browser,
}) => {
  await login(page, 'diretor');
  await menu(page).getByRole('link', { name: 'Admin', exact: true }).click();
  await page.waitForURL(/\/admin/);
  const caixa = page.getByLabel('Atua como SDR para Sônia');
  await expect(caixa).not.toBeChecked();
  await caixa.check();
  await expect(page.getByText('Sônia agora atua como SDR')).toBeVisible();
  // Closer tem só a caixa de SDR; o cargo continua Closer.
  await expect(page.getByLabel('Atua como Closer para Sônia')).toHaveCount(0);
  await expect(page.getByLabel('Cargo de Sônia')).toHaveValue('CLOSER');
  const linha = page.getByRole('listitem').filter({ hasText: 'sonia@npac.com.br' });
  await linha.screenshot({ path: 'test-results/sdr-e-closer-admin.png' });
  // A caixa cabe na linha do celular ao computador, sem rolar para o lado.
  for (const largura of [375, 768, 1024]) {
    await page.setViewportSize({ width: largura, height: 900 });
    await expect(caixa).toBeVisible();
    const sobra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(sobra, `rolagem lateral em ${largura}px`).toBeLessThanOrEqual(0);
    await linha.screenshot({ path: `test-results/sdr-e-closer-admin-${largura}.png` });
  }

  const ctx = await browser.newContext();
  const sonia = await ctx.newPage();
  await login(sonia, 'sonia');
  // Dashboard do closer com os balões do que ganha como SDR.
  await expect(sonia.getByText('Vendido', { exact: true }).first()).toBeVisible();
  await expect(
    sonia.getByText('Valor a receber por reunião realizada', { exact: true }).first(),
  ).toBeVisible();
  await expect(
    sonia.getByText('Valor a receber por venda feita', { exact: true }).first(),
  ).toBeVisible();
  await sonia.screenshot({ path: 'test-results/sdr-e-closer-dashboard.png', fullPage: true });
  await sonia.setViewportSize({ width: 375, height: 812 });
  await sonia.screenshot({ path: 'test-results/sdr-e-closer-dashboard-375.png', fullPage: true });
  await sonia.setViewportSize({ width: 1280, height: 900 });
  // Cadastra lead, como SDR.
  await menu(sonia).getByRole('link', { name: 'Leads', exact: true }).click();
  await sonia.waitForURL(/\/leads/);
  await expect(
    sonia.getByRole('link', { name: 'Novo lead' }).filter({ visible: true }),
  ).toBeVisible();
  await ctx.close();
});

test('o link da novidade abre Admin → Usuários, mesmo com outra aba lembrada', async ({ page }) => {
  await login(page, 'diretor');
  await page.goto('/admin');
  await page.getByRole('tab', { name: 'Etapas' }).click();
  await expect(page.getByRole('tab', { name: 'Etapas' })).toHaveAttribute('aria-selected', 'true');
  // A aba lembrada é Etapas; o link pede Usuários.
  await page.goto('/admin?aba=usuarios');
  await expect(page.getByRole('tab', { name: 'Usuários' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  // E vira a lembrada: abrir o Admin pelo menu continua em Usuários.
  await page.goto('/admin');
  await expect(page.getByRole('tab', { name: 'Usuários' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});
