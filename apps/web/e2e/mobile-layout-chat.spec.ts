import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';
import { arrastar, bolha, menuDaMensagem, naConversa, segurar } from './chat-helpers.js';

// NPAC-102 no celular (projeto 'iphone', WebKit): menu, edição e confirmação de apagar cabem na tela,
// com toques de 44 px, e a mensagem em edição continua à vista com o teclado aberto.
const owner = ownerSql(E2E_DB);
const TELAS = [
  [375, 667],
  [390, 844],
  [768, 1024],
  [1024, 768],
] as const;
/** Altura que sobra num iPhone 13 com o teclado aberto. */
const COM_TECLADO = { width: 390, height: 520 };

test.beforeEach(async () => {
  await owner`truncate rate_limit, chat_reads, chat_messages, chat_members`;
  await owner`delete from chat_channels where kind = 'DM'`;
  await owner`
    insert into chat_messages (channel_id, author_id, body, created_at)
    select c.id, u.id, v.texto, now() - v.min * interval '1 minute'
    from (values
      ('ana', 'Bom dia! Alinhamento às 14h.', 90), ('ana', 'Atualizem as remarcadas antes disso.', 80),
      ('igor', 'Primeira do Igor, que fica lá em cima.', 70), ('sonia', 'A Carolina confirmou para as 17h.', 60),
      ('igor', 'Do meio, do Igor', 55),
      ('murilo', 'Alguém tem o link do material do RDV?', 50), ('ana', 'Está na pasta da equipe. Se não achar, me chama.', 40),
      ('murilo', 'Achei, obrigado!', 30), ('sonia', 'Vou entrar agora na reunião das 15h.', 20),
      ('igor', 'Última do Igor', 1)) as v(quem, texto, min)
    join "user" u on u.username = v.quem, chat_channels c where c.kind = 'GENERAL'
    order by v.min desc`;
});
test.afterAll(async () => closeTestConnections());

async function abrirGeral(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill('igor');
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  await page.goto('/chat');
  await page.getByRole('button', { name: /^Geral/ }).click();
  await expect(naConversa(page, 'Última do Igor')).toBeVisible();
}
/** Menu, barra e janela abrem crescendo: medir antes de acabar dá uma caixa menor que a de verdade. */
const parado = (alvo: Locator) =>
  alvo.evaluate(async (el) => {
    const finitas = el
      .getAnimations({ subtree: true })
      .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity);
    await Promise.allSettled(finitas.map((a) => a.finished));
  });
/** A caixa inteira dentro da tela, já parada. */
async function cabe(page: Page, alvo: Locator, onde: string) {
  await parado(alvo);
  await expect
    .poll(
      () =>
        alvo.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
        }),
      { message: onde },
    )
    .toBe(true);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    onde,
  ).toBeLessThanOrEqual(1);
}
/** Área de toque, com o `::after` de `.toque` (que aumenta sem mudar o desenho). */
const toques = (alvo: Locator) =>
  alvo.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      const a = getComputedStyle(el, '::after');
      const lado = (x: string) => (a.position === 'absolute' ? parseFloat(x) || 0 : 0);
      return Math.min(Math.max(r.width, lado(a.width)), Math.max(r.height, lado(a.height)));
    }),
  );
const alturas = (alvo: Locator) =>
  alvo.evaluateAll((els) => els.map((el) => (el as HTMLElement).offsetHeight));
/** Inteira entre o topo da conversa e a caixa de escrever. */
const aVista = (page: Page, texto: string) =>
  bolha(page, texto).evaluate((el) => {
    const r = el.getBoundingClientRect();
    const topo = document.querySelector('.ch-topo')!.getBoundingClientRect().bottom;
    const pe = document.querySelector('.ch-escreve')!.getBoundingClientRect().top;
    return { topo: r.top >= topo - 12, pe: r.bottom <= pe };
  });

test('menu e confirmação cabem na tela, com toques de 44 px', async ({ page }) => {
  // Quatro larguras, duas mensagens em cada: no CI chegava a 27 dos 30 s.
  test.slow();
  await abrirGeral(page);
  for (const [width, height] of TELAS) {
    await page.setViewportSize({ width, height });
    for (const texto of ['Primeira do Igor', 'Última do Igor']) {
      const onde = `${texto} em ${width}px`;
      await bolha(page, texto).scrollIntoViewIfNeeded();
      await segurar(bolha(page, texto));
      const menu = menuDaMensagem(page);
      await cabe(page, menu, `menu de ${onde}`);
      for (const h of await alturas(menu.getByRole('menuitem')))
        expect(h, onde).toBeGreaterThanOrEqual(44);
      // O menu não cobre a mensagem dele.
      expect(
        await menu.evaluate((el, t) => {
          const m = el.getBoundingClientRect();
          const li = [...document.querySelectorAll('[data-msg]')].find((x) =>
            x.textContent!.includes(t),
          )!;
          const b = li.getBoundingClientRect();
          return m.top >= b.bottom - 1 || m.bottom <= b.top + 1;
        }, texto),
        onde,
      ).toBe(true);
      await menu.getByRole('menuitem', { name: 'Apagar' }).tap();
      const janela = page.getByRole('dialog', { name: 'Apagar mensagem?' });
      await cabe(page, janela, `apagar ${onde}`);
      for (const h of await alturas(janela.getByRole('button')))
        expect(h, onde).toBeGreaterThanOrEqual(44);
      await janela.getByRole('button', { name: 'Cancelar' }).tap();
      await expect(janela).toHaveCount(0);
    }
  }
});

test('editando com o teclado aberto, a mensagem continua à vista', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await abrirGeral(page);
  for (const texto of ['Do meio, do Igor', 'Última do Igor', 'Primeira do Igor']) {
    await page.setViewportSize({ width: 390, height: 844 });
    // Quase sempre a pessoa está no fim da conversa: abrir o teclado não pode esconder a mensagem.
    await page.locator('.ch-rola').evaluate((el) => (el.scrollTop = el.scrollHeight));
    if (texto.startsWith('Primeira')) await bolha(page, texto).scrollIntoViewIfNeeded();
    await segurar(bolha(page, texto));
    await menuDaMensagem(page).getByRole('menuitem', { name: 'Editar' }).tap();
    await expect(page.getByText('Editando mensagem')).toBeVisible();
    await page.setViewportSize(COM_TECLADO);
    await expect
      .poll(() => aVista(page, texto), { message: texto })
      .toEqual({ topo: true, pe: true });
    const cancelar = page.getByRole('button', { name: 'Cancelar edição' });
    const letra = await page
      .getByRole('textbox', { name: 'Mensagem' })
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(letra).toBeGreaterThanOrEqual(16);
    await cabe(page, page.locator('.ch-escreve'), 'caixa de escrever');
    await cancelar.tap();
    await expect(page.getByText('Editando mensagem')).toHaveCount(0);
  }
});

test('foto, PDF e tela cheia: cabem na tela, com toques de 44 px', async ({ page }) => {
  const midia = (nome: string) =>
    fileURLToPath(new URL(`../../../docs/prototipos/npac-102/midia/${nome}`, import.meta.url));
  await page.setViewportSize({ width: 390, height: 844 });
  await abrirGeral(page);
  const conversa = page.getByRole('region', { name: /^Conversa / });

  // No toque o clipe vai direto ao menu do aparelho (fotos, câmera e arquivos), sem o nosso.
  const [escolha] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Anexar foto ou PDF' }).tap(),
  ]);
  await expect(page.getByRole('menu', { name: 'Anexar' })).toHaveCount(0);
  await escolha.setFiles([midia('quadro.jpg'), midia('print.jpg')]);
  await conversa.locator('input[type="file"]').setInputFiles([
    {
      name: 'Um nome de arquivo bem comprido, sem fim, de uma proposta.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 x'),
    },
  ]);
  await expect(page.getByRole('img', { name: 'print.jpg' })).toBeVisible();
  for (const [width, height] of [...TELAS, [390, 520], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await cabe(page, page.locator('.ch-escreve'), `cápsula em ${width}x${height}`);
    for (const t of await toques(conversa.getByRole('button', { name: /^(Tirar|Anexar)/ })))
      expect(t, `${width}px`).toBeGreaterThanOrEqual(44);
  }

  // Primeiro sem conexão, depois de verdade.
  await page.route('**/anexos', (rota) => rota.abort(), { times: 3 });
  await page.getByRole('textbox', { name: 'Mensagem', exact: true }).fill('Da reunião de hoje');
  await page.getByRole('button', { name: 'Enviar', exact: true }).tap();
  await expect(conversa.getByText('Não enviada')).toHaveCount(3);
  for (const t of await toques(conversa.getByRole('button', { name: /^(Tentar|Descartar)/ })))
    expect(t).toBeGreaterThanOrEqual(44);
  // A barra de baixo voltou e o pé cresceu: os botões continuam à vista, acima da cápsula.
  await page.getByRole('textbox', { name: 'Mensagem', exact: true }).blur();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const pe = [...document.querySelectorAll('.ch-conv button')]
          .filter((b) => b.textContent === 'Descartar')
          .at(-1)!;
        return (
          document.querySelector('.ch-escreve')!.getBoundingClientRect().top -
          pe.getBoundingClientRect().bottom
        );
      }),
    )
    .toBeGreaterThanOrEqual(0);
  for (let i = 3; i > 0; i--) {
    await conversa.getByRole('button', { name: 'Tentar de novo' }).first().tap();
    await expect(conversa.getByText('Não enviada')).toHaveCount(i - 1);
  }
  const fotos = conversa.getByRole('button', { name: 'Abrir foto' });
  await expect(fotos).toHaveCount(2);
  await expect(conversa.getByRole('link', { name: /PDF, / })).toBeVisible();

  for (const [width, height] of TELAS) {
    await page.setViewportSize({ width, height });
    for (const alvo of [fotos.first(), conversa.getByRole('link', { name: /PDF, / })]) {
      await alvo.scrollIntoViewIfNeeded();
      const r = (await alvo.boundingBox())!;
      const c = (await page.locator('.ch-rola').boundingBox())!;
      expect(r.x, `${width}px`).toBeGreaterThanOrEqual(c.x);
      expect(r.x + r.width, `${width}px`).toBeLessThanOrEqual(c.x + c.width);
    }
    await fotos.first().scrollIntoViewIfNeeded();
    await fotos.first().tap();
    const visor = page.getByRole('dialog', { name: 'Foto' });
    await cabe(page, visor, `tela cheia em ${width}px`);
    // O foco fica na janela: no toque, nenhum botão abre com o anel dourado.
    await expect(visor).toBeFocused();
    await cabe(page, visor.locator('.ch-cena img'), `foto em tela cheia em ${width}px`);
    for (const t of await toques(visor.locator('header .bt')))
      expect(t, `${width}px`).toBeGreaterThanOrEqual(44);
    // O voltar do aparelho fecha a foto e fica na conversa.
    await page.goBack();
    await expect(visor).toHaveCount(0);
    await expect(conversa).toBeVisible();
  }

  // Segurar a foto abre o menu, sem abrir a tela cheia.
  await fotos.first().scrollIntoViewIfNeeded();
  await segurar(bolha(page, 'Da reunião de hoje'));
  await cabe(page, menuDaMensagem(page), 'menu da foto');
  await expect(page.getByRole('dialog', { name: 'Foto' })).toHaveCount(0);
});

test('responder e reagir: tudo na tela, com toques de 44 px; a borda é do voltar do iPhone', async ({
  page,
}) => {
  // São quatro larguras, com o menu aberto em quatro mensagens de cada.
  test.slow();
  // Com reações das outras pessoas em duas mensagens e uma resposta comprida.
  await owner`
    update chat_messages m set reacoes = (
      select jsonb_object_agg(u.id, v.emoji) from (values
        ('ana', '🔥'), ('sonia', '🔥'), ('murilo', '👏'), ('ronaldo', '👍'), ('diretor', '❤️')) as v(quem, emoji)
      join "user" u on u.username = v.quem)
    where body in ('Última do Igor', 'Achei, obrigado!')`;
  await owner`
    insert into chat_messages (channel_id, author_id, body, reply_to_id)
    select m.channel_id, u.id, 'Essa é a resposta da Sonia', m.id
    from chat_messages m, "user" u where u.username = 'sonia' and m.body like 'Está na pasta%'`;
  await abrirGeral(page);
  const barra = page.getByRole('menu', { name: 'Reagir' });
  const faixa = page.locator('.ch-faixa');
  for (const [width, height] of TELAS) {
    await page.setViewportSize({ width, height });
    for (const texto of ['Bom dia!', 'Primeira do Igor', 'Achei, obrigado!', 'Última do Igor']) {
      const onde = `${texto} em ${width}px`;
      const alvo = bolha(page, texto);
      await alvo.scrollIntoViewIfNeeded();
      await segurar(alvo);
      await cabe(page, barra, `reações de ${onde}`);
      await cabe(page, menuDaMensagem(page), `menu de ${onde}`);
      for (const t of await toques(barra.getByRole('menuitemradio')))
        expect(t, onde).toBeGreaterThanOrEqual(44);
      // Um não cobre o outro, nem a mensagem e as reações dela.
      expect(
        await alvo.evaluate((li) => {
          const caixa = (s: string) => document.querySelector(s)!.getBoundingClientRect();
          const dela = li.getBoundingClientRect();
          const pe = li.querySelector('.ch-reacoes')?.getBoundingClientRect().bottom ?? dela.bottom;
          const blocos = [
            [dela.top, pe],
            ...[caixa('.ch-emojis.solta'), caixa('.ch-acoes')].map((r) => [r.top, r.bottom]),
          ].sort((a, b) => a[0]! - b[0]!);
          return blocos.every((b, i) => !i || b[0]! >= blocos[i - 1]![1]! - 1);
        }),
        onde,
      ).toBe(true);
      await page.locator('.ch-veu').tap({ position: { x: 5, y: 5 } });
      await expect(menuDaMensagem(page)).toHaveCount(0);
    }
    const etiquetas = bolha(page, 'Última do Igor').locator('.ch-reacoes button');
    await expect(etiquetas).toHaveCount(4);
    for (const t of await toques(etiquetas)) expect(t, `${width}px`).toBeGreaterThanOrEqual(44);
    const conversa = (await page.locator('.ch-rola').boundingBox())!;
    for (const alvo of [etiquetas.first(), etiquetas.last(), page.locator('.ch-cita')]) {
      const r = (await alvo.boundingBox())!;
      expect(r.x, `${width}px`).toBeGreaterThanOrEqual(conversa.x);
      expect(r.x + r.width, `${width}px`).toBeLessThanOrEqual(conversa.x + conversa.width);
    }

    // Arrastar responde; da borda (voltar e avançar do iPhone), na vertical ou para a direita, não.
    const alvo = bolha(page, 'Está na pasta').first();
    await alvo.scrollIntoViewIfNeeded();
    await arrastar(alvo, -120, { x: width - 8 });
    await arrastar(alvo, -120, { x: 8 });
    await arrastar(alvo, 120);
    await arrastar(alvo, -60, { dy: 90 });
    await expect(faixa).toHaveCount(0);
    await arrastar(alvo, -120);
    await expect(faixa).toContainText('Respondendo a Ana');
    await expect(page.getByRole('textbox', { name: 'Mensagem', exact: true })).toBeFocused();
    await cabe(page, page.locator('.ch-escreve'), `respondendo em ${width}px`);
    const cancelar = page.getByRole('button', { name: 'Cancelar resposta' });
    for (const t of await toques(cancelar)) expect(t).toBeGreaterThanOrEqual(44);
    await cancelar.tap();
    await page.getByRole('textbox', { name: 'Mensagem', exact: true }).blur();
  }

  // Tocar na etiqueta põe e tira a minha; segurar só mostra quem reagiu.
  await page.setViewportSize({ width: 390, height: 844 });
  const fogo = bolha(page, 'Última do Igor').getByRole('button', { name: /^🔥/ });
  await fogo.tap();
  await expect(fogo).toHaveAccessibleName('🔥 3: Você, Ana e Sônia');
  await fogo.tap();
  await expect(fogo).toHaveAccessibleName('🔥 2: Ana e Sônia');
  await fogo.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, bubbles: true });
  await cabe(page, fogo.locator('.ch-balao'), 'balão de quem reagiu');
  await expect(fogo.locator('.ch-balao')).toBeVisible();
  await expect(menuDaMensagem(page)).toHaveCount(0);
  await expect(fogo).toHaveAccessibleName('🔥 2: Ana e Sônia');
});
