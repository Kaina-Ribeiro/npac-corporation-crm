import { expect, test } from '@playwright/test';
import {
  escolher,
  faixaDaMini,
  LIMITE_ARQUIVO,
  proporcao,
  RECUSA,
  reduzir,
  resumoDoPdf,
  tipoDoArquivo,
} from '../lib/chat-anexo';
import { comEnvios, sobram, type Envio, type Mensagem } from '../lib/chat-mensagem';

// Anexos do Chat (NPAC-102, Parte 2), sem navegador: o que entra, as medidas e os envios na conversa.
const arquivo = (name: string, type: string, size = 1000) => ({ name, type, size });

test.describe('o que dá para anexar', () => {
  test('foto (JPEG, PNG, WebP) e PDF; pelo nome só quando o aparelho não diz o tipo', () => {
    expect(tipoDoArquivo(arquivo('a.jpg', 'image/jpeg'))).toBe('FOTO');
    expect(tipoDoArquivo(arquivo('a', 'image/png'))).toBe('FOTO');
    expect(tipoDoArquivo(arquivo('a.webp', 'image/webp'))).toBe('FOTO');
    expect(tipoDoArquivo(arquivo('a.pdf', 'application/pdf'))).toBe('PDF');
    expect(tipoDoArquivo(arquivo('Proposta.PDF', ''))).toBe('PDF');
    expect(tipoDoArquivo(arquivo('foto.JPEG', ''))).toBe('FOTO');
    expect(tipoDoArquivo(arquivo('virus.exe', ''))).toBeNull();
    expect(tipoDoArquivo(arquivo('falso.pdf', 'text/html'))).toBeNull();
    expect(tipoDoArquivo(arquivo('a.heic', 'image/heic'))).toBeNull();
    expect(tipoDoArquivo(arquivo('a.svg', 'image/svg+xml'))).toBeNull();
    expect(tipoDoArquivo(arquivo('a.mp4', 'video/mp4'))).toBe('VIDEO');
    expect(tipoDoArquivo(arquivo('a.MOV', ''))).toBe('VIDEO');
  });

  test('o que não serve é recusado com a frase, e o resto entra', () => {
    const [foto, pdf] = [arquivo('a.jpg', 'image/jpeg'), arquivo('b.pdf', 'application/pdf')];
    expect(escolher([foto, pdf], 0)).toEqual({
      entram: [
        { arquivo: foto, tipo: 'FOTO' },
        { arquivo: pdf, tipo: 'PDF' },
      ],
      recusa: null,
    });
    expect(escolher([arquivo('a.mp4', 'video/mp4'), foto], 0)).toEqual({
      entram: [{ arquivo: foto, tipo: 'FOTO' }],
      recusa: RECUSA.video,
    });
    expect(escolher([arquivo('a.docx', 'application/msword')], 0).recusa).toBe(RECUSA.outro);
    const noLimite = arquivo('a.pdf', 'application/pdf', LIMITE_ARQUIVO);
    expect(escolher([noLimite], 0).recusa).toBeNull();
    const passou = arquivo('a.pdf', 'application/pdf', LIMITE_ARQUIVO + 1);
    expect(escolher([passou], 0)).toEqual({ entram: [], recusa: RECUSA.grande });
  });

  test('até 5 por vez, contando os que já estão na cápsula', () => {
    const seis = Array.from({ length: 6 }, (_, i) => arquivo(`${i}.jpg`, 'image/jpeg'));
    expect(escolher(seis, 0).entram).toHaveLength(5);
    expect(escolher(seis, 0).recusa).toBe(RECUSA.muitos);
    expect(escolher(seis.slice(0, 2), 4).entram).toHaveLength(1);
    expect(escolher(seis.slice(0, 1), 4).recusa).toBeNull();
  });
});

test.describe('medidas', () => {
  test('foto sai com até 2560 px; a pequena fica como é', () => {
    expect(reduzir(4032, 3024)).toEqual({ largura: 2560, altura: 1920 });
    expect(reduzir(3024, 4032)).toEqual({ largura: 1920, altura: 2560 });
    expect(reduzir(1170, 2532)).toEqual({ largura: 1170, altura: 2532 });
    expect(reduzir(1, 1)).toEqual({ largura: 1, altura: 1 });
  });

  test('print comprido continua legível (não encolhe até virar uma tira)', () => {
    const r = reduzir(1080, 10_000);
    expect(r.largura).toBeGreaterThan(600);
    expect(r.altura).toBeLessThanOrEqual(16_000);
    expect(r.largura * r.altura).toBeLessThanOrEqual(5_000_000);
    expect(reduzir(100, 60_000).altura).toBeLessThanOrEqual(16_000);
  });

  test('na conversa a foto não vira tira nem torre: a proporção tem limite', () => {
    expect(proporcao(1600, 1200)).toBeCloseTo(4 / 3);
    expect(proporcao(1170, 2532)).toBeCloseTo(1170 / 2532);
    expect(proporcao(1080, 10_000)).toBeCloseTo(0.46);
    expect(proporcao(5000, 100)).toBeCloseTo(2.4);
  });

  test('a miniatura tem até 800 px e mostra o começo do que é comprido demais', () => {
    expect(faixaDaMini(2560, 1920)).toEqual({
      x: 0,
      y: 0,
      w: 2560,
      h: 1920,
      largura: 800,
      altura: 600,
    });
    const torre = faixaDaMini(1000, 10_000);
    expect(torre).toMatchObject({ x: 0, y: 0, w: 1000 });
    expect(torre.h).toBeLessThan(2300);
    expect(torre.altura).toBe(800);
    const tira = faixaDaMini(5000, 100);
    expect(tira).toMatchObject({ y: 0, h: 100, w: 240 });
    expect(tira.x).toBe(2380);
    // A pequena não cresce.
    expect(faixaDaMini(300, 200)).toMatchObject({ largura: 300, altura: 200 });
  });

  test('cartão do PDF diz o tamanho como o protótipo', () => {
    expect(resumoDoPdf(1_887_437)).toBe('PDF, 1,8 MB');
    expect(resumoDoPdf(20 * 1024 * 1024)).toBe('PDF, 20 MB');
    expect(resumoDoPdf(240 * 1024)).toBe('PDF, 240 KB');
    expect(resumoDoPdf(120)).toBe('PDF, 1 KB');
  });
});

test.describe('envios na conversa', () => {
  const msg = (id: number): Mensagem => ({
    id,
    authorId: 'ana',
    authorName: 'Ana',
    body: `msg ${id}`,
    createdAt: '2026-12-02T12:00:00.000Z',
    lead: null,
  });
  const envio = (id: number, extra: Partial<Envio> = {}): Envio => ({
    id,
    canal: 'g',
    requestKey: `k${id}`,
    body: 'oi',
    lead: null,
    createdAt: '2026-12-02T12:01:00.000Z',
    ...extra,
  });
  const ids = (l: { id: number }[]) => l.map((x) => x.id);

  test('aparecem no fim da própria conversa, sem sumir e voltar quando a de verdade chega', () => {
    const tela = [msg(1), msg(2)];
    const envios = [
      envio(-1, { gravada: 2 }),
      envio(-2, { gravada: 9 }),
      envio(-3),
      envio(-4, { falhou: true }),
      envio(-5, { canal: 'outra' }),
    ];
    const lista = comEnvios(tela, envios, 'g', 'eu');
    expect(ids(lista)).toEqual([1, 2, -2, -3, -4]);
    expect(lista[3]).toMatchObject({ authorId: 'eu', body: 'oi', indo: true });
    expect(lista[4]).toMatchObject({ falhou: true });
    expect(lista[4]!.indo).toBeFalsy();
    // Já gravada: é uma mensagem enviada, sem "Enviando".
    expect(lista[2]!.indo).toBeFalsy();
    // Nada a mostrar: a mesma lista (as bolhas não redesenham).
    expect(comEnvios(tela, [envio(-5, { canal: 'outra' })], 'g', 'eu')).toBe(tela);
  });

  test('a foto do envio leva a prévia e as medidas; a porcentagem só existe com arquivo', () => {
    const arquivo = {
      tipo: 'FOTO' as const,
      nome: 'print.png',
      bytes: 1000,
      largura: 800,
      altura: 600,
      previa: 'data:image/webp;base64,AA',
      dados: new Blob(['x']),
      mini: null,
    };
    const [m] = comEnvios([], [envio(-1, { body: '', arquivo, pct: 0.64 })], 'g', 'eu');
    expect(m).toMatchObject({
      pct: 0.64,
      previa: 'data:image/webp;base64,AA',
      anexo: { tipo: 'FOTO', nome: 'print.png', bytes: 1000, largura: 800, altura: 600 },
    });
    expect(comEnvios([], [envio(-1)], 'g', 'eu')[0]!.pct).toBeUndefined();
  });

  test('o envio sai da memória quando a página já passou dele, mesmo apagado no caminho', () => {
    const envios = [
      envio(-1, { gravada: 2 }),
      envio(-2, { gravada: 5 }),
      envio(-3),
      envio(-4, { canal: 'x', gravada: 2 }),
    ];
    expect(ids(sobram(envios, { messages: [msg(1), msg(2)] }, 'g'))).toEqual([-2, -3, -4]);
    expect(ids(sobram(envios, { messages: [msg(1), msg(6)] }, 'g'))).toEqual([-3, -4]);
    expect(ids(sobram(envios, { messages: [msg(1)], removed: [2, 5] }, 'g'))).toEqual([-3, -4]);
    // Nada saiu: a mesma lista.
    expect(sobram(envios, { messages: [] }, 'g')).toBe(envios);
  });
});
