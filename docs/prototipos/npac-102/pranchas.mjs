// Junta as fotos do fotografar.mjs em pranchas com legenda (uma por assunto).
// Uso: PLAYWRIGHT=<pasta do pacote playwright> node docs/prototipos/npac-102/pranchas.mjs <pasta das fotos> <pasta de saída>
import { createRequire } from 'node:module';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [fotos, saida] = process.argv.slice(2);
if (!fotos || !saida) throw new Error('Diga a pasta das fotos e a de saída');
await mkdir(saida, { recursive: true });

// tela → [título, frase no celular e no tablet, frase no computador]
const L = {
  menu: [
    'Abrir o menu',
    'Segure a sua mensagem: ela fica em destaque.',
    'Passe o mouse e clique nos três pontinhos, ou use o botão direito.',
  ],
  'menu-antigo': ['Depois do prazo', 'Passou de 48 horas: só copiar o texto.'],
  editando: [
    'Editando',
    'O texto volta para o campo, com o original em cima.',
    'O texto volta para o campo. Enter salva, Esc cancela.',
  ],
  editada: ['Editada', 'Um “editada” pequeno ao lado do texto.'],
  apagar: ['Apagar', 'Pergunta antes e mostra qual mensagem vai sumir.'],
  anexar: [
    'Escolher o arquivo',
    'O clipe abre o menu do próprio aparelho: fotos, câmera e arquivos.',
    'O clipe abre as opções, com o tamanho máximo.',
  ],
  previa: ['Conferir antes de enviar', 'Vários de uma vez. O X tira um deles.'],
  colar: [
    'Colar um print',
    'Cole no campo e ele aparece para conferir.',
    'Ctrl+V no campo e ele aparece para conferir.',
  ],
  soltar: ['Arrastar o arquivo', '', 'Solte em qualquer ponto da conversa.'],
  enviando: ['Enviando', 'Mostra quanto falta. O X cancela.'],
  erro: ['Não enviou', 'O arquivo não se perde: tentar de novo ou descartar.'],
  midia: ['PDF e foto', 'O PDF usa o mesmo cartão da menção de lead.'],
  drive: ['Vídeo pelo Google Drive', 'Cole o link na mensagem: ele vira um cartão.'],
  assistir: [
    'Assistindo',
    'Toque no cartão: o vídeo abre no CRM, como a gravação das reuniões.',
    'Clique no cartão: o vídeo abre no CRM, como a gravação das reuniões.',
  ],
  cheia: [
    'Foto em tela cheia',
    'Toque na foto. Dá para baixar.',
    'Clique na foto. As setas passam para a próxima, e dá para baixar.',
  ],
  reagir: [
    'Reagir ou responder',
    'Segure a mensagem de alguém. São seis reações.',
    'Passe o mouse: rostinho, seta e três pontinhos.',
  ],
  respondendo: ['Respondendo', 'A mensagem original fica em cima do campo.'],
  respostas: [
    'Na conversa',
    'Toque na citação para ir à original. A sua reação fica dourada.',
    'Clique na citação para ir à original. A sua reação fica dourada.',
  ],
};
const PRANCHAS = [
  ['1a-editar-e-apagar-celular', 'Parte 1. Editar e apagar, no celular', 375, 'menu editando editada apagar menu-antigo'],
  ['1b-editar-e-apagar-computador', 'Parte 1. Editar e apagar, no computador', 1440, 'menu editando apagar menu-antigo'],
  ['2a-enviar-anexo-celular', 'Parte 2. Enviar foto, print e PDF, no celular', 375, 'anexar previa colar enviando erro'],
  ['2b-anexo-na-conversa-celular', 'Parte 2. Como fica na conversa, no celular', 375, 'midia cheia drive assistir'],
  ['2c-escolher-arquivo-computador', 'Parte 2. Escolher foto, print e PDF, no computador', 1440, 'anexar soltar previa colar'],
  ['2d-enviando-computador', 'Parte 2. Enviando e quando dá erro, no computador', 1440, 'enviando erro'],
  ['2e-anexo-na-conversa-computador', 'Parte 2. Como fica na conversa, no computador', 1440, 'midia cheia drive assistir'],
  ['3a-responder-e-reagir-celular', 'Parte 3. Responder e reagir, no celular', 375, 'reagir respondendo respostas'],
  ['3b-responder-e-reagir-computador', 'Parte 3. Responder e reagir, no computador', 1440, 'reagir respondendo respostas'],
  ['4a-tablet-em-pe', 'As três partes no tablet em pé', 768, 'menu editando previa midia reagir'],
  ['4b-tablet-deitado', 'As três partes no tablet deitado', 1024, 'menu apagar enviando respostas'],
];
const LARG = { 375: 300, 768: 460, 1024: 780, 1440: 900 };
const src = async (nome) => {
  const dados = await readFile(path.join(fotos, `${nome}.png`));
  return `data:image/png;base64,${dados.toString('base64')}`;
};

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const browser = await chromium.launch();
for (const [arq, titulo, w, lista] of PRANCHAS) {
  const telas = lista.split(' ');
  const l = LARG[w];
  const fig = async (t, escuro) => {
    const frase = (w === 1440 && L[t][2]) || L[t][1];
    const img = await src(`${t}-${w}${escuro ? '-escuro' : ''}`);
    return `<figure><figcaption><b>${L[t][0]}</b><span>${escuro ? 'No tema escuro.' : frase}</span></figcaption><img src="${img}"></figure>`;
  };
  // Celular e tablet em pé: uma linha clara e uma escura. Telas largas: claro e escuro lado a lado.
  const emLinha = w < 1024;
  let celulas = '';
  if (emLinha) for (const escuro of [false, true]) for (const t of telas) celulas += await fig(t, escuro);
  else for (const t of telas) celulas += (await fig(t, false)) + (await fig(t, true));
  const html = `<!doctype html><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&display=block">
<style>
  * { box-sizing: border-box; margin: 0 }
  body { font: 15px/21px Geist, system-ui, sans-serif; color: #57565c; background: #e9e8ec; width: max-content; padding: 44px 48px 52px }
  h1 { font-size: 30px; line-height: 36px; font-weight: 700; letter-spacing: -.035em; color: #17171a; margin-bottom: 30px }
  main { display: grid; grid-template-columns: repeat(${emLinha ? telas.length : 2}, ${l}px); gap: 38px ${emLinha ? 30 : 32}px }
  figure { display: flex; flex-direction: column; gap: 13px }
  figcaption { flex: 1; text-wrap: pretty }
  figcaption b { display: block; color: #17171a; font-weight: 600; font-size: 17px; line-height: 23px; letter-spacing: -.015em }
  img { width: 100%; display: block; border-radius: ${w === 375 ? 34 : 18}px; box-shadow: 0 0 0 1px rgba(20,20,24,.1), 0 22px 44px -22px rgba(20,20,24,.4) }
</style><h1>${titulo}</h1><main>${celulas}</main>`;
  const tmp = path.resolve(saida, `${arq}.html`);
  await writeFile(tmp, html);
  const page = await browser.newPage({ viewport: { width: 800, height: 800 }, deviceScaleFactor: w === 375 ? 2 : 1.6 });
  await page.goto(pathToFileURL(tmp).href);
  await page.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode())]));
  const { width, height } = await page.evaluate(() => ({ width: document.body.offsetWidth, height: document.body.offsetHeight }));
  await page.setViewportSize({ width, height });
  await page.screenshot({ path: path.join(saida, `${arq}.jpg`), type: 'jpeg', quality: 84 });
  await page.close();
  await rm(tmp);
  console.log(arq, width, height);
}
await browser.close();
