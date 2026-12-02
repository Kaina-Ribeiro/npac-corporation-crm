import { test, type Page } from '@playwright/test';
import { somarMes } from '@npac/shared/dashboard-mes';
import { brasiliaDay } from '@npac/shared/screen-prefs';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

// NPAC-97, Parte 2: capturas do Painel comercial em 375, 768, 1024 e 1440, claro e escuro, para
// comparar com a opção D do protótipo. Só roda com CAPTURAS=<pasta>:
// CAPTURAS=<pasta> pnpm --filter @npac/web e2e e2e/capturas-painel.spec.ts
// Dados fictícios num mês antigo (19 meses atrás), longe do que os outros testes gravam.
const PASTA = process.env.CAPTURAS;
test.skip(!PASTA, 'só com CAPTURAS=<pasta>');
const owner = ownerSql(E2E_DB);
const LARGURAS = [375, 768, 1024, 1440];
const MES = somarMes(brasiliaDay().slice(0, 7), -19);
const tag = `cappainel-${Date.now()}`;
const SDRS = ['ale', 'igor', 'murilo'];

type Resultado = 'DONE' | 'NO_SHOW' | 'RESCHEDULED';
// [closer, origem, faixa, etapa do lead, resultado, quantas] por mês (0 = analisado, -1 = anterior).
type Linha = [string, string, string, string, Resultado, number];
const MESES: [number, Linha[]][] = [
  [
    0,
    [
      ['sonia', 'EVENTO', 'R15_50K', 'VENDA', 'DONE', 5],
      ['sonia', 'EVENTO', 'R8_15K', 'PERDIDO', 'DONE', 6],
      ['sonia', 'BIO', 'R8_15K', 'AGENDOU_PAGAMENTO', 'DONE', 3],
      ['sonia', 'BIO', 'R5_8K', 'VENDA', 'DONE', 2],
      ['sonia', 'CALCULADORA', 'R5_8K', 'EM_FOLLOW', 'NO_SHOW', 4],
      ['sonia', 'BIO', 'R8_15K', 'EM_FOLLOW', 'RESCHEDULED', 2],
      ['ronaldo', 'EVENTO', 'R8_15K', 'VENDA', 'DONE', 4],
      ['ronaldo', 'YOUTUBE', 'R15_50K', 'AGENDOU_PAGAMENTO', 'DONE', 4],
      ['ronaldo', 'YOUTUBE', 'R5_8K', 'PERDIDO', 'DONE', 2],
      ['ronaldo', 'CALCULADORA', 'R8_15K', 'EM_FOLLOW', 'RESCHEDULED', 3],
      ['ronaldo', 'BIO', 'R5_8K', 'EM_FOLLOW', 'NO_SHOW', 1],
      // Terceiro closer: em 1440 os cartões ficam lado a lado e estreitos, com zeros.
      ['ana', 'BIO', 'R8_15K', 'VENDA', 'DONE', 1],
    ],
  ],
  [
    -1,
    [
      ['sonia', 'EVENTO', 'R15_50K', 'VENDA', 'DONE', 4],
      ['sonia', 'EVENTO', 'R8_15K', 'PERDIDO', 'DONE', 9],
      ['sonia', 'BIO', 'R5_8K', 'EM_FOLLOW', 'NO_SHOW', 3],
      ['ronaldo', 'YOUTUBE', 'R8_15K', 'VENDA', 'DONE', 4],
      ['ronaldo', 'YOUTUBE', 'R5_8K', 'PERDIDO', 'DONE', 5],
      ['ronaldo', 'BIO', 'R8_15K', 'AGENDOU_PAGAMENTO', 'DONE', 2],
    ],
  ],
];

async function entrar(page: Page, tema: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' });
  await page.addInitScript((t) => localStorage.setItem('theme', t), tema);
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill('diretor');
  await page.getByLabel('Senha', { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

test.beforeAll(async () => {
  await owner`truncate rate_limit`;
  let n = 0;
  for (const [desvio, linhas] of MESES) {
    const mes = somarMes(MES, desvio);
    for (const [closer, origem, faixa, etapa, resultado, quantas] of linhas)
      for (let k = 0; k < quantas; k++) {
        n++;
        const dia = String((n % 26) + 1).padStart(2, '0');
        const quando = `${mes}-${dia}T${String(9 + (n % 9)).padStart(2, '0')}:00:00-03:00`;
        // Por SDR (Parte 3): os leads se dividem entre três SDRs.
        const sdr = SDRS[n % SDRS.length]!;
        const [l] = await owner<{ id: string }[]>`
          insert into leads (name, instagram, income_band, source, stage_id, sdr_id, created_by, created_at)
          select ${`Lead ${tag} ${n}`}, ${`${tag}.${n}`}, ${faixa}, ${origem}, s.id, u.id, u.id, ${`${mes}-01T12:00:00-03:00`}
          from "user" u join pipeline_stages s on s.key = ${etapa} where u.username = ${sdr}
          returning id`;
        // Venda marcada pelo SDR: a renda extra entra no custo por venda.
        if (etapa === 'VENDA')
          await owner`
            insert into sdr_sale_marks (lead_id, sdr_id, product_id, bonus_cents, catalog_bonus_cents, method, marked_by, marked_at)
            select ${l!.id}, u.id, (select id from products order by code limit 1), 0, 2000, 'PIX', u.id, ${quando}
            from "user" u where u.username = ${sdr}`;
        await owner`
          insert into meetings (lead_id, closer_id, scheduled_at, origin, outcome, outcome_at, created_by)
          select ${l!.id}, u.id, ${quando}, 'DIRETO', ${resultado}::meeting_outcome, ${quando}, u.id
          from "user" u where u.username = ${closer}`;
      }
  }
  // Meta e ritmo (Parte 4): 11 ganhos no mês, meta 18 → "Atrasado".
  await owner`insert into comercial_metas (mes, ganhos) values (${MES}, 18)`;
});
test.afterAll(async () => {
  await owner`delete from comercial_metas`;
  await owner`delete from sdr_sale_marks where lead_id in (select id from leads where name like ${`Lead ${tag}%`})`;
  await owner`delete from meetings where lead_id in (select id from leads where name like ${`Lead ${tag}%`})`;
  await owner`delete from leads where name like ${`Lead ${tag}%`}`;
  await closeTestConnections();
});

for (const tema of ['light', 'dark'] as const) {
  const sufixo = tema === 'dark' ? '-escuro' : '';
  for (const largura of LARGURAS) {
    test(`painel em ${largura} (${tema})`, async ({ page }) => {
      await page.setViewportSize({ width: largura, height: largura < 768 ? 812 : 1000 });
      await entrar(page, tema);
      await page.goto(`/relatorios/painel?mes=${MES}`);
      await page.getByRole('heading', { level: 1, name: 'Painel comercial' }).waitFor();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${PASTA}/painel-${largura}${sufixo}.png`, fullPage: true });
      // O bloco Meta e ritmo do mês nos três estados da Situação.
      const bloco = page.locator('.pc-meta');
      await bloco.screenshot({ path: `${PASTA}/meta-${largura}${sufixo}-atrasado.png` });
      for (const [estado, ganhos] of [
        ['no-caminho', 10],
        ['sem-meta', null],
      ] as const) {
        if (ganhos) await owner`update comercial_metas set ganhos = ${ganhos} where mes = ${MES}`;
        else await owner`delete from comercial_metas where mes = ${MES}`;
        await page.reload();
        await bloco.waitFor();
        await page.waitForTimeout(400);
        await bloco.screenshot({ path: `${PASTA}/meta-${largura}${sufixo}-${estado}.png` });
      }
      await owner`insert into comercial_metas (mes, ganhos) values (${MES}, 18)`;
    });
  }
}
