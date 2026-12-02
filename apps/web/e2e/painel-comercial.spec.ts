import { expect, test, type Page } from '@playwright/test';
import { somarMes } from '@npac/shared/dashboard-mes';
import { brasiliaDay } from '@npac/shared/screen-prefs';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

// NPAC-97, Parte 2 (Gabriel 02/12/2026, opção D): a tela "Painel comercial" em Relatórios, só para
// a Diretoria e o Head. Os números vêm de `POST /reports/painel`; aqui o cenário fica num mês antigo
// (18 meses atrás), onde nenhum outro teste grava reunião, e o mês anterior a ele fica vazio.
const owner = ownerSql(E2E_DB);
const atual = brasiliaDay().slice(0, 7);
const MES = somarMes(atual, -18);
const tag = `painel-${Date.now()}`;

async function login(page: Page, usuario: string) {
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(usuario);
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

/** Lead de Evento (P1, Criando Relacionamento) com uma reunião da Sônia no dia 10 do mês. */
async function leadComReuniao(sufixo: string, outcome: 'DONE' | 'NO_SHOW', hora: string) {
  const quando = `${MES}-10T${hora}:00-03:00`;
  const [l] = await owner<{ id: string }[]>`
    insert into leads (name, instagram, income_band, source, tier, stage_id, sdr_id, created_by, created_at)
    select ${`Lead ${tag} ${sufixo}`}, ${`${tag}.${sufixo}`}, 'R8_15K', 'EVENTO', 'P1', s.id, u.id, u.id, ${`${MES}-02T12:00:00-03:00`}
    from "user" u join pipeline_stages s on s.key = 'SONDAGEM' where u.email = 'ale@npac.com.br'
    returning id`;
  await owner`
    insert into meetings (lead_id, closer_id, scheduled_at, origin, outcome, outcome_at, created_by)
    select ${l!.id}, u.id, ${quando}, 'DIRETO', ${outcome}::meeting_outcome, ${quando}, u.id
    from "user" u where u.email = 'sonia@npac.com.br'`;
}

const mesSelect = (page: Page) => page.getByRole('combobox', { name: 'Mês' });
const grande = (page: Page, rotulo: string) =>
  page.locator('.pc-grande', { hasText: rotulo }).locator('.pc-v');

test.beforeAll(async () => {
  await leadComReuniao('feita', 'DONE', '10:00');
  await leadComReuniao('noshow', 'NO_SHOW', '11:00');
});
test.beforeEach(async () => {
  await owner`truncate rate_limit`;
});
test.afterAll(async () => {
  await owner`delete from meetings where lead_id in (select id from leads where name like ${`Lead ${tag}%`})`;
  await owner`delete from leads where name like ${`Lead ${tag}%`}`;
  await closeTestConnections();
});

for (const usuario of ['diretor', 'ana']) {
  test(`${usuario} abre "Painel comercial" pela sidebar e vê os blocos com os rótulos da planilha`, async ({
    page,
  }) => {
    await login(page, usuario);
    await page.goto('/relatorios');
    // Item próprio do menu, logo abaixo de Relatórios (Gabriel, 02/12/2026); o botão do topo saiu.
    const lateral = page.getByRole('navigation', { name: 'Navegação lateral' });
    const nomes = (await lateral.getByRole('link').allTextContents()).map((t) => t.trim());
    expect(nomes.indexOf('Painel comercial')).toBe(nomes.indexOf('Relatórios') + 1);
    await expect(
      page.getByRole('main').getByRole('link', { name: 'Painel comercial' }),
    ).toHaveCount(0);
    await lateral.getByRole('link', { name: 'Painel comercial' }).click();
    await page.waitForURL(/\/relatorios\/painel/);
    await expect(lateral.getByRole('link', { name: 'Painel comercial' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(lateral.getByRole('link', { name: 'Relatórios' })).not.toHaveAttribute(
      'aria-current',
    );
    await expect(page.getByRole('heading', { level: 1, name: 'Painel comercial' })).toBeVisible();
    for (const bloco of [
      'Resumo do mês',
      'Por closer',
      'Por SDR',
      'Por origem',
      'Conferência',
      'Conversão por perfil',
    ])
      await expect(page.getByRole('heading', { level: 2, name: bloco, exact: true })).toBeVisible();
    for (const rotulo of [
      'Reuniões marcadas',
      'Reuniões feitas',
      'Agendou (decisão em aberto)',
      'Reuniões sem resultado',
      'Realizadas repetidas do mesmo lead',
    ])
      await expect(page.getByText(rotulo, { exact: true }).first()).toBeVisible();
    // Meta e ritmo é da próxima parte: só o lugar reservado.
    // (Só na página: a sidebar da Diretoria tem o "Em breve" do Acompanhamento.)
    await expect(page.locator('.pc-pagina').getByText('Em breve')).toHaveCount(1);
  });
}

test('trocar o mês muda os números; divisor zero mostra "-"', async ({ page }) => {
  await login(page, 'diretor');
  await page.goto('/relatorios/painel');
  await expect(mesSelect(page)).toHaveValue(atual);
  await mesSelect(page).selectOption(MES);
  await page.waitForURL(new RegExp(`mes=${MES}`));
  await expect(mesSelect(page)).toHaveValue(MES);

  await expect(grande(page, 'Reuniões marcadas')).toHaveText('2');
  await expect(grande(page, 'Reuniões feitas')).toHaveText('1');
  // % Conversão do mês = 0 ganhos ÷ 1 feita; o mês anterior não tem reunião: "-", nunca 0%.
  const conversao = page.locator('.pc-anel', { hasText: '% Conversão' });
  await expect(conversao.locator('.pc-anel-v')).toHaveText('0,0%');
  await expect(conversao.locator('.pc-ant b')).toHaveText('-');

  const sonia = page.locator('.pc-closer', { hasText: 'Sônia' });
  await expect(sonia.locator('.pc-tot b')).toHaveText('2');
  await expect(sonia.getByText('Conversão fechada')).toBeVisible();

  const evento = page.locator('.pc-origem', { hasText: 'Evento' });
  await expect(evento.locator('[data-r="Marcadas"]')).toContainText('2');

  // Por SDR (Parte 3): a Ale é a dona dos dois leads; a feita P1 vale R$ 7. Sem ganho, o custo por
  // venda e a participação ficam "-"; o mês anterior (vazio) aparece embaixo, em cinza.
  const ale = page.locator('.pc-sdr', { hasText: 'Ale' });
  await expect(ale.locator('[data-r="Feitas P1"] b')).toHaveText('1');
  await expect(ale.locator('[data-r="Total feitas"] b')).toHaveText('1');
  await expect(ale.locator('[data-r="No Show"] b')).toHaveText('1');
  await expect(ale.locator('[data-r="% No Show"] b')).toHaveText('50,0%');
  await expect(ale.locator('[data-r="A pagar (R$)"] b')).toHaveText(/^R\$\s7,00$/);
  await expect(ale.locator('[data-r="Custo do SDR por venda"] b')).toHaveText('-');
  await expect(ale.locator('[data-r="Participação nas vendas"] b')).toHaveText('-');
  await expect(ale.locator('[data-r="A pagar (R$)"] small')).toHaveText(/^R\$\s0,00$/);
  const total = page.locator('.pc-sdr.total');
  await expect(total.locator('[data-r="Total feitas"] b')).toHaveText('1');

  // P0 sem feitas: a conversão fica "-".
  const p0 = page.locator('.pc-perfil', { hasText: 'P0' });
  await expect(p0.locator('.pc-perfil-v')).toHaveText('-');
  const p1 = page.locator('.pc-perfil', { hasText: 'P1' });
  await expect(p1.locator('.pc-perfil-v')).toHaveText('0,0%');

  // Endereço com mês que não vale abre no mês atual.
  await page.goto('/relatorios/painel?mes=2099-13');
  await expect(mesSelect(page)).toHaveValue(atual);
});

for (const usuario of ['ale', 'sonia']) {
  test(`${usuario} (SDR ou closer) não vê o link e a rota dá a tela de 404`, async ({ page }) => {
    await login(page, usuario);
    await page.goto('/relatorios');
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Painel comercial' })).toHaveCount(0);
    await page.goto('/relatorios/painel');
    await expect(page.getByRole('heading', { name: 'Página não encontrada.' })).toBeVisible();
  });
}
