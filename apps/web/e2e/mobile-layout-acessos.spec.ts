import { expect, test, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

// NPAC-54 no iPhone (WebKit, tela de toque): o campo "Acessos" da aba Perfis abre a folha de baixo inteira
// na tela, só a escolha troca o acesso, e o convite com as duas opções abertas cabe numa tela curta.
const owner = ownerSql(E2E_DB);
const ID = 'iph-acessos';
const CURTA = { width: 375, height: 600 };

const limpar = async () => {
  await owner`delete from audit_log where entity_id = ${ID}`;
  await owner`delete from "user" where id = ${ID}`;
};
test.beforeEach(async () => {
  await owner`truncate rate_limit`;
  await limpar();
  await owner`insert into "user" (id, name, email, username, display_username, role, can_prospect,
      can_close, must_change_password)
    values (${ID}, 'Pessoa do iPhone', 'iphone.acessos@iph.test', 'iphone.acessos', 'iphone.acessos',
      'ACOMPANHAMENTO', false, false, false)`;
  await owner`insert into mentoria_perfis (user_id, perfil, admin) values (${ID}, 'ACOMPANHAMENTO', false)`;
});
test.afterAll(async () => {
  await limpar();
  await closeTestConnections();
});

async function abrirPerfis(page: Page) {
  await page.goto('/login/acompanhamento');
  await page.getByLabel('Usuário', { exact: true }).fill('duda');
  await page.getByLabel('Senha', { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  await page.goto('/acompanhamento/configuracoes?aba=perfis');
}
const alcance = async () =>
  (
    await owner<{ alcance: string }[]>`
      select alcance from area_membros where user_id = ${ID} and area = 'ACOMPANHAMENTO'`
  )[0]?.alcance;

for (const tamanho of [CURTA, { width: 390, height: 844 }])
  test(`folha de "Acessos" em ${tamanho.width} x ${tamanho.height}`, async ({ page }) => {
    await page.setViewportSize(tamanho);
    await abrirPerfis(page);
    const campo = page.getByRole('button', { name: /^Acessos de Pessoa do iPhone/ });
    await campo.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    expect((await campo.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    // Mesma letra do select do Perfil: os dois são um par.
    const letra = (e: Element) => getComputedStyle(e).fontSize;
    expect(await campo.evaluate(letra)).toBe(
      await page.getByLabel('Perfil de Pessoa do iPhone').evaluate(letra),
    );
    await campo.tap();
    const folha = page.getByRole('dialog', { name: 'Acessos de Pessoa do iPhone' });
    await expect
      .poll(async () => {
        const c = await folha.boundingBox();
        return c && [Math.round(c.x), Math.round(c.width), Math.round(c.y + c.height)];
      })
      .toEqual([0, tamanho.width, tamanho.height]);
    for (const nome of ['Carteira', 'Todos os mentorados'])
      expect(
        (await folha.getByRole('menuitemradio', { name: nome }).boundingBox())!.height,
      ).toBeGreaterThanOrEqual(44);
    await page.touchscreen.tap(tamanho.width / 2, 40);
    await expect(folha).toBeHidden();
    expect(await alcance()).toBe('TODOS');
    await campo.tap();
    await folha.getByRole('menuitemradio', { name: 'Carteira' }).tap();
    await expect(folha).toBeHidden();
    await expect(campo).toContainText('Carteira');
    await expect.poll(alcance).toBe('CARTEIRA');
  });

test('convite em tela curta: as duas opções e o botão ficam ao alcance', async ({ page }) => {
  await page.setViewportSize(CURTA);
  await abrirPerfis(page);
  await page.getByRole('button', { name: 'Convidar', exact: true }).tap();
  const dlg = page.getByRole('dialog', { name: 'Convidar' });
  await dlg.getByLabel('Perfil', { exact: true }).selectOption('ACOMPANHAMENTO');
  const caixa = (await dlg.boundingBox())!;
  expect(caixa.y).toBeGreaterThanOrEqual(0);
  expect(caixa.y + caixa.height).toBeLessThanOrEqual(CURTA.height);
  // Rola por dentro até a escolha e o botão (o `tap` só funciona se o alvo chega à vista).
  await dlg.getByRole('radio', { name: 'Carteira' }).tap();
  await expect(dlg.getByRole('radio', { name: 'Carteira' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  // A bolinha marcada fica dourada (a cor entra com uma transição curta).
  const bola = (nome: string) =>
    dlg
      .getByRole('radio', { name: nome })
      .locator('.acs-bola')
      .evaluate((e) => getComputedStyle(e).backgroundColor);
  await expect.poll(() => bola('Carteira')).toBe('rgb(168, 120, 24)');
  await expect.poll(() => bola('Todos os mentorados')).toBe('rgba(0, 0, 0, 0)');
  if (process.env.CAPTURAS)
    await page.screenshot({ path: `${process.env.CAPTURAS}/iphone-convidar-curta.png` });
  const botao = dlg.getByRole('button', { name: 'Convidar', exact: true });
  await botao.scrollIntoViewIfNeeded();
  await expect(botao).toBeInViewport({ ratio: 1 });
  expect(await dlg.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
});
