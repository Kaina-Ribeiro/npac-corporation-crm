import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';
import { abrirMenu, bolha, menuDaMensagem, naConversa, novaConversa } from './chat-helpers.js';

// NPAC-102, Parte 2 (Igor, 02/12/2026: "anexar print, vídeo, etc, parecido com telegram"): foto, print
// colado, PDF e o link de vídeo do Google Drive.
const owner = ownerSql(E2E_DB);
const midia = (nome: string) =>
  fileURLToPath(new URL(`../../../docs/prototipos/npac-102/midia/${nome}`, import.meta.url));
const QUADRO = midia('quadro.jpg');
const PRINT = midia('print.jpg');
const pdf = (name: string, bytes = 2000) => ({
  name,
  mimeType: 'application/pdf',
  buffer: Buffer.concat([Buffer.from('%PDF-1.4\n'), randomBytes(bytes - 9)]),
});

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
const conversa = (page: Page) => page.getByRole('region', { name: /^Conversa / });
const campo = (page: Page) => page.getByRole('textbox', { name: 'Mensagem', exact: true });
const previas = (page: Page) =>
  page.getByRole('list', { name: 'Arquivos para enviar' }).getByRole('listitem');
const clipe = (page: Page) => page.getByRole('button', { name: 'Anexar foto ou PDF' });
const fotos = (page: Page) => conversa(page).getByRole('button', { name: 'Abrir foto' });
const visor = (page: Page) => page.getByRole('dialog', { name: 'Foto' });
/** Escolhe arquivos direto no campo do clipe (o caminho pelo menu tem o teste dele). */
const anexar = (page: Page, arquivos: Parameters<Page['setInputFiles']>[1]) =>
  conversa(page).locator('input[type="file"]').setInputFiles(arquivos);
const carregou = (page: Page, i = 0) =>
  expect
    .poll(() =>
      fotos(page)
        .nth(i)
        .locator('img')
        .evaluate((el) => (el as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(100);
const gravadas = () =>
  owner<{ body: string; tipo: string | null }[]>`
    select body, anexo_tipo as tipo from chat_messages order by id`;
/** Cola ou solta arquivos como o navegador faz. */
async function comArquivos(
  page: Page,
  evento: 'paste' | 'dragover' | 'drop',
  arquivos: string[],
  texto = '',
) {
  await campo(page).evaluate(
    (el, { evento, arquivos, texto }) => {
      const dados = new DataTransfer();
      for (const tipo of arquivos) {
        const bytes = new Uint8Array(
          atob(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
          )
            .split('')
            .map((c) => c.charCodeAt(0)),
        );
        dados.items.add(new File([bytes], 'image.png', { type: tipo }));
      }
      if (texto) dados.setData('text/plain', texto);
      const opcoes = { bubbles: true, cancelable: true };
      el.dispatchEvent(
        evento === 'paste'
          ? new ClipboardEvent('paste', { ...opcoes, clipboardData: dados })
          : new DragEvent(evento, { ...opcoes, dataTransfer: dados }),
      );
    },
    { evento, arquivos, texto },
  );
}

test('clipe: a foto vai com o texto, a outra pessoa vê e abre em tela cheia', async ({ page }) => {
  await entrar(page, 'igor');
  const ana = await outraPessoa(page, 'ana');

  await clipe(page).click();
  const menu = page.getByRole('menu', { name: 'Anexar' });
  await expect(menu).toContainText('Até 20 MB');
  await expect(menu.getByRole('menuitem', { name: 'Foto' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(clipe(page)).toBeFocused();

  await clipe(page).click();
  const [escolha] = await Promise.all([
    page.waitForEvent('filechooser'),
    menu.getByRole('menuitem', { name: 'Foto' }).click(),
  ]);
  expect(escolha.isMultiple()).toBe(true);
  await escolha.setFiles([QUADRO, PRINT]);
  await expect(previas(page)).toHaveCount(2);
  // O cursor já está no campo: escrever e Enter.
  await expect(campo(page)).toBeFocused();
  await page.keyboard.type('O quadro da semana. Faltam duas.');
  await page.keyboard.press('Enter');
  await expect(previas(page)).toHaveCount(0);

  await expect(fotos(page)).toHaveCount(2);
  expect(await gravadas()).toEqual([
    { body: 'O quadro da semana. Faltam duas.', tipo: 'FOTO' },
    { body: '', tipo: 'FOTO' },
  ]);

  // A conversa traz só a miniatura; a foto inteira vem no toque.
  const pedidos: string[] = [];
  ana.on('request', (r) => r.url().includes('/anexos/') && pedidos.push(new URL(r.url()).pathname));
  await expect(fotos(ana)).toHaveCount(2);
  await carregou(ana, 0);
  await carregou(ana, 1);
  expect(pedidos.every((p) => p.endsWith('/mini'))).toBe(true);
  await expect(ana.getByRole('navigation', { name: 'Conversas' })).toContainText('Igor: Foto');

  await fotos(ana).first().click();
  await expect(visor(ana)).toContainText('Igor');
  await expect(visor(ana)).toContainText(/Hoje às \d\d:\d\d/);
  await expect(visor(ana)).toContainText('O quadro da semana. Faltam duas.');
  await expect
    .poll(() =>
      visor(ana)
        .locator('.ch-cena img')
        .evaluate((el) => (el as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(800);
  await expect(visor(ana).getByRole('button', { name: 'Foto anterior' })).toHaveCount(0);
  await ana.keyboard.press('ArrowRight');
  await expect(visor(ana)).not.toContainText('O quadro da semana');
  await expect(visor(ana).getByRole('button', { name: 'Próxima foto' })).toHaveCount(0);
  await visor(ana).getByRole('button', { name: 'Foto anterior' }).click();
  await expect(visor(ana)).toContainText('O quadro da semana');
  const [baixado] = await Promise.all([
    ana.waitForEvent('download'),
    visor(ana).getByRole('link', { name: 'Baixar' }).click(),
  ]);
  expect(baixado.suggestedFilename()).toBe('quadro.jpg');
  await ana.keyboard.press('Escape');
  await expect(visor(ana)).toHaveCount(0);
  await expect(ana).toHaveURL(/\/chat$/);
});

test('print colado aparece para conferir; o X tira e texto copiado continua texto', async ({
  page,
}) => {
  await entrar(page, 'igor');
  await campo(page).focus();
  await comArquivos(page, 'paste', ['image/png'], 'texto do Excel');
  await expect(previas(page)).toHaveCount(0);

  await comArquivos(page, 'paste', ['image/png']);
  await expect(previas(page)).toHaveCount(1);
  await previas(page).getByRole('button', { name: 'Tirar image.png' }).click();
  await expect(previas(page)).toHaveCount(0);

  // Enter logo depois de colar: vai assim que a foto fica pronta.
  await comArquivos(page, 'paste', ['image/png']);
  await campo(page).press('Enter');
  await expect(fotos(page)).toHaveCount(1);
  expect(await gravadas()).toEqual([{ body: '', tipo: 'FOTO' }]);
  // Pequena demais: aparece do tamanho dela, sem virar um borrão gigante.
  expect(await fotos(page).evaluate((el) => el.clientWidth)).toBeLessThanOrEqual(160);
});

test('Enter com a foto ainda sendo preparada e troca de conversa: não vai para a outra', async ({
  page,
}) => {
  await entrar(page, 'igor');
  await page.evaluate(() => {
    const abrir = HTMLImageElement.prototype.decode;
    const w = window as unknown as { pronta: () => void };
    const espera = new Promise<void>((ok) => (w.pronta = ok));
    HTMLImageElement.prototype.decode = function () {
      return espera.then(() => abrir.call(this));
    };
  });
  await anexar(page, QUADRO);
  await campo(page).fill('Só para o Geral');
  await campo(page).press('Enter');
  await novaConversa(page, 'Ana');
  await page.evaluate(() => (window as unknown as { pronta: () => void }).pronta());
  // Fica na cápsula, à vista, e quem decide é a pessoa.
  await expect(previas(page).getByRole('img', { name: 'quadro.jpg' })).toBeVisible();
  await expect(campo(page)).toHaveValue('Só para o Geral');
  await page.waitForTimeout(500);
  expect(await gravadas()).toEqual([]);
  await campo(page).press('Enter');
  await expect(fotos(page)).toHaveCount(1);
});

test('arrastar para a conversa anexa; fora dela não faz nada', async ({ page }) => {
  await entrar(page, 'igor');
  await comArquivos(page, 'dragover', ['image/png']);
  await expect(conversa(page)).toContainText('Solte para anexar');
  await comArquivos(page, 'drop', ['image/png']);
  await expect(conversa(page)).not.toContainText('Solte para anexar');
  await expect(previas(page)).toHaveCount(1);

  const barrado = await page.getByRole('navigation', { name: 'Conversas' }).evaluate((el) => {
    const dados = new DataTransfer();
    dados.items.add(new File(['x'], 'a.pdf', { type: 'application/pdf' }));
    const e = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dados });
    el.dispatchEvent(e);
    return e.defaultPrevented;
  });
  expect(barrado).toBe(true);
  await expect(previas(page)).toHaveCount(1);
});

test('o que não dá para enviar é recusado na hora, com a saída', async ({ page }) => {
  await entrar(page, 'igor');
  const aviso = conversa(page).locator('form').getByRole('alert');
  await anexar(page, { name: 'aula.mp4', mimeType: 'video/mp4', buffer: Buffer.from('x') });
  await expect(aviso).toHaveText('Vídeo vai pelo link do Google Drive. Cole o link na mensagem.');
  await campo(page).fill('a');
  await expect(aviso).toHaveCount(0);
  await anexar(page, { name: 'a.docx', mimeType: 'application/msword', buffer: Buffer.from('x') });
  await expect(aviso).toHaveText('Esse arquivo não dá para enviar. Mande foto ou PDF.');
  // Foto que não abre: a mesma frase, e nada fica preso na cápsula.
  await anexar(page, { name: 'a.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('nada') });
  await expect(aviso).toHaveText('Esse arquivo não dá para enviar. Mande foto ou PDF.');
  await expect(previas(page)).toHaveCount(0);
  await anexar(
    page,
    Array.from({ length: 6 }, (_, i) => pdf(`${i + 1}.pdf`)),
  );
  await expect(aviso).toHaveText('Até 5 arquivos por vez.');
  await expect(previas(page)).toHaveCount(5);
});

test('PDF: cartão com o nome e o tamanho, até 20 MB, e baixa com o nome certo', async ({
  page,
}) => {
  await entrar(page, 'igor');
  const grande = pdf('Proposta João & "Ana".pdf', 19 * 1024 * 1024);
  await anexar(page, grande);
  await campo(page).fill('O material, já atualizado.');
  await campo(page).press('Enter');
  const cartao = conversa(page).getByRole('link', { name: 'Proposta João & "Ana".pdf PDF, 19 MB' });
  await expect(cartao).toBeVisible({ timeout: 30_000 });
  const [baixado] = await Promise.all([page.waitForEvent('download'), cartao.click()]);
  expect(baixado.suggestedFilename()).toMatch(/^Proposta João & .Ana.\.pdf$/);
  const { size } = await (await import('node:fs/promises')).stat(await baixado.path());
  expect(size).toBe(19 * 1024 * 1024);
});

test('enviando mostra quanto falta, e o X cancela', async ({ page }) => {
  await entrar(page, 'igor');
  await page.route('**/anexos', () => new Promise(() => undefined));
  await anexar(page, QUADRO);
  await campo(page).press('Enter');
  await expect(conversa(page).getByText(/^Enviando \d+%$/)).toBeVisible();
  await conversa(page).getByRole('button', { name: 'Cancelar envio' }).click();
  await expect(conversa(page).getByText(/^Enviando/)).toHaveCount(0);
  await expect(conversa(page).getByRole('listitem')).toHaveCount(0);
  expect(await gravadas()).toEqual([]);
});

test('não enviou: continua na tela ao trocar de conversa; tentar de novo não duplica', async ({
  page,
}) => {
  await entrar(page, 'igor');
  // O pior caso: o servidor gravou, mas a resposta se perdeu no caminho.
  await page.route(
    '**/anexos',
    async (rota) => {
      await rota.fetch();
      await rota.abort('connectionfailed');
    },
    { times: 1 },
  );
  // O aviso ao vivo não pode trazer a mensagem antes da hora: é a tela sem conexão.
  await page.route('**/api/chat/channels/*/messages*', (rota) =>
    rota.request().method() === 'GET' ? rota.abort() : rota.continue(),
  );
  await anexar(page, QUADRO);
  await campo(page).fill('Da reunião de hoje');
  await campo(page).press('Enter');
  const falha = conversa(page).getByText('Não enviada');
  await expect(falha).toBeVisible();

  await novaConversa(page, 'Ana');
  await expect(falha).toHaveCount(0);
  await page.getByRole('button', { name: /^Geral/ }).click();
  await expect(falha).toBeVisible();

  await page.unroute('**/api/chat/channels/*/messages*');
  await conversa(page).getByRole('button', { name: 'Tentar de novo' }).click();
  await expect(fotos(page)).toHaveCount(1);
  await expect(falha).toHaveCount(0);
  expect(await gravadas()).toEqual([{ body: 'Da reunião de hoje', tipo: 'FOTO' }]);
});

test('o texto que falha também dá para tentar de novo ou descartar', async ({ page }) => {
  await entrar(page, 'igor');
  await page.route('**/messages', (rota) => rota.abort(), { times: 2 });
  for (const texto of ['Primeira', 'Segunda']) {
    await campo(page).fill(texto);
    await campo(page).press('Enter');
  }
  await expect(conversa(page).getByText('Não enviada')).toHaveCount(2);
  await conversa(page).getByRole('button', { name: 'Descartar' }).first().click();
  await expect(naConversa(page, 'Primeira')).toHaveCount(0);
  await conversa(page).getByRole('button', { name: 'Tentar de novo' }).click();
  await expect(conversa(page).getByText('Não enviada')).toHaveCount(0);
  await expect(
    bolha(page, 'Segunda').getByRole('button', { name: 'Opções da mensagem' }),
  ).toHaveCount(1);
  expect(await gravadas()).toEqual([{ body: 'Segunda', tipo: null }]);
});

test('link do Google Drive vira cartão e abre aqui; nada do Google antes do toque', async ({
  page,
}) => {
  const google: string[] = [];
  page.on('request', (r) => r.url().includes('google') && google.push(r.url()));
  await page.route('https://drive.google.com/**', (rota) =>
    rota.fulfill({ contentType: 'text/html', body: '<p>player</p>' }),
  );
  await entrar(page, 'igor');
  const link = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing';
  await campo(page).fill(`Gravei como concluir a tarefa ${link}`);
  await campo(page).press('Enter');
  const cartao = conversa(page).getByRole('button', { name: 'Google Drive Abrir aqui' });
  await expect(cartao).toBeVisible();
  await expect(conversa(page)).not.toContainText('drive.google.com');
  expect(google).toEqual([]);

  await cartao.click();
  const tela = page.getByRole('dialog', { name: 'Arquivo do Google Drive' });
  await expect(tela.locator('iframe')).toHaveAttribute(
    'src',
    'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/preview',
  );
  await expect(tela.frameLocator('iframe').getByText('player')).toBeVisible();
  await expect(tela).toContainText('Quem for assistir precisa ter acesso ao arquivo no Drive.');
  await expect(tela.getByRole('link', { name: 'Abrir no Drive' })).toHaveAttribute('href', link);
  // O voltar do navegador fecha só a tela cheia.
  await page.goBack();
  await expect(tela).toHaveCount(0);
  await expect(page).toHaveURL(/\/chat$/);
  await expect(cartao).toBeVisible();
});

test('cartão do Drive mostra o nome inteiro com texto curto ou sem texto', async ({ page }) => {
  await entrar(page, 'igor');
  const link = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view';
  const nomes = conversa(page)
    .getByRole('button', { name: 'Google Drive Abrir aqui' })
    .locator('b');
  for (const [i, texto] of [link, `Olha o vídeo ${link}`].entries()) {
    await campo(page).fill(texto);
    await campo(page).press('Enter');
    await expect(nomes).toHaveCount(i + 1);
  }
  for (const largura of [375, 1280]) {
    await page.setViewportSize({ width: largura, height: 800 });
    if (largura === 375) await page.getByRole('button', { name: /^Geral/ }).click();
    await expect(nomes.first()).toBeVisible();
    expect(
      await nomes.evaluateAll((els) => els.map((el) => el.scrollWidth - el.clientWidth)),
    ).toEqual([0, 0]);
  }
});

test('os outros links abrem em outra aba; o que não é https continua texto', async ({ page }) => {
  await entrar(page, 'igor');
  await campo(page).fill('Veja https://exemplo.com/a. E javascript:alert(1)');
  await campo(page).press('Enter');
  const link = conversa(page).getByRole('link');
  await expect(link).toHaveCount(1);
  await expect(link).toHaveAttribute('href', 'https://exemplo.com/a');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
});

test('apagar a foto: some para a outra pessoa e o endereço dela vira 404', async ({ page }) => {
  await entrar(page, 'igor');
  const ana = await outraPessoa(page, 'ana');
  await anexar(page, QUADRO);
  await campo(page).fill('Foto errada');
  await campo(page).press('Enter');
  await carregou(ana);
  const endereco = (await fotos(ana).locator('img').getAttribute('src'))!;
  expect((await ana.request.get(endereco)).status()).toBe(200);
  await fotos(ana).click();
  await expect(visor(ana)).toBeVisible();

  await abrirMenu(page, 'Foto errada');
  await menuDaMensagem(page).getByRole('menuitem', { name: 'Apagar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Apagar' }).click();
  await expect(fotos(page)).toHaveCount(0);
  // Estava em tela cheia para a Ana: fecha, e o Chat continua no lugar.
  await expect(visor(ana)).toHaveCount(0);
  await expect(fotos(ana)).toHaveCount(0);
  await expect(ana).toHaveURL(/\/chat$/);
  expect((await ana.request.get(endereco)).status()).toBe(404);
});

test('editar muda só o texto da foto, que pode ficar sem nenhum', async ({ page }) => {
  await entrar(page, 'igor');
  await anexar(page, QUADRO);
  await campo(page).fill('Legenda');
  await campo(page).press('Enter');
  await abrirMenu(page, 'Legenda');
  await menuDaMensagem(page).getByRole('menuitem', { name: 'Editar' }).click();
  // Editando não se troca o arquivo.
  await expect(clipe(page)).toHaveCount(0);
  await campo(page).fill('');
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(naConversa(page, 'Legenda')).toHaveCount(0);
  await expect(fotos(page)).toHaveCount(1);
  expect(await gravadas()).toEqual([{ body: '', tipo: 'FOTO' }]);
});

test('foto sem texto: a de outra pessoa dá para responder; a sua, também apagar', async ({
  page,
}) => {
  await entrar(page, 'igor');
  const sonia = await outraPessoa(page, 'sonia');
  await anexar(page, QUADRO);
  await campo(page).press('Enter');
  await expect(fotos(sonia)).toHaveCount(1);
  for (const [p, itens] of [
    [sonia, ['Responder']],
    [page, ['Responder', 'Editar', 'Apagar']],
  ] as const) {
    await fotos(p).hover();
    await conversa(p).getByRole('button', { name: 'Opções da mensagem' }).click();
    await expect(menuDaMensagem(p).getByRole('menuitem')).toHaveText([...itens]);
  }
});
