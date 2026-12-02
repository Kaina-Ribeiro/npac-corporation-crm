import { BadRequestException } from '@nestjs/common';
import { INCOME_BAND_LABELS, INCOME_BANDS } from '@npac/shared';
import ExcelJS from 'exceljs';

/**
 * Planilha do Excel na importação de leads (NPAC-94, Igor 01/12/2026: "pode ser CSV ou modelo Excel"). A tela não
 * carrega leitor de Excel (peso): a API converte a 1ª aba em texto com tab, que a leitura de sempre (`lerListaDeLeads`)
 * entende; cada linha do texto é a linha da planilha, então os erros apontam a linha certa.
 */

const NAO_LEU = 'Não foi possível ler a planilha. Salve em Excel (.xlsx) ou CSV e tente de novo.';
const celula = (t: string) => `"${t.replace(/[\r\n\t]+/g, ' ').replace(/"/g, '""')}"`;

export async function planilhaParaTexto(arquivo: Buffer): Promise<string> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(arquivo as unknown as ArrayBuffer);
  } catch {
    throw new BadRequestException(NAO_LEU);
  }
  const ws = wb.worksheets[0];
  if (!ws) throw new BadRequestException(NAO_LEU);
  const linhas: string[] = [];
  ws.eachRow({ includeEmpty: true }, (row, numero) => {
    while (linhas.length < numero - 1) linhas.push('');
    const cels: string[] = [];
    for (let c = 1; c <= row.cellCount; c += 1) cels.push(celula(row.getCell(c).text ?? ''));
    linhas.push(cels.join('\t'));
  });
  return linhas.join('\n');
}

/** Linhas do modelo com o formato do telefone e a lista de rendas (o resto da planilha também aceita). */
const LINHAS_DO_MODELO = 2000;
const TITULOS = ['Nome', 'Telefone', 'Instagram', 'E-mail', 'Renda', 'Descrição'];

/** Modelo para baixar: as colunas que a importação lê, telefone como texto e a renda numa lista. */
export async function modeloXlsx(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'NPAC Corporation';
  const ws = wb.addWorksheet('Leads', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [28, 18, 20, 28, 20, 48].map((width) => ({ width }));
  const cabecalho = ws.getRow(1);
  TITULOS.forEach((t, i) => {
    const cell = cabecalho.getCell(i + 1);
    cell.value = t;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F1F1F' } };
  });
  // Sem a lista travada: "10 mil" ou "R$ 12.000" também valem (a importação entende).
  const rendas = `"${INCOME_BANDS.map((b) => INCOME_BAND_LABELS[b]).join(',')}"`;
  for (let r = 2; r <= LINHAS_DO_MODELO + 1; r += 1) {
    ws.getCell(r, 2).numFmt = '@';
    ws.getCell(r, 5).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [rendas],
      showErrorMessage: false,
    };
  }
  const ajuda = wb.addWorksheet('Como preencher');
  ajuda.getColumn(1).width = 100;
  [
    'Uma pessoa por linha, na aba "Leads". Só o Nome e o Telefone (com DDD) são obrigatórios.',
    'Instagram, E-mail e Descrição entram se você tiver. A descrição vai para o "Resumo" da ficha.',
    'Renda: escolha na lista ou deixe vazio (o lead entra como "Descobrindo renda" e o SDR completa na ficha).',
    'Quem já está no CRM (mesmo telefone, Instagram ou e-mail) é pulado e aparece no fim da importação.',
  ].forEach((t, i) => {
    ajuda.getCell(i + 1, 1).value = t;
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
