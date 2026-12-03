import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

// NPAC-54, Fase 3B: "Acessos" com a tag "Carteira" no cargo Acompanhamento. A Duda convida pela aba
// Perfis com "Carteira"; a pessoa entra pelo caminho real e vê só os mentorados em que é a responsável:
// Fila sem "Equipe", Mentorados sem o filtro Responsável, ficha com o Responsável só para leitura,
// a ficha de outro mentorado dá 404 e o cadastro já vem com ela de responsável.
const owner = ownerSql(E2E_DB);
const USUARIO = 'carteira.fase3b';
const SENHA_NOVA = 'fase3b-nova-1';
const MINHA = 'Mentorado Fictício Carteira 1';
const OUTRA = 'Mentorado Fictício Carteira 2';
/** Celular com toque (`pointer: coarse`). */
const CELULAR = { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true };
const CARTEIRA_TEXTO = 'Só os mentorados que essa pessoa acompanha, mais os que cadastrar.';
const TODOS_TEXTO = 'Também os de outros responsáveis.';

async function limparUmaVez() {
  await owner`delete from mentoria_inscricoes where id in (
    select inscricao_id from mentoria_pessoas where nome like 'Mentorado Fictício Carteira%')`;
  await owner`delete from session where user_id in (select id from "user" where email like '%@fase3b.test')`;
  await owner`delete from account where user_id in (select id from "user" where email like '%@fase3b.test')`;
  await owner`delete from "user" where email like '%@fase3b.test'`;
}

/** A API ainda pode estar gravando o "entrou há X" da conta do teste anterior: deadlock tenta de novo. */
async function limpar() {
  for (let i = 0; ; i++) {
    try {
      return await limparUmaVez();
    } catch (e) {
      if ((e as { code?: string }).code !== '40P01' || i >= 2) throw e;
    }
  }
}

test.beforeEach(async () => {
  await owner`truncate rate_limit`;
  await limpar();
});
test.afterAll(async () => {
  await limpar();
  await closeTestConnections();
});

async function entrar(page: Page, usuario: string, senha = E2E_PASSWORD) {
  await page.goto('/login/acompanhamento');
  await page.getByLabel('Usuário', { exact: true }).fill(usuario);
  await page.getByLabel('Senha', { exact: true }).fill(senha);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

const lateral = (page: Page) => page.getByRole('navigation', { name: 'Navegação lateral' });

async function abrirPerfis(page: Page) {
  await entrar(page, 'duda');
  await page.waitForURL(/\/acompanhamento\/fila/);
  await lateral(page).getByRole('link', { name: 'Configurações', exact: true }).click();
  await page.waitForURL(/\/acompanhamento\/configuracoes/);
  await page.locator('.tabs').getByRole('link', { name: 'Perfis', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Equipe do Acompanhamento' })).toBeVisible();
}

/** O campo "Acessos" da linha e o menu que ele abre. */
const campoDa = (linha: Locator) =>
  linha.getByRole('button', { name: /^Acessos de Pessoa Carteira/ });
const menuDe = (page: Page) => page.getByRole('menu', { name: 'Acessos de Pessoa Carteira' });

/** O alcance gravado no banco. */
const gravado = async () =>
  (
    await owner<{ alcance: string }[]>`
      select m.alcance from area_membros m join "user" u on u.id = m.user_id
      where u.username = ${USUARIO} and m.area = 'ACOMPANHAMENTO'`
  )[0]?.alcance;

/** Duda convida com o perfil Acompanhamento e o alcance escolhido; devolve a senha temporária. */
async function convidar(page: Page, alcance: 'Todos os mentorados' | 'Carteira') {
  await page.getByRole('button', { name: 'Convidar', exact: true }).click();
  const dlg = page.getByRole('dialog', { name: 'Convidar' });
  await dlg.getByLabel('Nome', { exact: true }).fill('Pessoa Carteira');
  await dlg.getByLabel('E-mail', { exact: true }).fill(`${USUARIO}@fase3b.test`);
  await dlg.getByLabel('Usuário', { exact: true }).fill(USUARIO);
  // Sem perfil escolhido não há o campo; em Operação também não.
  await expect(dlg.getByRole('radiogroup', { name: 'Acessos' })).toHaveCount(0);
  await dlg.getByLabel('Perfil', { exact: true }).selectOption('OPERACAO');
  await expect(dlg.getByRole('radiogroup', { name: 'Acessos' })).toHaveCount(0);
  await dlg.getByLabel('Perfil', { exact: true }).selectOption('ACOMPANHAMENTO');
  const campo = dlg.getByRole('radiogroup', { name: 'Acessos' });
  await expect(campo.getByRole('radio', { name: 'Todos os mentorados' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  // As duas opções à vista, cada uma com o que libera: dá para comparar antes de escolher.
  await expect(campo.getByText(CARTEIRA_TEXTO)).toBeVisible();
  await expect(campo.getByText(TODOS_TEXTO)).toBeVisible();
  await campo.getByRole('radio', { name: alcance }).click();
  await dlg.getByRole('button', { name: 'Convidar', exact: true }).click();
  const aviso = page.getByRole('status').filter({ hasText: 'Senha temporária' });
  await expect(aviso).toBeVisible();
  return (await aviso.textContent())!.split(': ').at(-1)!.trim();
}

async function primeiroAcesso(browser: Browser, senha: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await entrar(page, USUARIO, senha);
  await page.waitForURL(/\/conta\/senha/);
  await page.getByLabel('Senha atual', { exact: true }).fill(senha);
  await page.getByLabel('Nova senha', { exact: true }).fill(SENHA_NOVA);
  await page.getByLabel('Confirme a nova senha').fill(SENHA_NOVA);
  await page.getByRole('button', { name: 'Salvar senha' }).click();
  return { ctx, page };
}

/** Uma inscrição ativa com a pessoa e o responsável dados (dados fictícios). */
async function inscricao(nome: string, responsavel: string) {
  const [i] = await owner<{ id: string }[]>`
    insert into mentoria_inscricoes (tipo, mentoria, status, inicio_jornada, termino_previsto, responsavel_id)
    values ('INDIVIDUAL', 'RDV', 'ATIVO', current_date - 40, current_date + 325, ${responsavel})
    returning id`;
  await owner`insert into mentoria_pessoas (inscricao_id, ordem, nome, nome_norm)
    values (${i!.id}, 1, ${nome}, ${nome.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')})`;
  return i!.id;
}

test('Duda dá a tag "Carteira"; a pessoa entra e vê só os mentorados dela', async ({
  page,
  browser,
}) => {
  await abrirPerfis(page);
  const senha = await convidar(page, 'Carteira');
  const linha = page.locator('.pf').filter({ hasText: 'Pessoa Carteira' });
  await expect(campoDa(linha), 'a linha mostra o alcance escolhido').toContainText('Carteira');
  // A Duda tem o selo de Admin: a linha dela não tem alcance (só vale sem o selo).
  const minhaLinha = page.locator('.pf').filter({ hasText: '(você)' });
  await expect(minhaLinha.getByRole('button', { name: /^Acessos/ })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/fase3b-perfis.png', fullPage: true });

  const [eu] = await owner<{ id: string }[]>`select id from "user" where username = ${USUARIO}`;
  const [duda] = await owner<{ id: string }[]>`select id from "user" where username = 'duda'`;
  const minha = await inscricao(MINHA, eu!.id);
  const outra = await inscricao(OUTRA, duda!.id);

  const nova = await primeiroAcesso(browser, senha);
  const p = nova.page;
  // Entra direto na Fila, sem o botão Minha/Equipe (resposta b).
  await p.waitForURL(/\/acompanhamento\/fila/);
  await expect(p.getByRole('group', { name: 'De quem é a fila' })).toHaveCount(0);

  // Mentorados pelo menu: só a carteira, sem o filtro Responsável.
  await lateral(p).getByRole('link', { name: 'Mentorados', exact: true }).click();
  await p.waitForURL(/\/acompanhamento\/mentorados/);
  await expect(p.getByText(MINHA).first()).toBeVisible();
  await expect(p.getByText(OUTRA)).toHaveCount(0);
  await expect(p.getByLabel('Responsável', { exact: true })).toHaveCount(0);
  await p.screenshot({ path: 'test-results/fase3b-mentorados.png', fullPage: true });

  // Ficha da carteira: o Responsável fica só para leitura (resposta e).
  await p.getByText(MINHA).first().click();
  await p.waitForURL(new RegExp(`/acompanhamento/ficha/${minha}`));
  await expect(p.getByLabel('Responsável', { exact: true })).toBeDisabled();

  // Ficha de outro mentorado: não existe para ela.
  const r = await p.goto(`/acompanhamento/ficha/${outra}`);
  expect(r?.status()).toBe(404);

  // Cadastro: a responsável é ela, sem trocar (2A).
  await p.goto('/acompanhamento/mentorados/nova');
  await expect(p.getByRole('heading', { name: 'Nova inscrição', level: 1 })).toBeVisible();
  const resp = p.getByRole('combobox', { name: 'Responsável', exact: true });
  await expect(resp).toBeDisabled();
  await expect(resp.locator('option:checked')).toHaveText('Pessoa Carteira');
  await nova.ctx.close();

  // Celular (toque): na lista da Diretoria, tocar na tag "Carteira" abre a dica, inteira na tela.
  const cel = await browser.newContext(CELULAR);
  const d = await cel.newPage();
  // A tela não pode se refazer ao abrir (erro #418 do React): a dica dentro do `<p>` do nome é só texto.
  const erros: string[] = [];
  d.on('pageerror', (e) => erros.push(e.message));
  await entrar(d, 'diretor');
  await d.goto('/admin');
  const tag = d.locator('li').filter({ hasText: USUARIO }).first().locator('.role-TAG');
  await tag.scrollIntoViewIfNeeded();
  await tag.tap();
  const dica = d.getByRole('tooltip').filter({ hasText: CARTEIRA_TEXTO });
  await expect(dica).toBeVisible();
  const caixa = (await dica.boundingBox())!;
  expect(caixa.x).toBeGreaterThanOrEqual(0);
  expect(caixa.x + caixa.width).toBeLessThanOrEqual(375);
  // Abre embaixo da etiqueta: o nome da pessoa e a linha de cima continuam à vista.
  const daTag = (await tag.boundingBox())!;
  expect(caixa.y).toBeGreaterThanOrEqual(daTag.y + daTag.height);
  // Fica aberta para dar tempo de ler (antes sumia em 2,5 s); tocar fora fecha.
  await d.waitForTimeout(3200);
  await expect(dica).toBeVisible();
  await d.touchscreen.tap(187, 30);
  await expect(dica).toBeHidden();
  // Tocar de novo na tag fecha a que ela abriu; rolar também fecha.
  await tag.tap();
  await expect(dica).toBeVisible();
  await tag.tap();
  await expect(dica).toBeHidden();
  await tag.tap();
  await expect(dica).toBeVisible();
  await d.evaluate(() => scrollBy(0, -60));
  await expect(dica).toBeHidden();
  expect(erros).toEqual([]);
  await cel.close();
});

test('No celular, tocar em "Acessos" abre as duas opções explicadas; só a escolha troca', async ({
  page,
  browser,
}) => {
  await abrirPerfis(page);
  await convidar(page, 'Carteira');

  const cel = await browser.newContext(CELULAR);
  const p = await cel.newPage();
  await entrar(p, 'duda');
  await p.waitForURL(/\/acompanhamento\/fila/);
  await p.getByRole('link', { name: 'Mais', exact: true }).tap();
  await p.waitForURL(/\/acompanhamento\/mais/);
  await p
    .locator('main')
    .getByRole('link', { name: /^Configurações/ })
    .tap();
  await p.waitForURL(/\/acompanhamento\/configuracoes/);
  const linha = p.locator('.pf').filter({ hasText: 'Pessoa Carteira' });
  const campo = campoDa(linha);
  await campo.scrollIntoViewIfNeeded();
  // A lista fica limpa: o acesso atual, sem explicação.
  await expect(campo).toHaveText(/Acessos\s*Carteira/);
  await expect(linha.getByText(CARTEIRA_TEXTO)).toHaveCount(0);
  expect((await campo.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  await campo.tap();
  const folha = p.getByRole('dialog', { name: 'Acessos de Pessoa Carteira' });
  await expect(folha).toBeVisible();
  await expect(folha.getByText(CARTEIRA_TEXTO)).toBeVisible();
  await expect(folha.getByText(TODOS_TEXTO)).toBeVisible();
  await expect(folha.getByRole('menuitemradio', { name: 'Carteira' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  // Folha de baixo: encostada no fim da tela, da largura dela.
  await expect
    .poll(async () => {
      const c = (await folha.boundingBox())!;
      return [Math.round(c.x), Math.round(c.width), Math.round(c.y + c.height)];
    })
    .toEqual([0, 375, 812]);

  // Tocar fora fecha sem trocar nada.
  await p.touchscreen.tap(187, 60);
  await expect(folha).toBeHidden();
  await expect(campo).toContainText('Carteira');
  expect(await gravado()).toBe('CARTEIRA');

  // Escolher troca, fecha e grava.
  await campo.tap();
  await folha.getByRole('menuitemradio', { name: 'Todos os mentorados' }).tap();
  await expect(folha).toBeHidden();
  await expect(campo).toContainText('Todos os mentorados');
  await expect.poll(gravado).toBe('TODOS');
  await cel.close();
});

test('No computador, o menu "Acessos" abre preso ao campo e funciona pelo teclado', async ({
  page,
}) => {
  await abrirPerfis(page);
  await convidar(page, 'Carteira');
  const linha = page.locator('.pf').filter({ hasText: 'Pessoa Carteira' });
  const campo = campoDa(linha);
  const menu = menuDe(page);

  // Mouse: abre embaixo do campo, alinhado com ele; clicar fora fecha sem trocar.
  await campo.click();
  await expect(menu).toBeVisible();
  await expect(campo).toHaveAttribute('aria-expanded', 'true');
  // O aviso de uma rolagem que já tinha acabado não fecha o menu.
  await page.evaluate(() => dispatchEvent(new Event('scroll')));
  await page.waitForTimeout(250);
  await expect(menu).toBeVisible();
  await expect(menu.getByText(CARTEIRA_TEXTO)).toBeVisible();
  await expect(menu.getByText(TODOS_TEXTO)).toBeVisible();
  const caixa = page.getByRole('dialog', { name: 'Acessos de Pessoa Carteira' });
  await expect
    .poll(async () => {
      const [c, d] = [(await campo.boundingBox())!, (await caixa.boundingBox())!];
      const abaixo = d.y >= c.y + c.height && d.y - (c.y + c.height) < 16;
      const acima = d.y + d.height <= c.y && c.y - (d.y + d.height) < 16;
      return Math.abs(c.x - d.x) < 2 && (abaixo || acima);
    })
    .toBe(true);
  await page.mouse.click(5, 5);
  await expect(menu).toBeHidden();
  await expect(campo).toHaveAttribute('aria-expanded', 'false');

  // Teclado: abre na marcada, as setas só andam (não trocam o acesso), Esc volta ao campo.
  await campo.focus();
  await page.keyboard.press('Enter');
  const carteira = menu.getByRole('menuitemradio', { name: 'Carteira' });
  const todos = menu.getByRole('menuitemradio', { name: 'Todos os mentorados' });
  await expect(carteira).toBeFocused();
  await expect(carteira).toHaveAccessibleDescription(CARTEIRA_TEXTO);
  await page.keyboard.press('ArrowDown');
  await expect(todos).toBeFocused();
  await expect(carteira).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(campo).toBeFocused();
  expect(await gravado()).toBe('CARTEIRA');

  // Enter na outra opção escolhe.
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  await expect(campo).toContainText('Todos os mentorados');
  await expect.poll(gravado).toBe('TODOS');

  // Tablet em pé: o menu não passa da borda do cartão, e rolar a página o fecha.
  await page.setViewportSize({ width: 768, height: 600 });
  await campo.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await campo.click();
  const lista = page.locator('.pf-lista');
  await expect
    .poll(async () => {
      const [c, d] = [(await lista.boundingBox())!, (await caixa.boundingBox())!];
      return d.x >= c.x && d.x + d.width <= c.x + c.width;
    })
    .toBe(true);
  await page.evaluate(() => scrollBy(0, -80));
  await expect(menu).toBeHidden();

  // Em outro perfil o campo some.
  await page.getByLabel('Perfil de Pessoa Carteira').selectOption('OPERACAO');
  await expect(campo).toHaveCount(0);
});

test('No convite, as setas trocam o acesso marcado (escolha única do formulário)', async ({
  page,
}) => {
  await abrirPerfis(page);
  await page.getByRole('button', { name: 'Convidar', exact: true }).click();
  const dlg = page.getByRole('dialog', { name: 'Convidar' });
  await dlg.getByLabel('Perfil', { exact: true }).selectOption('ACOMPANHAMENTO');
  const campo = dlg.getByRole('radiogroup', { name: 'Acessos' });
  const todos = campo.getByRole('radio', { name: 'Todos os mentorados' });
  await expect(todos).toHaveAccessibleDescription(TODOS_TEXTO);
  await todos.focus();
  await page.keyboard.press('ArrowUp');
  const carteira = campo.getByRole('radio', { name: 'Carteira' });
  await expect(carteira).toBeFocused();
  await expect(carteira).toHaveAttribute('aria-checked', 'true');
  await expect(todos).toHaveAttribute('aria-checked', 'false');
});

test('Na aba Perfis, os títulos ficam em cima dos campos, também para a Diretoria', async ({
  page,
  browser,
}) => {
  await abrirPerfis(page);
  await convidar(page, 'Carteira');
  for (const quem of ['duda', 'diretor'])
    for (const largura of [1024, 1440]) {
      const ctx = await browser.newContext({ viewport: { width: largura, height: 900 } });
      const p = await ctx.newPage();
      await entrar(p, quem);
      await p.goto('/acompanhamento/configuracoes?aba=perfis');
      const onde = `${quem} em ${largura}`;
      const linha = p.locator('.pf').filter({ hasText: 'Pessoa Carteira' });
      const caixa = async (l: Locator) => (await l.boundingBox())!;
      /** A página entra animada: espera os dois pararem no mesmo lugar (1 px de folga). */
      const alinhados = (a: Locator, b: Locator, eixo: 'x' | 'y', rotulo: string) =>
        expect
          .poll(async () => Math.abs((await caixa(a))[eixo] - (await caixa(b))[eixo]) <= 1, rotulo)
          .toBe(true);
      const perfil = p.getByLabel('Perfil de Pessoa Carteira');
      await expect(perfil).toBeVisible();
      await alinhados(p.locator('.pf-cab-perfil'), perfil, 'x', `${onde}: Perfil`);
      const campo = campoDa(linha);
      const titulo = p.locator('.pf-cab-acessos');
      if (largura === 1440) {
        // Com largura, uma linha só por pessoa: Acessos ao lado do Perfil, com o título da coluna.
        await alinhados(titulo, campo, 'x', `${onde}: Acessos`);
        await alinhados(perfil, campo, 'y', `${onde}: mesma linha`);
      } else {
        // Sem largura, embaixo do Perfil, com o nome dentro do campo.
        await expect(titulo).toBeHidden();
        await alinhados(perfil, campo, 'x', `${onde}: Acessos`);
        await expect(campo).toHaveText(/Acessos\s*Carteira/);
      }
      await ctx.close();
    }
});
