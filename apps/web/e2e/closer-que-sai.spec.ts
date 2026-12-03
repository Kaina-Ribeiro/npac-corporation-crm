import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

// NPAC-108 (Igor, 03/12/2026, "2A"): um closer saiu da equipe e tinha reuniões marcadas, o sistema pergunta qual
// closer assume. Com CAPTURAS=<pasta>, também fotografa a janelinha em 375/768/1024/1440, claro e escuro.
const owner = ownerSql(E2E_DB);
const PASTA = process.env.CAPTURAS;
const criados: string[] = [];

test.beforeEach(async () => {
  await owner`truncate rate_limit`;
});
test.afterAll(async () => {
  for (const id of criados) {
    await owner`delete from notifications where timeline_id in (select t.id from lead_timeline t
      join leads l on l.id = t.lead_id where l.name like ${`Lead de ${id}%`})`;
    await owner`delete from lead_timeline where lead_id in (select id from leads where name like ${`Lead de ${id}%`})`;
    await owner`delete from meetings where lead_id in (select id from leads where name like ${`Lead de ${id}%`})`;
    await owner`delete from leads where name like ${`Lead de ${id}%`}`;
    await owner`delete from "user" where id = ${id}`;
  }
  await closeTestConnections();
});

async function login(page: Page, usuario: string) {
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(usuario);
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL(/\/(dashboard|hoje)/);
}

/** Closer novo com `n` reuniões marcadas (leads do Ale). */
async function closerCom(nome: string, n: number) {
  const id = randomUUID();
  const usuario = `sai_${id.slice(0, 8)}`;
  criados.push(id);
  await owner`insert into "user" (id, name, email, username, display_username, role, can_prospect, can_close)
    values (${id}, ${nome}, ${`${usuario}@npac.test`}, ${usuario}, ${usuario}, 'CLOSER', false, true)`;
  for (let i = 0; i < n; i += 1) {
    const [lead] = await owner<{ id: string }[]>`
      insert into leads (name, instagram, income_band, tier, source, sdr_id, stage_id, created_by)
      select ${`Lead de ${id} ${i}`}, ${`${usuario}.${i}`}, 'R8_15K', 'P1', 'BIO', u.id,
        (select id from pipeline_stages where key = 'AGENDADO_DIRETO'), u.id
      from "user" u where u.username = 'ale' returning id`;
    await owner`
      insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by)
      select ${lead!.id}, ${id}, now() + make_interval(hours => ${24 + i}), 'DIRETO', u.id
      from "user" u where u.username = 'ale'`;
  }
  return id;
}
const conta = async (id: string) =>
  (
    await owner<{ active: boolean; role: string }[]>`
      select active, role::text from "user" where id = ${id}`
  )[0]!;
const closersDosLeadsDe = async (id: string) =>
  (
    await owner<{ username: string }[]>`
      select u.username from meetings m join leads l on l.id = m.lead_id
      join "user" u on u.id = m.closer_id where l.name like ${`Lead de ${id}%`} order by m.scheduled_at`
  ).map((r) => r.username);
const linha = (page: Page, nome: string) =>
  page
    .locator('li', { has: page.getByRole('button', { name: 'Desativar', exact: true }) })
    .filter({ hasText: nome });

test('desativar um closer com reuniões marcadas pergunta quem assume', async ({ page }) => {
  const nome = `Closer que Sai ${Date.now()}`;
  const id = await closerCom(nome, 2);
  await login(page, 'ronaldo');
  await page.goto('/admin');
  const janela = page.getByRole('dialog', { name: `Desativar ${nome}?` });
  const botao = linha(page, nome).getByRole('button', { name: 'Desativar', exact: true });
  await expect(async () => {
    if (!(await janela.isVisible())) await botao.click({ timeout: 1000 });
    await expect(janela).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(janela.getByText(`${nome} tem 2 reuniões marcadas.`)).toBeVisible();
  // A própria pessoa não aparece entre quem pode assumir.
  const campo = janela.getByLabel('Closer que assume');
  await expect(campo.locator('option', { hasText: nome })).toHaveCount(0);

  // Sem escolher, não sai; Cancelar não muda nada.
  await janela.getByRole('button', { name: 'Desativar' }).click();
  await expect(janela).toBeVisible();
  await janela.getByRole('button', { name: 'Cancelar' }).click();
  await expect(janela).toBeHidden();
  expect((await conta(id)).active).toBe(true);

  await botao.click();
  await campo.selectOption({ label: 'Sônia' });
  await janela.getByRole('button', { name: 'Desativar' }).click();
  await expect(page.getByRole('status').filter({ hasText: `${nome} desativado` })).toBeVisible();
  expect((await conta(id)).active).toBe(false);
  expect(await closersDosLeadsDe(id)).toEqual(['sonia', 'sonia']);
});

test('trocar o cargo de Closer para SDR também pergunta', async ({ page }) => {
  const nome = `Closer vira SDR ${Date.now()}`;
  const id = await closerCom(nome, 1);
  await login(page, 'ronaldo');
  await page.goto('/admin');
  const cargo = page.getByLabel(`Cargo de ${nome}`);
  const janela = page.getByRole('dialog', { name: `${nome} deixa de ser Closer` });
  await expect(async () => {
    if (!(await janela.isVisible())) await cargo.selectOption({ label: 'SDR' });
    await expect(janela).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(janela.getByText(`${nome} tem 1 reunião marcada.`)).toBeVisible();
  await janela.getByLabel('Closer que assume').selectOption({ label: 'Sônia' });
  await janela.getByRole('button', { name: 'Trocar cargo' }).click();
  await expect(page.getByRole('status').filter({ hasText: `${nome} agora é SDR` })).toBeVisible();
  expect((await conta(id)).role).toBe('SDR');
  expect(await closersDosLeadsDe(id)).toEqual(['sonia']);
});

test('sem reunião marcada, desativar continua com a confirmação de antes', async ({ page }) => {
  const nome = `Closer sem Agenda ${Date.now()}`;
  const id = await closerCom(nome, 0);
  await login(page, 'ronaldo');
  await page.goto('/admin');
  const textos: string[] = [];
  page.on('dialog', (d) => {
    textos.push(d.message());
    void d.accept();
  });
  const aviso = page.getByRole('status').filter({ hasText: `${nome} desativado` });
  await expect(async () => {
    if (!(await aviso.isVisible()))
      await linha(page, nome)
        .getByRole('button', { name: 'Desativar', exact: true })
        .click({ timeout: 1000 });
    await expect(aviso).toBeVisible({ timeout: 2000 });
  }).toPass();
  expect(textos).toEqual([`Desativar ${nome}? A pessoa sai na hora.`]);
  expect((await conta(id)).active).toBe(false);
});

// Conta nas duas áreas (só a Diretoria desativa): a aba Perfis do Acompanhamento pergunta o mesmo.
test('desativar pela aba Perfis do Acompanhamento quem também é Closer', async ({ page }) => {
  const nome = `Closer e Especialista ${Date.now()}`;
  const id = await closerCom(nome, 1);
  await owner.begin(async (t) => {
    await t`select set_config('app.user_id', (select id from "user" where username = 'diretor'), true)`;
    await t`select area_definir_membro(${id}, 'ACOMPANHAMENTO', 'ESPECIALISTA', false)`;
  });
  await login(page, 'diretor');
  await page.goto('/acompanhamento/configuracoes?aba=perfis');
  const janela = page.getByRole('dialog', { name: `Desativar ${nome}?` });
  const botao = page.getByRole('button', { name: `Desativar ${nome}` });
  await expect(async () => {
    if (!(await janela.isVisible())) await botao.click({ timeout: 1000 });
    await expect(janela).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(janela.getByText(`${nome} tem 1 reunião marcada.`)).toBeVisible();
  if (PASTA) await page.screenshot({ path: `${PASTA}/perfis-light-1280.png` });
  await janela.getByLabel('Closer que assume').selectOption({ label: 'Sônia' });
  await janela.getByRole('button', { name: 'Desativar' }).click();
  await expect(page.getByRole('button', { name: `Reativar ${nome}` })).toBeVisible();
  expect((await conta(id)).active).toBe(false);
  expect(await closersDosLeadsDe(id)).toEqual(['sonia']);
});

test('capturas das janelinhas', async ({ page }) => {
  test.skip(!PASTA, 'só com CAPTURAS=<pasta>');
  test.setTimeout(180_000);
  const nome = 'Marcos Andrade';
  const marcos = await closerCom(nome, 2);
  // A reunião da Sônia que já passou, para o "Remarcado" dela.
  const [dela] = await owner<{ lead_id: string }[]>`
    update meetings set closer_id = (select id from "user" where username = 'sonia'),
      scheduled_at = date_trunc('minute', now()) - interval '2 hours'
    where id = (select m.id from meetings m join leads l on l.id = m.lead_id
      where l.name = ${`Lead de ${marcos} 0`}) returning lead_id`;
  await login(page, 'ronaldo');
  // Cada goto recarrega a página: o último tema escrito vence.
  for (const tema of ['light', 'dark'] as const) {
    await page.addInitScript((t) => localStorage.setItem('theme', t), tema);
    for (const [w, h] of [
      [375, 812],
      [768, 1024],
      [1024, 768],
      [1440, 900],
    ] as const) {
      await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' });
      await page.setViewportSize({ width: w, height: h });
      await page.goto('/admin');
      const janela = page.getByRole('dialog', { name: `Desativar ${nome}?` });
      await expect(async () => {
        if (!(await janela.isVisible()))
          await linha(page, nome)
            .getByRole('button', { name: 'Desativar', exact: true })
            .click({ timeout: 1000 });
        await expect(janela).toBeVisible({ timeout: 1000 });
      }).toPass();
      await page.screenshot({ path: `${PASTA}/desativar-${tema}-${w}.png` });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBeLessThanOrEqual(0);
    }
  }
  await page.context().clearCookies();
  await login(page, 'sonia');
  for (const tema of ['light', 'dark'] as const) {
    await page.addInitScript((t) => localStorage.setItem('theme', t), tema);
    for (const [w, h] of [
      [375, 812],
      [768, 1024],
      [1024, 768],
      [1440, 900],
    ] as const) {
      await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' });
      await page.setViewportSize({ width: w, height: h });
      await page.goto(`/leads/${dela!.lead_id}`);
      const janela = page.getByRole('dialog', { name: 'Remarcar reunião' });
      await expect(async () => {
        if (!(await janela.isVisible()))
          await page.getByRole('button', { name: 'Remarcado', exact: true }).click({
            timeout: 1000,
          });
        await expect(janela).toBeVisible({ timeout: 1000 });
      }).toPass();
      await page.screenshot({ path: `${PASTA}/remarcar-${tema}-${w}.png` });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBeLessThanOrEqual(0);
    }
  }
});
