'use client';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from 'react';
import dynamic from 'next/dynamic';
import { flushSync } from 'react-dom';
import { CHAT_SEM_ORIGINAL, type ChatReacao } from '@npac/shared/chat';
import { readPrefs, writePrefs } from '@npac/shared/screen-prefs';
import { rememberPrefs } from '@/lib/screen-prefs';
import { useLatestPrefs } from '@/lib/use-latest-prefs';
import { clientApi } from '@/lib/client-api';
import { agrupar, quandoNaLista } from '@/lib/chat-format';
import { enviarArquivo, EnvioFalhou } from '@/lib/chat-envio';
import {
  atrasada,
  citar,
  comEnvios,
  juntarAntigas,
  juntarPagina,
  minhaReacao,
  mudarMensagem,
  oQueDa,
  reagirNaTela,
  rotulo,
  sobram,
  tirarMensagem,
  ultimaMinha,
  VAZIA,
  type Envio,
  type Mensagem,
  type Pagina,
  type PaginaDaApi,
  type Resposta,
} from '@/lib/chat-mensagem';
import { FormError } from './crm-ui';
import { showToast } from './toast';
import { useCrmRefresh } from './shell/live-updates';
import { Avatar, AVATAR_OUTRO, SEM_FOTOS, type TeamPhotos } from './avatar';
import { PushInvite } from './push-invite';
import { NovaConversa, type ChatUser } from './chat-nova';
import { Bolha, type ModoMenu } from './chat-bolha';
import { ChatMenu, type ItemDoMenu } from './chat-menu';
import { ChatApagar } from './chat-apagar';
import { Clipe, Previas, Soltar, useAnexos, useSoltar } from './chat-anexos';
import { PeDoBloco } from './chat-pe';
import {
  Canal,
  icBusca,
  icCheck,
  icCopiar,
  icDoc,
  icEscrever,
  icFoto,
  icHash,
  icLapis,
  icLixo,
  icRelogio,
  icResponder,
  icSeta,
  icSubir,
  icTocar,
  icVoltar,
  icX,
} from './chat-icons';

/** Só vem quando alguém abre uma foto ou um arquivo do Drive. */
const ChatVisor = dynamic(() => import('./chat-visor').then((m) => m.ChatVisor), { ssr: false });

export type { ChatUser };
export type Channel = {
  id: string;
  kind: 'GENERAL' | 'DM';
  name: string;
  unread: number;
  /** Sobe a cada edição, exclusão ou reação na conversa (NPAC-102). */
  rev: number;
  lastMessageAt: string | null;
  /** Começo da última mensagem (decisão 2A), só das conversas que a pessoa lê. */
  lastMessage?: {
    authorId: string;
    authorName: string;
    text: string;
    kind: 'FOTO' | 'PDF' | 'DRIVE' | null;
  } | null;
};
const ICONE_DA_PREVIA = { FOTO: icFoto, PDF: icDoc, DRIVE: icTocar };
type LeadHit = { id: string; name: string };
/** Menção na cápsula; sem nome = lead que a pessoa não enxerga (mensagem própria em edição). */
type Mencao = NonNullable<Mensagem['lead']>;
/** Mensagem em edição e o que estava escrito no campo antes dela. */
type Edicao = {
  m: Mensagem;
  rascunho: { texto: string; mention: Mencao | null; respondendo: Resposta | null };
  /** Salvando: a bolha já mostra o texto novo. */
  indo?: { body: string; lead: Mencao | null };
  erro?: string;
};

/** A partir daqui (o `md` do Tailwind) a lista e a conversa ficam lado a lado. */
const LADO_A_LADO = '(min-width: 48rem)';
const aoMudarLargura = (avisar: () => void) => {
  const media = window.matchMedia(LADO_A_LADO);
  media.addEventListener('change', avisar);
  return () => media.removeEventListener('change', avisar);
};
const ladoALado = () => window.matchMedia(LADO_A_LADO).matches;

/**
 * Marca do passo do histórico da conversa aberta no celular: o "voltar" do aparelho (gesto do
 * iPhone, botão do Android) fecha a conversa em vez de sair do Chat. Mesmo endereço, sem o canal.
 */
const PASSO_CONVERSA = 'npacChatConversa';
/** A tela cheia (foto, Drive) também é um passo: o "voltar" fecha só ela. */
const PASSO_VISOR = 'npacChatVisor';
const noPasso = (passo: string) =>
  !!(window.history.state as Record<string, unknown> | null)?.[passo];
const noPassoDaConversa = () => noPasso(PASSO_CONVERSA);

/** Horário da mensagem mais nova da página: o mesmo valor que a lista traz em `lastMessageAt`. */
const maisNova = (list: Mensagem[]) =>
  list.reduce<string | null>((at, m) => (at && at > m.createdAt ? at : m.createdAt), null);

/** Quanto a original fica acesa depois do toque na citação (ms; a animação é `ch-piscar`). */
const PISCAR_MS = 1400;

/** Distância do fim (px) em que a conversa ainda "acompanha" as mensagens novas. */
const PERTO_DO_FIM = 120;

/** Trecho digitado em negrito no nome do lead (busca de menção). */
function destacar(nome: string, termo: string) {
  const i = termo ? nome.toLowerCase().indexOf(termo.toLowerCase()) : -1;
  if (i < 0) return nome;
  return (
    <>
      {nome.slice(0, i)}
      <mark>{nome.slice(i, i + termo.length)}</mark>
      {nome.slice(i + termo.length)}
    </>
  );
}

/**
 * Tocar num botão da cápsula ou da busca não tira o foco do campo: o teclado do celular fica
 * aberto e a cápsula não pula antes de o toque terminar (como no iMessage).
 */
const manterFoco = (e: { preventDefault: () => void }) => e.preventDefault();

/**
 * Chat, redesign A1 (24/11/2026): Geral + DMs, com a cara do iMessage (CSS em
 * `app/(app)/(comercial)/chat/chat.css`). O stream só avisa que algo mudou; aqui refazemos as
 * consultas autorizadas.
 *
 * NPAC-72: a conversa só carrega e só marca como lida quando está na tela (no celular a lista e a
 * conversa são telas separadas). O aviso ao vivo vale para qualquer escrita do CRM, então ele
 * confere a lista de conversas e só busca as mensagens se a conversa aberta mudou: mensagem nova, não
 * lida ou, pelo `rev`, alguma editada, apagada ou com reação nova (NPAC-102).
 */
export function Chat({
  initial,
  users,
  meId,
  lideranca,
  prefs,
  initialActive,
  photos = SEM_FOTOS,
}: {
  initial: Channel[];
  users: ChatUser[];
  meId: string;
  /** Head e Diretoria apagam qualquer mensagem do Geral (3B). */
  lideranca: boolean;
  /** Conversa lembrada (NPAC-46): cookie da pessoa e o valor que o servidor usou. */
  prefs: { cookie: string; value: string };
  initialActive?: string;
  /** Fotos da equipe (NPAC-53): autores das mensagens e a pessoa de cada conversa. */
  photos?: TeamPhotos;
}) {
  const [channels, setChannels] = useState(initial);
  const [active, setActiveState] = useState<string | null>(initialActive ?? initial[0]?.id ?? null);
  /** Abre a conversa e lembra dela no aparelho (só o ID do canal). */
  const setActive = useCallback(
    (id: string) => {
      setActiveState(id);
      rememberPrefs('chat', prefs.cookie, writePrefs({ c: id }, { c: (v) => !!v }));
    },
    [prefs.cookie],
  );
  // Voltar do navegador reaproveita a página antiga: o cookie tem a conversa mais recente.
  // O Next pode reaproveitar a lista de canais do prefetch (sem uma DM nova): confere com a API.
  useLatestPrefs(prefs.cookie, prefs.value, (saved) => {
    const { c } = readPrefs(saved, { c: (v) => v.length <= 64 });
    if (!c) return;
    if (initial.some((ch) => ch.id === c)) setActiveState(c);
    else
      void clientApi<Channel[]>('/api/chat/channels')
        .then((list) => {
          setChannels(list);
          if (list.some((ch) => ch.id === c)) setActiveState(c);
        })
        .catch(() => undefined);
  });
  const [open, setOpen] = useState(false);
  const [pagina, setPagina] = useState<Pagina>(VAZIA);
  const [envios, setEnvios] = useState<Envio[]>([]);
  /** Enviadas desta tela: a mesma chave do envio e a miniatura daqui, para a foto não piscar. */
  const [daqui, setDaqui] = useState<Record<number, { chave: number; previa?: string }>>({});
  const messages = useMemo(
    () => comEnvios(pagina.messages, envios, active, meId),
    [pagina.messages, envios, active, meId],
  );
  const [carregandoAntigas, setCarregandoAntigas] = useState(false);
  /** Uma busca de anteriores por vez: a rolagem até o topo ou a ida até a mensagem citada. */
  const buscandoAntigas = useRef<Promise<void> | null>(null);
  const apagaPisca = useRef(0);
  const [error, setError] = useState<string>();
  const [texto, setTexto] = useState('');
  const [mention, setMention] = useState<Mencao | null>(null);
  const [menu, setMenu] = useState<{ id: number; modo: ModoMenu; em: number } | null>(null);
  const [editando, setEditando] = useState<Edicao | null>(null);
  const [apagando, setApagando] = useState<Mensagem | null>(null);
  /** A próxima mensagem desta conversa responde a esta. */
  const [respondendo, setRespondendo] = useState<Resposta | null>(null);
  const [piscando, setPiscando] = useState<number | null>(null);
  const [visor, setVisor] = useState<{ id: number; drive: boolean } | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [hits, setHits] = useState<LeadHit[]>([]);
  const [query, setQuery] = useState('');
  const [foco, setFoco] = useState(0);
  const [searchNote, setSearchNote] = useState('');
  const [nova, setNova] = useState(false);
  const searchSeq = useRef(0);
  const conv = useRef<HTMLElement>(null);
  const rola = useRef<HTMLDivElement>(null);
  const escreve = useRef<HTMLFormElement>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const antigas = useRef<HTMLButtonElement>(null);
  const current = channels.find((c) => c.id === active);
  const anexos = useAnexos();
  const { juntar: juntarAnexos } = anexos;
  const soltando = useSoltar(conv, !!active && !editando, juntarAnexos);

  // No celular a conversa só está na tela depois do toque; no computador, sempre.
  const largo = useSyncExternalStore(aoMudarLargura, ladoALado, () => false);
  const naTela = largo || open;
  /** Estado mais recente para o que roda depois de um `await`. */
  const agora = useRef({ active, channels, pagina, editando });
  useEffect(() => {
    agora.current = { active, channels, pagina, editando };
  });
  /** Por conversa: horário da mensagem mais nova já mostrada. */
  const vistoAte = useRef<Record<string, string | null>>({});
  /** A rolagem está no fim (segue as mensagens novas). */
  const colado = useRef(true);
  /** Antes de trocar a lista: onde estavam as mensagens à vista, para a tela não pular. */
  const ancora = useRef<{ noFim: boolean; vistas: { id: string; top: number }[] } | null>(null);
  /** Horário da última mensagem mostrada. */
  const ultima = useRef<string | null>(null);
  /** Fechou a busca de menção: o foco volta para a caixa de texto. */
  const focarCampo = useRef(false);
  useLayoutEffect(() => {
    if (buscando || !focarCampo.current) return;
    focarCampo.current = false;
    campo.current?.focus();
  }, [buscando]);

  /** Guarda o ponto de leitura logo antes de mudar a lista (antigas, edição, exclusão). */
  const marcarPonto = useCallback(() => {
    const el = rola.current;
    if (!el) return;
    const { top } = el.getBoundingClientRect();
    const vistas: { id: string; top: number }[] = [];
    for (const li of el.querySelectorAll<HTMLElement>('[data-msg]')) {
      const r = li.getBoundingClientRect();
      if (r.bottom <= top) continue;
      vistas.push({ id: li.dataset.msg!, top: r.top });
      // Algumas de reserva: a primeira pode ser justamente a apagada.
      if (vistas.length === 8) break;
    }
    ancora.current = { noFim: el.scrollHeight - el.scrollTop - el.clientHeight < 2, vistas };
  }, []);
  /**
   * A área da conversa mudou de altura (teclado, cápsula): quem estava no fim continua no fim. A
   * mensagem em edição fica sempre à vista, entre o topo e a cápsula.
   */
  const acertarRolagem = useCallback(() => {
    const [el, form] = [rola.current, escreve.current];
    if (!el || !form) return;
    if (colado.current) el.scrollTop = el.scrollHeight;
    const li = el.querySelector('[data-editando]')?.getBoundingClientRect();
    if (!li) return;
    const cima = el.getBoundingClientRect().top + parseFloat(getComputedStyle(el).paddingTop);
    const baixo = form.getBoundingClientRect().top - 28;
    // Mais alta que o espaço: aparece o começo dela.
    if (li.bottom > baixo) el.scrollTop += Math.min(li.bottom - baixo, li.top - cima);
    else if (li.top < cima) el.scrollTop -= cima - li.top;
  }, []);

  /** Abre a conversa; no celular, ganha um passo no histórico para o "voltar" do aparelho. */
  const abrirConversa = () => {
    setOpen(true);
    if (!ladoALado() && !noPassoDaConversa())
      window.history.pushState({ [PASSO_CONVERSA]: true }, '');
  };
  /** Botão de voltar da tela: desfaz o passo (o `popstate` fecha) ou só fecha. */
  const fecharConversa = () => {
    if (noPassoDaConversa()) window.history.back();
    else setOpen(false);
  };
  useEffect(() => {
    // Voltou para o Chat pelo histórico no passo da conversa: ela reabre (no celular).
    if (noPassoDaConversa() && !ladoALado()) setOpen(true);
    const aoVoltar = () => {
      if (!ladoALado()) setOpen(noPassoDaConversa());
      if (!noPasso(PASSO_VISOR)) setVisor(null);
    };
    window.addEventListener('popstate', aoVoltar);
    return () => window.removeEventListener('popstate', aoVoltar);
  }, []);

  /** Apagaram a mensagem que ia ser respondida: a faixa sai e o que está escrito fica. */
  const semOriginal = useCallback((apagadas: number[] = []) => {
    if (!apagadas.length) return;
    const fica = (r: Resposta | null) => (r && apagadas.includes(r.id) ? null : r);
    setRespondendo(fica);
    setEditando(
      (ed) =>
        ed && { ...ed, rascunho: { ...ed.rascunho, respondendo: fica(ed.rascunho.respondendo) } },
    );
  }, []);

  const loadChannels = useCallback(async () => {
    const list = await clientApi<Channel[]>('/api/chat/channels');
    setChannels(list);
    return list;
  }, []);
  /** `marcar`: há não lidas nesta conversa, então grava o "lido até" (só com ela na tela). */
  const loadMessages = useCallback(
    async (id: string, marcar: boolean) => {
      const antes = agora.current.pagina;
      const rev = antes.canal === id ? antes.rev : undefined;
      const page = await clientApi<PaginaDaApi>(
        `/api/chat/channels/${id}/messages${rev === undefined ? '' : `?rev=${rev}`}`,
      );
      // Resposta de uma conversa que a pessoa já trocou, ou de antes de uma mudança feita aqui.
      if (agora.current.active !== id || atrasada(agora.current.pagina, page, id)) return;
      semOriginal(page.removed);
      marcarPonto();
      setPagina((prev) => juntarPagina(prev, page, id));
      setEnvios((l) => sobram(l, page, id));
      vistoAte.current[id] = maisNova(page.messages);
      const last = page.messages.at(-1)?.id;
      if (marcar && last) {
        await clientApi(`/api/chat/channels/${id}/read`, 'POST', { lastReadId: last });
        setChannels((list) => list.map((c) => (c.id === id ? { ...c, unread: 0 } : c)));
      }
    },
    [marcarPonto, semOriginal],
  );

  /**
   * Põe as anteriores em cima do que está na tela, sem ela pular. Com `ate`, busca quantas páginas forem
   * precisas para chegar nessa mensagem e desenha tudo de uma vez.
   */
  const juntarAnteriores = useCallback(
    async (ate?: number) => {
      const { active: id, pagina: atual } = agora.current;
      const chegou = (p: Pagina) => ate === undefined || (p.messages[0]?.id ?? 0) <= ate;
      if (!id || !atual.hasMore || !atual.messages[0] || buscandoAntigas.current) return;
      let acabou = () => {};
      buscandoAntigas.current = new Promise((ok) => (acabou = ok));
      setCarregandoAntigas(true);
      try {
        let antes: Pagina | undefined;
        do {
          const page = await clientApi<PaginaDaApi>(
            `/api/chat/channels/${id}/messages?before=${(antes ?? atual).messages[0]!.id}`,
          );
          if (agora.current.active !== id) return;
          antes = antes ? juntarAntigas(antes, page) : page;
        } while (antes.hasMore && !chegou(antes));
        const antigas = antes;
        marcarPonto();
        flushSync(() => setPagina((prev) => juntarAntigas(prev, antigas)));
      } finally {
        buscandoAntigas.current = null;
        setCarregandoAntigas(false);
        acabou();
      }
    },
    [marcarPonto],
  );
  /** Decisão 1A: as anteriores chegam sozinhas ao rolar até o topo. */
  const carregarAntigas = useCallback(
    () => juntarAnteriores().catch((e: Error) => setError(e.message)),
    [juntarAnteriores],
  );

  /** Toque na citação (NPAC-102): vai até a original, buscando as anteriores se precisar, e ela pisca uma vez. */
  const irPara = useCallback(
    async (alvo: number) => {
      const achar = () => rola.current?.querySelector(`[data-msg="${alvo}"]`);
      try {
        if (!achar()) await buscandoAntigas.current;
        if (!achar()) await juntarAnteriores(alvo);
      } catch (e) {
        showToast(e instanceof TypeError ? 'Sem conexão' : (e as Error).message);
        return;
      }
      const [el, li] = [rola.current, achar()];
      if (!el || !li) return;
      const { paddingTop, paddingBottom } = getComputedStyle(el);
      const tela = el.getBoundingClientRect();
      const cima = tela.top + parseFloat(paddingTop);
      const baixo = tela.bottom - parseFloat(paddingBottom);
      const r = li.getBoundingClientRect();
      if (r.top < cima || r.bottom > baixo) {
        // No meio do espaço livre; mais alta que ele, aparece o começo dela.
        const top = r.top - cima - Math.max(0, (baixo - cima - r.height) / 2);
        const suave =
          Math.abs(top) < 1.5 * el.clientHeight &&
          !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        // Quem foi ler a antiga não é puxado de volta ao fim.
        colado.current = false;
        el.scrollBy({ top, behavior: suave ? 'smooth' : 'instant' });
      }
      window.clearTimeout(apagaPisca.current);
      flushSync(() => setPiscando(null));
      setPiscando(alvo);
      apagaPisca.current = window.setTimeout(() => setPiscando(null), PISCAR_MS);
    },
    [juntarAnteriores],
  );
  useEffect(() => () => window.clearTimeout(apagaPisca.current), []);

  useEffect(() => {
    if (!active || !naTela) return;
    colado.current = true;
    const unread = agora.current.channels.find((c) => c.id === active)?.unread ?? 0;
    void loadMessages(active, unread > 0).catch((e: Error) => setError(e.message));
  }, [active, naTela, loadMessages]);

  // Rolagem: mensagem nova desce ao fim se a pessoa estava no fim ou se é dela; antigas em cima,
  // edição e exclusão mantêm o ponto de leitura.
  useLayoutEffect(() => {
    const el = rola.current;
    const ponto = ancora.current;
    ancora.current = null;
    if (!el) return;
    const nova = messages.at(-1);
    const chegou = !!nova && (ultima.current === null || nova.createdAt > ultima.current);
    ultima.current = nova?.createdAt ?? null;
    // Envio desta tela (sempre o último): o pé dele cresce ao falhar, e quem está no fim vê os botões.
    const cresceu = !!nova && nova.id < 0 && colado.current;
    if (ponto?.noFim || cresceu || (chegou && (colado.current || nova.authorId === meId))) {
      el.scrollTop = el.scrollHeight;
      return;
    }
    for (const { id, top } of ponto?.vistas ?? []) {
      const li = el.querySelector(`[data-msg="${id}"]`);
      if (!li) continue;
      el.scrollTop += li.getBoundingClientRect().top - top;
      break;
    }
  }, [messages, meId]);

  // O botão "Ver mensagens anteriores" é a marca do topo: visível na rolagem, carrega.
  useEffect(() => {
    const alvo = antigas.current;
    if (!alvo || !pagina.hasMore || !naTela) return;
    const obs = new IntersectionObserver(
      (vistos) => {
        if (vistos.some((v) => v.isIntersecting)) void carregarAntigas();
      },
      { root: rola.current, rootMargin: '240px 0px 0px 0px' },
    );
    obs.observe(alvo);
    return () => obs.disconnect();
  }, [pagina.hasMore, naTela, carregarAntigas]);

  // Altura da caixa de escrever (cresce com o texto, a menção e os arquivos) e o espaço embaixo dela (a
  // barra do celular some com o teclado): o fim da lista fica acima delas.
  useEffect(() => {
    const form = escreve.current;
    const pane = conv.current;
    if (!form || !pane) return;
    const obs = new ResizeObserver(() => {
      pane.style.setProperty('--ch-escreve', `${form.offsetHeight}px`);
      acertarRolagem();
    });
    obs.observe(form);
    if (rola.current) obs.observe(rola.current);
    return () => obs.disconnect();
  }, [naTela, acertarRolagem]);

  // Celular com o teclado aberto: a conversa ocupa só a área visível (iPhone não encolhe a tela).
  useEffect(() => {
    const vv = window.visualViewport;
    const pane = conv.current;
    if (largo || !open || !vv || !pane) return;
    const ajustar = () => {
      pane.style.top = `${vv.offsetTop}px`;
      pane.style.height = `${vv.height}px`;
      pane.style.bottom = 'auto';
      acertarRolagem();
    };
    ajustar();
    vv.addEventListener('resize', ajustar);
    vv.addEventListener('scroll', ajustar);
    return () => {
      vv.removeEventListener('resize', ajustar);
      vv.removeEventListener('scroll', ajustar);
      pane.style.removeProperty('top');
      pane.style.removeProperty('height');
      pane.style.removeProperty('bottom');
    };
  }, [largo, open, acertarRolagem]);

  useCrmRefresh(async () => {
    const list = await loadChannels();
    if (!active || !naTela) return;
    const atual = list.find((c) => c.id === active);
    // Sem não lidas, com a mesma mensagem mais nova e sem edição, exclusão nem reação: a escrita foi em outro
    // lugar do CRM (ou em outra conversa).
    const tela = agora.current.pagina;
    if (
      !atual ||
      (atual.unread === 0 &&
        atual.lastMessageAt === vistoAte.current[active] &&
        tela.canal === active &&
        atual.rev === tela.rev)
    )
      return;
    await loadMessages(active, atual.unread > 0);
  });

  /** Caixa de texto de uma linha que cresce ao digitar (até ~6 linhas). */
  const ajustarAltura = () => {
    const el = campo.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  };

  const cursorNoFim = () => {
    const el = campo.current;
    if (!el) return;
    el.setSelectionRange(el.value.length, el.value.length);
    el.scrollTop = el.scrollHeight;
  };
  /** Troca o que está no campo (texto e menção) e põe o cursor no fim, já com o teclado aberto. */
  const porNoCampo = (valor: string, lead: Mencao | null, focar: boolean) => {
    setTexto(valor);
    setMention(lead);
    requestAnimationFrame(ajustarAltura);
    if (focar) requestAnimationFrame(cursorNoFim);
  };
  /** O texto volta para o campo, com o original em cima; o que estava escrito fica guardado. */
  function comecarEdicao(m: Mensagem) {
    const rascunho = editando?.rascunho ?? { texto, mention, respondendo };
    // O foco sai no próprio toque: depois disso o iPhone não abre o teclado.
    flushSync(() => {
      setBuscando(false);
      setEditando({ m, rascunho });
      setRespondendo(null);
      porNoCampo(m.body, m.lead, false);
    });
    campo.current?.focus({ preventScroll: true });
    // O texto já está no campo: o cursor não espera o próximo quadro, senão a primeira tecla sai no lugar errado.
    ajustarAltura();
    cursorNoFim();
    acertarRolagem();
  }
  /** Sai da edição (salva, cancelada ou trocando de conversa) e devolve o rascunho ao campo. */
  function sairDaEdicao(focar = true) {
    const ed = agora.current.editando;
    if (!ed) return;
    setEditando(null);
    setRespondendo(ed.rascunho.respondendo);
    porNoCampo(ed.rascunho.texto, ed.rascunho.mention, focar);
  }
  /** A faixa "Respondendo a" sobe na cápsula, com o cursor no campo. O que estava escrito fica. */
  function responder(id: number) {
    const m = agora.current.pagina.messages.find((x) => x.id === id);
    if (!m) return;
    flushSync(() => {
      setMenu(null);
      setBuscando(false);
      sairDaEdicao();
      setRespondendo(citar(m));
    });
    // Como na edição: o foco sai no próprio gesto, senão o iPhone não abre o teclado.
    campo.current?.focus({ preventScroll: true });
  }
  // A original editada aparece com o texto novo também na faixa.
  const original = respondendo && pagina.messages.find((m) => m.id === respondendo.id);
  const citada = original ? citar(original) : respondendo;

  /** As reações vão uma de cada vez, na ordem dos toques; na tela, a última já aparece. */
  const filaDeReacoes = useRef<Promise<unknown>>(Promise.resolve());
  /** Por mensagem, enquanto há toque na fila: quantos foram e a reação que está gravada. */
  const toquesNaReacao = useRef(new Map<number, { toques: number; salva: ChatReacao | null }>());
  function reagir(id: number, emoji: ChatReacao) {
    const { canal, messages: lista } = agora.current.pagina;
    const m = lista.find((x) => x.id === id);
    if (!m) return;
    const atual = minhaReacao(m);
    const minha = atual === emoji ? null : emoji;
    const daMsg = toquesNaReacao.current.get(id) ?? { toques: 0, salva: atual };
    toquesNaReacao.current.set(id, daMsg);
    const toque = ++daMsg.toques;
    const mostrar = (qual: ChatReacao | null, rev?: number) => {
      marcarPonto();
      setPagina((p) => reagirNaTela(p, id, qual, rev));
    };
    mostrar(minha);
    /** A resposta só vale se a pessoa não tocou de novo nem trocou de conversa. */
    const vale = () => daMsg.toques === toque && agora.current.pagina.canal === canal;
    const url = `/api/chat/messages/${id}/reaction`;
    filaDeReacoes.current = filaDeReacoes.current.then(async () => {
      try {
        const { rev } = await (minha
          ? clientApi<{ rev: number }>(url, 'PUT', { emoji: minha })
          : clientApi<{ rev: number }>(url, 'DELETE'));
        daMsg.salva = minha;
        if (vale()) mostrar(minha, rev);
      } catch (err) {
        if (vale()) mostrar(daMsg.salva);
        showToast(err instanceof TypeError ? 'Sem conexão' : (err as Error).message);
      }
      if (daMsg.toques === toque) toquesNaReacao.current.delete(id);
    });
  }
  // As bolhas são `memo`: as funções que elas recebem não podem mudar a cada letra digitada.
  const daBolha = useRef({ responder, reagir });
  useEffect(() => {
    daBolha.current = { responder, reagir };
  });
  const aoResponder = useCallback((id: number) => daBolha.current.responder(id), []);
  const aoReagir = useCallback(
    (id: number, emoji: ChatReacao) => daBolha.current.reagir(id, emoji),
    [],
  );
  async function salvarEdicao() {
    const body = texto.trim();
    // Com arquivo, a mensagem pode ficar sem texto.
    if (!editando || (!body && !editando.m.anexo) || editando.indo) return;
    const { m } = editando;
    if (body === m.body && mention?.id === m.lead?.id) return sairDaEdicao();
    setEditando({ ...editando, indo: { body, lead: mention }, erro: undefined });
    try {
      const { rev } = await clientApi<{ rev: number }>(`/api/chat/messages/${m.id}`, 'PATCH', {
        body,
        leadId: mention?.id ?? null,
      });
      const para = { body, lead: mention, editedAt: new Date().toISOString() };
      marcarPonto();
      setPagina((p) => mudarMensagem(p, m.id, para, rev));
      if (agora.current.editando?.m.id === m.id) sairDaEdicao();
      // A prévia da lista não espera o aviso ao vivo.
      void loadChannels().catch(() => undefined);
    } catch (err) {
      // O texto novo fica no campo, com a frase em cima: nada se perde.
      const sumiu = !agora.current.pagina.messages.some((x) => x.id === m.id);
      const erro = sumiu ? 'Essa mensagem foi apagada.' : (err as Error).message;
      setEditando((ed) => (ed?.m.id === m.id ? { m: ed.m, rascunho: ed.rascunho, erro } : ed));
    }
  }
  async function apagar(m: Mensagem) {
    // Alguém já apagou enquanto a pergunta estava aberta: não há mais o que fazer.
    if (!agora.current.pagina.messages.some((x) => x.id === m.id)) return;
    const { rev } = await clientApi<{ rev: number }>(`/api/chat/messages/${m.id}`, 'DELETE');
    if (agora.current.editando?.m.id === m.id) sairDaEdicao(false);
    semOriginal([m.id]);
    marcarPonto();
    setPagina((p) => tirarMensagem(p, m.id, rev));
    void loadChannels().catch(() => undefined);
  }
  /** Outra conversa: fecha o menu e a edição da que estava aberta. */
  function trocar(id: string) {
    setMenu(null);
    if (id !== active) {
      sairDaEdicao(false);
      setRespondendo(null);
      // Só esvazia ao trocar de conversa: a mesma conversa não é buscada de novo pela troca, e
      // ficava vazia no celular.
      setPagina(VAZIA);
    }
    setActive(id);
    abrirConversa();
  }
  const abrirMenu = useCallback(
    (m: { id: number; modo: ModoMenu } | null) => setMenu(m && { ...m, em: Date.now() }),
    [],
  );

  const proximoEnvio = useRef(0);
  const cancelamentos = useRef(new Map<number, AbortController>());
  /** Os arquivos sobem um de cada vez, na ordem; o texto não espera por eles. */
  const fila = useRef<Promise<unknown>>(Promise.resolve());
  const mudarEnvio = (id: number, para: Partial<Envio>) =>
    setEnvios((l) => l.map((x) => (x.id === id ? { ...x, ...para } : x)));
  const tirarEnvio = (id: number) => setEnvios((l) => l.filter((x) => x.id !== id));

  function subir(envio: Envio) {
    const cancelamento = new AbortController();
    cancelamentos.current.set(envio.id, cancelamento);
    let inteiro = 0;
    const agoraVai = () =>
      enviarArquivo(
        envio,
        (pct) => {
          // Um desenho por ponto, não por pacote.
          if (Math.floor(pct * 100) === inteiro) return;
          inteiro = Math.floor(pct * 100);
          mudarEnvio(envio.id, { pct });
        },
        cancelamento.signal,
      );
    const vez = fila.current.then(agoraVai);
    fila.current = vez.catch(() => undefined);
    return vez.finally(() => cancelamentos.current.delete(envio.id));
  }
  async function mandar(envio: Envio) {
    const { canal, body, lead, requestKey, reply } = envio;
    let id: number;
    try {
      ({ id } = envio.arquivo
        ? await subir(envio)
        : await clientApi<{ id: number }>(`/api/chat/channels/${canal}/messages`, 'POST', {
            body,
            requestKey,
            ...(lead ? { leadId: lead.id } : {}),
            ...(reply ? { replyToId: reply.id } : {}),
          }));
    } catch (err) {
      // Sem conexão o navegador lança `TypeError`, com uma frase em inglês.
      const motivo =
        err instanceof EnvioFalhou
          ? err.motivo
          : err instanceof TypeError
            ? undefined
            : (err as Error).message;
      // Apagaram a original no meio do caminho: "Tentar de novo" manda sem a citação.
      const semCitacao = motivo === CHAT_SEM_ORIGINAL ? { reply: null } : {};
      mudarEnvio(envio.id, { falhou: true, motivo, ...semCitacao });
      return;
    }
    // O envio fica na tela até a mensagem de verdade chegar e tomar o lugar dele, na mesma troca.
    setDaqui((d) => ({ ...d, [id]: { chave: envio.id, previa: envio.arquivo?.previa } }));
    mudarEnvio(envio.id, { gravada: id });
    // Já em outra conversa: a mensagem vem com a página quando a pessoa voltar.
    if (agora.current.active !== canal) tirarEnvio(envio.id);
    // O envio já grava o "lido até" no servidor. Sem conexão, o aviso ao vivo busca depois.
    else await loadMessages(canal, false).catch(() => undefined);
  }
  const porNaFila = (novos: Envio[]) => {
    setEnvios((l) => [...l.filter((x) => !novos.some((n) => n.id === x.id)), ...novos]);
    for (const envio of novos) void mandar(envio);
  };
  const tentarDeNovo = (id: number) => {
    const envio = envios.find((x) => x.id === id);
    if (!envio?.falhou) return;
    const createdAt = new Date().toISOString();
    porNaFila([{ ...envio, createdAt, pct: 0, falhou: false, motivo: undefined }]);
  };
  const cancelarEnvio = useCallback((id: number) => {
    cancelamentos.current.get(id)?.abort();
    setEnvios((l) => l.filter((x) => x.id !== id));
  }, []);

  /** Enter antes de a foto ficar pronta: vai assim que ela ficar, e só nesta conversa. */
  const enviarQuandoPronta = useRef<string | null>(null);
  function send(e?: FormEvent<HTMLFormElement>) {
    e?.preventDefault();
    enviarQuandoPronta.current = null;
    if (editando) return void salvarEdicao();
    const body = texto.trim();
    const { itens } = anexos;
    if (!active || (!body && !itens.length)) return;
    const prontos = itens.flatMap((i) => i.pronto ?? []);
    if (prontos.length < itens.length) {
      anexos.semAviso();
      enviarQuandoPronta.current = active;
      return;
    }
    const novo = (arquivo?: Envio['arquivo']): Envio => ({
      id: (proximoEnvio.current -= 1),
      canal: active,
      requestKey: crypto.randomUUID(),
      body: '',
      lead: null,
      createdAt: new Date().toISOString(),
      arquivo,
    });
    // Cada arquivo é uma mensagem; o texto, a menção e a citação vão na primeira.
    const [primeiro, ...outros] = prontos;
    porNaFila([
      { ...novo(primeiro), body, lead: mention, reply: citada },
      ...outros.map((a) => novo(a)),
    ]);
    setTexto('');
    setMention(null);
    setRespondendo(null);
    anexos.limpar();
    requestAnimationFrame(ajustarAltura);
  }
  useEffect(() => {
    if (!enviarQuandoPronta.current) return;
    // Trocou de conversa, foi editar ou uma não abriu: fica na cápsula e quem decide é a pessoa.
    if (enviarQuandoPronta.current !== active || editando || anexos.aviso)
      enviarQuandoPronta.current = null;
    else if (anexos.itens.every((i) => i.pronto)) send();
  });

  const verEmTelaCheia = useCallback((id: number, drive: boolean) => {
    setVisor({ id, drive });
    if (!noPasso(PASSO_VISOR))
      window.history.pushState(
        { ...(noPassoDaConversa() ? { [PASSO_CONVERSA]: true } : {}), [PASSO_VISOR]: true },
        '',
      );
  }, []);
  const fecharVisor = useCallback(() => {
    if (noPasso(PASSO_VISOR)) window.history.back();
    else setVisor(null);
  }, []);
  // A recém-enviada pode trocar de ID com a tela cheia aberta (o link do Drive já abre antes disso).
  const noVisor =
    visor && messages.find((m) => m.id === visor.id || daqui[m.id]?.chave === visor.id);
  useEffect(() => {
    // Apagaram a mensagem com ela em tela cheia.
    if (visor && !noVisor) fecharVisor();
  }, [visor, noVisor, fecharVisor]);

  async function searchLeads(text: string) {
    setQuery(text);
    setFoco(0);
    // O campo aceita "#lead": o # é só a marca da menção, não faz parte do nome.
    const term = text.trim().replace(/^#+/, '').trim();
    const seq = ++searchSeq.current;
    if (term.length < 2) {
      setHits([]);
      setSearchNote('');
      return;
    }
    try {
      const page = await clientApi<{ items: LeadHit[] }>('/api/leads/search', 'POST', {
        search: term,
        pageSize: 5,
      });
      // Resposta de uma digitação antiga não apaga a mais recente.
      if (seq !== searchSeq.current) return;
      setHits(page.items.map(({ id, name }) => ({ id, name })));
      setSearchNote(page.items.length ? '' : 'Nenhum lead encontrado');
    } catch (err) {
      if (seq !== searchSeq.current) return;
      setHits([]);
      setSearchNote((err as Error).message);
    }
  }

  function fecharBusca() {
    searchSeq.current++;
    setBuscando(false);
    setQuery('');
    setHits([]);
    setSearchNote('');
    focarCampo.current = true;
  }
  function mencionar(l: Mencao) {
    setMention(l);
    fecharBusca();
  }

  async function startDm(userId: string) {
    try {
      const { id } = await clientApi<{ id: string }>('/api/chat/dm', 'POST', { userId });
      await loadChannels();
      trocar(id);
      setNova(false);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  /** Do clipe: com mouse o cursor volta ao campo, para escrever e mandar com Enter. */
  const anexar = (arquivos: File[]) => {
    juntarAnexos(arquivos);
    if (window.matchMedia('(pointer: fine)').matches) campo.current?.focus({ preventScroll: true });
  };
  /** Há o que enviar (ou, na edição, o que salvar). */
  const cheio = !!texto.trim() || (editando ? !!editando.m.anexo : anexos.itens.length > 0);
  const termo = query.trim().replace(/^#+/, '').trim();
  // Salvando uma edição: a bolha já mostra o texto novo.
  const { m: emEdicao, indo } = editando ?? {};
  const dias = agrupar(
    emEdicao && indo
      ? messages.map((m) => (m.id === emEdicao.id ? { ...m, ...indo, editedAt: 'agora' } : m))
      : messages,
  );
  const geral = current?.kind === 'GENERAL';
  const aberta = menu ? messages.find((m) => m.id === menu.id) : undefined;
  const pode = aberta && oQueDa(aberta, { meId, geral, lideranca }, menu!.em);
  const itens: ItemDoMenu[] = aberta
    ? [
        { rotulo: 'Responder', icone: icResponder, fazer: () => responder(aberta.id) },
        ...(pode!.editar
          ? [{ rotulo: 'Editar', icone: icLapis, fazer: () => comecarEdicao(aberta) }]
          : []),
        ...(aberta.body
          ? [
              {
                rotulo: 'Copiar texto',
                icone: icCopiar,
                fazer: () =>
                  void navigator.clipboard?.writeText(aberta.body).then(
                    () => showToast('Copiado'),
                    () => undefined,
                  ),
              },
            ]
          : []),
        ...(pode!.apagar
          ? [
              {
                rotulo: 'Apagar',
                icone: icLixo,
                perigo: true,
                fazer: () => setApagando(aberta),
              },
            ]
          : []),
      ]
    : [];
  const fotoConversa = current && !geral ? photos.names[current.name] : undefined;

  return (
    <div className="ch" data-conversa={open || undefined}>
      <section className="ch-lista" aria-label="Lista de conversas">
        <div className="ch-topo">
          <h1>Chat</h1>
          <button
            type="button"
            className="ch-circ ch-vidro"
            aria-label="Nova conversa"
            onClick={() => setNova(true)}
          >
            {icEscrever}
          </button>
        </div>
        <div className="ch-rolalista">
          <PushInvite variante="chat" className="ch-convite" />
          {!naTela && <FormError message={error} />}
          <nav aria-label="Conversas" className="ch-linhas">
            {channels.map((c) => {
              const ult = c.lastMessage;
              const autor = !ult
                ? ''
                : ult.authorId === meId
                  ? 'Você: '
                  : c.kind === 'GENERAL'
                    ? `${ult.authorName}: `
                    : '';
              return (
                <button
                  key={c.id}
                  type="button"
                  className="ch-linha"
                  data-nova={c.unread > 0 || undefined}
                  aria-current={c.id === active && largo ? 'true' : undefined}
                  onClick={() => trocar(c.id)}
                >
                  {c.kind === 'GENERAL' ? (
                    <Canal />
                  ) : (
                    <Avatar
                      name={c.name}
                      photo={photos.names[c.name]}
                      className={`${AVATAR_OUTRO} ch-av`}
                    />
                  )}
                  <span className="ch-meio">
                    <span className="ch-l1">
                      <span className="ch-nm">{c.name}</span>
                      {c.lastMessageAt && (
                        <span className="ch-qd">{quandoNaLista(c.lastMessageAt)}</span>
                      )}
                      {icSeta}
                    </span>
                    {(ult || c.unread > 0) && (
                      <span className="ch-l2">
                        <span className="ch-pv">
                          {autor}
                          {ult?.kind && ICONE_DA_PREVIA[ult.kind]}
                          {ult?.text}
                        </span>
                        {c.unread > 0 && (
                          <span className="ch-selo" aria-label={`${c.unread} não lidas`}>
                            {c.unread}
                          </span>
                        )}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>
      </section>

      <section
        ref={conv}
        className="ch-conv"
        data-own-motion
        onPaste={(e) => {
          // Texto copiado do Word ou do Excel traz também uma imagem: aí quem vale é o texto.
          const arquivos = [...e.clipboardData.files];
          if (!arquivos.length || e.clipboardData.types.includes('text/plain')) return;
          e.preventDefault();
          if (editando || buscando || !active) return;
          juntarAnexos(arquivos);
        }}
        data-menu={aberta ? menu!.modo : undefined}
        aria-label={current ? `Conversa ${current.name}` : 'Conversa'}
      >
        <div
          ref={rola}
          className="ch-rola"
          onScroll={(e) => {
            const el = e.currentTarget;
            colado.current = el.scrollHeight - el.scrollTop - el.clientHeight < PERTO_DO_FIM;
          }}
        >
          <div className="ch-coluna">
            {pagina.hasMore && (
              <button
                ref={antigas}
                type="button"
                className="ch-antigas"
                aria-busy={carregandoAntigas}
                onClick={() => void carregarAntigas()}
              >
                {icRelogio}
                Ver mensagens anteriores
              </button>
            )}
            {dias.map((d) => (
              <div key={d.chave} className="contents">
                <p className="ch-dia">{d.rotulo}</p>
                {d.grupos.map((g) => {
                  const eu = g.autorId === meId;
                  const chave = (m: Mensagem) => daqui[m.id]?.chave ?? m.id;
                  return (
                    <div
                      key={chave(g.mensagens[0]!)}
                      className="ch-grupo"
                      data-eu={eu || undefined}
                      data-menu={g.mensagens.some((m) => m.id === aberta?.id) || undefined}
                    >
                      {!eu && (
                        <Avatar
                          name={g.autor}
                          photo={photos.photos[g.autorId]}
                          className={`${AVATAR_OUTRO} ch-av`}
                        />
                      )}
                      <div className="ch-col">
                        {!eu && geral && <span className="ch-autor">{g.autor}</span>}
                        <ol>
                          {g.mensagens.map((m, i) => (
                            <Bolha
                              key={chave(m)}
                              m={m}
                              cauda={i === g.mensagens.length - 1}
                              menu={m.id === aberta?.id ? menu!.modo : undefined}
                              editando={m.id === emEdicao?.id}
                              piscando={m.id === piscando}
                              previa={daqui[m.id]?.previa}
                              onMenu={abrirMenu}
                              onVer={verEmTelaCheia}
                              onCancelar={cancelarEnvio}
                              meId={meId}
                              onResponder={aoResponder}
                              onReagir={aoReagir}
                              onIr={irPara}
                            />
                          ))}
                        </ol>
                        <PeDoBloco
                          mensagens={g.mensagens}
                          onTentar={tentarDeNovo}
                          onDescartar={tirarEnvio}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
            {naTela && <FormError message={error} />}
          </div>
        </div>
        {aberta && menu!.modo === 'toque' && (
          <div aria-hidden="true" className="ch-veu" onClick={() => setMenu(null)} />
        )}
        <div aria-hidden="true" className="ch-borda topo" />
        <div aria-hidden="true" className="ch-borda base" />

        <header className="ch-cab">
          <button
            type="button"
            className="ch-circ ch-vidro ch-voltar"
            aria-label="Conversas"
            onClick={fecharConversa}
          >
            {icVoltar}
          </button>
          {/* Celular: foto em cima e o nome numa pílula de vidro; tablet e computador: uma pílula só. */}
          <div className="ch-quem ch-vidro">
            {geral ? (
              <Canal />
            ) : (
              current && (
                <Avatar
                  name={current.name}
                  photo={fotoConversa}
                  className={`${AVATAR_OUTRO} ch-av`}
                />
              )
            )}
            <h2 className="ch-nome ch-vidro">{current?.name ?? 'Conversa'}</h2>
          </div>
        </header>

        {buscando && (hits.length > 0 || searchNote) && (
          <div className="ch-menu ch-vidro">
            <h3>Mencionar lead</h3>
            {hits.length > 0 ? (
              <ul>
                {hits.map((l, i) => (
                  <li key={l.id}>
                    <button
                      type="button"
                      data-foco={i === foco || undefined}
                      onMouseDown={manterFoco}
                      onMouseEnter={() => setFoco(i)}
                      onClick={() => mencionar(l)}
                    >
                      <Canal />
                      <span>{destacar(l.name, termo)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p role="status">{searchNote}</p>
            )}
          </div>
        )}

        <form ref={escreve} onSubmit={send} className="ch-escreve">
          {buscando ? (
            <button
              type="button"
              className="ch-circ ch-vidro"
              aria-label="Fechar busca"
              onMouseDown={manterFoco}
              onClick={fecharBusca}
            >
              {icX}
            </button>
          ) : (
            <button
              type="button"
              className="ch-circ ch-vidro"
              aria-label="Mencionar lead"
              onClick={() => setBuscando(true)}
            >
              {icHash}
            </button>
          )}
          <div
            className="ch-capsula ch-vidro"
            data-anexo={(!buscando && (mention || anexos.itens.length > 0)) || undefined}
            data-texto={cheio || undefined}
          >
            {editando && !buscando && (
              <div className="ch-faixa">
                <span className="ch-tx">
                  <b>Editando mensagem</b>
                  {editando.erro ? (
                    <span role="alert" className="ch-erro">
                      {editando.erro}
                    </span>
                  ) : (
                    <span>{rotulo(editando.m)}</span>
                  )}
                </span>
                <span className="ch-dica">Enter salva. Esc cancela.</span>
                <button
                  type="button"
                  className="toque"
                  aria-label="Cancelar edição"
                  onMouseDown={manterFoco}
                  onClick={() => sairDaEdicao()}
                >
                  {icX}
                </button>
              </div>
            )}
            {citada && !editando && !buscando && (
              <div className="ch-faixa">
                <span className="ch-tx">
                  <b>Respondendo a {citada.authorId === meId ? 'você' : citada.authorName}</b>
                  <span>{citada.text}</span>
                </span>
                {citada.kind === 'FOTO' && (
                  <img src={`/api/chat/anexos/${citada.id}/mini`} alt="" decoding="async" />
                )}
                <button
                  type="button"
                  className="toque"
                  aria-label="Cancelar resposta"
                  onMouseDown={manterFoco}
                  onClick={() => setRespondendo(null)}
                >
                  {icX}
                </button>
              </div>
            )}
            {buscando ? (
              <div className="ch-lin">
                <span className="ch-lupa">{icBusca}</span>
                <input
                  className="ch-campo"
                  aria-label="Mencionar lead"
                  value={query}
                  autoComplete="off"
                  autoFocus
                  onChange={(e) => void searchLeads(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      fecharBusca();
                    } else if (e.key === 'ArrowDown' && hits.length) {
                      e.preventDefault();
                      setFoco((f) => (f + 1) % hits.length);
                    } else if (e.key === 'ArrowUp' && hits.length) {
                      e.preventDefault();
                      setFoco((f) => (f - 1 + hits.length) % hits.length);
                    } else if (e.key === 'Enter') {
                      e.preventDefault();
                      const l = hits[foco];
                      if (l) mencionar(l);
                    }
                  }}
                />
              </div>
            ) : (
              <>
                {anexos.aviso && !editando && (
                  <p role="alert" className="ch-recusa">
                    {anexos.aviso}
                  </p>
                )}
                {anexos.itens.length > 0 && !editando && (
                  <Previas
                    itens={anexos.itens}
                    onTirar={(id) => {
                      enviarQuandoPronta.current = null;
                      anexos.tirar(id);
                    }}
                  />
                )}
                {mention && (
                  <div className="ch-anexo">
                    <Canal />
                    <b>{mention.name ?? 'lead restrito'}</b>
                    <button
                      type="button"
                      className="toque"
                      aria-label="Remover menção"
                      onMouseDown={manterFoco}
                      onClick={() => setMention(null)}
                    >
                      {icX}
                    </button>
                  </div>
                )}
                <div className="ch-lin">
                  <textarea
                    ref={campo}
                    name="body"
                    className="ch-campo"
                    aria-label="Mensagem"
                    placeholder={largo && current ? `Mensagem para ${current.name}` : 'Mensagem'}
                    rows={1}
                    maxLength={2000}
                    value={texto}
                    readOnly={!!indo}
                    onChange={(e) => {
                      setTexto(e.target.value);
                      anexos.semAviso();
                      ajustarAltura();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        send();
                      } else if (e.key === 'Escape' && editando && !indo) {
                        e.preventDefault();
                        sairDaEdicao();
                      } else if (e.key === 'Escape' && respondendo) {
                        e.preventDefault();
                        setRespondendo(null);
                      } else if (
                        e.key === 'ArrowUp' &&
                        !texto &&
                        !mention &&
                        !editando &&
                        !respondendo
                      ) {
                        // Como no Telegram: campo vazio, seta para cima edita a última.
                        const m = ultimaMinha(messages, meId, Date.now());
                        if (!m) return;
                        e.preventDefault();
                        comecarEdicao(m);
                      }
                    }}
                  />
                  {!cheio && !editando && (
                    <span className="ch-dica">Enter envia. Shift+Enter pula linha.</span>
                  )}
                  {!editando && <Clipe onArquivos={anexar} />}
                  {cheio && (
                    <button
                      type="submit"
                      className="ch-enviar toque"
                      aria-label={editando ? 'Salvar' : 'Enviar'}
                      onMouseDown={manterFoco}
                      disabled={!active || !!indo}
                    >
                      {editando ? icCheck : icSubir}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </form>
        {soltando && <Soltar />}
      </section>

      {aberta && (
        <ChatMenu
          key={aberta.id}
          id={aberta.id}
          eu={aberta.authorId === meId}
          modo={menu!.modo}
          itens={itens}
          nota={pode!.nota}
          minha={minhaReacao(aberta)}
          onReagir={(emoji) => reagir(aberta.id, emoji)}
          onClose={() => setMenu(null)}
        />
      )}
      {apagando && (
        <ChatApagar
          texto={rotulo(apagando)}
          autor={apagando.authorId === meId ? undefined : apagando.authorName}
          paraQuem={geral ? 'toda a equipe' : `você e para ${current?.name ?? 'a outra pessoa'}`}
          onApagar={() => apagar(apagando)}
          onClose={() => setApagando(null)}
        />
      )}
      {visor && noVisor && (
        <ChatVisor
          fotos={pagina.messages.filter((m) => m.anexo?.tipo === 'FOTO')}
          aberta={noVisor}
          drive={visor.drive}
          meId={meId}
          photos={photos}
          onClose={fecharVisor}
        />
      )}
      {nova && (
        <NovaConversa
          users={users}
          photos={photos}
          onPick={(id) => void startDm(id)}
          onClose={() => setNova(false)}
        />
      )}
    </div>
  );
}
