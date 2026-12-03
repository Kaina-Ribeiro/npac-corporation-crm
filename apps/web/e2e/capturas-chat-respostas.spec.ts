import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { request, test, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD, WEB_ORIGIN } from './env.js';
import { abrirMenu, bolha, segurar } from './chat-helpers.js';

// Capturas de responder e reagir no Chat (NPAC-102, Parte 3), para comparar com `docs/prototipos/npac-102/`
// (telas `reagir`, `respondendo` e `respostas`).
// Só roda com CAPTURAS=<pasta>: pnpm --filter @npac/web e2e e2e/capturas-chat-respostas.spec.ts
const PASTA = process.env.CAPTURAS;
test.skip(!PASTA, 'só com CAPTURAS=<pasta>');
const owner = ownerSql(E2E_DB);
test.use({ deviceScaleFactor: 2 });
const QUADRO = fileURLToPath(
  new URL('../../../docs/prototipos/npac-102/midia/quadro.jpg', import.meta.url),
);

/** Mensagem no Geral, com a hora de Brasília escolhida. */
async function mensagem(
  autor: string,
  hm: string,
  texto: string,
  mais: { lead?: boolean; responde?: string; reacoes?: Record<string, string> } = {},
) {
  await owner`
    insert into chat_messages (channel_id, author_id, body, created_at, lead_id, reply_to_id)
    select c.id, u.id, ${texto},
      (date_trunc('day', now() at time zone 'America/Sao_Paulo') + ${hm}::time) at time zone 'America/Sao_Paulo',
      ${mais.lead ? owner`(select id from leads where sdr_id = (select id from "user" where username = 'igor') limit 1)` : null},
      (select id from chat_messages where body like ${`${mais.responde ?? '?'}%`} order by id limit 1)
    from chat_channels c, "user" u where c.kind = 'GENERAL' and u.username = ${autor}`;
  for (const [quem, emoji] of Object.entries(mais.reacoes ?? {}))
    await owner`
      update chat_messages set reacoes = reacoes
        || jsonb_build_object((select id from "user" where username = ${quem}), ${emoji}::text)
      where id = (select max(id) from chat_messages)`;
}
const fogos = { ana: '👏', sonia: '🔥', murilo: '🔥', ronaldo: '🔥', diretor: '👏' };
const NOVEMBRO = 'Novembro fechou com 29 reuniões marcadas. Que mês, time!';
const CAROLINA = 'A Carolina remarcou para sexta às 15h. Consegue confirmar com ela?';

/** O quadro da semana, enviado pelo Igor pela API (a foto existe de verdade). */
async function quadro() {
  const api = await request.newContext({
    baseURL: WEB_ORIGIN,
    extraHTTPHeaders: { origin: WEB_ORIGIN },
  });
  await api.post('/api/auth/sign-in/username', {
    data: { username: 'igor', password: E2E_PASSWORD },
  });
  const [g] = await owner<{ id: string }[]>`select id from chat_channels where kind = 'GENERAL'`;
  const foto = { name: 'quadro.jpg', mimeType: 'image/jpeg', buffer: readFileSync(QUADRO) };
  const r = await api.post(`/api/chat/channels/${g!.id}/anexos`, {
    multipart: {
      requestKey: crypto.randomUUID(),
      nome: 'quadro.jpg',
      body: 'O quadro da semana. Faltam duas.',
      largura: '800',
      altura: '500',
      arquivo: foto,
      mini: foto,
    },
  });
  if (!r.ok()) throw new Error(`${r.status()} ${await r.text()}`);
  await api.dispose();
  await owner`
    update chat_messages set created_at =
      (date_trunc('day', now() at time zone 'America/Sao_Paulo') + time '00:20') at time zone 'America/Sao_Paulo'
    where id = (select max(id) from chat_messages)`;
}

test.beforeEach(async () => {
  await owner`truncate rate_limit, chat_reads, chat_messages, chat_members`;
  await owner`delete from chat_channels where kind = 'DM'`;
  await mensagem('ana', '00:02', 'Bom dia! Alinhamento às 14h.');
  await mensagem('ana', '00:12', NOVEMBRO, { reacoes: { igor: '🔥', ...fogos } });
  await mensagem('sonia', '00:14', CAROLINA, { lead: true });
  await mensagem('igor', '00:16', 'Confirmado! Já está na agenda.', {
    responde: 'A Carolina',
    reacoes: { sonia: '👍' },
  });
});
test.afterAll(async () => closeTestConnections());

async function entrar(page: Page, tema: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' });
  await page.addInitScript((t) => localStorage.setItem('theme', t), tema);
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill('igor');
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  await page.goto('/chat');
  await page.getByRole('button', { name: /^Geral/ }).click();
  await bolha(page, 'Confirmado!').waitFor();
}
const foto = (page: Page, nome: string) =>
  page.waitForTimeout(400).then(() => page.screenshot({ path: `${PASTA}/${nome}.png` }));

for (const tema of ['light', 'dark'] as const)
  for (const [w, h] of [
    [375, 812],
    [768, 1024],
    [1024, 768],
    [1440, 900],
  ] as const)
    test.describe(`${w} ${tema}`, () => {
      const toque = w < 1024;
      test.use({ hasTouch: toque, isMobile: toque, viewport: { width: w, height: h } });
      test('responder e reagir', async ({ page }) => {
        const n = (nome: string) => `${nome}-${w}${tema === 'dark' ? '-escuro' : ''}`;
        const campo = page.getByRole('textbox', { name: 'Mensagem', exact: true });
        await entrar(page, tema);
        await foto(page, n('conversa'));
        for (const [nome, texto] of [
          ['reagir', 'Novembro fechou'],
          ['reagir-minha', 'Confirmado!'],
        ] as const) {
          if (toque) await segurar(bolha(page, texto).first());
          else await abrirMenu(page, texto);
          await foto(page, n(nome));
          if (toque) await page.locator('.ch-veu').tap({ position: { x: 5, y: 5 } });
          else await page.keyboard.press('Escape');
        }
        const pergunta = bolha(page, 'A Carolina remarcou').first();
        if (toque) {
          await segurar(pergunta);
          await page.getByRole('menuitem', { name: 'Responder' }).tap();
        } else {
          await pergunta.hover();
          await pergunta.getByRole('button', { name: 'Reagir', exact: true }).click();
          await foto(page, n('barra'));
          await page.keyboard.press('Escape');
          await bolha(page, 'Novembro fechou').getByRole('button', { name: /^🔥/ }).hover();
          await foto(page, n('quem'));
          await pergunta.hover();
          await pergunta.getByRole('button', { name: 'Responder' }).click();
        }
        await campo.fill('Confirmado! Já está na agenda.');
        await foto(page, n('respondendo'));
        await campo.press('Escape');
        await campo.fill('');
        await campo.blur();

        await quadro();
        await mensagem('murilo', '00:22', 'Faltam duas mesmo? Achei que era uma.', {
          responde: 'O quadro',
        });
        await bolha(page, 'Faltam duas mesmo?').locator('.ch-cita img').waitFor();
        await foto(page, n('respostas'));
        await bolha(page, 'Faltam duas mesmo?').locator('.ch-cita').click();
        await page.waitForTimeout(200);
        await page.screenshot({ path: `${PASTA}/${n('piscando')}.png` });
      });
    });
