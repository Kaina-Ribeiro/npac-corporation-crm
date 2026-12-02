import { expect, test, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

/**
 * NPAC-92: o "Abrir no CRM" do Telegram abre o navegador do próprio Telegram, sem a sessão do CRM.
 * O login tem de levar à tela do aviso, não à tela inicial do cargo.
 */
const owner = ownerSql(E2E_DB);

test.beforeEach(async () => {
  await owner`truncate rate_limit`;
});
test.afterAll(async () => closeTestConnections());

async function entrar(page: Page, usuario: string) {
  await page.getByLabel('Usuário', { exact: true }).fill(usuario);
  await page.getByLabel('Senha', { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
}

test('link de aviso sem sessão: depois do login abre a tela do aviso', async ({ page }) => {
  await page.goto('/avisos');
  await page.waitForURL(/\/login\?volta=%2Favisos$/);
  await entrar(page, 'ale');
  await page.waitForURL(/\/avisos$/);
  await expect(page.getByRole('heading', { name: 'Avisos', level: 1 })).toBeVisible();
});

test('no Acompanhamento, volta à tela do módulo pela tela de entrada dele', async ({ page }) => {
  await page.goto('/acompanhamento/mentorados');
  await page.waitForURL(/\/login\/acompanhamento\?volta=%2Facompanhamento%2Fmentorados$/);
  await entrar(page, 'duda');
  await page.waitForURL(/\/acompanhamento\/mentorados$/);
});

test('endereço de outro site no "volta" é ignorado: o login leva à tela do cargo', async ({
  page,
}) => {
  await page.goto('/login?volta=%2F%2Fexemplo.com%2Favisos');
  await entrar(page, 'ale');
  await page.waitForURL(/\/dashboard/);
  expect(new URL(page.url()).host).not.toBe('exemplo.com');
});

test('quem já está logado e abre o login com "volta" segue direto para a tela', async ({
  page,
}) => {
  await page.goto('/login');
  await entrar(page, 'ale');
  await page.waitForURL(/\/dashboard/);
  await page.goto('/login?volta=%2Favisos');
  await page.waitForURL(/\/avisos$/);
});
