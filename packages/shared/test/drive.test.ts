import { describe, expect, it } from 'vitest';
import { idDoDrive, partesDaMensagem, previewDoDrive } from '../src/drive.js';
import * as reunioes from '../src/mentoria/reunioes.js';

// NPAC-102, Parte 2: o link de arquivo do Google Drive vira cartão no Chat e os outros links abrem em outra aba.
const ID = '1AbC_dEf-GhIjKlMnOp';
const DRIVE = `https://drive.google.com/file/d/${ID}/view?usp=sharing`;
const texto = (body: string) => partesDaMensagem(body).partes;

describe('link do Drive no texto', () => {
  it('as reuniões do Acompanhamento usam as mesmas funções', () => {
    expect(reunioes.idDoDrive).toBe(idDoDrive);
    expect(reunioes.previewDoDrive).toBe(previewDoDrive);
  });

  it('mensagem sem link fica como está', () => {
    expect(partesDaMensagem('reunião às 15h\ncom a Maria')).toEqual({
      partes: [{ texto: 'reunião às 15h\ncom a Maria' }],
      drive: null,
    });
    expect(partesDaMensagem('')).toEqual({ partes: [], drive: null });
  });

  it('sozinho, no começo, no meio e no fim: sai do texto e vira cartão', () => {
    const drive = { id: ID, url: DRIVE };
    for (const [body, resto] of [
      [DRIVE, ''],
      [`  ${DRIVE}  `, ''],
      [`${DRIVE} gravação de ontem`, 'gravação de ontem'],
      [`gravação ${DRIVE} de ontem`, 'gravação de ontem'],
      [`gravação de ontem: ${DRIVE}`, 'gravação de ontem:'],
      [`gravação de ontem (${DRIVE}).`, 'gravação de ontem'],
      [`vê isto, ${DRIVE}, por favor`, 'vê isto, por favor'],
      [`linha um\n${DRIVE}\nlinha dois`, 'linha um\nlinha dois'],
      [`linha um\n\n${DRIVE}`, 'linha um'],
      [`${DRIVE}\nlinha dois`, 'linha dois'],
    ] as const)
      expect(partesDaMensagem(body), body).toEqual({
        partes: resto ? [{ texto: resto }] : [],
        drive,
      });
  });

  it('um cartão por mensagem: o segundo arquivo fica como link', () => {
    const outro = 'https://drive.google.com/open?id=2BcD_eFg-HiJkLmNoPq';
    expect(partesDaMensagem(`${DRIVE} e ${outro}`)).toEqual({
      partes: [{ texto: 'e ' }, { link: outro }],
      drive: { id: ID, url: DRIVE },
    });
  });

  it('pasta do Drive e documento do Google ficam como link comum', () => {
    for (const url of [
      `https://drive.google.com/drive/folders/${ID}`,
      `https://docs.google.com/document/d/${ID}/edit`,
    ])
      expect(partesDaMensagem(url)).toEqual({ partes: [{ link: url }], drive: null });
  });

  it('endereço que imita o Drive nunca vira cartão', () => {
    for (const url of [
      `https://drive.google.com.outro.com/file/d/${ID}/view`,
      `https://outro.com/drive.google.com/file/d/${ID}/view`,
      `https://drive.google.com@outro.com/file/d/${ID}/view`,
    ])
      expect(partesDaMensagem(url).drive, url).toBeNull();
    expect(partesDaMensagem(`http://drive.google.com/file/d/${ID}/view`)).toEqual({
      partes: [{ texto: `http://drive.google.com/file/d/${ID}/view` }],
      drive: null,
    });
  });
});

describe('outros links', () => {
  it('só https vira link; o resto é texto', () => {
    expect(texto('veja https://npac.com.br/agenda?x=1#a e me diga')).toEqual([
      { texto: 'veja ' },
      { link: 'https://npac.com.br/agenda?x=1#a' },
      { texto: ' e me diga' },
    ]);
    for (const t of [
      'javascript:alert(1)',
      'http://npac.com.br',
      'www.npac.com.br',
      'ftp://x.com/y',
      'https://',
      'https:// npac.com.br',
      'data:text/html,oi',
    ])
      expect(texto(t), t).toEqual([{ texto: t }]);
  });

  it('a pontuação do fim fica fora do link; o parêntese que é dele fica', () => {
    expect(texto('foi em https://npac.com.br/a.')).toEqual([
      { texto: 'foi em ' },
      { link: 'https://npac.com.br/a' },
      { texto: '.' },
    ]);
    expect(texto('(https://npac.com.br/a)')).toEqual([
      { texto: '(' },
      { link: 'https://npac.com.br/a' },
      { texto: ')' },
    ]);
    expect(texto('https://pt.wikipedia.org/wiki/Meta_(m%C3%AAs)')).toEqual([
      { link: 'https://pt.wikipedia.org/wiki/Meta_(m%C3%AAs)' },
    ]);
    expect(texto('“https://npac.com.br”, ok?')).toEqual([
      { texto: '“' },
      { link: 'https://npac.com.br' },
      { texto: '”, ok?' },
    ]);
  });

  it('texto comprido sem link não trava', () => {
    const longo = `https://${'a'.repeat(1900)}`;
    const t0 = Date.now();
    texto(longo);
    texto('https://a.b/'.repeat(160));
    texto(')'.repeat(2000));
    texto(`https://a.b/${')'.repeat(1900)}`);
    expect(Date.now() - t0).toBeLessThan(200);
  });
});
