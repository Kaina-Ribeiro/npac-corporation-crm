import { describe, expect, it } from 'vitest';
import { voltaSegura } from '../src/volta.js';

describe('voltaSegura (NPAC-92: o login volta à tela que a pessoa abriu)', () => {
  it('aceita caminho do próprio CRM, com a consulta', () => {
    expect(voltaSegura('/avisos')).toBe('/avisos');
    expect(voltaSegura('/leads/0b9d6c1e-7d3a-4f53-9a51-0c2b2b8b7a10')).toBe(
      '/leads/0b9d6c1e-7d3a-4f53-9a51-0c2b2b8b7a10',
    );
    expect(voltaSegura('/acompanhamento/ficha/abc?aba=jornada')).toBe(
      '/acompanhamento/ficha/abc?aba=jornada',
    );
  });

  it('tira o fragmento (#)', () => {
    expect(voltaSegura('/leads/abc#vendas')).toBe('/leads/abc');
  });

  it('recusa vazio, outro site e truques de endereço', () => {
    for (const valor of [
      undefined,
      null,
      '',
      'avisos',
      'https://exemplo.com/avisos',
      '//exemplo.com/avisos',
      '/\\exemplo.com',
      '\\\\exemplo.com',
      '/\t/exemplo.com',
      '/\n/exemplo.com',
      'javascript:alert(1)',
      `/${'a'.repeat(600)}`,
    ])
      expect(voltaSegura(valor), String(valor)).toBeNull();
  });

  it('recusa a própria tela de entrada, a API e a raiz (que já escolhe a tela do cargo)', () => {
    for (const valor of [
      '/',
      '/login',
      '/login/acompanhamento',
      '/login?volta=/avisos',
      '/avisos/../login',
      '/avisos/%2e%2e/login',
      '/./login',
      '/api/me',
      '/api',
    ])
      expect(voltaSegura(valor), valor).toBeNull();
  });
});
