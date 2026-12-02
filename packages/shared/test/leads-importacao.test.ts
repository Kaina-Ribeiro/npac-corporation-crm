import { describe, expect, it } from 'vitest';
import { IMPORT_MAX_LINHAS, lerListaDeLeads, type ListaDeLeads } from '../src/leads-importacao.js';

// NPAC-94: importar leads em lote. "O mais importante nome e telefone apenas" (Igor, 01/12/2026); Instagram, e-mail e
// descrição entram se vierem. A lista chega como texto: CSV da planilha (vírgula ou ponto e vírgula) ou células
// copiadas da planilha (tab).
function ler(texto: string): ListaDeLeads {
  const r = lerListaDeLeads(texto);
  if (!r.ok) throw new Error(`esperava a lista, veio o erro: ${r.erro}`);
  return r;
}

describe('lerListaDeLeads', () => {
  it('lê nome e telefone com títulos, cada telefone no formato do CRM', () => {
    const r = ler('Nome,Telefone\nMaria Silva,(11) 98888-7777\nJoão Souza,11 3333-4444\n');
    expect(r.semTitulos).toBe(false);
    expect(r.linhas).toEqual([
      expect.objectContaining({
        linha: 2,
        nome: 'Maria Silva',
        telefone: '+5511988887777',
        erros: [],
      }),
      expect.objectContaining({
        linha: 3,
        nome: 'João Souza',
        telefone: '+551133334444',
        erros: [],
      }),
    ]);
  });

  it('sem títulos, a coluna A é o nome e a B o telefone', () => {
    const r = ler('Maria Silva;11988887777\nJoão Souza;+55 11 98888-6666');
    expect(r.semTitulos).toBe(true);
    expect(r.colunas).toEqual({ nome: 'Coluna A', telefone: 'Coluna B' });
    expect(r.linhas.map((l) => [l.linha, l.nome, l.telefone])).toEqual([
      [1, 'Maria Silva', '+5511988887777'],
      [2, 'João Souza', '+5511988886666'],
    ]);
  });

  it('lê células copiadas da planilha (tab) com Instagram, e-mail e descrição', () => {
    const r = ler(
      'Nome\tWhatsApp\tInstagram\tE-mail\tDescrição\n' +
        'Ana Souza\t11988887777\t@Ana.Souza\t ANA@Exemplo.com \tQuer sair das dívidas\n',
    );
    expect(r.linhas[0]).toEqual({
      linha: 2,
      nome: 'Ana Souza',
      telefone: '+5511988887777',
      instagram: 'ana.souza',
      email: 'ana@exemplo.com',
      descricao: 'Quer sair das dívidas',
      renda: 'DESCOBRINDO',
      erros: [],
    });
  });

  it('reconhece os títulos do jeito que a equipe escreve', () => {
    const r = ler(
      'Nome completo;Celular;Insta;Email;Observações\nAna Souza;11988887777;ana;a@b.com;oi',
    );
    expect(r.colunas).toEqual({
      nome: 'Nome completo',
      telefone: 'Celular',
      instagram: 'Insta',
      email: 'Email',
      descricao: 'Observações',
    });
  });

  it('coluna que o CRM não usa fica de fora e aparece na lista de ignoradas', () => {
    const r = ler('Nome,Telefone,Cidade,Bairro\nAna Souza,11988887777,Recife,Boa Viagem');
    expect(r.colunasIgnoradas).toEqual(['Cidade', 'Bairro']);
    expect(r.linhas).toHaveLength(1);
  });

  // 6B (Igor, 01/12): a lista pode trazer a renda; vazia = Descobrindo renda (o SDR completa na ficha).
  describe('renda', () => {
    const renda = (valor: string) => {
      const l = ler(`Nome;Telefone;Renda\nAna Souza;11988887777;${valor}`).linhas[0]!;
      return l.erros.length ? l.erros : l.renda;
    };

    it('sem a coluna ou vazia, o lead entra com Descobrindo renda', () => {
      expect(ler('Ana Souza;11988887777').linhas[0]!.renda).toBe('DESCOBRINDO');
      expect(renda('')).toBe('DESCOBRINDO');
      expect(renda('Descobrindo renda')).toBe('DESCOBRINDO');
    });

    it('reconhece a coluna com os títulos de sempre', () => {
      expect(ler('Nome;Telefone;Faixa de renda\nAna Souza;11988887777;').colunas.renda).toBe(
        'Faixa de renda',
      );
    });

    it.each([
      ['R$ 5–8 mil', 'R5_8K'],
      ['5 a 8 mil', 'R5_8K'],
      ['R$ 6.500', 'R5_8K'],
      ['8-15 mil', 'R8_15K'],
      ['10 mil', 'R8_15K'],
      ['R$ 12.000,00', 'R8_15K'],
      ['12k', 'R8_15K'],
      ['15 a 50 mil', 'R15_50K'],
      ['20000', 'R15_50K'],
      ['R$ 50 mil+', 'R50K_PLUS'],
      ['acima de 50 mil', 'R50K_PLUS'],
      ['100 mil', 'R50K_PLUS'],
    ])('"%s" vira a faixa %s', (valor, faixa) => {
      expect(renda(valor)).toBe(faixa);
    });

    it('abaixo de R$ 5 mil o CRM não cadastra (como o formulário do Google)', () => {
      expect(renda('3 mil')).toEqual(['Renda abaixo de R$ 5 mil (o CRM não cadastra)']);
      expect(renda('R$ 2.500')).toEqual(['Renda abaixo de R$ 5 mil (o CRM não cadastra)']);
    });

    it('texto que não é renda vira erro com a dica', () => {
      expect(renda('boa')).toEqual([
        'Renda não reconhecida (use 5 a 8 mil, 8 a 15 mil, 15 a 50 mil, 50 mil+ ou deixe vazio)',
      ]);
    });
  });

  it('pula linha vazia sem contar como erro', () => {
    const r = ler('Nome,Telefone\n\nAna Souza,11988887777\n , \n');
    expect(r.linhas.map((l) => l.linha)).toEqual([3]);
  });

  it('aceita nome com vírgula entre aspas, BOM e fim de linha do Windows', () => {
    const r = ler('﻿"Silva, Maria",11988887777\r\nJoão Souza,11988886666\r\n');
    expect(r.linhas.map((l) => l.nome)).toEqual(['Silva, Maria', 'João Souza']);
  });

  it('junta espaços repetidos do nome', () => {
    expect(ler('Ana    Souza ;11988887777').linhas[0]!.nome).toBe('Ana Souza');
  });

  describe('linha com problema', () => {
    const erros = (texto: string) => ler(texto).linhas.map((l) => l.erros);

    it('telefone que não é do Brasil', () => {
      expect(erros('Nome,Telefone\nAna Souza,123')).toEqual([['Telefone inválido']]);
    });

    it('sem telefone', () => {
      expect(erros('Nome,Telefone\nAna Souza,')).toEqual([['Falta o telefone']]);
    });

    it('sem telefone, mas com Instagram, entra (regra do cadastro)', () => {
      expect(erros('Nome,Telefone,Instagram\nAna Souza,,ana.souza')).toEqual([[]]);
    });

    it('sem telefone nem Instagram, quando a lista tem Instagram', () => {
      expect(erros('Nome,Telefone,Instagram\nAna Souza,,')).toEqual([
        ['Falta o telefone ou o Instagram'],
      ]);
    });

    it('sem nome', () => {
      expect(erros('Nome,Telefone\n,11988887777')).toEqual([['Falta o nome']]);
    });

    it('nome de uma letra', () => {
      expect(erros('Nome,Telefone\nA,11988887777')).toEqual([['Nome muito curto']]);
    });

    it('nome com mais de 120 letras', () => {
      expect(erros(`Nome,Telefone\n${'a'.repeat(121)},11988887777`)).toEqual([
        ['Nome muito longo (até 120 letras)'],
      ]);
    });

    it('Instagram e e-mail inválidos', () => {
      expect(
        erros('Nome,Telefone,Instagram,E-mail\nAna Souza,11988887777,ana souza!,ana@'),
      ).toEqual([['Instagram inválido', 'E-mail inválido']]);
    });

    it('descrição com mais de 5.000 letras', () => {
      expect(erros(`Nome,Telefone,Descrição\nAna Souza,11988887777,${'a'.repeat(5001)}`)).toEqual([
        ['Descrição muito longa (até 5.000 letras)'],
      ]);
    });

    it('o mesmo telefone duas vezes na lista: a segunda fica de fora', () => {
      const r = ler('Nome,Telefone\nAna Souza,11988887777\nAna S.,(11) 98888-7777');
      expect(r.linhas[1]).toEqual(
        expect.objectContaining({ erros: ['Repetido da linha 2'], repetidaDe: 2 }),
      );
      expect(r.linhas[0]!.erros).toEqual([]);
    });

    it('o mesmo Instagram ou e-mail duas vezes na lista também é repetido', () => {
      const r = ler(
        'Nome,Telefone,Instagram,E-mail\n' +
          'Ana Souza,11988887777,ana,\n' +
          'Bia Lima,11988886666,@Ana,\n' +
          'Caio Reis,11988885555,,c@x.com\n' +
          'Duda Melo,11988884444,,C@X.com\n',
      );
      expect(r.linhas.map((l) => l.erros)).toEqual([
        [],
        ['Repetido da linha 2'],
        [],
        ['Repetido da linha 4'],
      ]);
    });
  });

  describe('lista que não dá para ler', () => {
    const erro = (texto: string) => {
      const r = lerListaDeLeads(texto);
      return r.ok ? null : r.erro;
    };

    it('vazia', () => {
      expect(erro('')).toBe('A lista está vazia.');
      expect(erro('\n \n')).toBe('A lista está vazia.');
      expect(erro('Nome,Telefone\n')).toBe('A lista está vazia.');
    });

    it('com títulos e sem a coluna do nome', () => {
      expect(erro('Telefone,Instagram\n11988887777,ana')).toBe(
        'A lista precisa de uma coluna "Nome".',
      );
    });

    it('com títulos e sem telefone nem Instagram', () => {
      expect(erro('Nome,Cidade\nAna Souza,Recife')).toBe(
        'A lista precisa de uma coluna "Telefone".',
      );
    });

    it(`com mais de ${IMPORT_MAX_LINHAS} linhas`, () => {
      const linhas = Array.from(
        { length: IMPORT_MAX_LINHAS + 1 },
        (_, i) => `Pessoa ${i},11988887777`,
      );
      expect(erro(['Nome,Telefone', ...linhas].join('\n'))).toBe(
        'A lista tem 2.001 linhas; o limite é 2.000 por vez. Divida em partes.',
      );
    });
  });
});
