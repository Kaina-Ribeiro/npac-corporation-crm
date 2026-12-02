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

/** Pessoas inventadas da aba "Exemplo": completa, só o obrigatório e sem renda. */
const EXEMPLO = [
  [
    'Maria Exemplo',
    '(11) 90000-0001',
    '@maria.exemplo',
    'maria@exemplo.com.br',
    INCOME_BAND_LABELS.R8_15K,
    'Quer organizar as finanças da família',
  ],
  ['João Exemplo', '(21) 90000-0002', '', '', '', ''],
  [
    'Ana Exemplo',
    '31900000003',
    '@ana.exemplo',
    '',
    '',
    'Veio do evento, pediu para ligar à tarde',
  ],
];

function abaDeLeads(wb: ExcelJS.Workbook, nome: string): ExcelJS.Worksheet {
  const ws = wb.addWorksheet(nome, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [28, 18, 20, 28, 20, 48].map((width) => ({ width }));
  const cabecalho = ws.getRow(1);
  TITULOS.forEach((t, i) => {
    const cell = cabecalho.getCell(i + 1);
    cell.value = t;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F1F1F' } };
  });
  return ws;
}

/**
 * Planilha para baixar: a aba "Leads" vazia para preencher (telefone como texto, renda numa lista) e a aba "Exemplo"
 * preenchida (Igor, 02/12/2026). A importação só lê a 1ª aba, então o exemplo nunca entra no CRM.
 */
export async function modeloXlsx(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'NPAC Corporation';
  const ws = abaDeLeads(wb, 'Leads');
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
  const exemplo = abaDeLeads(wb, 'Exemplo');
  for (const linha of EXEMPLO) exemplo.addRow(linha);
  const nota = exemplo.getCell(EXEMPLO.length + 3, 1);
  nota.value = 'Esta aba é só um exemplo e não entra no CRM. Preencha a aba "Leads".';
  nota.font = { italic: true };
  const ajuda = wb.addWorksheet('Como preencher');
  ajuda.getColumn(1).width = 100;
  [
    'Uma pessoa por linha, na aba "Leads". Só o Nome e o Telefone (com DDD) são obrigatórios.',
    'Na aba "Exemplo" há três pessoas preenchidas para você ver como fica. Ela não entra no CRM.',
    'Instagram, E-mail e Descrição entram se você tiver. A descrição vai para o "Resumo" da ficha.',
    'Renda: escolha na lista ou deixe vazio (o lead entra como "Descobrindo renda" e o SDR completa na ficha).',
    'Quem já está no CRM (mesmo telefone, Instagram ou e-mail) é pulado e aparece no fim da importação.',
  ].forEach((t, i) => {
    ajuda.getCell(i + 1, 1).value = t;
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
