import { expect, test, type Browser } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

/**
 * NPAC-99 (Igor, 02/12/2026, "2B"): a Diretoria passa os leads do Ale para o Igor no Admin e a reunião que já
 * aconteceu continua no Dashboard do Ale, que não abre mais o lead.
 */
const owner = ownerSql(E2E_DB);
let doAle: string[] = [];

test.beforeEach(async () => {
  await owner`truncate rate_limit`;
  doAle = (
    await owner<{ id: string }[]>`
      select l.id from leads l join "user" u on u.id = l.sdr_id where u.username = 'ale'`
  ).map((l) => l.id);
});
test.afterEach(async () => {
  // Os leads do seed voltam ao Ale; o deste teste sai da contagem dos outros.
  await owner`update leads set sdr_id = (select id from "user" where username = 'ale') where id = any(${doAle}::uuid[])`;
  await owner`update leads set deleted_at = now() where name = 'Lead que muda de dono' and deleted_at is null`;
});
test.afterAll(async () => closeTestConnections());

async function entrar(browser: Browser, usuario: string) {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(usuario);
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL(/\/dashboard/);
  return page;
}

test('o lead passa para outro SDR e o valor da reunião fica com quem cuidava dele', async ({
  browser,
}) => {
  const ale = await entrar(browser, 'ale');
  const igor = await entrar(browser, 'igor');
  const criado = await ale.request.post('/api/leads', {
    data: {
      name: 'Lead que muda de dono',
      instagram: `@mudadono.${Date.now()}`,
      incomeBand: 'R8_15K',
      source: 'BIO',
    },
  });
  expect(criado.ok(), await criado.text()).toBe(true);
  const { id } = (await criado.json()) as { id: string };
  const [sonia] = await owner<{ id: string }[]>`
    select id from "user" where email = 'sonia@npac.com.br'`;
  const feita = await ale.request.post('/api/meetings/done', {
    data: {
      leadId: id,
      closerId: sonia!.id,
      scheduledAt: new Date(Date.now() - 60_000).toISOString(),
      origin: 'DIRETO',
    },
  });
  expect(feita.ok(), await feita.text()).toBe(true);

  const balao = '[data-card="meeting-value"]';
  await ale.goto('/dashboard');
  await igor.goto('/dashboard');
  await expect(ale.locator(balao)).toContainText('realizada');
  const antesAle = await ale.locator(balao).innerText();
  const antesIgor = await igor.locator(balao).innerText();

  const diretor = await entrar(browser, 'diretor');
  await diretor.goto('/admin?aba=usuarios');
  diretor.on('dialog', (d) => void d.accept());
  const linha = diretor.getByRole('listitem').filter({ hasText: 'ale@npac.com.br' });
  await linha.getByLabel(/^Passar leads de/).selectOption({ label: 'Igor' });
  await expect(diretor.getByText(/agora são de Igor/)).toBeVisible();
  const [dono] = await owner<{ username: string }[]>`
    select u.username from leads l join "user" u on u.id = l.sdr_id where l.id = ${id}`;
  expect(dono!.username).toBe('igor');

  // O mesmo balão nos dois, e o lead só abre para o novo dono.
  await ale.goto('/dashboard');
  await igor.goto('/dashboard');
  await expect(ale.locator(balao)).toContainText('realizada');
  expect(await ale.locator(balao).innerText()).toBe(antesAle);
  expect(await igor.locator(balao).innerText()).toBe(antesIgor);
  expect((await ale.goto(`/leads/${id}`))!.status()).toBe(404);
  expect((await igor.goto(`/leads/${id}`))!.status()).toBe(200);
});
