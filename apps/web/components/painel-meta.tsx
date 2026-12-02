'use client';

import { pct, ritmoDoMes, umaCasa, type MetaDoMes } from '@npac/shared/painel';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';
import { showToast } from '@/components/toast';
import { clientApi } from '@/lib/client-api';

const ARCO = 'M10 60a50 50 0 0 1 100 0';
const VOLTA = Math.PI * 50;

/**
 * Meta e ritmo do mês (NPAC-97, Parte 4): os rótulos e as fórmulas do bloco 7 da planilha
 * (`ritmoDoMes`). O Head e a Diretoria digitam a meta aqui; salva ao sair do campo e as contas mudam na
 * hora. `texto` é o que está sendo digitado (nulo = mostra a meta gravada) e `base`, a versão que a
 * pessoa via quando começou: se outra mudou no meio, a API responde 409 e vale o número dela.
 */
export function PainelMeta({
  mes,
  hoje,
  ganhos,
  gravada,
}: {
  mes: string;
  hoje: string;
  ganhos: number;
  gravada: MetaDoMes;
}) {
  const router = useRouter();
  const [meta, setMeta] = useState(gravada);
  const [vista, setVista] = useState(gravada);
  const [texto, setTexto] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const base = useRef(gravada.version);
  const erroId = useId();
  // O servidor trouxe uma meta mais nova (a página se atualizou): ela passa a valer.
  if (gravada !== vista) {
    setVista(gravada);
    if (gravada.version > meta.version) setMeta(gravada);
  }

  async function salvar() {
    if (texto === null) return;
    const digitado = texto.trim();
    const n = Number(digitado);
    if (digitado === String(meta.ganhos ?? '')) {
      setErro(null);
      return setTexto(null);
    }
    if (!/^\d+$/.test(digitado) || n < 1 || n > 9999)
      return setErro('Digite um número inteiro de 1 a 9999.');
    setErro(null);
    try {
      const nova = await clientApi<MetaDoMes>('/api/reports/painel/meta', 'PUT', {
        month: mes,
        ganhos: n,
        version: base.current,
      });
      base.current = nova.version;
      setMeta(nova);
      // Se a pessoa já voltou a digitar, fica o que ela está digitando.
      setTexto((t) => (t === texto ? null : t));
      showToast();
    } catch (e) {
      const { message } = e as Error;
      // 409 (texto do `clientApi`): fica a meta da outra pessoa, que vem com a página atualizada.
      if (!message.startsWith('Outra pessoa')) return setErro(message);
      setErro('Outra pessoa mudou este campo; o valor dela foi mantido.');
      setTexto(null);
      router.refresh();
    }
  }

  const r = ritmoDoMes({ meta: meta.ganhos, ganhos, mes, hoje });
  const dados: [string, number | string][] = [
    ['Ganhos até agora', r.ganhos],
    ['Faltam', r.faltam],
    ['Dias restantes', r.diasRestantes || '-'],
    ['Ritmo necessário (ganhos/dia)', umaCasa(r.ritmoNecessario)],
    ['Ritmo atual (ganhos/dia)', umaCasa(r.ritmoAtual)],
    ['Projeção do mês (ganhos)', r.projecao],
  ];
  return (
    <section className="glass-card pc-cartao pc-meta" aria-labelledby="pc-meta">
      <h2 id="pc-meta">Meta e ritmo do mês</h2>
      <div className="pc-meta-topo">
        <div className="pc-arco">
          <svg viewBox="0 0 120 66" aria-hidden="true">
            <path className="fundo" d={ARCO} />
            {r.pctMeta ? (
              <path
                className="cheio"
                d={ARCO}
                strokeDasharray={`${(VOLTA * Math.min(r.pctMeta, 10000)) / 10000} ${VOLTA * 2}`}
              />
            ) : null}
          </svg>
          <div>
            <b>{pct(r.pctMeta)}</b>
            <span>% da meta</span>
          </div>
        </div>
        <label className="pc-meta-campo">
          Meta de ganhos do mês
          <input
            className="field"
            name="meta"
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            value={texto ?? String(meta.ganhos ?? '')}
            aria-invalid={erro ? true : undefined}
            aria-describedby={erro ? erroId : undefined}
            onChange={(e) => {
              if (texto === null) base.current = meta.version;
              setTexto(e.currentTarget.value);
            }}
            onBlur={() => void salvar()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
        </label>
      </div>
      {erro && (
        <p id={erroId} className="pc-meta-erro" role="alert">
          {erro}
        </p>
      )}
      <dl className="pc-meta-dados">
        {dados.map(([rotulo, valor]) => (
          <div key={rotulo} data-r={rotulo}>
            <dt>{rotulo}</dt>
            <dd>{valor}</dd>
          </div>
        ))}
      </dl>
      <p className={`pc-sit${r.situacao === 'Atrasado' ? ' atrasado' : ''}`}>
        Situação <b>{r.situacao}</b>
      </p>
    </section>
  );
}
