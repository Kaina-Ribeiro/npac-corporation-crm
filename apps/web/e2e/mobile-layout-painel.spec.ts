import { expect, test, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

// NPAC-97, Parte 2 no celular e nas larguras do meio (projeto 'iphone'): o Painel comercial não rola
// de lado em 375, 768, 1024 e 1440; abaixo de 900 px de página as linhas viram cartões; o seletor
// de mês tem 44 px de toque e letra de 16 px (sem zoom ao tocar).
const owner = ownerSql(E2E_DB);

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
test.afterAll(async () => {
  await closeTestConnections();
});

for (const [largura, altura] of [
  [375, 812],
  [768, 1024],
  [1024, 768],
  [1440, 900],
] as const) {
  test(`Painel comercial em ${largura} px: nada rola de lado e os blocos aparecem`, async ({
    page,
  }) => {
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
      await page.goto('/dashboard');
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
    for (const bloco of ['Resumo do mês', 'Por closer', 'Por origem', 'Conferência']) {
      const h = page.getByRole('heading', { level: 2, name: bloco, exact: true });
      await h.scrollIntoViewIfNeeded();
      await expect(h).toBeVisible();
    }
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
    if (largura === 375) {
      const select = page.getByRole('combobox', { name: 'Mês' });
      expect((await select.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect(await select.evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px');
    }
  });
}
