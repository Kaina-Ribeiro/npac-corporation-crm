import { fileURLToPath } from 'node:url';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';
import { abrirMenu, bolha, menuDaMensagem, naConversa } from './chat-helpers.js';

// NPAC-102, Parte 3: responder (menu, seta e arrastar), ir até a original e as seis reações.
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
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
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
    .newContext({ viewport: { width: 1280, height: 800 } });
  sessoes.push(contexto);
  const p = await contexto.newPage();
  await entrar(p, usuario);
  return p;
}
const geralId = async () =>
  (await owner<{ id: string }[]>`select id from chat_channels where kind = 'GENERAL'`)[0]!.id;
/** Mensagem no Geral, direto no banco, de `min` minutos atrás. */
async function mensagem(autor: string, texto: string, min = 1) {
  const [m] = await owner<{ id: string }[]>`
    insert into chat_messages (channel_id, author_id, body, created_at)
    select ${await geralId()}, id, ${texto}, now() - ${`${min} minutes`}::interval
    from "user" where username = ${autor} returning id`;
  return Number(m!.id);
}
const campo = (page: Page) => page.getByRole('textbox', { name: 'Mensagem', exact: true });
const faixa = (page: Page) => page.locator('.ch-faixa');
const reacao = (page: Page, texto: string, nome: RegExp) =>
  bolha(page, texto).locator('.ch-reacoes').getByRole('button', { name: nome });
const gravadas = () => owner<{ body: string; resposta: string | null }[]>`
  select m.body, o.body resposta from chat_messages m left join chat_messages o on o.id = m.reply_to_id
  order by m.id`;

test('responder pela seta: faixa na cápsula, citação na conversa dos dois e aviso como mensagem normal', async ({
  page,
}) => {
  await mensagem('sonia', 'A Carolina remarcou para sexta. Confirma?');
  await entrar(page, 'igor');
  const sonia = await outraPessoa(page, 'sonia');
  const pergunta = bolha(page, 'A Carolina remarcou');
  await pergunta.hover();
  await pergunta.getByRole('button', { name: 'Responder' }).click();
  await expect(faixa(page)).toContainText('Respondendo a Sônia');
  await expect(faixa(page)).toContainText('A Carolina remarcou para sexta. Confirma?');
  await expect(campo(page)).toBeFocused();
  await campo(page).fill('Confirmado!');
  await campo(page).press('Enter');
  await expect(faixa(page)).toHaveCount(0);

  const ir = { name: 'Ir para a mensagem de Sônia: A Carolina remarcou para sexta. Confirma?' };
  await expect(bolha(page, 'Confirmado!').getByRole('button', ir)).toBeVisible();
  // Quem escreveu a original lê "Você".
  await expect(bolha(sonia, 'Confirmado!').getByRole('button', { name: /^Ir para/ })).toContainText(
    'Você',
  );
  // A próxima não leva a citação.
  await campo(page).fill('Outra coisa');
  await campo(page).press('Enter');
  await expect(naConversa(sonia, 'Outra coisa')).toBeVisible();
  expect((await gravadas()).slice(1)).toEqual([
    { body: 'Confirmado!', resposta: 'A Carolina remarcou para sexta. Confirma?' },
    { body: 'Outra coisa', resposta: null },
  ]);
});

test('responder pelo menu, desistir e editar no meio: o que estava escrito fica', async ({
  page,
}) => {
  await mensagem('ana', 'Bom dia, time!', 3);
  await mensagem('igor', 'Já respondo');
  await entrar(page, 'igor');
  await campo(page).fill('meu rascunho');
  await abrirMenu(page, 'Bom dia, time!');
  // "Responder" vem primeiro e já marcado: Enter responde.
  await expect(menuDaMensagem(page).getByRole('menuitem').first()).toHaveText('Responder');
  await page.keyboard.press('Enter');
  await expect(faixa(page)).toContainText('Respondendo a Ana');
  await expect(campo(page)).toHaveValue('meu rascunho');
  await expect(campo(page)).toBeFocused();

  // Editar guarda a resposta junto do rascunho e devolve os dois.
  await abrirMenu(page, 'Já respondo');
  await menuDaMensagem(page).getByRole('menuitem', { name: 'Editar' }).click();
  await expect(faixa(page)).toContainText('Editando mensagem');
  await expect(faixa(page)).toHaveCount(1);
  await campo(page).press('Escape');
  await expect(faixa(page)).toContainText('Respondendo a Ana');
  await expect(campo(page)).toHaveValue('meu rascunho');

  await campo(page).press('Escape');
  await expect(faixa(page)).toHaveCount(0);
  await expect(campo(page)).toHaveValue('meu rascunho');

  // Responder à própria, e o X.
  await abrirMenu(page, 'Já respondo');
  await menuDaMensagem(page).getByRole('menuitem', { name: 'Responder' }).click();
  await expect(faixa(page)).toContainText('Respondendo a você');
  await page.getByRole('button', { name: 'Cancelar resposta' }).click();
  await expect(faixa(page)).toHaveCount(0);
  await expect(campo(page)).toHaveValue('meu rascunho');
});

test('a citação acompanha a original: editada, e apagada com a resposta no meio', async ({
  page,
}) => {
  await mensagem('igor', 'Reunião às 15h', 2);
  await entrar(page, 'igor');
  const ana = await outraPessoa(page, 'ana');
  const responder = async (texto: string) => {
    await bolha(ana, texto).first().hover();
    await bolha(ana, texto).first().getByRole('button', { name: 'Responder' }).click();
  };
  await responder('Reunião às 15h');
  await campo(ana).fill('Combinado');
  await campo(ana).press('Enter');
  await expect(bolha(page, 'Combinado')).toContainText('Reunião às 15h');

  // A Ana começa outra resposta; o Igor edita e depois apaga a original.
  await responder('Reunião às 15h');
  await campo(ana).fill('Aliás, levo o material');
  const original = page.locator('[data-msg]').first();
  await original.hover();
  await original.getByRole('button', { name: 'Opções da mensagem' }).click();
  await menuDaMensagem(page).getByRole('menuitem', { name: 'Editar' }).click();
  await campo(page).fill('Reunião às 16h');
  await campo(page).press('Enter');
  for (const p of [page, ana]) await expect(bolha(p, 'Combinado')).toContainText('Reunião às 16h');
  await expect(faixa(ana)).toContainText('Reunião às 16h');

  await original.hover();
  await original.getByRole('button', { name: 'Opções da mensagem' }).click();
  await menuDaMensagem(page).getByRole('menuitem', { name: 'Apagar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Apagar' }).click();
  for (const p of [page, ana]) {
    await expect(bolha(p, 'Combinado')).toContainText('Mensagem apagada');
    await expect(naConversa(p, 'Reunião às 16h')).toHaveCount(0);
    await expect(bolha(p, 'Combinado').getByRole('button', { name: /^Ir para/ })).toHaveCount(0);
  }
  // A faixa sai e o que ela estava escrevendo fica.
  await expect(faixa(ana)).toHaveCount(0);
  await expect(campo(ana)).toHaveValue('Aliás, levo o material');
});

test('original apagada na hora de enviar: avisa, e "Tentar de novo" manda sem a citação', async ({
  page,
}) => {
  const id = await mensagem('ana', 'Vai sumir');
  await entrar(page, 'igor');
  await bolha(page, 'Vai sumir').hover();
  await bolha(page, 'Vai sumir').getByRole('button', { name: 'Responder' }).click();
  // Sem subir o número da conversa: esta tela ainda não sabe.
  await owner`update chat_messages set deleted_at = now(), body = '' where id = ${id}`;
  await campo(page).fill('Resposta atrasada');
  await campo(page).press('Enter');
  await expect(naConversa(page, 'Essa mensagem foi apagada.')).toBeVisible();
  await page.getByRole('button', { name: 'Tentar de novo' }).click();
  await expect(page.getByRole('button', { name: 'Tentar de novo' })).toHaveCount(0);
  await expect
    .poll(async () => (await gravadas()).at(-1))
    .toEqual({ body: 'Resposta atrasada', resposta: null });
});

test('atalhos ao lado da mensagem: inteiros na conversa em toda largura, sem ela andar para o lado', async ({
  page,
}) => {
  const comprida =
    'Uma mensagem bem comprida, que ocupa a largura toda da conversa e quebra a linha.';
  await mensagem('ana', comprida, 4);
  await mensagem('ana', 'Oi', 3);
  await mensagem('igor', comprida.toUpperCase(), 2);
  await mensagem('igor', 'Ok', 1);
  await entrar(page, 'igor');
  const rola = page.locator('.ch-rola');
  for (const width of [768, 1024, 1199, 1200, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    for (const texto of [comprida, 'Oi', comprida.toUpperCase(), 'Ok']) {
      const alvo = page
        .locator('[data-msg]')
        .filter({ has: page.getByText(texto, { exact: true }) });
      await alvo.hover();
      await alvo.getByRole('button', { name: 'Reagir', exact: true }).focus();
      const c = (await rola.boundingBox())!;
      const a = (await alvo.locator('.ch-atalhos').boundingBox())!;
      expect(a.x, `${texto} em ${width}px`).toBeGreaterThanOrEqual(c.x);
      expect(a.x + a.width, `${texto} em ${width}px`).toBeLessThanOrEqual(c.x + c.width);
      expect(
        await rola.evaluate((el) => [el.scrollLeft, el.scrollWidth - el.clientWidth]),
        `${texto} em ${width}px`,
      ).toEqual([0, 0]);
    }
  }
});

test('tocar na citação busca as antigas até a original, e ela pisca uma vez', async ({ page }) => {
  await owner`
    insert into chat_messages (channel_id, author_id, body, created_at)
    select ${await geralId()}, u.id, 'Conversa número ' || n, now() - (400 - n) * interval '1 minute'
    from generate_series(1, 170) n, "user" u where u.username = 'ana' order by n`;
  await owner`
    insert into chat_messages (channel_id, author_id, body, reply_to_id)
    select ${await geralId()}, u.id, 'Sobre aquela lá do começo',
      (select id from chat_messages where body = 'Conversa número 5')
    from "user" u where u.username = 'sonia'`;
  await entrar(page, 'igor');
  const cita = bolha(page, 'Sobre aquela lá do começo').getByRole('button', { name: /^Ir para/ });
  await expect(cita).toContainText('Conversa número 5');
  await expect(naConversa(page, 'Conversa número 5', { exact: true })).toHaveCount(1);
  const pedidos: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('before=')) pedidos.push(r.url());
  });
  await cita.click();
  const original = page
    .locator('[data-msg]')
    .filter({ has: page.getByText('Conversa número 5', { exact: true }) })
    .first();
  await expect(original).toHaveAttribute('data-piscando', 'true');
  await expect(original).toBeInViewport({ ratio: 1 });
  expect(pedidos.length).toBeGreaterThanOrEqual(3);
  await expect(original).not.toHaveAttribute('data-piscando', 'true');
  // Uma busca por página: nada repetido.
  await expect(page.getByText('Conversa número 60', { exact: true })).toHaveCount(1);
  expect(new Set(pedidos).size).toBe(pedidos.length);
});

test('reagir: a outra pessoa vê sem recarregar a conversa, sem não lida; trocar e tirar', async ({
  page,
}) => {
  await mensagem('ana', 'Que mês, time!');
  await entrar(page, 'igor');
  const ana = await outraPessoa(page, 'ana');
  const pedidos: string[] = [];
  ana.on('request', (r) => {
    if (/\/messages(\?|$)/.test(r.url())) pedidos.push(new URL(r.url()).search);
  });
  const alvo = bolha(page, 'Que mês, time!');
  await alvo.hover();
  await alvo.getByRole('button', { name: 'Reagir', exact: true }).click();
  const barra = page.getByRole('menu', { name: 'Reagir' });
  await expect(barra.getByRole('menuitemradio')).toHaveText(['👍', '❤️', '😂', '🔥', '👏', '🎉']);
  await barra.getByRole('menuitemradio', { name: 'Reagir com 🔥' }).click();
  await expect(barra).toHaveCount(0);
  await expect(reacao(page, 'Que mês', /🔥 1: Você/)).toHaveAttribute('aria-pressed', 'true');
  await expect(reacao(ana, 'Que mês', /🔥 1: Igor/)).toHaveAttribute('aria-pressed', 'false');
  // Só o que mudou, pelo número da conversa; nenhuma não lida.
  expect(pedidos.every((q) => q.startsWith('?rev='))).toBe(true);
  expect(pedidos.length).toBeLessThanOrEqual(2);
  await expect(ana.getByLabel(/não lidas/)).toHaveCount(0);
  await expect(ana).toHaveTitle(/^(?!\(\d)/);

  // A Ana toca na mesma etiqueta: dois. O balão diz quem.
  await reacao(ana, 'Que mês', /🔥/).click();
  await expect(reacao(page, 'Que mês', /🔥 2: Você e Ana/)).toBeVisible();
  await reacao(page, 'Que mês', /🔥/).hover();
  await expect(alvo.locator('.ch-balao')).toBeVisible();
  await expect(alvo.locator('.ch-balao')).toHaveText('Você e Ana');

  // Trocar pelo menu (a minha vem dourada) e tirar tocando nela.
  await abrirMenu(page, 'Que mês, time!');
  const fila = menuDaMensagem(page).getByRole('group', { name: 'Reagir' });
  await expect(fila.getByRole('menuitemradio', { checked: true })).toHaveText('🔥');
  await fila.getByRole('menuitemradio', { name: 'Reagir com 👏' }).click();
  await expect(reacao(ana, 'Que mês', /👏 1: Igor/)).toBeVisible();
  await expect(reacao(ana, 'Que mês', /🔥 1: Você/)).toBeVisible();
  await reacao(page, 'Que mês', /👏/).click();
  await expect(reacao(ana, 'Que mês', /👏/)).toHaveCount(0);
  await expect(bolha(page, 'Que mês').locator('.ch-reacoes button')).toHaveCount(1);
});

test('reagir sem conexão: volta como estava e avisa', async ({ page }) => {
  await mensagem('ana', 'Que mês, time!');
  await entrar(page, 'igor');
  await page.route('**/reaction', (rota) => rota.abort());
  await bolha(page, 'Que mês').hover();
  await bolha(page, 'Que mês').getByRole('button', { name: 'Reagir', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Reagir com 👍' }).click();
  await expect(page.getByText('Sem conexão')).toBeVisible();
  await expect(bolha(page, 'Que mês').locator('.ch-reacoes')).toHaveCount(0);
});

test('toques seguidos sem conexão: volta ao que está gravado, não ao toque anterior', async ({
  page,
}) => {
  await mensagem('ana', 'Que mês, time!');
  await entrar(page, 'igor');
  let falhas = 0;
  await page.route('**/reaction', async (rota) => {
    await new Promise((ok) => setTimeout(ok, 1500));
    falhas++;
    await rota.abort();
  });
  for (const emoji of ['👍', '🔥']) {
    await bolha(page, 'Que mês').hover();
    await bolha(page, 'Que mês').getByRole('button', { name: 'Reagir', exact: true }).click();
    await page.getByRole('menuitemradio', { name: `Reagir com ${emoji}` }).click();
  }
  await expect(reacao(page, 'Que mês', /🔥 1: Você/)).toBeVisible();
  await expect.poll(() => falhas).toBe(2);
  await expect(bolha(page, 'Que mês').locator('.ch-reacoes')).toHaveCount(0);
});

test('toques seguidos na mesma mensagem: fica o último', async ({ page }) => {
  await mensagem('ana', 'Que mês, time!');
  await entrar(page, 'igor');
  await page.route('**/reaction', async (rota) => {
    await new Promise((ok) => setTimeout(ok, 150));
    await rota.continue();
  });
  for (const emoji of ['👍', '🔥', '🎉']) {
    await bolha(page, 'Que mês').hover();
    await bolha(page, 'Que mês').getByRole('button', { name: 'Reagir', exact: true }).click();
    await page.getByRole('menuitemradio', { name: `Reagir com ${emoji}` }).click();
  }
  const noBanco = async () =>
    (await owner<{ r: Record<string, string> }[]>`select reacoes r from chat_messages`)[0]!.r;
  await expect.poll(async () => Object.values(await noBanco())).toEqual(['🎉']);
  await expect(reacao(page, 'Que mês', /🎉 1: Você/)).toBeVisible();
  await expect(bolha(page, 'Que mês').locator('.ch-reacoes button')).toHaveCount(1);
});

test('só pelo teclado: reagir e responder, com o foco voltando para a mensagem', async ({
  page,
}) => {
  await mensagem('ana', 'Que mês, time!');
  await entrar(page, 'igor');
  const alvo = bolha(page, 'Que mês');
  const opcoes = alvo.getByRole('button', { name: 'Opções da mensagem' });
  await opcoes.focus();
  await page.keyboard.press('Enter');
  const menu = menuDaMensagem(page);
  await expect(menu.getByRole('menuitem', { name: 'Responder' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(menu.getByRole('menuitemradio', { name: 'Reagir com 👍' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(menu.getByRole('menuitemradio', { name: 'Reagir com 😂' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Responder' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(opcoes).toBeFocused();

  const atalho = alvo.getByRole('button', { name: 'Reagir', exact: true });
  await atalho.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemradio', { name: 'Reagir com 👍' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(reacao(page, 'Que mês', /🎉 1: Você/)).toBeVisible();
  await expect(atalho).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(faixa(page)).toContainText('Respondendo a Ana');
  await expect(campo(page)).toBeFocused();
});

test('responder com duas fotos: a citação vai só na primeira, e a foto citada tem miniatura', async ({
  page,
}) => {
  const midia = (nome: string) =>
    fileURLToPath(new URL(`../../../docs/prototipos/npac-102/midia/${nome}`, import.meta.url));
  await mensagem('ana', 'Manda o quadro?');
  await entrar(page, 'igor');
  await bolha(page, 'Manda o quadro?').hover();
  await bolha(page, 'Manda o quadro?').getByRole('button', { name: 'Responder' }).click();
  const conversa = page.getByRole('region', { name: /^Conversa / });
  await conversa
    .locator('input[type="file"]')
    .setInputFiles([midia('quadro.jpg'), midia('print.jpg')]);
  await expect(page.getByRole('img', { name: 'print.jpg' })).toBeVisible();
  await campo(page).press('Enter');
  await expect(conversa.getByRole('button', { name: 'Abrir foto' })).toHaveCount(2);
  expect((await gravadas()).map((m) => m.resposta)).toEqual([null, 'Manda o quadro?', null]);

  // A foto sem texto também se responde, pela miniatura.
  const foto = conversa.getByRole('listitem').filter({ has: page.locator('.ch-quadro') });
  await foto.last().hover();
  await foto.last().getByRole('button', { name: 'Responder' }).click();
  await expect(faixa(page)).toContainText('Foto');
  await campo(page).fill('Esse é o de ontem');
  await campo(page).press('Enter');
  const mini = bolha(page, 'Esse é o de ontem').locator('.ch-cita img');
  await expect
    .poll(() => mini.evaluate((el) => (el as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
});

test.describe('no toque', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  /** O dedo de verdade (o navegador decide entre rolar e arrastar): de um ponto a outro, em passos. */
  async function dedo(page: Page, de: [number, number], ate: [number, number], solta = true) {
    const cdp = await page.context().newCDPSession(page);
    const ponto = (x: number, y: number) => ({ touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', ...ponto(...de) });
    for (let i = 1; i <= 10; i++) {
      const [x, y] = [0, 1].map((k) => de[k]! + ((ate[k]! - de[k]!) * i) / 10) as [number, number];
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', ...ponto(x, y) });
    }
    const soltar = () =>
      cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    if (solta) await soltar();
    return soltar;
  }

  test('arrastar para a esquerda responde; pouco, para a direita, na vertical ou da borda, não', async ({
    page,
  }) => {
    for (let i = 30; i > 1; i--) await mensagem('ana', `Mensagem da Ana ${i}`, i);
    await mensagem('igor', 'A minha última');
    await entrar(page, 'igor');
    await page.getByRole('button', { name: /^Geral/ }).click();
    const alvo = bolha(page, 'A minha última');
    await expect(alvo).toBeVisible();
    const caixa = (await alvo.boundingBox())!;
    const meio = caixa.y + caixa.height / 2;
    const x = caixa.x + caixa.width / 2;

    // Da borda: é do aparelho (avançar e voltar do iPhone).
    await dedo(page, [385, meio], [250, meio]);
    await dedo(page, [x, meio], [x - 40, meio]);
    await dedo(page, [x, meio], [x + 60, meio]);
    await expect(faixa(page)).toHaveCount(0);
    await expect(menuDaMensagem(page)).toHaveCount(0);

    const soltar = await dedo(page, [x, meio], [x - 110, meio], false);
    await expect(alvo.locator('.ch-puxa')).toBeVisible();
    expect(
      await page.locator('.ch-rola').evaluate((el) => [el.scrollLeft, el.scrollWidth > 390]),
    ).toEqual([0, false]);
    await soltar();
    await expect(faixa(page)).toContainText('Respondendo a você');
    await expect(campo(page)).toBeFocused();
    await expect(alvo.locator('.ch-puxa')).toHaveCount(0);
    await expect.poll(async () => (await alvo.boundingBox())!.x).toBe(caixa.x);
    await page.getByRole('button', { name: 'Cancelar resposta' }).tap();
    await expect(faixa(page)).toHaveCount(0);
    await campo(page).blur();

    // Na vertical a conversa rola, e nada é respondido.
    const rola = page.locator('.ch-rola');
    const antes = await rola.evaluate((el) => el.scrollTop);
    await dedo(page, [x, 400], [x - 30, 640]);
    await expect.poll(() => rola.evaluate((el) => el.scrollTop)).toBeLessThan(antes);
    await expect(faixa(page)).toHaveCount(0);
  });
});
