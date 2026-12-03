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
