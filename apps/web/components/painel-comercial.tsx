import { LEAD_SOURCE_LABELS, TIER_LABELS } from '@npac/shared/enums';
import {
  brl,
  conversao,
  conversaoFechada,
  custoPorVenda,
  feitasPorMarcadas,
  ganhosPorMarcadas,
  noShow,
  participacao,
  somarSdrs,
  taxa,
  variacao,
  type Contagem,
  type PainelDTO,
  type SdrMes,
} from '@npac/shared/painel';
import { Avatar, AVATAR_OUTRO } from '@/components/avatar';
import { PainelMes } from '@/components/painel-mes';

/*
 * Painel comercial (NPAC-97, Parte 2), opção D do protótipo `docs/prototipos/npac-97/` (mistura da A
 * com a B, Gabriel 02/12/2026): o Resumo do mês num painel escuro (anéis das taxas e a barra das
 * marcadas) e, embaixo, um cartão por closer, a tabela Por SDR (Parte 3), Por origem com barras e
 * Conversão por perfil em ladrilhos. Componente de servidor: só o seletor de mês (`PainelMes`) vai ao navegador. CSS `.pc-*`
 * em `app/(app)/(comercial)/relatorios/painel/painel.css`. Rótulos copiados da planilha.
 */

/** Pontos-base → "31,5%"; divisor zero (`null`) → "-", nunca "0%". */
const pct = (bps: number | null) =>
  bps === null ? '-' : `${(bps / 100).toFixed(1).replace('.', ',')}%`;
/** Largura de uma barra de taxa (0 a 100%). */
const larg = (bps: number | null) => `${bps === null ? 0 : Math.min(100, bps / 100)}%`;

type Fatia = 'ganhos' | 'agendou' | 'perdas' | 'reagendou' | 'noShow';
/** As 5 fatias das marcadas: Ganhos, Agendou e Perdas são as feitas. */
const FATIAS: [Fatia, string][] = [
  ['ganhos', 'Ganhos'],
  ['agendou', 'Agendou'],
  ['perdas', 'Perdas'],
  ['reagendou', 'Reagendou'],
  ['noShow', 'No Show'],
];
const FUNIL: [string, (c: Contagem) => number | null][] = [
  ['Feitas ÷ marcadas', feitasPorMarcadas],
  ['Conversão fechada', conversaoFechada],
  ['Ganhos ÷ marcadas', ganhosPorMarcadas],
];

/** Variação mês analisado × mês anterior: etiqueta cinza com seta e sinal. Negativo não é erro. */
function Var({ texto }: { texto: string }) {
  const seta = texto.startsWith('+')
    ? 'sobe'
    : texto.startsWith('-') && texto !== '-'
      ? 'desce'
      : '';
  return (
    <span className={`pc-var${texto === '-' ? ' vazio' : ''}`} title="Variação">
      {seta && <i className={`seta ${seta}`} aria-hidden="true" />}
      {texto}
    </span>
  );
}

const Zero = ({ n }: { n: number }) => (n === 0 ? <span className="pc-zero">0</span> : <>{n}</>);

/** Barra das marcadas: cada fatia do tamanho da contagem; o que sobra é reunião sem resultado. */
function Fatias({ c }: { c: Contagem }) {
  const resto = c.marcadas - FATIAS.reduce((s, [k]) => s + c[k], 0);
  return (
    <div className="pc-fatias" role="img" aria-label={`Como as ${c.marcadas} marcadas se dividem`}>
      {FATIAS.map(([k]) =>
        c[k] ? <i key={k} className={`f-${k}`} style={{ flex: `${c[k]} 0 0` }} /> : null,
      )}
      {resto > 0 && <i style={{ flex: `${resto} 0 0` }} />}
    </div>
  );
}

function Legenda() {
  return (
    <div className="pc-legenda">
      {FATIAS.map(([k, l]) => (
        <span key={k}>
          <i className={`pc-ponto p-${k}`} aria-hidden="true" />
          {l}
        </span>
      ))}
    </div>
  );
}

function Anel({
  rotulo,
  conta,
  atual,
  anterior,
  neutro,
}: {
  rotulo: string;
  conta: string;
  atual: number | null;
  anterior: number | null;
  neutro?: boolean;
}) {
  const r = 50;
  const comp = 2 * Math.PI * r;
  return (
    <div className={`pc-anel${neutro ? ' neutro' : ''}`}>
      <div className="roda">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <circle className="fundo" cx="60" cy="60" r={r} />
          {atual ? (
            <circle
              className="cheio"
              cx="60"
              cy="60"
              r={r}
              strokeDasharray={`${(comp * Math.min(atual, 10000)) / 10000} ${comp}`}
            />
          ) : null}
        </svg>
        <b className="pc-anel-v">{pct(atual)}</b>
      </div>
      <div className="pc-anel-rot">
        {rotulo}
        <small>{conta}</small>
      </div>
      <div className="pc-ant">
        Mês anterior <b>{pct(anterior)}</b>
        <Var texto={variacao(atual, anterior, true)} />
      </div>
    </div>
  );
}

function Resumo({
  a,
  b,
  mes,
  anterior,
}: {
  a: Contagem;
  b: Contagem;
  mes: string;
  anterior: string;
}) {
  const ant = (k: keyof Contagem) => (
    <div className="pc-ant">
      Mês anterior <b>{b[k]}</b>
      <Var texto={variacao(a[k], b[k])} />
    </div>
  );
  const celulas: [Fatia, string][] = [
    ['ganhos', 'Ganhos'],
    ['agendou', 'Agendou (decisão em aberto)'],
    ['perdas', 'Perdas'],
    ['reagendou', 'Reagendou'],
    ['noShow', 'No Show'],
  ];
  return (
    <section className="pc-hero" aria-labelledby="pc-resumo">
      <div className="pc-cab">
        <h2 id="pc-resumo">Resumo do mês</h2>
        <div className="pc-meses">
          <span>
            Mês analisado <b>{mes.toLowerCase()}</b>
          </span>
          <span>
            Mês anterior <b>{anterior.toLowerCase()}</b>
          </span>
        </div>
      </div>
      <div className="pc-grade">
        <div className="pc-aneis">
          <Anel
            rotulo="% Conversão"
            conta="(ganhos ÷ feitas)"
            atual={conversao(a)}
            anterior={conversao(b)}
          />
          <Anel
            rotulo="% No Show"
            conta="(no show ÷ marcadas)"
            atual={noShow(a)}
            anterior={noShow(b)}
            neutro
          />
        </div>
        <div className="pc-fluxo">
          <div className="pc-grandes">
            {(
              [
                ['marcadas', 'Reuniões marcadas'],
                ['feitas', 'Reuniões feitas'],
              ] as const
            ).map(([k, l]) => (
              <div key={k} className="pc-grande">
                <div className="pc-rot">{l}</div>
                <div className="pc-v">{a[k]}</div>
                {ant(k)}
              </div>
            ))}
          </div>
          <Fatias c={a} />
          <p className="pc-ident">Feitas = Ganhos + Perdas + Agendou</p>
          <div className="pc-cels">
            {celulas.map(([k, l]) => (
              <div key={k} className="pc-cel">
                <div className="pc-rot">
                  <i className={`pc-ponto p-${k}`} aria-hidden="true" />
                  {l}
                </div>
                <div className="pc-v">{a[k]}</div>
                {ant(k)}
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function Closer({ c, photo }: { c: PainelDTO['porCloser'][number]; photo?: string }) {
  return (
    <article className="pc-closer">
      <header>
        <div className="pc-quem">
          <Avatar name={c.name} photo={photo} className={`size-9 text-sm ${AVATAR_OUTRO}`} />
          {c.name}
        </div>
        <div className="pc-tot">
          <b>{c.marcadas}</b>Marcadas
        </div>
      </header>
      <Fatias c={c} />
      <div className="pc-nums">
        <div>
          <Zero n={c.feitas} />
          <span>Feitas</span>
        </div>
        {FATIAS.map(([k, l]) => (
          <div key={k}>
            <Zero n={c[k]} />
            <span>
              <i className={`pc-ponto p-${k}`} aria-hidden="true" />
              {l}
            </span>
          </div>
        ))}
      </div>
      <div className="pc-taxas2">
        <div>
          {pct(noShow(c))}
          <span>% No Show</span>
        </div>
        <div>
          {pct(conversao(c))}
          <span>% Conversão</span>
        </div>
      </div>
      <div className="pc-funil">
        {FUNIL.map(([l, f]) => (
          <div key={l}>
            <span>{l}</span>
            <i style={{ ['--w' as string]: larg(f(c)) }} aria-hidden="true" />
            <b>{pct(f(c))}</b>
          </div>
        ))}
      </div>
    </article>
  );
}

/** Colunas do Por SDR, com os rótulos da planilha; `total` = a linha Total do mesmo mês. */
const COLUNAS_SDR: [string, (s: SdrMes, total: SdrMes) => number | string][] = [
  ['Feitas P0', (s) => s.p0],
  ['Feitas P1', (s) => s.p1],
  ['Feitas P2', (s) => s.p2],
  ['Total feitas', (s) => s.feitas],
  ['Ganhos', (s) => s.ganhos],
  ['No Show', (s) => s.noShow],
  ['% Conversão', (s) => pct(conversao(s))],
  ['% No Show', (s) => pct(noShow(s))],
  ['A pagar (R$)', (s) => brl(s.aPagarCents)],
  ['Custo do SDR por venda', (s) => brl(custoPorVenda(s))],
  ['Participação nas vendas', (s, t) => pct(participacao(s, t))],
];

/** Um número do mês analisado com o do mês anterior embaixo, em cinza. */
function Par({ atual, anterior }: { atual: number | string; anterior: number | string }) {
  return (
    <>
      <b>{typeof atual === 'number' ? <Zero n={atual} /> : atual}</b>
      <small title="Mês anterior">{anterior}</small>
    </>
  );
}

/**
 * Por SDR (Parte 3): pelo SDR da reunião (NPAC-99), com o que ele recebe. O "A pagar" e a renda extra são as contas
 * do Dashboard e do Excel do SDR; aqui só se divide e soma.
 */
function Sdrs({
  linhas,
  photos,
  anterior,
}: {
  linhas: PainelDTO['porSdr'];
  photos: Record<string, string>;
  anterior: string;
}) {
  if (!linhas.length) return <p className="pc-vazio">Nenhuma reunião neste mês.</p>;
  const total = somarSdrs(linhas.map((l) => l.atual));
  const totalAnt = somarSdrs(linhas.map((l) => l.anterior));
  const celulas = (a: SdrMes, b: SdrMes) =>
    COLUNAS_SDR.map(([rot, f]) => (
      <span key={rot} className="n" data-r={rot}>
        <Par atual={f(a, total)} anterior={f(b, totalAnt)} />
      </span>
    ));
  return (
    <>
      <div className="pc-sdrs">
        <span className="th nome">SDR</span>
        {COLUNAS_SDR.map(([rot]) => (
          <span key={rot} className="th">
            {rot}
          </span>
        ))}
        {linhas.map((l) => (
          <div key={l.id} className="pc-sdr">
            <span className="nome">
              <Avatar
                name={l.name}
                photo={photos[l.id]}
                className={`size-7 text-xs ${AVATAR_OUTRO}`}
              />
              {l.name}
            </span>
            {celulas(l.atual, l.anterior)}
          </div>
        ))}
        <div className="pc-sdr total">
          <span className="nome">Total</span>
          {celulas(total, totalAnt)}
        </div>
      </div>
      <p className="pc-nota">
        Em cinza, embaixo de cada número: o mês anterior ({anterior.toLowerCase()}). Custo do SDR
        por venda = (a pagar + renda extra das vendas) ÷ ganhos. Participação nas vendas = ganhos do
        SDR ÷ ganhos de todos os SDRs.
      </p>
    </>
  );
}

function Origens({ linhas }: { linhas: PainelDTO['porOrigem'] }) {
  const max = Math.max(1, ...linhas.map((o) => o.marcadas));
  const w = (n: number) => ({ ['--w' as string]: `${(100 * n) / max}%` });
  if (!linhas.length) return <p className="pc-vazio">Nenhuma reunião neste mês.</p>;
  return (
    <>
      <div className="pc-origens">
        <span className="th" />
        <span className="th" />
        {['Marcadas', 'Feitas', 'Ganhos', 'No Show', '% Conversão'].map((t) => (
          <span key={t} className="th">
            {t}
          </span>
        ))}
        {linhas.map((o) => (
          <div key={o.origem} className="pc-origem">
            <span className="nome">
              {(LEAD_SOURCE_LABELS as Record<string, string>)[o.origem] ?? o.origem}
            </span>
            <span className="bar">
              <span className="pc-ninho" role="img" aria-label="Marcadas, feitas e ganhos">
                <i className="m" style={w(o.marcadas)} />
                <i className="f" style={w(o.feitas)} />
                <i className="g" style={w(o.ganhos)} />
              </span>
            </span>
            <span className="n" data-r="Marcadas">
              <b>
                <Zero n={o.marcadas} />
              </b>
            </span>
            <span className="n" data-r="Feitas">
              <Zero n={o.feitas} />
            </span>
            <span className="n" data-r="Ganhos">
              <Zero n={o.ganhos} />
            </span>
            <span className="n" data-r="No Show">
              <Zero n={o.noShow} />
            </span>
            <span className="n" data-r="% Conversão">
              <b>{pct(conversao(o))}</b>
            </span>
          </div>
        ))}
      </div>
      <div className="pc-legenda pc-legenda-origem">
        <span>
          <i className="pc-ponto p-marcadas" aria-hidden="true" />
          Marcadas
        </span>
        <span>
          <i className="pc-ponto p-perdas" aria-hidden="true" />
          Feitas
        </span>
        <span>
          <i className="pc-ponto p-ganhos" aria-hidden="true" />
          Ganhos
        </span>
      </div>
    </>
  );
}

function Perfis({ linhas }: { linhas: PainelDTO['porPerfil'] }) {
  const total = linhas.reduce((s, p) => s + p.feitas, 0);
  return (
    <div className="pc-perfis">
      {linhas.map((p) => {
        const parte = taxa(p.feitas, total);
        return (
          <div key={p.perfil} className="pc-perfil">
            <span className={`tier tier-${p.perfil}`}>
              {(TIER_LABELS as Record<string, string>)[p.perfil] ?? p.perfil}
            </span>
            <div className="pc-perfil-v">{pct(taxa(p.ganhos, p.feitas))}</div>
            <div className="pc-perfil-rot">% Conversão</div>
            <dl>
              <dt>Feitas</dt>
              <dd>
                <Zero n={p.feitas} />
              </dd>
              <dt>Ganhos</dt>
              <dd>
                <Zero n={p.ganhos} />
              </dd>
              <dt>% das feitas</dt>
              <dd>{pct(parte)}</dd>
            </dl>
            <div
              className="pc-parte"
              style={{ ['--w' as string]: larg(parte) }}
              aria-hidden="true"
            />
          </div>
        );
      })}
    </div>
  );
}

const VISTO = (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.4"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
);
const ALERTA = (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 8v5M12 16.5v.5" />
    <path d="M10.3 3.9 2.6 17.2A2 2 0 0 0 4.3 20h15.4a2 2 0 0 0 1.7-2.8L13.7 3.9a2 2 0 0 0-3.4 0Z" />
  </svg>
);

/** Conferência: zero é sossego (cinza com o visto); acima de zero é dado a corrigir (vermelho). */
function Conferencia({ c }: { c: PainelDTO['conferencia'] }) {
  const itens: [number, string, string][] = [
    [
      c.semResultado,
      'Reuniões sem resultado',
      'Já passaram do horário e ninguém marcou o resultado.',
    ],
    [
      c.repetidas,
      'Realizadas repetidas do mesmo lead',
      'Contam em Marcadas; só a primeira conta como feita.',
    ],
  ];
  return (
    <section className="glass-card pc-cartao" aria-labelledby="pc-conferencia">
      <h2 id="pc-conferencia">Conferência</h2>
      <div className="pc-conf">
        {itens.map(([n, rot, dica]) => (
          <div key={rot} className={`pc-conf-item${n ? ' erro' : ''}`}>
            <b>{n}</b>
            <strong>{rot}</strong>
            <small>{dica}</small>
            <span className="ic">{n ? ALERTA : VISTO}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Lugar reservado da próxima parte (Meta e ritmo): desenho apagado, sem dado. */
function EmBreve({ titulo }: { titulo: string }) {
  return (
    <section className="pc-embreve alto">
      <div className="pc-eb-cab">
        <h2>{titulo}</h2>
        <span className="tag">Em breve</span>
      </div>
      <div className="pc-fantasma-ritmo" aria-hidden="true">
        <svg
          viewBox="0 0 120 68"
          fill="none"
          stroke="currentColor"
          strokeWidth="10"
          strokeLinecap="round"
        >
          <path d="M10 60a50 50 0 0 1 100 0" opacity=".1" />
          <path d="M10 60a50 50 0 0 1 38-48.5" opacity=".16" />
        </svg>
        <div>
          <i style={{ width: '72%' }} />
          <i style={{ width: '92%' }} />
          <i style={{ width: '54%' }} />
        </div>
      </div>
    </section>
  );
}

export function PainelComercial({
  dados,
  mesLongo,
  anteriorLongo,
  opcoes,
  photos,
}: {
  dados: PainelDTO;
  mesLongo: string;
  anteriorLongo: string;
  opcoes: { mes: string; rotulo: string }[];
  photos: Record<string, string>;
}) {
  const { atual: a, anterior: b } = dados.resumo;
  return (
    <div className="pc-pagina">
      <div className="pc-pilha">
        <div>
          {/* Sem "‹ Relatórios": o Painel é item próprio do menu (Gabriel, 02/12/2026). */}
          <header className="pc-topo">
            <div>
              <h1>Painel comercial</h1>
              <p>
                {mesLongo} contra {anteriorLongo.toLowerCase()}, pela data da reunião.
              </p>
            </div>
            <PainelMes mes={dados.mes} opcoes={opcoes} />
          </header>
        </div>
        <Resumo a={a} b={b} mes={mesLongo} anterior={anteriorLongo} />
        <section className="glass-card pc-cartao" aria-labelledby="pc-closer">
          <div className="pc-sec-cab">
            <h2 id="pc-closer">Por closer</h2>
            <Legenda />
          </div>
          {dados.porCloser.length ? (
            <div className="pc-closers">
              {dados.porCloser.map((c) => (
                <Closer key={c.id} c={c} photo={photos[c.id]} />
              ))}
            </div>
          ) : (
            <p className="pc-vazio">Nenhuma reunião neste mês.</p>
          )}
        </section>
        <section className="glass-card pc-cartao" aria-labelledby="pc-sdr">
          <h2 id="pc-sdr">Por SDR</h2>
          <Sdrs linhas={dados.porSdr} photos={photos} anterior={anteriorLongo} />
        </section>
        <div className="pc-duas">
          <section className="glass-card pc-cartao" aria-labelledby="pc-origem">
            <h2 id="pc-origem">Por origem</h2>
            <Origens linhas={dados.porOrigem} />
          </section>
          <Conferencia c={dados.conferencia} />
        </div>
        <div className="pc-duas">
          <section className="glass-card pc-cartao" aria-labelledby="pc-perfil">
            <h2 id="pc-perfil">Conversão por perfil</h2>
            <Perfis linhas={dados.porPerfil} />
          </section>
          <EmBreve titulo="Meta e ritmo do mês" />
        </div>
      </div>
    </div>
  );
}
