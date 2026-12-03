import { expect, test, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

// Rolagem leve (NPAC-106, 03/12/2026): com o mouse parado e a página rolando, os cards passam
// embaixo do ponteiro e entram e saem do hover dezenas de vezes por segundo. Cada entrada disparava
// a animação de sombra e escala do card (redesenha o card inteiro, com o desfoque do vidro) e a do
// puxador: no Dashboard eram ~900 repinturas por segundo e a GPU ia de 0% a 12% numa placa nova,
// 90% numa antiga. Rolar não pode disparar animação nenhuma. Medir a GPU de verdade:
// `node apps/web/scripts/gpu-rolagem.mjs` (ver o cabeçalho do script).

const owner = ownerSql(E2E_DB);

test.beforeEach(async () => {
  await owner`truncate rate_limit`;
});
test.afterAll(async () => closeTestConnections());

/** Roda do mouse para baixo e para cima por `ms`, um toque por quadro, sem sair do lugar. */
async function rolar(page: Page, ms: number) {
  const fim = Date.now() + ms;
  for (let i = 0; Date.now() < fim; i++) {
    await page.mouse.wheel(0, Math.floor(i / 12) % 2 === 0 ? 100 : -100);
    await page.waitForTimeout(16);
  }
}

test('rolar o Dashboard com o mouse sobre os cards não dispara animação', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill('diretor');
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL(/\/dashboard/);
  await expect(page.locator('.dash-item').first()).toBeVisible();
  // A entrada da página e os gráficos terminam de animar antes da medida.
  // (As que já acabaram e seguram o último quadro, `fill: both`, continuam na lista.)
  await expect
    .poll(() =>
      page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length),
    )
    .toBe(0);

  await page.mouse.move(700, 500);
  await page.evaluate(() => {
    const w = window as unknown as { __anim: number; __px: number };
    w.__anim = 0;
    w.__px = 0;
    let y = window.scrollY;
    document.addEventListener('transitionrun', () => w.__anim++, true);
    window.addEventListener(
      'scroll',
      () => {
        w.__px += Math.abs(window.scrollY - y);
        y = window.scrollY;
      },
      { passive: true },
    );
  });

  // O começo da rolagem tira o hover do card que estava embaixo do mouse (uma animação de saída).
  await rolar(page, 500);
  await page.evaluate(() => {
    (window as unknown as { __anim: number }).__anim = 0;
  });
  await rolar(page, 1500);
  const { anim, px } = await page.evaluate(() => {
    const w = window as unknown as { __anim: number; __px: number };
    return { anim: w.__anim, px: w.__px };
  });
  expect(px, 'a página rolou de verdade').toBeGreaterThan(2000);
  expect(anim, 'animações iniciadas enquanto a página rolava').toBe(0);

  // Parou de rolar: o hover volta e o card responde ao mouse como antes (o puxador aparece).
  const card = page.locator('.dash-item').filter({ visible: true }).nth(1);
  await card.scrollIntoViewIfNeeded();
  await card.hover();
  await expect(card.locator('.dash-grip')).toHaveCSS('opacity', '1');
});

async function entrar(page: Page) {
  // Baixa de propósito: a barra lateral e a página precisam ter o que rolar.
  await page.setViewportSize({ width: 1440, height: 500 });
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill('diretor');
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL(/\/dashboard/);
  await expect(page.locator('.dash-item').first()).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-rolando');
}

/** Dois quadros: o evento de rolagem sai no quadro seguinte ao da mudança. */
const doisQuadros = (page: Page) =>
  page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))),
  );

// A barra lateral não faz parte do conteúdo: rolar o menu não passa nada embaixo do mouse no
// `<main>`, então não há por que tirar as transições dele (e o custo de recalcular o estilo).
// Era o que deixava o e2e de interação instável: o Tab pelo menu rolava a barra e, por 300 ms,
// o botão do conteúdo ficava com `transition: none`.
test('rolar a barra lateral não mexe nas transições do conteúdo', async ({ page }) => {
  await entrar(page);
  const rolou = await page.evaluate(() => {
    const barra = document.querySelector<HTMLElement>('.side-scroll')!;
    barra.scrollTop = 0;
    barra.scrollTop = 120;
    return barra.scrollTop;
  });
  expect(rolou, 'a barra lateral rolou de verdade').toBeGreaterThan(0);
  await doisQuadros(page);
  // Lido na hora, sem esperar: a marca sai sozinha em 300 ms.
  const marcou = await page.evaluate(() => document.documentElement.hasAttribute('data-rolando'));
  expect(marcou, 'rolar o menu ligou a marca de rolagem').toBe(false);
});

// O foco pelo teclado pode rolar a página (o Tab leva a um controle fora da tela). O anel de foco
// desse controle continua animando: é um elemento só, não o conteúdo passando embaixo do mouse.
test('o anel de foco do teclado continua animado enquanto a página rola', async ({ page }) => {
  await entrar(page);
  let noConteudo = false;
  for (let i = 0; i < 80 && !noConteudo; i++) {
    await page.keyboard.press('Tab');
    noConteudo = await page.evaluate(() => !!document.activeElement?.closest('main'));
  }
  expect(noConteudo, 'o Tab chegou num controle do conteúdo').toBe(true);
  // Espera a marca de uma rolagem causada pelo próprio Tab sair, para a medida começar limpa.
  await expect(page.locator('html')).not.toHaveAttribute('data-rolando');

  await page.evaluate(() => window.scrollBy(0, 60));
  await doisQuadros(page);
  const s = await page.evaluate(() => {
    const el = document.activeElement!;
    const outro = [...document.querySelectorAll('main a, main button')].find((x) => x !== el)!;
    return {
      rolando: document.documentElement.hasAttribute('data-rolando'),
      visivel: el.matches(':focus-visible'),
      foco: getComputedStyle(el).transitionProperty,
      outro: getComputedStyle(outro).transitionProperty,
    };
  });
  expect(s.rolando, 'a página rolou e a marca está ligada').toBe(true);
  expect(s.visivel).toBe(true);
  expect(s.foco, 'o controle com foco mantém as transições dele').not.toBe('none');
  expect(s.outro, 'o resto do conteúdo segue sem transição enquanto rola').toBe('none');
});

// O que a placa de vídeo refazia a cada quadro da rolagem (segunda rodada do NPAC-106): o desfoque de
// cada card, o fundo fixo pintado no `<body>` e a troca de hover. Numa placa integrada, o Dashboard
// caiu de 36% para 13% e a Fila de 44% para 9%. Estes três testes impedem que voltem.
test('nada que rola com o conteúdo tem desfoque, e o fundo é uma camada parada', async ({
  page,
}) => {
  await entrar(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const tela of ['/dashboard', '/hoje', '/leads', '/pipeline', '/relatorios', '/admin']) {
    await page.goto(tela);
    await expect(page.locator('main').first()).toBeVisible();
    const achados = await page.evaluate(() => {
      const nome = (e: Element) => `${e.tagName.toLowerCase()}.${e.getAttribute('class') ?? ''}`;
      const flutua = (e: Element | null): boolean =>
        !!e &&
        e !== document.body &&
        (['fixed', 'absolute'].includes(getComputedStyle(e).position) || flutua(e.parentElement));
      const desfoque = [...document.querySelectorAll('main *, aside')]
        .filter((e) => e.getClientRects().length && getComputedStyle(e).backdropFilter !== 'none')
        .filter((e) => !flutua(e))
        .map(nome);
      const fundoFixo = [...document.querySelectorAll('html, body, main, main *')]
        .filter((e) => getComputedStyle(e).backgroundAttachment.includes('fixed'))
        .map(nome);
      return { desfoque, fundoFixo, camada: getComputedStyle(document.body, '::before').position };
    });
    expect(achados, tela).toEqual({ desfoque: [], fundoFixo: [], camada: 'fixed' });
  }
});

test('toda regra :hover do site espera a rolagem parar', async ({ page }) => {
  await entrar(page);
  for (const tela of ['/dashboard', '/chat', '/acompanhamento/mentorados']) {
    await page.goto(tela);
    const { total, soltas } = await page.evaluate(() => {
      const seletores: string[] = [];
      const ler = (regras: CSSRuleList) => {
        for (const regra of regras) {
          if (regra instanceof CSSStyleRule) seletores.push(regra.selectorText);
          if ('cssRules' in regra) ler(regra.cssRules as CSSRuleList);
        }
      };
      for (const folha of document.styleSheets) ler(folha.cssRules);
      // Separa só nas vírgulas de fora dos parênteses: `:is(:hover, :focus)` é um seletor só.
      const partes = seletores.flatMap((s) => {
        const lista = [''];
        let nivel = 0;
        for (const c of s) {
          if (c === '(') nivel++;
          if (c === ')') nivel--;
          if (c === ',' && !nivel) lista.push('');
          else lista[lista.length - 1] += c;
        }
        return lista;
      });
      const comHover = partes.filter((s) => /(?<!\\):hover(?![\w-])/.test(s));
      return {
        total: comHover.length,
        soltas: comHover.filter((s) => !s.includes('[data-rolando]')),
      };
    });
    expect(total, `${tela}: regras de hover encontradas`).toBeGreaterThan(20);
    expect(soltas, `${tela}: regras de hover que valem com a página rolando`).toEqual([]);
  }
});

test('o hover some enquanto a página rola e volta quando ela para', async ({ page }) => {
  await entrar(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const card = page.locator('.dash-item > .glass-card').filter({ visible: true }).first();
  await card.hover();
  await expect(card).not.toHaveCSS('transform', 'none');
  await page.evaluate(() => window.scrollBy(0, 4));
  await doisQuadros(page);
  const rolando = await card.evaluate((e) => ({
    marca: document.documentElement.hasAttribute('data-rolando'),
    transform: getComputedStyle(e).transform,
  }));
  expect(rolando).toEqual({ marca: true, transform: 'none' });
  await expect(card).not.toHaveCSS('transform', 'none');
});
