/* global console, process, document, window, performance, requestAnimationFrame, setTimeout, MutationObserver */
// GPU ao rolar (NPAC-106): abre uma tela num Chromium com a placa de vídeo de verdade, rola a
// roda do mouse por alguns segundos e lê o uso da GPU do processo de GPU do navegador: o contador
// "GPU Engine" do Windows (o mesmo número do Gerenciador de Tarefas) e o tempo de CPU desse
// processo. Mede parado e rolando. Com um arquivo de variantes, repete com um CSS injetado
// (teste A/B de um suspeito sem recompilar). Só lê.
//
//   GPU_URL=http://localhost:3150 GPU_SENHA=… [GPU_TELAS=/dashboard,/leads] [GPU_SEGUNDOS=8] \
//     [GPU_FRACA=1] [GPU_TEMA=light|dark] [GPU_JANELA=1] [GPU_TAMANHO=1920x1080] [GPU_ESCALA=1] [GPU_VOLTAS=1] [GPU_TRACO=1] \
//     node apps/web/scripts/gpu-rolagem.mjs <usuário> [variantes.json]
//
// variantes.json: { "nome": "css a injetar", … }; a variante "atual" (sem CSS) roda sempre.
// GPU_SEM_REGRA=1 acrescenta a variante "sem-a-regra": a mesma tela com a proteção da rolagem leve
// desligada (a marca `data-rolando` é tirada assim que entra), para ver o antes e o depois na
// mesma hora. O percentual da GPU muda com o estado da placa (parada, ela baixa o relógio e o mesmo
// trabalho dá um número maior): compare variantes da mesma execução, nunca com o número de outro dia.
// GPU_FRACA=1 usa a placa de baixo consumo (a integrada do processador). É a medida que decide: o
// relógio dela quase não varia, o que está aberto na placa boa não interfere e ela se parece com a
// máquina de quem reclama; numa placa forte o ganho se perde no ruído.
// GPU_TRACO=1 acrescenta, por medida, repinturas, recálculos de estilo, hovers e transições por
// segundo (para achar o que redesenha a cada quadro). Usa o Chrome instalado (GPU_NAVEGADOR=msedge
// para o Edge). GPU_JANELA=1 abre a janela: ela precisa ficar visível, porque coberta por outra o
// Chrome quase não desenha e o número cai; sem ela, roda sem
// janela, com a mesma placa. Fora do Windows sai só o tempo de CPU do processo de GPU.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const BASE = process.env.GPU_URL;
const SENHA = process.env.GPU_SENHA;
const TELAS = (process.env.GPU_TELAS ?? '/dashboard').split(',');
const SEGUNDOS = Number(process.env.GPU_SEGUNDOS ?? 8);
const TEMA = process.env.GPU_TEMA ?? 'light';
const JANELA = !!process.env.GPU_JANELA;
const [LARGURA, ALTURA] = (process.env.GPU_TAMANHO ?? '1920x1080').split('x').map(Number);
const ESCALA = Number(process.env.GPU_ESCALA ?? 1);
const VOLTAS = Number(process.env.GPU_VOLTAS ?? 1);
const TRACO = !!process.env.GPU_TRACO;
const FRACA = !!process.env.GPU_FRACA;
const [usuario, arquivo] = process.argv.slice(2);
if (!BASE || !SENHA || !usuario) {
  console.error('Uso: GPU_URL=… GPU_SENHA=… node gpu-rolagem.mjs <usuário> [variantes.json]');
  process.exit(2);
}
const SEM_REGRA = Symbol('sem a regra');
const variantes = {
  atual: '',
  ...(process.env.GPU_SEM_REGRA ? { 'sem-a-regra': SEM_REGRA } : {}),
  ...(arquivo ? JSON.parse(readFileSync(arquivo, 'utf8')) : {}),
};
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

/** Amostras (uma por segundo) do uso 3D do processo, somando os motores, como o Windows faz. */
function lerGpu(pid, segundos) {
  if (process.platform !== 'win32') return Promise.resolve([]);
  return new Promise((resolve) => {
    const p = spawn('typeperf', [
      `\\GPU Engine(pid_${pid}_*engtype_3D)\\Utilization Percentage`,
      '-si',
      '1',
      '-sc',
      String(segundos),
    ]);
    let saida = '';
    p.stdout.on('data', (d) => (saida += d));
    p.on('close', () => {
      const linhas = saida.split(/\r?\n/).filter((l) => /^"\d\d\/\d\d\/\d{4}/.test(l));
      resolve(
        linhas.map((l) =>
          l
            .split(',')
            .slice(1)
            .reduce((s, v) => s + (Number(v.replaceAll('"', '')) || 0), 0),
        ),
      );
    });
    p.on('error', () => resolve([]));
  });
}

const media = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);
const um = (n) => n.toFixed(1).replace('.', ',');

const browser = await chromium.launch({
  headless: !JANELA,
  channel: process.env.GPU_NAVEGADOR ?? 'chrome',
  args: [
    '--enable-gpu',
    '--ignore-gpu-blocklist',
    '--use-angle=d3d11',
    ...(FRACA ? ['--force_low_power_gpu'] : []),
    `--window-size=${LARGURA},${ALTURA + 90}`,
    '--window-position=0,0',
    // A janela coberta por outra continua desenhando, na frequência do monitor (240 Hz = 240 quadros/s).
    '--disable-features=CalculateNativeWinOcclusion',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
  ],
});
const cdp = await browser.newBrowserCDPSession();
const info = await cdp.send('SystemInfo.getInfo');
// Com duas placas, `devices` lista as duas; quem desenha é a do `glRenderer`.
const placa =
  info.gpu.auxAttributes?.glRenderer ??
  info.gpu.devices.find((d) => d.deviceString)?.deviceString ??
  'desconhecida';
const acelerado = info.gpu.featureStatus?.gpu_compositing ?? '?';
console.log(`Placa: ${placa} · composição: ${acelerado} · ${LARGURA}x${ALTURA} @${ESCALA}x`);

const gpuProc = async () => {
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
  return processInfo.find((p) => p.type === 'GPU');
};

const context = await browser.newContext({
  viewport: { width: LARGURA, height: ALTURA },
  deviceScaleFactor: ESCALA,
  colorScheme: TEMA,
});
const page = await context.newPage();
await page.goto(`${BASE}/login`);
await page.getByLabel('Usuário', { exact: true }).fill(usuario);
await page.getByLabel('Senha').fill(SENHA);
await page.getByRole('button', { name: 'Login', exact: true }).click();
await page.waitForURL((u) => !u.pathname.startsWith('/login'));
const novidades = page.getByRole('dialog').getByRole('button', { name: 'Entendi', exact: true });
await novidades.click({ timeout: 3000 }).catch(() => {});

/** Roda do mouse para baixo e para cima, um toque por quadro, pelo tempo pedido. */
async function rolar(ms) {
  const alcance = await page.evaluate(() => {
    const el = document.scrollingElement;
    return el.scrollHeight - window.innerHeight;
  });
  const toques = Math.max(4, Math.min(40, Math.ceil(alcance / 100)));
  const fim = Date.now() + ms;
  let i = 0;
  while (Date.now() < fim) {
    await page.mouse.wheel(0, Math.floor(i / toques) % 2 === 0 ? 100 : -100);
    await espera(16);
    i++;
  }
}

/** Quadros desenhados pela página no período (rAF) e o pior intervalo entre dois. */
const iniciarQuadros = () =>
  page.evaluate(() => {
    const q = (window.__q = { n: 0, pior: 0, antes: performance.now(), ligado: true, px: 0 });
    let y = window.scrollY;
    q.rolou = () => {
      q.px += Math.abs(window.scrollY - y);
      y = window.scrollY;
    };
    window.addEventListener('scroll', q.rolou, { passive: true });
    q.hover = q.trans = q.mut = 0;
    q.aoHover = () => q.hover++;
    q.quem = {};
    q.aoTrans = (e) => {
      q.trans++;
      const el = e.target;
      const cls =
        typeof el.className === 'string' ? el.className.split(' ').slice(0, 2).join('.') : '';
      const k = `${e.propertyName} em ${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}${e.pseudoElement || ''}`;
      q.quem[k] = (q.quem[k] ?? 0) + 1;
    };
    document.addEventListener('mouseover', q.aoHover, true);
    document.addEventListener('transitionrun', q.aoTrans, true);
    q.obs = new MutationObserver((l) => (q.mut += l.length));
    q.obs.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    const passo = (t) => {
      q.n++;
      q.pior = Math.max(q.pior, t - q.antes);
      q.antes = t;
      if (q.ligado) requestAnimationFrame(passo);
    };
    requestAnimationFrame(passo);
  });
const lerQuadros = () =>
  page.evaluate(() => {
    window.__q.ligado = false;
    const q = window.__q;
    window.removeEventListener('scroll', q.rolou);
    document.removeEventListener('mouseover', q.aoHover, true);
    document.removeEventListener('transitionrun', q.aoTrans, true);
    q.obs.disconnect();
    const quem = Object.entries(q.quem)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([k, n]) => `${n}× ${k}`);
    return { n: q.n, pior: q.pior, px: q.px, hover: q.hover, trans: q.trans, mut: q.mut, quem };
  });

async function medir(rolando) {
  const antes = await gpuProc();
  const gpu = lerGpu(antes.id, SEGUNDOS + 1);
  await iniciarQuadros();
  if (TRACO && rolando)
    await browser.startTracing(page, {
      categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline'],
    });
  const t0 = Date.now();
  if (rolando) await rolar(SEGUNDOS * 1000);
  else await espera(SEGUNDOS * 1000);
  const dt = (Date.now() - t0) / 1000;
  const traco = TRACO && rolando ? JSON.parse(String(await browser.stopTracing())) : null;
  const quadros = await lerQuadros();
  const depois = await gpuProc();
  const conta = (nome) =>
    traco ? traco.traceEvents.filter((e) => e.name === nome && e.ph !== 'E').length / dt : 0;
  const amostras = (await gpu).slice(1);
  return {
    gpu: media(amostras),
    pico: Math.max(0, ...amostras),
    cpu: ((depois.cpuTime - antes.cpuTime) * 1000) / dt,
    fps: quadros.n / dt,
    pior: quadros.pior,
    px: quadros.px / dt,
    extra: traco
      ? `   pinturas/s ${Math.round(conta('Paint'))} · estilo/s ${Math.round(conta('UpdateLayoutTree'))} · ` +
        `layout/s ${Math.round(conta('Layout'))} · raster/s ${Math.round(conta('RasterTask'))} · ` +
        `hovers/s ${um(quadros.hover / dt)} · transições/s ${um(quadros.trans / dt)} · ` +
        `mudanças no HTML/s ${um(quadros.mut / dt)}` +
        quadros.quem
          .map(
            (l) => `
      ${l}`,
          )
          .join('')
      : '',
  };
}

for (const tela of TELAS) {
  console.log(`\n${tela} (${usuario}, tema ${TEMA}, ${SEGUNDOS} s por medida)`);
  console.log(
    'variante'.padEnd(26) +
      'parado GPU%'.padStart(12) +
      'rolando GPU%'.padStart(13) +
      'pico%'.padStart(7) +
      'CPU da GPU ms/s'.padStart(17) +
      'quadros/s'.padStart(10) +
      'pior quadro ms'.padStart(15) +
      'rolou px/s'.padStart(11),
  );
  const rodadas = Array.from({ length: VOLTAS }, () => Object.entries(variantes)).flat();
  for (const [nome, css] of rodadas) {
    await page.goto(`${BASE}${tela}`);
    await page.waitForLoadState('load');
    if (css === SEM_REGRA)
      await page.evaluate(() => {
        const raiz = document.documentElement;
        new MutationObserver(() => raiz.removeAttribute('data-rolando')).observe(raiz, {
          attributes: true,
          attributeFilter: ['data-rolando'],
        });
      });
    else if (css) await page.addStyleTag({ content: css });
    await page.mouse.move(LARGURA * 0.55, ALTURA * 0.6);
    await espera(2500); // entrada da página e gráficos terminam de animar
    const parado = await medir(false);
    const rolando = await medir(true);
    console.log(
      nome.padEnd(26) +
        um(parado.gpu).padStart(12) +
        um(rolando.gpu).padStart(13) +
        um(rolando.pico).padStart(7) +
        um(rolando.cpu).padStart(17) +
        um(rolando.fps).padStart(10) +
        um(rolando.pior).padStart(15) +
        String(Math.round(rolando.px)).padStart(11),
    );
    if (rolando.extra) console.log(rolando.extra);
  }
}
await browser.close();
