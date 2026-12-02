// Fotografa as opções A, B e C do protótipo do Painel comercial (prototipo.html).
// Uso (da raiz do repo): node docs/prototipos/npac-97/fotografar.mjs [filtro]
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const aqui = path.dirname(fileURLToPath(import.meta.url));
// O Playwright é dependência do web: resolve a partir de lá.
const require = createRequire(path.join(aqui, '../../../apps/web/package.json'));
const { chromium } = require('@playwright/test');
const base = pathToFileURL(path.join(aqui, 'prototipo.html')).href;

const TAM = { 375: [375, 812, 2], 768: [768, 1024, 1.5], 1024: [1024, 768, 1.5], 1440: [1440, 900, 1.5] };
const fotos = [];
for (const v of ['A', 'B', 'C', 'D']) {
  for (const w of [1440, 375]) for (const tema of ['claro', 'escuro']) fotos.push({ v, w, tema });
  // Conferidas, fora do pedido: as duas larguras do meio, para ver que nada rola de lado.
  for (const w of [1024, 768]) fotos.push({ v, w, tema: 'claro' });
  // Mês quase vazio (números inventados) e a Conferência com erro.
  fotos.push({ v, w: 1440, tema: 'claro', dados: 'pouco', nome: 'quase-vazio' });
  fotos.push({ v, w: 1440, tema: 'claro', conf: 'alerta', nome: 'conferencia-alerta', recorte: '[data-bloco=conferencia]' });
}
const filtro = process.argv[2];

const browser = await chromium.launch();
for (const f of fotos) {
  const nome = `${f.v}-${f.nome ? `${f.nome}-` : ''}${f.w}${f.tema === 'escuro' ? '-escuro' : ''}.png`;
  if (filtro && !nome.includes(filtro)) continue;
  const [width, height, deviceScaleFactor] = TAM[f.w];
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor });
  const q = new URLSearchParams({ v: f.v, tema: f.tema, ...(f.dados && { dados: f.dados }), ...(f.conf && { conf: f.conf }) });
  await page.goto(`${base}?${q}`);
  await page.evaluate(() => document.fonts.ready);
  // Nada pode rolar de lado.
  const sobra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (f.recorte) await page.locator(f.recorte).screenshot({ path: path.join(aqui, nome) });
  else if (f.w < 768) {
    // No celular a barra de baixo é fixa: a janela cresce até o fim da página para ela sair no lugar.
    const alto = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width, height: alto });
    await page.screenshot({ path: path.join(aqui, nome) });
  } else await page.screenshot({ path: path.join(aqui, nome), fullPage: true });
  await page.close();
  console.log(nome, sobra > 0 ? `ROLA DE LADO: ${sobra}px` : 'ok');
}
await browser.close();
