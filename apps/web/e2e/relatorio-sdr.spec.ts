import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

// NPAC-95 (Igor, 01/12/2026): o relatório do SDR sai em Excel. O SDR baixa o dele; a liderança, o de um SDR ou o da
// equipe toda; o closer segue com o CSV do período.
const owner = ownerSql(E2E_DB);

test.beforeEach(async () => {
  await owner`truncate rate_limit`;
});
test.afterAll(async () => closeTestConnections());

async function entrar(page: Page, usuario: string) {
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(usuario);
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
  await page.goto('/relatorios');
}
const botao = (page: Page, nome: string) =>
  page.getByRole('button', { name: nome, exact: true }).filter({ visible: true });

async function baixar(page: Page, nome: string) {
  const download = page.waitForEvent('download');
  await botao(page, nome).click();
  const arquivo = await download;
  const bytes = readFileSync((await arquivo.path())!);
  return { nome: arquivo.suggestedFilename(), zip: bytes.subarray(0, 2).toString() === 'PK' };
}

test('o SDR baixa o próprio relatório em Excel, sem o CSV do período', async ({ page }) => {
  await entrar(page, 'ale');
  await expect(botao(page, 'Exportar relatório do período')).toHaveCount(0);
  const r = await baixar(page, 'Exportar meu relatório (Excel)');
  expect(r.nome).toMatch(/^relatorio-sdr-ale-\d{4}-\d{2}-\d{2}\.xlsx$/);
  expect(r.zip).toBe(true);
});

test('a liderança baixa o da equipe e, com um SDR escolhido, o dele', async ({ page }) => {
  await entrar(page, 'ronaldo');
  await expect(botao(page, 'Exportar relatório do período')).toBeVisible();
  const equipe = await baixar(page, 'Exportar relatório da equipe (Excel)');
  expect(equipe.nome).toMatch(/^relatorio-equipe-\d{4}-\d{2}-\d{2}\.xlsx$/);
  expect(equipe.zip).toBe(true);
  await page
    .getByLabel('SDR do relatório')
    .filter({ visible: true })
    .selectOption({ label: 'Ale' });
  const sdr = await baixar(page, 'Exportar relatório do SDR (Excel)');
  expect(sdr.nome).toMatch(/^relatorio-sdr-ale-/);
});

test('o closer não tem o relatório do SDR, só o CSV do período', async ({ page }) => {
  await entrar(page, 'sonia');
  await expect(botao(page, 'Exportar relatório do período')).toBeVisible();
  await expect(page.getByRole('button', { name: /\(Excel\)$/ })).toHaveCount(0);
});
