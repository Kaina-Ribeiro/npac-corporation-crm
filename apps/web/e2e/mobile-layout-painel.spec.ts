import { devices, expect, test, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { brasiliaDay } from '@npac/shared/screen-prefs';
import { E2E_DB, E2E_PASSWORD } from './env.js';

// NPAC-97, Parte 2 no celular e nas larguras do meio (projeto 'iphone'): o Painel comercial não rola
// de lado em 375, 768, 1024 e 1440; abaixo de 900 px de página as linhas viram cartões; o seletor
// de mês tem 44 px de toque e letra de 16 px (sem zoom ao tocar).
// 1024 e 1440 rodam no mesmo WebKit, mas como Safari de computador (densidade 1, sem modo celular):
// emulado como iPhone 13 (densidade 3), 1440 × 900 vira um quadro de 4320 × 2700 px desenhado sem
// placa de vídeo, e cada clique ou rolagem espera dois quadros iguais ("waiting for element to be
// stable"); no CI passava de 30 s. Nenhum iPhone tem essa largura.
const owner = ownerSql(E2E_DB);
const tag = `mlpainel-${Date.now()}`;

async function login(page: Page, usuario: string) {
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(usuario);
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

test.beforeEach(async () => {
  await owner`truncate rate_limit`;
});
// Uma feita da Ale no mês atual, para o Por SDR (Parte 3) ter linha em toda largura.
test.beforeAll(async () => {
  const quando = `${brasiliaDay().slice(0, 7)}-01T00:30:00-03:00`;
  const [l] = await owner<{ id: string }[]>`
    insert into leads (name, instagram, income_band, source, stage_id, sdr_id, created_by)
    select ${`Lead ${tag}`}, ${tag}, 'R8_15K', 'BIO', s.id, u.id, u.id
    from "user" u join pipeline_stages s on s.key = 'EM_FOLLOW' where u.username = 'ale'
    returning id`;
  await owner`
    insert into meetings (lead_id, closer_id, scheduled_at, origin, outcome, outcome_at, created_by)
    select ${l!.id}, u.id, ${quando}, 'DIRETO', 'DONE', ${quando}, u.id from "user" u where u.username = 'sonia'`;
  // Mais dois closers: com três cartões lado a lado (1440) cada um fica estreito.
  await owner`
    insert into meetings (lead_id, closer_id, scheduled_at, origin, outcome, outcome_at, created_by)
    select ${l!.id}, u.id, ${quando}::timestamptz + case u.username when 'ana' then interval '1 hour' else interval '2 hours' end,
      'DIRETO', 'NO_SHOW', ${quando}, u.id
    from "user" u where u.username in ('ana', 'ronaldo')`;
});
test.afterAll(async () => {
  await owner`delete from meetings where lead_id in (select id from leads where name = ${`Lead ${tag}`})`;
  await owner`delete from leads where name = ${`Lead ${tag}`}`;
  await closeTestConnections();
});

async function conferirPainel(page: Page, largura: number, altura: number) {
  await page.setViewportSize({ width: largura, height: altura });
  await login(page, 'diretor');
  // Pelo menu (Gabriel, 02/12/2026): no celular pela tela Mais; a partir de 768 px pela sidebar
  // (recolhida em trilho no tablet em pé), com só o Painel aceso, não Relatórios.
  if (largura < 768) {
    await page.goto('/mais');
    await page
      .getByRole('navigation', { name: 'Mais seções' })
      .getByRole('link', { name: /Painel comercial/ })
      .click();
  } else {
    // De Relatórios (o vizinho no menu), não do Dashboard: os gráficos dele se desenham por ~2 s ao
    // abrir e o clique esperava o link "parar" esse tempo todo no WebKit.
    await page.goto('/relatorios');
    await page.locator('#app-sidebar a[href="/relatorios/painel"]').click();
  }
  await page.waitForURL(/\/relatorios\/painel$/);
  if (largura >= 768) {
    await expect(page.locator('#app-sidebar a[href="/relatorios/painel"]')).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.locator('#app-sidebar a[href="/relatorios"]')).not.toHaveAttribute(
      'aria-current',
    );
  }
  // Sem rolar até cada título: `scrollIntoViewIfNeeded` espera o elemento "parar" entre quadros, e
  // no CI (WebKit sem placa de vídeo) isso passava de 30 s. `toBeVisible` não exige estar na tela.
  for (const bloco of [
    'Resumo do mês',
    'Por closer',
    'Por SDR',
    'Por origem',
    'Conferência',
    'Meta e ritmo do mês',
  ])
    await expect(page.getByRole('heading', { level: 2, name: bloco, exact: true })).toBeVisible();
  const [rola, tela] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    window.innerWidth,
  ]);
  expect(rola).toBeLessThanOrEqual(tela!);
  // Nenhum bloco passa da borda da tela.
  const fora = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.pc-pagina section')]
      .filter((s) => s.getBoundingClientRect().right > window.innerWidth + 0.5)
      .map((s) => s.className),
  );
  expect(fora).toEqual([]);
  // Por closer: nenhum rótulo invade a coluna do lado, e o zero tem o tamanho dos outros números
  // (senão os rótulos da mesma linha ficam em alturas diferentes).
  const closers = page.locator('.pc-closer');
  expect(await closers.count()).toBeGreaterThanOrEqual(3);
  const nums = await page.locator('.pc-nums > div').evaluateAll((els) =>
    els.map((el) => ({
      rotulo: el.lastElementChild!.textContent,
      sobra: el.scrollWidth - el.clientWidth,
      zeroMenor:
        el.childElementCount > 1 &&
        getComputedStyle(el.firstElementChild!).fontSize !== getComputedStyle(el).fontSize,
    })),
  );
  expect(nums.filter((n) => n.sobra > 0 || n.zeroMenor)).toEqual([]);
  // A tabela Por SDR (12 colunas) cabe no cartão dela, sem rolar por dentro; quando as linhas viram
  // cartões, cada um ocupa a largura toda (sem sobrar espaço à esquerda).
  const sdrs = page.locator('.pc-sdrs');
  const [dentro, caixa, esquerda] = await sdrs.evaluate((el) => [
    el.scrollWidth,
    el.clientWidth,
    el.getBoundingClientRect().left,
  ]);
  expect(dentro).toBeLessThanOrEqual(caixa!);
  const cartao = await page
    .locator('.pc-sdr')
    .first()
    .evaluate((el) =>
      getComputedStyle(el).display === 'contents'
        ? null
        : [el.getBoundingClientRect().left, el.getBoundingClientRect().width],
    );
  if (cartao) {
    expect(Math.abs(cartao[0]! - esquerda!)).toBeLessThan(1);
    expect(cartao[1]!).toBeGreaterThan(caixa! - 1);
  }
  if (largura === 375) {
    const select = page.getByRole('combobox', { name: 'Mês' });
    expect((await select.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await select.evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px');
    // Campo da meta (Parte 4): 44 px de toque e letra de 16 px ou mais (sem zoom ao tocar).
    const meta = page.getByRole('textbox', { name: 'Meta de ganhos do mês' });
    expect((await meta.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(
      await meta.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)),
    ).toBeGreaterThanOrEqual(16);
  }
}

const titulo = (largura: number) =>
  `Painel comercial em ${largura} px: nada rola de lado e os blocos aparecem`;

test(titulo(375), async ({ page }) => conferirPainel(page, 375, 812));

// 768 é o tablet em pé: continua com toque e modo celular (as regras de `pointer: coarse` e o
// trilho valem), mas com densidade 1. Na densidade 3 do iPhone 13 cada quadro tem 2304 × 3072 px;
// no CI o WebKit levou 11 s para pintar 5 quadros e o clique no trilho nunca viu o link "parado".
// A largura em CSS (o que o teste confere) não muda com a densidade.
test.describe('Tablet em pé', () => {
  test.use({ userAgent: devices['iPad (gen 7)'].userAgent, deviceScaleFactor: 1 });
  test(titulo(768), async ({ page }) => conferirPainel(page, 768, 1024));
});

test.describe('Safari de computador', () => {
  test.use({
    userAgent: devices['Desktop Safari'].userAgent,
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
  });
  for (const [largura, altura] of [
    [1024, 768],
    [1440, 900],
  ] as const) {
    test(titulo(largura), async ({ page }) => conferirPainel(page, largura, altura));
  }
});
