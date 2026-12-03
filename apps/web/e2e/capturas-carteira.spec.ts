import { expect, test, type Locator, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

// Capturas da Fase 3B (NPAC-54; opção A de 03/12/2026): "Acessos" na aba Perfis (campo da linha e o menu
// que ele abre, Convidar e pedido de acesso), a tag "Carteira" ao lado do cargo em Admin → Usuários e no
// quadro "Acessos" da Diretoria, e as telas de quem tem a carteira (Fila, Mentorados, Nova inscrição), em
// 375 / 768 / 1024 / 1440. Confere também que nada passa da largura da tela.
// Só roda com CAPTURAS=<pasta>.
const PASTA = process.env.CAPTURAS;
test.skip(!PASTA, 'só com CAPTURAS=<pasta>');
const owner = ownerSql(E2E_DB);
const LARGURAS = [375, 768, 1024, 1440];
const USUARIO = 'carteira.captura';

test.beforeAll(async () => {
  await owner`truncate rate_limit`;
  await owner`delete from "user" where id in ('cap-carteira', 'cap-todos')`;
  await owner`delete from access_requests where username = 'pedido.captura'`;
  for (const [id, nome, usuario] of [
    ['cap-carteira', 'Maria Carteira', USUARIO],
    ['cap-todos', 'Paula Todos', 'todos.captura'],
  ] as const) {
    await owner`insert into "user" (id, name, email, username, display_username, role, can_prospect,
        can_close, must_change_password)
      values (${id}, ${nome}, ${`${usuario}@cap3b.test`}, ${usuario}, ${usuario},
        'ACOMPANHAMENTO', false, false, false)`;
    await owner`insert into account (id, account_id, provider_id, user_id, password)
      select ${`${id}-acc`}, ${id}, 'credential', ${id}, a.password
      from account a join "user" u on u.id = a.user_id where u.username = 'duda'`;
    await owner`insert into mentoria_perfis (user_id, perfil, admin) values (${id}, 'ACOMPANHAMENTO', false)`;
  }
  // A Diretoria põe a carteira pela função (fica no quadro "Acessos" com a tag).
  await owner.begin(async (t) => {
    await t`select set_config('app.user_id', (select id from "user" where username = 'diretor'), true)`;
    await t`select area_definir_membro('cap-carteira', 'ACOMPANHAMENTO', 'ACOMPANHAMENTO', false, 'CARTEIRA')`;
  });
  await owner`insert into audit_log (actor_id, action, entity_type, entity_id, data)
    select id, 'area.membro.definido', 'user', 'cap-carteira',
      '{"area":"ACOMPANHAMENTO","cargo":"ACOMPANHAMENTO","head":false,"alcance":"CARTEIRA",
        "antes":{"cargo":"ACOMPANHAMENTO","head":false,"alcance":"TODOS"}}'::jsonb
    from "user" where username = 'diretor'`;
  await owner`insert into access_requests (name, username, email, password_hash, area)
    values ('Pedido Captura', 'pedido.captura', 'pedido.captura@cap3b.test', 'x', 'ACOMPANHAMENTO')`;
  for (const n of [1, 2]) {
    const [i] = await owner<{ id: string }[]>`
      insert into mentoria_inscricoes (tipo, mentoria, status, inicio_jornada, termino_previsto, responsavel_id)
      values ('INDIVIDUAL', 'RDV', 'ATIVO', current_date - 40, current_date + 325, 'cap-carteira')
      returning id`;
    await owner`insert into mentoria_pessoas (inscricao_id, ordem, nome, nome_norm)
      values (${i!.id}, 1, ${`Mentorado Fictício Captura ${n}`}, ${`mentorado ficticio captura ${n}`})`;
  }
});
test.afterAll(async () => {
  await owner`delete from mentoria_inscricoes where id in (
    select inscricao_id from mentoria_pessoas where nome like 'Mentorado Fictício Captura%')`;
  await owner`delete from access_requests where username = 'pedido.captura'`;
  await owner`delete from audit_log where entity_id in ('cap-carteira', 'cap-todos')`;
  await owner`delete from session where user_id in ('cap-carteira', 'cap-todos')`;
  await owner`delete from "user" where id in ('cap-carteira', 'cap-todos')`;
  await closeTestConnections();
});

async function entrar(page: Page, usuario: string, tela = '/login/acompanhamento') {
  await page.goto(tela);
  await page.getByLabel('Usuário', { exact: true }).fill(usuario);
  await page.getByLabel('Senha', { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

async function foto(page: Page, nome: string, largura: number) {
  const larga = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(larga, `${nome} em ${largura}: rolagem lateral`).toBeLessThanOrEqual(0);
  // A entrada da página anima por 280 ms (opacidade): espera terminar.
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${PASTA}/${nome}-${largura}.png`, fullPage: true });
}

const CARTEIRA_DICA = 'Só os mentorados que essa pessoa acompanha, mais os que cadastrar.';

/** O campo "Acessos" da pessoa na lista da equipe. */
const campoDe = (page: Page, nome: string) =>
  page.getByRole('button', { name: new RegExp(`^Acessos de ${nome}`) });

/** Abre o menu de "Acessos", confere que cabe na tela e fotografa a tela visível. */
async function fotoMenu(page: Page, nome: string, arquivo: string) {
  const campo = campoDe(page, nome);
  await campo.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(300);
  await campo.click();
  const menu = page.getByRole('dialog', { name: `Acessos de ${nome}` });
  await expect(menu).toBeVisible();
  await page.waitForTimeout(350);
  const caixa = (await menu.boundingBox())!;
  const tela = page.viewportSize()!;
  expect(caixa.x, `${arquivo}: menu cortado à esquerda`).toBeGreaterThanOrEqual(0);
  expect(caixa.x + caixa.width, `${arquivo}: menu cortado à direita`).toBeLessThanOrEqual(
    tela.width,
  );
  expect(caixa.y, `${arquivo}: menu cortado em cima`).toBeGreaterThanOrEqual(0);
  expect(caixa.y + caixa.height, `${arquivo}: menu cortado embaixo`).toBeLessThanOrEqual(
    tela.height,
  );
  await page.screenshot({ path: `${PASTA}/${arquivo}.png` });
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
}

/** Passa o mouse no alvo, confere a dica inteira dentro da tela e fotografa a tela visível. */
async function fotoDica(page: Page, alvo: Locator, texto: string, nome: string, largura: number) {
  await alvo.scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await alvo.hover();
  const dica = page.getByRole('tooltip').filter({ hasText: texto });
  await expect(dica).toBeVisible();
  const caixa = (await dica.boundingBox())!;
  expect(caixa.x, `${nome} em ${largura}: dica cortada à esquerda`).toBeGreaterThanOrEqual(0);
  expect(
    caixa.x + caixa.width,
    `${nome} em ${largura}: dica cortada à direita`,
  ).toBeLessThanOrEqual(largura);
  expect(caixa.y, `${nome} em ${largura}: dica cortada em cima`).toBeGreaterThanOrEqual(0);
  await expect(alvo).toHaveAttribute('aria-describedby', (await dica.getAttribute('id'))!);
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${PASTA}/${nome}-${largura}.png` });
}

for (const largura of LARGURAS) {
  test(`Fase 3B em ${largura}`, async ({ browser }) => {
    const viewport = { width: largura, height: 900 };
    // Duda: aba Perfis (uma linha com Carteira, outra com Todos), Convidar e pedido de acesso.
    const ctx = await browser.newContext({ viewport });
    const page = await ctx.newPage();
    await entrar(page, 'duda');
    await page.goto('/acompanhamento/configuracoes');
    await page.locator('.tabs').getByRole('link', { name: 'Perfis', exact: true }).click();
    await expect(campoDe(page, 'Maria Carteira')).toContainText('Carteira');
    await expect(campoDe(page, 'Paula Todos')).toContainText('Todos os mentorados');
    await foto(page, 'perfis', largura);
    await fotoMenu(page, 'Maria Carteira', `menu-${largura}`);
    const pedido = page.locator('.pf-pedido').filter({ hasText: 'Pedido Captura' });
    await pedido.getByLabel('Perfil de Pedido Captura').selectOption('ACOMPANHAMENTO');
    await expect(
      pedido.getByRole('radiogroup', { name: 'Acessos de Pedido Captura' }),
    ).toBeVisible();
    await pedido.scrollIntoViewIfNeeded();
    await foto(page, 'pedido', largura);
    await page.getByRole('button', { name: 'Convidar', exact: true }).first().click();
    const dlg = page.getByRole('dialog', { name: 'Convidar' });
    await dlg.getByLabel('Perfil', { exact: true }).selectOption('ACOMPANHAMENTO');
    await dlg
      .getByRole('radiogroup', { name: 'Acessos' })
      .getByRole('radio', { name: 'Carteira' })
      .click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${PASTA}/convidar-${largura}.png` });
    await ctx.close();

    // Diretoria: Admin → Usuários com a tag "Carteira" e o quadro "Acessos".
    const ctxD = await browser.newContext({ viewport });
    const d = await ctxD.newPage();
    await entrar(d, 'diretor', '/login');
    await d.goto('/admin');
    // A linha da lista (o usuário só aparece nela; o quadro "Acessos" também usa <li>).
    const linha = d.locator('li').filter({ hasText: USUARIO }).first();
    await expect(linha.locator('.role-TAG')).toHaveText('Carteira');
    await expect(
      d.locator('li').filter({ hasText: 'todos.captura' }).first().locator('.role-TAG'),
    ).toHaveCount(0);
    await foto(d, 'admin-usuarios', largura);
    await fotoDica(d, linha.locator('.role-TAG'), CARTEIRA_DICA, 'dica-admin-tag', largura);
    const quadro = d.locator('section').filter({ hasText: 'Ver tudo' }).first();
    await fotoDica(d, quadro.locator('.role-TAG').first(), CARTEIRA_DICA, 'dica-quadro', largura);
    // A Diretoria tem uma coluna a mais na aba Perfis (Admin do Acompanhamento).
    await d.goto('/acompanhamento/configuracoes?aba=perfis');
    await expect(campoDe(d, 'Maria Carteira')).toBeVisible();
    await foto(d, 'perfis-diretoria', largura);
    await ctxD.close();

    // Quem tem a carteira: Fila, Mentorados e Nova inscrição.
    const ctx2 = await browser.newContext({ viewport });
    const p = await ctx2.newPage();
    await entrar(p, USUARIO);
    await p.waitForURL(/\/acompanhamento\/fila/);
    await foto(p, 'fila-carteira', largura);
    await p.goto('/acompanhamento/mentorados');
    await expect(p.getByText('Mentorado Fictício Captura 1').first()).toBeVisible();
    await foto(p, 'mentorados-carteira', largura);
    await p.goto('/acompanhamento/mentorados/nova');
    await foto(p, 'nova-carteira', largura);
    await ctx2.close();
  });
}

// Tela de toque (celular e tablet em pé), nos dois temas: o campo, a folha (ou o menu) com as opções, o
// convite e, na lista da Diretoria, a dica que abre no toque.
for (const tema of ['light', 'dark'] as const)
  for (const largura of [375, 768]) {
    test(`Fase 3B no toque em ${largura} (${tema})`, async ({ browser }) => {
      const n = (nome: string) => `toque-${nome}${tema === 'dark' ? '-escuro' : ''}`;
      const opcoes = {
        viewport: { width: largura, height: 900 },
        hasTouch: true,
        isMobile: true,
        colorScheme: tema,
      };
      const ctx = await browser.newContext(opcoes);
      await ctx.addInitScript((t) => localStorage.setItem('theme', t), tema);
      const page = await ctx.newPage();
      await entrar(page, 'duda');
      await page.goto('/acompanhamento/configuracoes?aba=perfis');
      await campoDe(page, 'Maria Carteira').evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await page.waitForTimeout(400);
      // Sem `fullPage`: a foto da página inteira desliga o toque emulado.
      await page.screenshot({ path: `${PASTA}/${n('perfis')}-${largura}.png` });
      await fotoMenu(page, 'Maria Carteira', `${n('menu')}-${largura}`);
      await page.getByRole('button', { name: 'Convidar', exact: true }).first().tap();
      const dlg = page.getByRole('dialog', { name: 'Convidar' });
      await dlg.getByLabel('Perfil', { exact: true }).selectOption('ACOMPANHAMENTO');
      await dlg.getByRole('radio', { name: 'Carteira' }).tap();
      await expect(dlg.getByText(CARTEIRA_DICA)).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${PASTA}/${n('convidar')}-${largura}.png` });
      await ctx.close();

      const ctxD = await browser.newContext(opcoes);
      await ctxD.addInitScript((t) => localStorage.setItem('theme', t), tema);
      const d = await ctxD.newPage();
      await entrar(d, 'diretor', '/login');
      await d.goto('/admin');
      const tag = d.locator('li').filter({ hasText: USUARIO }).first().locator('.role-TAG');
      await tag.scrollIntoViewIfNeeded();
      await d.waitForTimeout(400);
      await tag.tap();
      await expect(d.getByRole('tooltip').filter({ hasText: CARTEIRA_DICA })).toBeVisible();
      await d.waitForTimeout(250);
      await d.screenshot({ path: `${PASTA}/${n('admin-tag')}-${largura}.png` });
      await ctxD.close();
    });
  }
