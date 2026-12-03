import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { request, test, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD, WEB_ORIGIN } from './env.js';

// Capturas da foto, do print, do PDF e do link do Drive no Chat (NPAC-102, Parte 2), para comparar com
// `docs/prototipos/npac-102/pranchas/` 2a a 2e, 4a e 4b.
// Só roda com CAPTURAS=<pasta>: pnpm --filter @npac/web e2e e2e/capturas-chat-anexos.spec.ts
const PASTA = process.env.CAPTURAS;
test.skip(!PASTA, 'só com CAPTURAS=<pasta>');
const owner = ownerSql(E2E_DB);
test.use({ deviceScaleFactor: 2 });
const midia = (nome: string) =>
  fileURLToPath(new URL(`../../../docs/prototipos/npac-102/midia/${nome}`, import.meta.url));
const VIDEO = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view';

/** A mensagem de outra pessoa, pela API, com a hora de Brasília escolhida. */
async function deOutra(
  usuario: string,
  hm: string,
  corpo: { texto: string; pdf?: string; foto?: string },
) {
  const api = await request.newContext({
    baseURL: WEB_ORIGIN,
    extraHTTPHeaders: { origin: WEB_ORIGIN },
  });
  await api.post('/api/auth/sign-in/username', {
    data: { username: usuario, password: E2E_PASSWORD },
  });
  const [g] = await owner<{ id: string }[]>`select id from chat_channels where kind = 'GENERAL'`;
  const base = `/api/chat/channels/${g!.id}`;
  const requestKey = crypto.randomUUID();
  const r = corpo.pdf
    ? await api.post(`${base}/anexos`, {
        multipart: {
          requestKey,
          nome: corpo.pdf,
          body: corpo.texto,
          arquivo: {
            name: 'a.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(1_900_000)]),
          },
        },
      })
    : await api.post(`${base}/messages`, { data: { body: corpo.texto, requestKey } });
  if (!r.ok()) throw new Error(`${r.status()} ${await r.text()}`);
  await api.dispose();
  await acertarHora(hm);
}
const acertarHora = (hm: string) => owner`
  update chat_messages set created_at = ((date_trunc('day', now() at time zone 'America/Sao_Paulo')
    + ${hm}::time) at time zone 'America/Sao_Paulo')
  where id = (select max(id) from chat_messages)`;

test.beforeEach(async () => {
  await owner`truncate rate_limit, chat_reads, chat_messages, chat_members`;
  await owner`delete from chat_channels where kind = 'DM'`;
  await deOutra('murilo', '00:05', { texto: 'Alguém tem o link do material do RDV?' });
  await deOutra('ana', '00:08', {
    texto: 'O material do RDV, já atualizado.',
    pdf: 'Material RDV.pdf',
  });
});
test.afterAll(async () => closeTestConnections());

async function entrar(page: Page, tema: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' });
  await page.addInitScript((t) => localStorage.setItem('theme', t), tema);
  await page.route('https://drive.google.com/**', (rota) =>
    rota.fulfill({
      contentType: 'text/html',
      body: `<body style="margin:0;background:#000;display:grid;place-items:center;height:100vh">
        <img style="max-width:100%;max-height:100%" src="data:image/jpeg;base64,${readFileSync(midia('video.jpg'), 'base64')}">`,
    }),
  );
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill('igor');
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  await page.goto('/chat');
  await page.getByRole('button', { name: /^Geral/ }).click();
  await page.getByText('Material RDV.pdf').filter({ visible: true }).waitFor();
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
      test.use({ hasTouch: w < 1024, isMobile: w < 1024, viewport: { width: w, height: h } });
      test('anexos', async ({ page }) => {
        const n = (nome: string) => `${nome}-${w}${tema === 'dark' ? '-escuro' : ''}`;
        const conversa = page.getByRole('region', { name: /^Conversa / });
        const campo = page.getByRole('textbox', { name: 'Mensagem', exact: true });
        const entrada = conversa.locator('input[type="file"]');
        const enviar = page.getByRole('button', { name: 'Enviar', exact: true });
        await entrar(page, tema);

        if (w >= 1024) {
          await page.getByRole('button', { name: 'Anexar foto ou PDF' }).click();
          await foto(page, n('clipe'));
          await page.keyboard.press('Escape');
          await campo.evaluate((el) => {
            const dados = new DataTransfer();
            dados.items.add(new File(['x'], 'a.png', { type: 'image/png' }));
            el.dispatchEvent(
              new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dados }),
            );
          });
          await foto(page, n('soltar'));
          await page.evaluate(() => window.dispatchEvent(new DragEvent('dragleave')));
        }

        await entrada.setInputFiles(midia('print.jpg'));
        await page.getByRole('img', { name: 'print.jpg' }).waitFor();
        await campo.fill('Olha como ficou o meu mês');
        await foto(page, n('um'));
        await entrada.setInputFiles(midia('quadro.jpg'));
        await entrada.setInputFiles([
          {
            name: 'Proposta Marina Duarte.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.4 x'),
          },
        ]);
        await page.getByRole('img', { name: 'quadro.jpg' }).waitFor();
        await foto(page, n('varios'));
        await page.getByRole('button', { name: 'Tirar print.jpg' }).click();
        await page.getByRole('button', { name: 'Tirar Proposta Marina Duarte.pdf' }).click();
        await campo.fill('O quadro da semana. Faltam duas.');

        // Enviando, com a conexão parada; depois, a mesma que não foi.
        let soltar = () => {};
        await page.route(
          '**/anexos',
          (rota) => new Promise<void>((ok) => (soltar = () => void rota.abort().then(() => ok()))),
          { times: 1 },
        );
        await enviar.click();
        await conversa.getByText(/^Enviando/).waitFor();
        await campo.blur();
        await foto(page, n('enviando'));
        soltar();
        await conversa.getByText('Não enviada').waitFor();
        await foto(page, n('falhou'));
        await conversa.getByRole('button', { name: 'Tentar de novo' }).click();
        await conversa.getByRole('button', { name: 'Abrir foto' }).waitFor();
        await foto(page, n('foto'));

        await deOutra('sonia', '00:34', {
          texto: `Gravei como concluir a tarefa já marcando a reunião. ${VIDEO}`,
        });
        await conversa.getByRole('button', { name: /Google Drive/ }).waitFor();
        await entrada.setInputFiles(midia('print.jpg'));
        await page.getByRole('img', { name: 'print.jpg' }).waitFor();
        await enviar.click();
        await conversa.getByRole('button', { name: 'Abrir foto' }).nth(1).waitFor();
        await campo.blur();
        await foto(page, n('drive'));

        await conversa.getByRole('button', { name: 'Abrir foto' }).first().click();
        await page.getByRole('dialog', { name: 'Foto' }).waitFor();
        await foto(page, n('visor'));
        await page.getByRole('button', { name: 'Fechar', exact: true }).click();
        await page.getByRole('dialog', { name: 'Foto' }).waitFor({ state: 'detached' });
        await conversa.getByRole('button', { name: /Google Drive/ }).click();
        await page.frameLocator('iframe').locator('img').waitFor();
        await foto(page, n('player'));
      });
    });
