import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';
import { abrirMenu, bolha, buscarLead, menuDaMensagem, naConversa } from './chat-helpers.js';

// NPAC-102, Parte 1 (Igor, 02/12/2026: "editar msg, ter um tempo pra apagar"; Gabriel "1A, 2A, 3B").
const owner = ownerSql(E2E_DB);
test.use({ viewport: { width: 1280, height: 800 } });
test.beforeEach(async () => {
  await owner`truncate rate_limit, chat_reads, chat_messages, chat_members`;
  await owner`delete from chat_channels where kind = 'DM'`;
});
test.afterAll(async () => closeTestConnections());

async function entrar(page: Page, usuario: string) {
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(usuario);
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL(/\/dashboard/);
  await page.goto('/chat');
  await expect(page.getByRole('navigation', { name: 'Conversas' })).toBeVisible();
}
const sessoes: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(sessoes.splice(0).map((c) => c.close()));
});
/** Outra pessoa, em outro navegador, com o Chat aberto. */
async function outraPessoa(page: Page, usuario: string) {
  const contexto = await page
    .context()
    .browser()!
    .newContext({
      viewport: { width: 1280, height: 800 },
    });
  sessoes.push(contexto);
  const p = await contexto.newPage();
  await entrar(p, usuario);
  return p;
}
const idDe = async (usuario: string) =>
  (await owner<{ id: string }[]>`select id from "user" where username = ${usuario}`)[0]!.id;
const geralId = async () =>
  (await owner<{ id: string }[]>`select id from chat_channels where kind = 'GENERAL'`)[0]!.id;
async function dmEntre(a: string, b: string) {
  const [x, y] = [await idDe(a), await idDe(b)].sort();
  const [c] = await owner<{ id: string }[]>`
    insert into chat_channels (kind, dm_key) values ('DM', ${`${x}|${y}`}) returning id`;
  await owner`insert into chat_members (channel_id, user_id) values (${c!.id}, ${x!}), (${c!.id}, ${y!})`;
  return c!.id;
}
/** Mensagem gravada direto no banco, enviada há `horas`. */
async function mensagem(canal: string, autor: string, texto: string, horas = 0) {
  const [m] = await owner<{ id: string }[]>`
    insert into chat_messages (channel_id, author_id, body, created_at)
    values (${canal}, ${await idDe(autor)}, ${texto}, now() - ${`${horas} hours`}::interval) returning id`;
  return Number(m!.id);
}
const campo = (page: Page) => page.getByRole('textbox', { name: 'Mensagem', exact: true });
const enviar = async (page: Page, texto: string) => {
  await campo(page).fill(texto);
  await campo(page).press('Enter');
  // Só a mensagem de verdade (com ID do servidor) tem o menu.
  await expect(bolha(page, texto).getByRole('button', { name: 'Opções da mensagem' })).toHaveCount(
    1,
  );
};

test('editar pelo "…": a outra pessoa vê o texto novo e "editada" sem recarregar', async ({
  page,
}) => {
  await mensagem(await geralId(), 'ana', 'Bom dia, time!', 1);
  await entrar(page, 'igor');
  const ana = await outraPessoa(page, 'ana');
  await enviar(page, 'A reunião é às 15h');
  await expect(naConversa(ana, 'A reunião é às 15h')).toBeVisible();

  // O que estava no campo volta depois.
  await campo(page).fill('rascunho de antes');
  await abrirMenu(page, 'A reunião é às 15h');
  await expect(menuDaMensagem(page)).toContainText(/Dá para editar e apagar até .* às \d\d:\d\d\./);
  await menuDaMensagem(page).getByRole('menuitem', { name: 'Editar' }).click();
  await expect(page.getByText('Editando mensagem')).toBeVisible();
  await expect(campo(page)).toHaveValue('A reunião é às 15h');
  await expect(campo(page)).toBeFocused();
  await campo(page).fill('A reunião é às 16h');
  await campo(page).press('Enter');

  await expect(bolha(page, 'A reunião é às 16h')).toContainText('editada');
  await expect(page.getByText('Editando mensagem')).toHaveCount(0);
  await expect(campo(page)).toHaveValue('rascunho de antes');
  await expect(page.getByRole('button', { name: /^Geral/ })).toContainText('A reunião é às 16h');

  await expect(bolha(ana, 'A reunião é às 16h')).toContainText('editada');
  await expect(naConversa(ana, 'A reunião é às 15h')).toHaveCount(0);
  await expect(ana.getByRole('button', { name: /^Geral/ })).toContainText('A reunião é às 16h');
});

test('botão direito, Esc e texto igual: nada muda e o rascunho volta', async ({ page }) => {
  await mensagem(await geralId(), 'igor', 'texto de hoje');
  await entrar(page, 'igor');
  await campo(page).fill('escrevendo outra coisa');
  await naConversa(page, 'texto de hoje').click({ button: 'right' });
  await menuDaMensagem(page).getByRole('menuitem', { name: 'Editar' }).click();
  await campo(page).fill('mudei de ideia');
  await campo(page).press('Escape');
  await expect(campo(page)).toHaveValue('escrevendo outra coisa');

  let pedidos = 0;
  page.on('request', (r) => {
    if (r.method() === 'PATCH') pedidos++;
  });
  await abrirMenu(page, 'texto de hoje');
  await menuDaMensagem(page).getByRole('menuitem', { name: 'Editar' }).click();
  await campo(page).press('Enter');
  await expect(page.getByText('Editando mensagem')).toHaveCount(0);
  await expect(campo(page)).toHaveValue('escrevendo outra coisa');
  expect(pedidos).toBe(0);
  await expect(bolha(page, 'texto de hoje')).not.toContainText('editada');
});

test('seta para cima edita a última; a menção também se troca e se tira', async ({ page }) => {
  const nome = `Marina Edição ${Date.now()}`;
  await owner`
    insert into leads (name, instagram, income_band, source, tier, stage_id, sdr_id, created_by)
    select ${nome}, ${`m${Date.now()}`}, 'R8_15K', 'BIO', 'P1', s.id, u.id, u.id
    from "user" u, pipeline_stages s where u.username = 'igor' and s.key = 'SONDAGEM'`;
  await mensagem(await geralId(), 'igor', 'a primeira');
  await mensagem(await geralId(), 'igor', 'a última');
  await mensagem(await geralId(), 'ana', 'a da Ana');
  await entrar(page, 'igor');
  await expect(naConversa(page, 'a da Ana')).toBeVisible();

  await campo(page).press('ArrowUp');
  await expect(campo(page)).toHaveValue('a última');
  await buscarLead(page, nome);
  await page.getByRole('button', { name: nome }).click();
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(bolha(page, 'a última').getByRole('link', { name: nome })).toBeVisible();
  await expect(bolha(page, 'a última')).toContainText('editada');
  await expect(page.getByText('Editando mensagem')).toHaveCount(0);

  await campo(page).press('ArrowUp');
  await page.getByRole('button', { name: 'Remover menção' }).click();
  await campo(page).press('Enter');
  await expect(bolha(page, 'a última').getByRole('link')).toHaveCount(0);
});

test('apagar no Geral pergunta antes e some para todos, também da lista e das não lidas', async ({
  page,
}) => {
  await mensagem(await geralId(), 'ana', 'fica');
  await entrar(page, 'igor');
  const ana = await outraPessoa(page, 'ana');
  await enviar(page, 'telefone errado');
  await expect(naConversa(ana, 'telefone errado')).toBeVisible();

  await abrirMenu(page, 'telefone errado');
  await menuDaMensagem(page).getByRole('menuitem', { name: 'Apagar' }).click();
  const janela = page.getByRole('dialog', { name: 'Apagar mensagem?' });
  await expect(janela).toContainText(
    'Ela some para toda a equipe, sem deixar aviso. Não dá para desfazer.',
  );
  await expect(janela).toContainText('telefone errado');
  await expect(janela.getByRole('button', { name: 'Cancelar' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(janela).toHaveCount(0);
  await expect(naConversa(page, 'telefone errado')).toBeVisible();

  await abrirMenu(page, 'telefone errado');
  await menuDaMensagem(page).getByRole('menuitem', { name: 'Apagar' }).click();
  await janela.getByRole('button', { name: 'Apagar' }).click();
  await expect(janela).toHaveCount(0);
  for (const p of [page, ana]) {
    await expect(p.getByText('telefone errado')).toHaveCount(0);
    await expect(p.getByRole('button', { name: /^Geral/ })).toContainText('fica');
  }
  const [linha] = await owner<
    { body: string }[]
  >`select body from chat_messages where deleted_at is not null`;
  expect(linha!.body).toBe('');
});

test('na conversa privada a pergunta diz para quem some', async ({ page }) => {
  const dm = await dmEntre('igor', 'ana');
  await mensagem(dm, 'igor', 'só nós dois');
  await entrar(page, 'igor');
  await page.getByRole('button', { name: /^Ana/ }).click();
  await abrirMenu(page, 'só nós dois');
  await menuDaMensagem(page).getByRole('menuitem', { name: 'Apagar' }).click();
  await expect(page.getByRole('dialog', { name: 'Apagar mensagem?' })).toContainText(
    'Ela some para você e para Ana, sem deixar aviso.',
  );
});

test('passou de 48 horas: só responde e copia; a de outra pessoa também', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await mensagem(await geralId(), 'igor', 'semana cheia', 49);
  await mensagem(await geralId(), 'ana', 'da Ana');
  await entrar(page, 'igor');
  await abrirMenu(page, 'semana cheia');
  await expect(menuDaMensagem(page).getByRole('menuitem')).toHaveText([
    'Responder',
    'Copiar texto',
  ]);
  await expect(menuDaMensagem(page)).toContainText(
    'Passou de 48 horas: não dá mais para editar nem apagar.',
  );
  await menuDaMensagem(page).getByRole('menuitem', { name: 'Copiar texto' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('semana cheia');

  await abrirMenu(page, 'da Ana');
  await expect(menuDaMensagem(page).getByRole('menuitem')).toHaveText([
    'Responder',
    'Copiar texto',
  ]);
  await expect(menuDaMensagem(page).locator('p')).toHaveCount(0);
  // Clicar fora fecha.
  await page.mouse.click(700, 780);
  await expect(menuDaMensagem(page)).toHaveCount(0);
});

test('a liderança apaga a mensagem de outra pessoa no Geral, e não na privada (3B)', async ({
  page,
}) => {
  await mensagem(await geralId(), 'igor', 'mensagem do Igor', 300);
  await mensagem(await dmEntre('igor', 'ana'), 'igor', 'privada do Igor');
  await entrar(page, 'ana');
  await abrirMenu(page, 'mensagem do Igor');
  await expect(menuDaMensagem(page).getByRole('menuitem')).toHaveText([
    'Responder',
    'Copiar texto',
    'Apagar',
  ]);
  await menuDaMensagem(page).getByRole('menuitem', { name: 'Apagar' }).click();
  const janela = page.getByRole('dialog', { name: 'Apagar mensagem?' });
  await expect(janela.locator('blockquote')).toHaveText(/Igor\s*mensagem do Igor/);
  await janela.getByRole('button', { name: 'Apagar' }).click();
  await expect(page.getByText('mensagem do Igor')).toHaveCount(0);

  await page.getByRole('button', { name: /^Igor/ }).click();
  await abrirMenu(page, 'privada do Igor');
  await expect(menuDaMensagem(page).getByRole('menuitem')).toHaveText([
    'Responder',
    'Copiar texto',
  ]);
});

test('o prazo venceu com a edição aberta: a frase aparece e o texto novo não se perde', async ({
  page,
}) => {
  const id = await mensagem(await geralId(), 'igor', 'quase no prazo', 47);
  await entrar(page, 'igor');
  await campo(page).press('ArrowUp');
  await campo(page).fill('texto novo comprido');
  await owner`update chat_messages set created_at = now() - interval '49 hours' where id = ${id}`;
  await campo(page).press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'Passou de 48 horas' })).toHaveText(
    'Passou de 48 horas: não dá mais para editar.',
  );
  await expect(campo(page)).toHaveValue('texto novo comprido');
  await expect(naConversa(page, 'quase no prazo').first()).toBeVisible();
  await campo(page).press('Escape');
  await expect(campo(page)).toHaveValue('');
});

test('pelo teclado: Tab chega no "…", setas andam, Esc devolve o foco', async ({ page }) => {
  await mensagem(await geralId(), 'igor', 'só teclado');
  await entrar(page, 'igor');
  const pontos = bolha(page, 'só teclado').getByRole('button', { name: 'Opções da mensagem' });
  await pontos.focus();
  await page.keyboard.press('Enter');
  const item = (nome: string) => menuDaMensagem(page).getByRole('menuitem', { name: nome });
  await expect(item('Responder')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(item('Editar')).toBeFocused();
  // Para cima: "Responder", a fila de reações e, dando a volta, o último.
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(item('Apagar')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menuDaMensagem(page)).toHaveCount(0);
  await expect(pontos).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(campo(page)).toBeFocused();
  await expect(campo(page)).toHaveValue('só teclado');
});

test('edição em outra conversa não busca as mensagens desta (NPAC-72)', async ({ page }) => {
  const dm = await dmEntre('igor', 'ana');
  await mensagem(dm, 'ana', 'na privada');
  const aqui = await mensagem(await geralId(), 'ana', 'no Geral');
  await entrar(page, 'igor');
  await expect(naConversa(page, 'no Geral')).toBeVisible();
  // Espera a abertura assentar (lista, mensagens e "lido até").
  await page.waitForTimeout(3000);
  const pedidos: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/api/chat/')) pedidos.push(u.pathname.split('/').at(-1)!);
  });

  const ana = await outraPessoa(page, 'ana');
  await ana.getByRole('button', { name: /^Igor/ }).click();
  await abrirMenu(ana, 'na privada');
  await menuDaMensagem(ana).getByRole('menuitem', { name: 'Editar' }).click();
  await campo(ana).fill('na privada, corrigida');
  await campo(ana).press('Enter');
  await expect(page.getByRole('button', { name: /^Ana/ })).toContainText('na privada, corrigida');
  await page.waitForTimeout(2500);
  expect(pedidos.filter((p) => p === 'messages')).toEqual([]);

  // A desta conversa, sim, e uma vez só.
  await ana.getByRole('button', { name: /^Geral/ }).click();
  await abrirMenu(ana, 'no Geral');
  await menuDaMensagem(ana).getByRole('menuitem', { name: 'Editar' }).click();
  await campo(ana).fill('no Geral, corrigida');
  await campo(ana).press('Enter');
  await expect(bolha(page, 'no Geral, corrigida')).toHaveAttribute('data-msg', String(aqui));
  await page.waitForTimeout(2500);
  expect(pedidos.filter((p) => p === 'messages')).toHaveLength(1);
});

test('quem lê mais acima não sai do lugar quando outra mensagem muda', async ({ page }) => {
  const g = await geralId();
  await owner`
    insert into chat_messages (channel_id, author_id, body, created_at)
    select ${g}, ${await idDe('ana')}, 'linha ' || lpad(n::text, 2, '0'), now() - (70 - n) * interval '6 minutes'
    from generate_series(1, 60) n`;
  await entrar(page, 'igor');
  const rola = page.locator('.ch-rola');
  await expect(naConversa(page, 'linha 60')).toBeVisible();
  // Lê no meio, com mensagens das duas páginas já carregadas.
  await rola.evaluate((el) => (el.scrollTop = 0));
  await expect(naConversa(page, 'linha 01')).toBeAttached();
  await rola.evaluate((el) => (el.scrollTop = el.scrollHeight / 2));
  await page.waitForTimeout(300);
  const onde = (texto: string) =>
    naConversa(page, texto).evaluate((el) => Math.round(el.getBoundingClientRect().top));
  const antes = await onde('linha 35');

  const ana = await outraPessoa(page, 'ana');
  // Uma apagada e uma editada acima de quem lê, já fora das 50 mais novas.
  await owner`update chat_channels set rev = rev + 2 where id = ${g}`;
  const [c] = await owner<{ rev: string }[]>`select rev from chat_channels where id = ${g}`;
  await owner.begin(async (tx) => {
    await tx`update chat_messages set body = '', deleted_at = now(), rev = ${Number(c!.rev) - 1} where body = 'linha 03'`;
    await tx`update chat_messages set body = ${`linha 05 ${'bem mais comprida '.repeat(20)}`}, edited_at = now(), rev = ${Number(c!.rev)} where body = 'linha 05'`;
  });
  await expect(naConversa(page, 'linha 03')).toHaveCount(0);
  await expect(naConversa(page, /linha 05 bem mais/)).toBeAttached();
  expect(Math.abs((await onde('linha 35')) - antes)).toBeLessThanOrEqual(1);
  await expect(ana.getByRole('navigation', { name: 'Conversas' })).toBeVisible();
});

test.describe('no toque', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test('segurar abre o menu, soltar não fecha e tocar fora fecha; rolar não abre', async ({
    page,
  }) => {
    await mensagem(await geralId(), 'igor', 'segure aqui');
    await entrar(page, 'igor');
    await page.getByRole('button', { name: /^Geral/ }).click();
    const alvo = bolha(page, 'segure aqui');
    const dedo = (tipo: string, dy = 0) =>
      alvo.evaluate(
        (el, { tipo, dy }) => {
          const r = el.getBoundingClientRect();
          el.dispatchEvent(
            new PointerEvent(tipo, {
              pointerType: 'touch',
              isPrimary: true,
              bubbles: true,
              cancelable: true,
              clientX: r.left + 20,
              clientY: r.top + 12 + dy,
            }),
          );
        },
        { tipo, dy },
      );
    await expect(alvo).toBeVisible();
    await dedo('pointerdown');
    await dedo('pointermove', 40);
    await page.waitForTimeout(600);
    await expect(menuDaMensagem(page)).toHaveCount(0);

    await dedo('pointerdown');
    await expect(menuDaMensagem(page)).toBeVisible();
    await dedo('pointerup');
    await alvo.dispatchEvent('click');
    await expect(menuDaMensagem(page)).toBeVisible();
    await expect(page.locator('.ch-veu')).toBeVisible();
    await page.touchscreen.tap(180, 60);
    await expect(menuDaMensagem(page)).toHaveCount(0);

    await dedo('pointerdown');
    await menuDaMensagem(page).getByRole('menuitem', { name: 'Editar' }).tap();
    await expect(campo(page)).toBeFocused();
    await campo(page).fill('editada no celular');
    await page.getByRole('button', { name: 'Salvar' }).tap();
    await expect(bolha(page, 'editada no celular')).toContainText('editada');
  });
});
