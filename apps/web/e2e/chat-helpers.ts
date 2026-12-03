import type { Locator, Page } from '@playwright/test';

/** Chat (redesign A1): "Nova conversa" é o ícone de escrever, que abre a folha com as pessoas. */
export async function novaConversa(page: Page, nome: string) {
  await page.getByRole('button', { name: 'Nova conversa' }).click();
  const folha = page.getByRole('dialog', { name: 'Nova conversa' });
  await folha
    .locator('.ch-pessoa')
    .filter({ has: page.getByText(nome, { exact: true }) })
    .click();
  await folha.waitFor({ state: 'detached' });
}

/** Menção: o botão `#` abre a busca de lead na cápsula de escrever. */
export async function buscarLead(page: Page, termo: string) {
  const campo = page.getByRole('textbox', { name: 'Mencionar lead' });
  if (!(await campo.isVisible()))
    await page.getByRole('button', { name: 'Mencionar lead' }).click();
  await campo.fill(termo);
}

/** Texto dentro da conversa aberta (a lista também mostra a prévia da última mensagem). */
export const naConversa = (page: Page, texto: string | RegExp, opcoes?: { exact?: boolean }) =>
  page.getByRole('region', { name: /^Conversa / }).getByText(texto, opcoes);

/** A mensagem inteira (a bolha) com aquele texto na conversa aberta (NPAC-102). */
export const bolha = (page: Page, texto: string) =>
  page
    .getByRole('region', { name: /^Conversa / })
    .getByRole('listitem')
    .filter({ hasText: texto });

export const menuDaMensagem = (page: Page) =>
  page.getByRole('menu', { name: 'Opções da mensagem' });

/** Passa o mouse na mensagem e abre o menu pelo "…". */
export async function abrirMenu(page: Page, texto: string) {
  const alvo = bolha(page, texto);
  await alvo.hover();
  await alvo.getByRole('button', { name: 'Opções da mensagem' }).click();
  await menuDaMensagem(page).waitFor();
}

/** Segura o dedo na mensagem até o menu abrir, e solta. */
export async function segurar(alvo: Locator) {
  const dedo = (tipo: string) =>
    alvo.evaluate((el, tipo) => {
      const r = el.getBoundingClientRect();
      el.dispatchEvent(
        new PointerEvent(tipo, {
          pointerType: 'touch',
          isPrimary: true,
          bubbles: true,
          cancelable: true,
          clientX: r.left + 20,
          clientY: r.top + 12,
        }),
      );
    }, tipo);
  await dedo('pointerdown');
  await menuDaMensagem(alvo.page()).waitFor();
  await dedo('pointerup');
}

/** Arrasta o dedo na mensagem, a partir do meio dela (ou de `x`), e solta. */
export const arrastar = (
  alvo: Locator,
  dx: number,
  { x, dy = 0 }: { x?: number; dy?: number } = {},
) =>
  alvo.evaluate(
    (el, { dx, dy, x }) => {
      const r = el.getBoundingClientRect();
      const [x0, y0] = [x ?? r.left + r.width / 2, r.top + r.height / 2];
      const dedo = (tipo: string, parte: number) =>
        el.dispatchEvent(
          new PointerEvent(tipo, {
            pointerType: 'touch',
            isPrimary: true,
            bubbles: true,
            cancelable: true,
            clientX: x0 + dx * parte,
            clientY: y0 + dy * parte,
          }),
        );
      dedo('pointerdown', 0);
      for (let i = 1; i <= 10; i++) dedo('pointermove', i / 10);
      dedo('pointerup', 1);
    },
    { dx, dy, x },
  );
