import Link from 'next/link';
import { CargoTag } from '@/components/cargo-tag';
import { ContaCard } from '@/components/shell/conta-card';
import { ICONES, Icone } from '@/components/acompanhamento/ui';
import {
  lerEu,
  podeCadastrar,
  sessaoDoModulo,
  soEnvios,
  ultimaFicha,
  veRenovacoes,
} from '@/lib/acompanhamento';

export const metadata = { title: 'Mais' };

// Fora de ICONES (`ui.tsx`), que a barra do celular leva a todas as telas: o JS de /leads está no teto (NPAC-75).
const ICONE_DASHBOARD = 'M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z';

type Item = {
  rotulo: string;
  icone: string;
  href?: string;
  sub?: string;
  breve?: boolean;
};

const breve = (rotulo: string, icone: string, aba: string): Item => ({
  rotulo,
  icone,
  href: `/acompanhamento/em-breve/${aba}`,
  breve: true,
});

function Linha({ item, primeira }: { item: Item; primeira: boolean }) {
  const classe = `ml ${item.breve ? 'off' : ''} ${primeira ? 'p1' : ''}`;
  const miolo = (
    <>
      <span className="i">
        <Icone d={item.icone} />
      </span>
      <div className="t">
        <b>{item.rotulo}</b>
        {item.sub && <span>{item.sub}</span>}
      </div>
      {item.breve ? (
        <span className="tag">Em breve</span>
      ) : (
        <Icone d={ICONES.seta} className="seta" />
      )}
    </>
  );
  return item.href ? (
    <Link className={classe} href={item.href}>
      {miolo}
    </Link>
  ) : (
    <div className={classe}>{miolo}</div>
  );
}

function Grupo({ titulo, itens }: { titulo: string; itens: Item[] }) {
  return (
    <div className="ml-g">
      <h2>{titulo}</h2>
      <div className="card">
        {itens.map((x, i) => (
          <Linha key={x.rotulo} item={x} primeira={i === 0} />
        ))}
      </div>
    </div>
  );
}

/** Mais (celular): o resto do menu do módulo e a conta. */
export default async function MaisPage() {
  const me = await sessaoDoModulo();
  if (!me) return null;
  const eu = await lerEu();
  const envios = soEnvios(eu);
  const ultima = envios ? null : await ultimaFicha();
  const avisos: Item = {
    rotulo: 'Avisos neste aparelho',
    icone: ICONES.sino,
    href: '/conta/avisos',
    sub: envios ? 'Push dos envios' : 'Push da Fila do dia',
  };
  const enviosItem: Item = {
    rotulo: 'Envios físicos',
    icone: ICONES.envios,
    href: '/acompanhamento/envios',
  };
  return (
    <section className="view">
      <h1 className="h1">Mais</h1>
      {/* Mesmo cartão do Mais do CRM: Meu perfil e Sair no topo, sem rolar. */}
      <ContaCard me={me}>
        <CargoTag
          role={me.role}
          perfil={eu?.perfil}
          moduloAdmin={!!(eu?.admin && eu.perfil)}
          alcance={eu?.soCarteira ? 'CARTEIRA' : null}
        />
      </ContaCard>
      {envios && <Grupo titulo="Acompanhamento" itens={[enviosItem]} />}
      {!envios && (
        <Grupo
          titulo="Acompanhamento"
          itens={[
            {
              rotulo: 'Ficha do mentorado',
              icone: ICONES.ficha,
              href: '/acompanhamento/ficha',
              sub: ultima ? `Última aberta: ${ultima.nome}` : undefined,
            },
            ...(podeCadastrar(eu)
              ? [
                  {
                    rotulo: 'Dashboard',
                    icone: ICONE_DASHBOARD,
                    href: '/acompanhamento/onboarding',
                  },
                ]
              : []),
            {
              rotulo: 'Plano dos 12 meses',
              icone: ICONES.plano,
              href: '/acompanhamento/plano',
            },
            ...(podeCadastrar(eu)
              ? [
                  { rotulo: 'PMEs e ciclos', icone: ICONES.pmes, href: '/acompanhamento/pmes' },
                  enviosItem,
                ]
              : []),
            ...(veRenovacoes(eu)
              ? [
                  {
                    rotulo: 'Renovações e gestão',
                    icone: ICONES.renovacoes,
                    href: '/acompanhamento/renovacoes',
                  },
                ]
              : []),
          ]}
        />
      )}
      {!envios && (
        <Grupo
          titulo="Em breve"
          itens={[
            breve('Linha do tempo e conquistas', ICONES.linha, 'linha-do-tempo'),
            breve('Eventos e agenda', ICONES.eventos, 'eventos'),
          ]}
        />
      )}
      {eu?.admin && (
        <Grupo
          titulo="Admin"
          itens={[
            {
              rotulo: 'Configurações',
              icone: ICONES.config,
              href: '/acompanhamento/configuracoes',
              sub: 'Perfis, plano, mensagens, importação',
            },
          ]}
        />
      )}
      <div className="ml-g">
        <h2>Conta</h2>
        <div className="card">
          <Linha item={avisos} primeira />
        </div>
      </div>
    </section>
  );
}
