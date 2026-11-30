import { expect, test, type Page } from '@playwright/test';
import { somarMes } from '@npac/shared/dashboard-mes';
import { brasiliaDay } from '@npac/shared/screen-prefs';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

// NPAC-88 no celular (projeto 'iphone'): "Outro mês" cabe na tela, com toque de 44 px e letra de
// 16 px (sem zoom ao tocar), e o Dashboard não rola de lado com um mês escolhido.
const owner = ownerSql(E2E_DB);
const PASTA = process.env.CAPTURAS;
const mes = somarMes(brasiliaDay().slice(0, 7), -1);
const nome = `Lead do mês passado cel ${Date.now()}`;

async function login(page: Page, usuario: string) {
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(usuario);
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL(/\/dashboard/);
}

test.beforeAll(async () => {
  await owner`
    insert into leads (name, instagram, income_band, source, tier, stage_id, sdr_id, created_by, created_at)
    select ${nome}, ${`mes.passado.cel.${Date.now()}`}, 'R8_15K', 'BIO', 'P1', s.id, u.id, u.id,
           ${`${mes}-12T12:00:00-03:00`}
    from "user" u join pipeline_stages s on s.key = 'SONDAGEM' where u.email = 'ale@npac.com.br'`;
});
test.beforeEach(async () => {
  await owner`truncate rate_limit`;
});
test.afterAll(async () => {
  await owner`delete from leads where name = ${nome}`;
  await closeTestConnections();
});

for (const usuario of ['ale', 'ana']) {
  test(`"Outro mês" no iPhone (${usuario}): cabe, toque de 44 px, sem rolagem lateral`, async ({
    page,
  }) => {
    await login(page, usuario);
    const select = page.getByRole('combobox', { name: 'Outro mês' });
    await select.selectOption(mes);
    await expect(select).toHaveValue(mes);
    await expect(select).toBeEnabled();
    const caixa = (await select.locator('xpath=..').boundingBox())!;
    expect(caixa.x).toBeGreaterThanOrEqual(0);
    expect(caixa.x + caixa.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    expect(caixa.height).toBeGreaterThanOrEqual(44);
    expect(await select.evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px');
    const [rola, tela] = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      window.innerWidth,
    ]);
    expect(rola).toBeLessThanOrEqual(tela!);
    if (PASTA) {
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${PASTA}/dashboard-mes-375-${usuario}.png` });
    }
  });
}
