// Fotografa o protótipo do NPAC-102 em 375, 768, 1024 e 1440 px, claro e escuro, e avisa se algo sai da tela.
// Uso: PLAYWRIGHT=<pasta do pacote playwright> node docs/prototipos/npac-102/fotografar.mjs <pasta de saída> [filtro]
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, '../../..');
const [saida, filtro = ''] = process.argv.slice(2);
if (!saida) throw new Error('Diga a pasta de saída');
await mkdir(saida, { recursive: true });

const TIPO = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg' };
const servidor = createServer(async (req, res) => {
  const arq = path.join(raiz, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  try {
    const dados = await readFile(arq);
    res.writeHead(200, { 'content-type': TIPO[path.extname(arq)] ?? 'application/octet-stream' }).end(dados);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0);
await new Promise((ok) => servidor.once('listening', ok));
const base = `http://localhost:${servidor.address().port}/docs/prototipos/npac-102/prototipo.html`;

const TAM = { 375: [375, 812], 768: [768, 1024], 1024: [1024, 768], 1440: [1440, 900] };
const TELAS = ['menu', 'menu-antigo', 'editando', 'editada', 'apagar', 'anexar', 'previa', 'colar', 'soltar', 'enviando', 'erro', 'midia', 'drive', 'assistir', 'cheia', 'reagir', 'respondendo', 'respostas'];
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const browser = await chromium.launch();
let problemas = 0;
for (const w of Object.keys(TAM)) {
  for (const tema of ['claro', 'escuro']) {
    const [width, height] = TAM[w];
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
    page.on('pageerror', (e) => console.log('ERRO', e.message));
    for (const tela of TELAS) {
      if (tela === 'soltar' && w !== '1440') continue;
      const nome = `${tela}-${w}${tema === 'escuro' ? '-escuro' : ''}`;
      if (filtro && !new RegExp(filtro).test(nome)) continue;
      await page.goto(`${base}?tela=${tela}&tema=${tema}`);
      await page.waitForSelector('body[data-pronto]', { timeout: 15000 });
      // Menu, reações, janelinha e caixa têm de caber inteiros na tela.
      const fora = await page.evaluate(() =>
        [...document.querySelectorAll('.ch-acoes, .ch-emojis, .ch-apagar, .ch-escreve, .ch-b, .ch-atalhos, .ch-reacoes, .ios')]
          .map((e) => [e.className, e.getBoundingClientRect()])
          .filter(([c, r]) => r.left < -1 || r.right > innerWidth + 1 || (!/ch-b/.test(c) && (r.top < -1 || r.bottom > innerHeight + 1)))
          .map(([c, r]) => `${c} [${Math.round(r.left)},${Math.round(r.top)} → ${Math.round(r.right)},${Math.round(r.bottom)}]`),
      );
      if (fora.length) problemas++, console.log(nome, 'FORA DA TELA', fora.join(' · '));
      await page.screenshot({ path: path.join(saida, `${nome}.png`) });
    }
    await page.close();
  }
}
console.log(problemas ? `${problemas} telas com algo fora` : 'tudo dentro da tela');
await browser.close();
servidor.close();
