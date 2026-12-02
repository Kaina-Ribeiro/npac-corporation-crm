'use client';

import { LEAD_SOURCE_LABELS, LEAD_SOURCE_OPTIONS, type LeadSourceOption } from '@npac/shared/enums';
import type {
  LinhaDaPrevia,
  PreviaImportacao,
  ResultadoImportacao,
} from '@npac/shared/leads-importacao';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { clientApi } from '@/lib/client-api';
import { button, control, Field, FormError, quietButton } from './crm-ui';

/**
 * Importar leads (NPAC-94, Igor 01/12/2026: "1C, 2A, 3A, 4A, 5A, 6B") em 3 passos: Arquivo → Revisar → Pronto. A
 * tela não lê Excel (peso): o .xlsx vai em base64 para a API, que devolve o texto; o CSV vai como texto. Contato
 * nunca vai para URL nem para o navegador guardar.
 */

type Passo = 1 | 2 | 3;
const PASSOS = ['Arquivo', 'Revisar', 'Pronto'] as const;
const SITUACAO: Record<LinhaDaPrevia['situacao'], { rotulo: string; cor: string }> = {
  NOVO: {
    rotulo: 'Novo',
    cor: 'bg-[color-mix(in_srgb,var(--gold-deep)_16%,transparent)] text-ink',
  },
  JA_NO_CRM: { rotulo: 'Já está no CRM', cor: 'bg-black/5 text-ink2 dark:bg-white/10' },
  ERRO: { rotulo: 'Com erro', cor: 'bg-red-500/10 text-danger' },
};
const MOSTRAR = 200;

async function textoDoArquivo(arquivo: File): Promise<string> {
  if (!/\.xlsx$/i.test(arquivo.name)) return arquivo.text();
  const bytes = new Uint8Array(await arquivo.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const { texto } = await clientApi<{ texto: string }>('/api/leads/import/planilha', 'POST', {
    arquivo: btoa(bin),
  });
  return texto;
}

export function ImportarLeads({
  sdrs,
  lider,
}: {
  /** Só para a liderança: quem prospecta e está ativo (1C). O SDR importa para si. */
  sdrs: { id: string; name: string }[];
  lider: boolean;
}) {
  const [passo, setPasso] = useState<Passo>(1);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const [nome, setNome] = useState('');
  const [texto, setTexto] = useState('');
  const [previa, setPrevia] = useState<PreviaImportacao | null>(null);
  const [sdrId, setSdrId] = useState('');
  const [origem, setOrigem] = useState<LeadSourceOption | ''>('');
  const [outra, setOutra] = useState('');
  const [feito, setFeito] = useState<ResultadoImportacao | null>(null);
  const entrada = useRef<HTMLInputElement>(null);

  async function escolher(arquivo: File | undefined) {
    if (!arquivo) return;
    setErro('');
    setOcupado(true);
    try {
      const t = await textoDoArquivo(arquivo);
      const p = await clientApi<PreviaImportacao>('/api/leads/import/preview', 'POST', {
        texto: t,
      });
      setNome(arquivo.name);
      setTexto(t);
      setPrevia(p);
      setPasso(2);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setOcupado(false);
      if (entrada.current) entrada.current.value = '';
    }
  }

  async function importar() {
    setErro('');
    setOcupado(true);
    try {
      setFeito(
        await clientApi<ResultadoImportacao>('/api/leads/import', 'POST', {
          texto,
          source: origem,
          ...(origem === 'OUTRO' ? { sourceOther: outra } : {}),
          ...(lider ? { sdrId } : {}),
        }),
      );
      setPasso(3);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  function recomecar() {
    setPasso(1);
    setPrevia(null);
    setFeito(null);
    setTexto('');
    setNome('');
    setErro('');
  }

  const falta =
    !origem || (origem === 'OUTRO' && !outra.trim()) || (lider && !sdrId) || !previa?.novos;
  const colunas = previa ? Object.values(previa.colunas).filter(Boolean).join(', ') : '';

  return (
    <section className="glass-card flex w-full flex-col gap-6 p-5 md:p-7">
      <ol className="flex flex-wrap gap-2" aria-label="Passos da importação">
        {PASSOS.map((rotulo, i) => {
          const n = (i + 1) as Passo;
          const pronto = n < passo || (n === 3 && !!feito);
          return (
            <li
              key={rotulo}
              aria-current={n === passo && !feito ? 'step' : undefined}
              className={`flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-semibold ${
                n === passo
                  ? 'bg-ink text-[var(--bg)]'
                  : pronto
                    ? 'bg-[color-mix(in_srgb,var(--gold-deep)_18%,transparent)] text-ink'
                    : 'bg-black/5 text-ink2 dark:bg-white/10'
              }`}
            >
              <span aria-hidden>{pronto && n !== passo ? '✓' : n}</span> {rotulo}
            </li>
          );
        })}
      </ol>

      <FormError message={erro} />

      {passo === 1 && (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2 text-[15px] text-ink2">
            <p>
              Uma pessoa por linha. Só <b className="text-ink">Nome</b> e{' '}
              <b className="text-ink">Telefone</b> (com DDD) são obrigatórios; Instagram, E-mail,
              Renda e Descrição entram se vierem.
            </p>
            <p>
              Sem a renda, o lead entra como “Descobrindo renda”, em Criando Relacionamento, e
              aparece no Hoje do SDR para ele completar a ficha.
            </p>
            <p>
              Na planilha de exemplo, a aba <b className="text-ink">Exemplo</b> mostra como fica
              preenchida; preencha a aba <b className="text-ink">Leads</b> e envie aqui.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className={`${button} toque cursor-pointer ${ocupado ? 'opacity-60' : ''}`}>
              {ocupado ? 'Lendo a planilha…' : 'Escolher planilha'}
              <input
                ref={entrada}
                type="file"
                accept=".csv,.xlsx,text/csv"
                className="sr-only"
                disabled={ocupado}
                onChange={(e) => void escolher(e.target.files?.[0])}
              />
            </label>
            <a className={quietButton} href="/api/leads/import/modelo" download>
              Baixar planilha de exemplo
            </a>
            <span className="text-sm text-ink2">Excel (.xlsx) ou CSV, até 2.000 linhas.</span>
          </div>
        </div>
      )}

      {passo === 2 && previa && (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-1">
            <p className="text-sm text-ink2">{nome}</p>
            <div className="flex flex-wrap gap-2 text-sm font-semibold">
              <span className={`rounded-full px-3 py-1 ${SITUACAO.NOVO.cor}`}>
                {previa.novos} {previa.novos === 1 ? 'novo' : 'novos'}
              </span>
              <span className={`rounded-full px-3 py-1 ${SITUACAO.JA_NO_CRM.cor}`}>
                {previa.jaNoCrm} já {previa.jaNoCrm === 1 ? 'está' : 'estão'} no CRM
              </span>
              <span className={`rounded-full px-3 py-1 ${SITUACAO.ERRO.cor}`}>
                {previa.comErro} com erro
              </span>
            </div>
            <p className="mt-1 text-sm text-ink2">
              {previa.semTitulos
                ? 'Sem títulos na planilha: li a coluna A como Nome e a B como Telefone.'
                : `Colunas lidas: ${colunas}.`}
              {previa.colunasIgnoradas.length > 0 &&
                ` Ficaram de fora: ${previa.colunasIgnoradas.join(', ')}.`}
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {lider && (
              <Field label="SDR responsável">
                <select
                  className={control}
                  value={sdrId}
                  onChange={(e) => setSdrId(e.target.value)}
                >
                  <option value="">Escolha</option>
                  {sdrs.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="Origem (vale para a lista toda)">
              <select
                className={control}
                value={origem}
                onChange={(e) => setOrigem(e.target.value as LeadSourceOption)}
              >
                <option value="">Escolha a origem</option>
                {LEAD_SOURCE_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {LEAD_SOURCE_LABELS[s]}
                  </option>
                ))}
              </select>
            </Field>
            {origem === 'OUTRO' && (
              <Field label="Qual origem?">
                <input
                  className={control}
                  maxLength={80}
                  value={outra}
                  onChange={(e) => setOutra(e.target.value)}
                />
              </Field>
            )}
          </div>

          {/* Uma lista só: no celular cada linha vira um cartão de duas linhas; a partir de 1024 px, colunas. */}
          <div className="rounded-2xl border border-black/5 dark:border-white/10">
            <div
              aria-hidden
              className="hidden grid-cols-[56px_minmax(0,1fr)_140px_minmax(0,1fr)] gap-3 px-3 py-2 text-sm font-semibold text-ink2 lg:grid"
            >
              <span>Linha</span>
              <span>Nome</span>
              <span>Situação</span>
              <span>O que falta</span>
            </div>
            <ul>
              {previa.linhas.slice(0, MOSTRAR).map((l) => (
                <li
                  key={l.linha}
                  className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 border-t border-black/5 px-3 py-2.5 text-sm first:border-t-0 lg:grid-cols-[56px_minmax(0,1fr)_140px_minmax(0,1fr)] lg:gap-3 lg:first:border-t dark:border-white/10"
                >
                  <span className="text-ink2 tabular-nums">
                    <span className="sr-only">Linha </span>
                    {l.linha}
                  </span>
                  <span className="font-semibold break-words">{l.nome || '—'}</span>
                  <span className="col-start-2 lg:col-start-auto">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${SITUACAO[l.situacao].cor}`}
                    >
                      {SITUACAO[l.situacao].rotulo}
                    </span>
                  </span>
                  {l.erros.length > 0 && (
                    <span className="col-start-2 text-ink2 lg:col-start-auto">
                      {l.erros.join(' · ')}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {previa.linhas.length > MOSTRAR && (
              <p className="border-t border-black/5 px-3 py-2 text-sm text-ink2 dark:border-white/10">
                E mais {previa.linhas.length - MOSTRAR} linhas.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className={button}
              disabled={ocupado || falta}
              onClick={() => void importar()}
            >
              {ocupado
                ? 'Importando…'
                : `Importar ${previa.novos} ${previa.novos === 1 ? 'lead' : 'leads'}`}
            </button>
            <button type="button" className={quietButton} disabled={ocupado} onClick={recomecar}>
              Escolher outra planilha
            </button>
            <span className="text-sm text-ink2">Quem já está no CRM ou tem erro fica de fora.</span>
          </div>
        </div>
      )}

      {passo === 3 && feito && (
        <div className="flex flex-col gap-4" role="status">
          <p className="text-2xl font-bold tracking-tight">
            {feito.criados} {feito.criados === 1 ? 'lead importado' : 'leads importados'}
          </p>
          <p className="text-[15px] text-ink2">
            {feito.jaNoCrm > 0 &&
              `${feito.jaNoCrm} já ${feito.jaNoCrm === 1 ? 'estava' : 'estavam'} no CRM. `}
            {feito.comErro > 0 &&
              `${feito.comErro} com erro ${feito.comErro === 1 ? 'ficou' : 'ficaram'} de fora. `}
            {feito.criados > 0 &&
              `${feito.criados === 1 ? 'Ele está' : 'Eles estão'} em Criando Relacionamento e no Hoje do SDR.`}
          </p>
          <div className="flex flex-wrap gap-3">
            <Link href="/leads" className={button}>
              Ver em Leads
            </Link>
            <button type="button" className={quietButton} onClick={recomecar}>
              Importar outra planilha
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
