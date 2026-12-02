import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

// NPAC-94 (Igor, 01/12/2026): importar leads de uma planilha, "o mais importante nome e telefone apenas". Com
// `CAPTURAS=<pasta>`, fotografa os 3 passos em 375, 768, 1024 e 1440 px.
const owner = ownerSql(E2E_DB);
const marca = `E2E Importa ${Date.now().toString(36)}`;
const fone = (n: number) => `119${String((Date.now() + n) % 1e8).padStart(8, '0')}`;

test.beforeEach(async () => {
  await owner`truncate rate_limit`;
});
test.afterAll(async () => {
  const ids = owner`select id from leads where name like ${`${marca}%`}`;
  await owner`delete from notifications where timeline_id in (select id from lead_timeline where lead_id in (${ids}))`;
  await owner`delete from lead_timeline where lead_id in (${ids})`;
  await owner`delete from leads where name like ${`${marca}%`}`;
  await closeTestConnections();
});

async function entrar(page: Page, usuario: string) {
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(usuario);
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}
const csv = (linhas: string[]) => ({
  name: 'lista.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from(['Nome;Telefone;Renda', ...linhas].join('\n')),
});
async function capturar(page: Page, nome: string) {
  const pasta = process.env.CAPTURAS;
  if (!pasta) return;
  for (const largura of [375, 768, 1024, 1440]) {
    await page.setViewportSize({ width: largura, height: 900 });
    // A entrada da página anima (opacidade): a foto espera terminar.
    await page.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
    await page.screenshot({ path: join(pasta, `importar-${nome}-${largura}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}

test('o SDR importa uma planilha só com nome e telefone', async ({ page }) => {
  await entrar(page, 'ale');
  await page.goto('/leads');
  await page.getByRole('link', { name: 'Importar', exact: true }).click();
  await page.waitForURL(/\/leads\/importar$/);
  await capturar(page, '1-arquivo');
  await page
    .locator('input[type="file"]')
    .setInputFiles(
      csv([`${marca} Um;${fone(1)};10 mil`, `${marca} Dois;${fone(2)};`, 'Sem Fone;;']),
    );
  await expect(page.getByText('2 novos', { exact: true })).toBeVisible();
  await expect(page.getByText('1 com erro', { exact: true })).toBeVisible();
  // O SDR importa para si: sem escolher SDR, só a origem.
  await expect(page.getByLabel('SDR responsável')).toHaveCount(0);
  const importar = page.getByRole('button', { name: 'Importar 2 leads', exact: true });
  await expect(importar).toBeDisabled();
  await page.getByLabel('Origem (vale para a lista toda)').selectOption('BIO');
  await capturar(page, '2-revisar');
  await importar.click();
  await expect(page.getByText('2 leads importados', { exact: true })).toBeVisible();
  await capturar(page, '3-pronto');
  const gravados = await owner<{ name: string; tier: string }[]>`
    select l.name, l.tier from leads l join "user" u on u.id = l.sdr_id
     where l.name like ${`${marca}%`} and u.username = 'ale' order by l.name`;
  expect(gravados).toEqual([
    { name: `${marca} Dois`, tier: 'DESCOBRINDO' },
    { name: `${marca} Um`, tier: 'P1' },
  ]);
});

test('a liderança escolhe o SDR antes de importar', async ({ page }) => {
  await entrar(page, 'ronaldo');
  await page.goto('/leads/importar');
  await page.locator('input[type="file"]').setInputFiles(csv([`${marca} Tres;${fone(3)};`]));
  await page.getByLabel('Origem (vale para a lista toda)').selectOption('BIO');
  const importar = page.getByRole('button', { name: 'Importar 1 lead', exact: true });
  await expect(importar).toBeDisabled();
  await page.getByLabel('SDR responsável').selectOption({ label: 'Murilo' });
  await importar.click();
  await expect(page.getByText('1 lead importado', { exact: true })).toBeVisible();
});

test('o closer não importa', async ({ page }) => {
  await entrar(page, 'sonia');
  await page.goto('/leads');
  await expect(page.getByRole('link', { name: 'Importar', exact: true })).toHaveCount(0);
  await page.goto('/leads/importar');
  await page.waitForURL(/\/leads$/);
});
