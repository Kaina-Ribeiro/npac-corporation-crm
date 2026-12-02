'use client';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from 'react';
import { flushSync } from 'react-dom';
import { readPrefs, writePrefs } from '@npac/shared/screen-prefs';
import { rememberPrefs } from '@/lib/screen-prefs';
import { useLatestPrefs } from '@/lib/use-latest-prefs';
import { clientApi } from '@/lib/client-api';
import { agrupar, hora, quandoNaLista } from '@/lib/chat-format';
import {
  atrasada,
  juntarAntigas,
  juntarPagina,
  mudarMensagem,
  oQueDa,
  tirarMensagem,
  ultimaMinha,
  VAZIA,
  type Mensagem,
  type Pagina,
  type PaginaDaApi,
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
import {
  Canal,
  icBusca,
  icCheck,
  icCopiar,
  icEscrever,
  icHash,
  icLapis,
  icLixo,
  icRelogio,
  icSeta,
  icSubir,
  icVoltar,
  icX,
} from './chat-icons';

export type { ChatUser };
export type Channel = {
  id: string;
  kind: 'GENERAL' | 'DM';
  name: string;
  unread: number;
  /** Sobe a cada mensagem editada ou apagada na conversa (NPAC-102). */
  rev: number;
  lastMessageAt: string | null;
  /** Começo da última mensagem (decisão 2A), só das conversas que a pessoa lê. */
  lastMessage?: { authorId: string; authorName: string; text: string } | null;
};
type LeadHit = { id: string; name: string };
/** Menção na cápsula; sem nome = lead que a pessoa não enxerga (mensagem própria em edição). */
type Mencao = NonNullable<Mensagem['lead']>;
/** Mensagem em edição e o que estava escrito no campo antes dela. */
type Edicao = {
  m: Mensagem;
  rascunho: { texto: string; mention: Mencao | null };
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
const noPassoDaConversa = () =>
  !!(window.history.state as Record<string, unknown> | null)?.[PASSO_CONVERSA];

/** Horário da mensagem mais nova da página: o mesmo valor que a lista traz em `lastMessageAt`. */
const maisNova = (list: Mensagem[]) =>
  list.reduce<string | null>((at, m) => (at && at > m.createdAt ? at : m.createdAt), null);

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
 * lida ou, pelo `rev`, alguma editada ou apagada (NPAC-102).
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
  const messages = pagina.messages;
  const [carregandoAntigas, setCarregandoAntigas] = useState(false);
  const [error, setError] = useState<string>();
  const [texto, setTexto] = useState('');
  const [mention, setMention] = useState<Mencao | null>(null);
  const [menu, setMenu] = useState<{ id: number; modo: ModoMenu; em: number } | null>(null);
  const [editando, setEditando] = useState<Edicao | null>(null);
  const [apagando, setApagando] = useState<Mensagem | null>(null);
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
    const aoVoltar = () => setOpen(noPassoDaConversa());
    window.addEventListener('popstate', aoVoltar);
    return () => window.removeEventListener('popstate', aoVoltar);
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
      marcarPonto();
      setPagina((prev) => juntarPagina(prev, page, id));
      vistoAte.current[id] = maisNova(page.messages);
      const last = page.messages.at(-1)?.id;
      if (marcar && last) {
        await clientApi(`/api/chat/channels/${id}/read`, 'POST', { lastReadId: last });
        setChannels((list) => list.map((c) => (c.id === id ? { ...c, unread: 0 } : c)));
      }
    },
    [marcarPonto],
  );

  /** Decisão 1A: as anteriores chegam sozinhas ao rolar até o topo, sem a tela pular. */
  const carregarAntigas = useCallback(async () => {
    const { active: id, pagina: atual } = agora.current;
    const primeira = atual.messages.find((m) => m.id > 0)?.id;
    if (!id || !atual.hasMore || !primeira || carregandoAntigas) return;
    setCarregandoAntigas(true);
    try {
      const page = await clientApi<PaginaDaApi>(
        `/api/chat/channels/${id}/messages?before=${primeira}`,
      );
      if (agora.current.active !== id) return;
      marcarPonto();
      setPagina((prev) => juntarAntigas(prev, page));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCarregandoAntigas(false);
    }
  }, [carregandoAntigas, marcarPonto]);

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
    if (ponto?.noFim || (chegou && (colado.current || nova.authorId === meId))) {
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

  // Altura da caixa de escrever (cresce com o texto e a menção): o fim da lista fica acima dela.
  useEffect(() => {
    const form = escreve.current;
    const pane = conv.current;
    if (!form || !pane) return;
    const obs = new ResizeObserver(() => {
      pane.style.setProperty('--ch-escreve', `${form.offsetHeight}px`);
      acertarRolagem();
    });
    obs.observe(form);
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
    // Sem não lidas, com a mesma mensagem mais nova e sem edição nem exclusão: a escrita foi em outro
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

  /** Troca o que está no campo (texto e menção) e põe o cursor no fim, já com o teclado aberto. */
  const porNoCampo = (valor: string, lead: Mencao | null, focar: boolean) => {
    setTexto(valor);
    setMention(lead);
    requestAnimationFrame(ajustarAltura);
    if (!focar) return;
    requestAnimationFrame(() => {
      campo.current?.setSelectionRange(valor.length, valor.length);
      if (campo.current) campo.current.scrollTop = campo.current.scrollHeight;
    });
  };
  /** O texto volta para o campo, com o original em cima; o que estava escrito fica guardado. */
  function comecarEdicao(m: Mensagem) {
    const rascunho = editando?.rascunho ?? { texto, mention };
    // O foco sai no próprio toque: depois disso o iPhone não abre o teclado.
    flushSync(() => {
      setBuscando(false);
      setEditando({ m, rascunho });
      porNoCampo(m.body, m.lead, true);
    });
    campo.current?.focus({ preventScroll: true });
    acertarRolagem();
  }
  /** Sai da edição (salva, cancelada ou trocando de conversa) e devolve o rascunho ao campo. */
  function sairDaEdicao(focar = true) {
    const ed = agora.current.editando;
    if (!ed) return;
    setEditando(null);
    porNoCampo(ed.rascunho.texto, ed.rascunho.mention, focar);
  }
  async function salvarEdicao() {
    const body = texto.trim();
    if (!editando || !body || editando.indo) return;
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
    marcarPonto();
    setPagina((p) => tirarMensagem(p, m.id, rev));
    void loadChannels().catch(() => undefined);
  }
  /** Outra conversa: fecha o menu e a edição da que estava aberta. */
  function trocar(id: string) {
    setMenu(null);
    if (id !== active) {
      sairDaEdicao(false);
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

  async function send(e?: FormEvent<HTMLFormElement>) {
    e?.preventDefault();
    if (editando) return salvarEdicao();
    const body = texto.trim();
    if (!body || !active) return;
    const draft: Mensagem = {
      id: -Date.now(),
      authorId: meId,
      authorName: 'Você',
      body,
      createdAt: new Date().toISOString(),
      lead: mention,
    };
    setPagina((p) => ({ ...p, messages: [...p.messages, draft] }));
    setTexto('');
    setMention(null);
    requestAnimationFrame(ajustarAltura);
    try {
      const { id } = await clientApi<{ id: number }>(
        `/api/chat/channels/${active}/messages`,
        'POST',
        {
          body,
          ...(draft.lead ? { leadId: draft.lead.id } : {}),
        },
      );
      // O rascunho fica na tela até a mensagem real chegar e tomar o lugar dele, na mesma troca
      // (antes ele saía aqui e a mensagem sumia até a busca voltar).
      setPagina((p) => ({
        ...p,
        messages: p.messages.map((x) => (x.id === draft.id ? { ...x, gravada: id } : x)),
      }));
      // O envio já grava o "lido até" no servidor.
      await loadMessages(active, false);
    } catch (err) {
      setPagina((p) => ({
        ...p,
        messages: p.messages.map((x) => (x.id === draft.id ? { ...x, failed: true } : x)),
      }));
      setError((err as Error).message);
    }
  }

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
        ...(pode!.editar
          ? [{ rotulo: 'Editar', icone: icLapis, fazer: () => comecarEdicao(aberta) }]
          : []),
        {
          rotulo: 'Copiar texto',
          icone: icCopiar,
          fazer: () =>
            void navigator.clipboard?.writeText(aberta.body).then(
              () => showToast('Copiado'),
              () => undefined,
            ),
        },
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
                  const fim = g.mensagens.at(-1)!;
                  return (
                    <div
                      key={g.mensagens[0]!.id}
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
                              key={m.id}
                              m={m}
                              cauda={i === g.mensagens.length - 1}
                              menu={m.id === aberta?.id ? menu!.modo : undefined}
                              editando={m.id === emEdicao?.id}
                              onMenu={abrirMenu}
                            />
                          ))}
                        </ol>
                        {fim.failed ? (
                          <p className="ch-falhou">Não enviada</p>
                        ) : (
                          <span className="ch-hora">{hora(fim.createdAt)}</span>
                        )}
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

        <form ref={escreve} onSubmit={(e) => void send(e)} className="ch-escreve">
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
            data-anexo={(!buscando && mention) || undefined}
            data-texto={texto.trim() ? true : undefined}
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
                    <span>{editando.m.body}</span>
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
                      ajustarAltura();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void send();
                      } else if (e.key === 'Escape' && editando && !indo) {
                        e.preventDefault();
                        sairDaEdicao();
                      } else if (e.key === 'ArrowUp' && !texto && !mention && !editando) {
                        // Como no Telegram: campo vazio, seta para cima edita a última.
                        const m = ultimaMinha(messages, meId, Date.now());
                        if (!m) return;
                        e.preventDefault();
                        comecarEdicao(m);
                      }
                    }}
                  />
                  {texto.trim() ? (
                    <button
                      type="submit"
                      className="ch-enviar toque"
                      aria-label={editando ? 'Salvar' : 'Enviar'}
                      onMouseDown={manterFoco}
                      disabled={!active || !!indo}
                    >
                      {editando ? icCheck : icSubir}
                    </button>
                  ) : (
                    !editando && (
                      <span className="ch-dica">Enter envia. Shift+Enter pula linha.</span>
                    )
                  )}
                </div>
              </>
            )}
          </div>
        </form>
      </section>

      {aberta && (
        <ChatMenu
          key={aberta.id}
          id={aberta.id}
          eu={aberta.authorId === meId}
          modo={menu!.modo}
          itens={itens}
          nota={pode!.nota}
          onClose={() => setMenu(null)}
        />
      )}
      {apagando && (
        <ChatApagar
          texto={apagando.body}
          autor={apagando.authorId === meId ? undefined : apagando.authorName}
          paraQuem={geral ? 'toda a equipe' : `você e para ${current?.name ?? 'a outra pessoa'}`}
          onApagar={() => apagar(apagando)}
          onClose={() => setApagando(null)}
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
