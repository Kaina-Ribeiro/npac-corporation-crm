/**
 * Lê CSV (RFC 4180): aspas com `""` dentro, quebra de linha dentro de aspas, `\r\n` ou `\n`, BOM no começo. O separador
 * é a vírgula (CSV do Google Planilhas), o ponto e vírgula (Excel em português) ou o tab (células copiadas da planilha).
 * Usado pela importação do cronograma (NPAC-60) e pela de leads (NPAC-94).
 */
export function lerCsv(texto: string, separador: string = ','): string[][] {
  const s = texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto;
  const linhas: string[][] = [];
  let linha: string[] = [];
  let cel = '';
  let aspas = false;
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i]!;
    if (aspas) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cel += '"';
          i += 1;
        } else aspas = false;
      } else cel += c;
    } else if (c === '"') aspas = true;
    else if (c === separador) {
      linha.push(cel);
      cel = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i += 1;
      linha.push(cel);
      linhas.push(linha);
      linha = [];
      cel = '';
    } else cel += c;
  }
  if (cel !== '' || linha.length) {
    linha.push(cel);
    linhas.push(linha);
  }
  return linhas;
}

/**
 * Separador pela primeira linha com texto: tab, se houver; senão o que mais aparece fora de aspas entre ponto e vírgula
 * e vírgula. No empate vence o ponto e vírgula, que quase nunca aparece dentro de um nome (a vírgula aparece).
 */
export function separadorDoCsv(texto: string): ',' | ';' | '\t' {
  const primeira = texto.split(/\r?\n/).find((l) => l.trim() !== '') ?? '';
  if (primeira.includes('\t')) return '\t';
  let virgulas = 0;
  let pontoEVirgulas = 0;
  let aspas = false;
  for (const c of primeira) {
    if (c === '"') aspas = !aspas;
    else if (!aspas && c === ',') virgulas += 1;
    else if (!aspas && c === ';') pontoEVirgulas += 1;
  }
  return pontoEVirgulas > 0 && pontoEVirgulas >= virgulas ? ';' : ',';
}
