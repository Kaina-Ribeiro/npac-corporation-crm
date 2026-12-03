/**
 * Versão no rodapé e novidades para a equipe (NPAC-77, spec
 * `docs/superpowers/specs/2026-11-25-npac-77-versao-e-novidades-design.md`). Sem zod: lido no
 * cliente (`@npac/shared/novidades`).
 *
 * Como escrever uma entrada: o PR com mudança que a equipe vê acrescenta uma entrada no **topo** de
 * `NOVIDADES` (a mais nova primeiro), em português simples, sem nome de cliente, e-mail ou
 * telefone. `id` único e estável (nunca reaproveite nem renomeie: é o "já vi" das contas). PR só com
 * mudança interna não mexe aqui (a janela não abre, só o número do rodapé muda).
 */
import type { Area } from './cargos.js';

/** Quem vê. A Diretoria vê tudo. */
export type Publico =
  | 'todos'
  /** Quem tem o comercial (vínculo na área COMERCIAL). */
  | 'comercial'
  /** SDR e liderança do comercial (Head). */
  | 'sdr'
  /** Closer e liderança do comercial (Head). */
  | 'closer'
  /** Quem abre o Acompanhamento (vínculo na área). */
  | 'acompanhamento'
  /** Admin do Acompanhamento (selo). */
  | 'acompanhamento-admin';

export type TipoNovidade = 'novo' | 'melhorou' | 'corrigido' | 'acao';

export type IconeNovidade =
  | 'versao'
  | 'chart'
  | 'tag'
  | 'phone'
  | 'send'
  | 'list'
  | 'chat'
  | 'bell'
  | 'cash'
  | 'check'
  | 'trash'
  | 'bolt'
  | 'tablet'
  | 'calendar'
  | 'search'
  | 'filter'
  | 'user'
  | 'growth'
  | 'box';

export type Novidade = {
  /** Único e estável: é o que fica gravado em `user.novidades_vista`. */
  id: string;
  /** Dia da atualização (AAAA-MM-DD, Brasília). A janela agrupa por data (S1). */
  data: string;
  para: readonly Publico[];
  /** Recorte dentro do módulo: só esses perfis do Acompanhamento (a Diretoria vê mesmo assim). */
  perfis?: readonly string[];
  /** Recorte dentro do comercial: só esses cargos (SDR, CLOSER, HEAD). */
  cargos?: readonly string[];
  tipo: TipoNovidade;
  icone: IconeNovidade;
  titulo: string;
  texto: string;
  /** Onde fica na tela, em palavras ("Acompanhamento → Dashboard"). */
  onde: string;
  /** Link interno (começa com "/"), quando há uma tela só para abrir. */
  href?: string;
};

/** Quem está olhando: o que vem em `/api/me` (`mestre` + vínculos por área). */
export type PessoaNovidades = {
  mestre: boolean;
  areas: readonly { area: Area; cargo: string | null; head: boolean }[];
};

/** A mais nova primeiro. */
export const NOVIDADES: readonly Novidade[] = [
  {
    id: 'npac-108-closer-remarca',
    data: '2026-12-03',
    para: ['closer'],
    cargos: ['CLOSER'],
    tipo: 'melhorou',
    icone: 'calendar',
    titulo: '“Remarcado”: agora você mesmo põe a nova data',
    texto:
      'Ao marcar “Remarcado” na sua reunião, escolha ali mesmo o novo dia e horário. A nova reunião fica com você, o lead vai para Agendado do Follow e o SDR é avisado. Se o lead já tiver outra reunião depois daquela, o CRM não pergunta.',
    onde: 'Ficha do lead → Reuniões → “Remarcado”',
  },
  {
    id: 'npac-108-closer-que-sai',
    data: '2026-12-03',
    para: ['comercial'],
    cargos: ['HEAD'],
    tipo: 'novo',
    icone: 'user',
    titulo: 'Closer saiu da equipe? Escolha quem assume as reuniões',
    texto:
      'Ao desativar um closer ou trocar o cargo dele, o CRM mostra quantas reuniões marcadas ele tem e pergunta qual closer assume. As reuniões passam na hora, e o novo closer e o SDR são avisados. As que já aconteceram ficam como estão.',
    onde: 'Admin → Usuários',
    href: '/admin',
  },
  {
    id: 'npac-107-remarcado-nova-data',
    data: '2026-12-03',
    para: ['sdr'],
    tipo: 'melhorou',
    icone: 'calendar',
    titulo: '“Remarcado” já pede a nova data',
    texto:
      'Ao marcar “Remarcado” na reunião, escolha ali mesmo o novo dia e o closer. A nova reunião entra na agenda e o lead vai para Agendado do Follow. Se a nova já estiver marcada, o CRM não pergunta de novo.',
    onde: 'Ficha do lead → Reuniões → “Remarcado”',
  },
  {
    id: 'npac-107-reuniao-e-etapa',
    data: '2026-12-03',
    para: ['comercial'],
    tipo: 'melhorou',
    icone: 'calendar',
    titulo: 'Cancelou a reunião? O lead não fica mais parado no Agendado',
    texto:
      'Quando a única reunião do lead é cancelada, ele volta sozinho para Em follow-up. E ao mover para Sem Perfil, a reunião marcada é cancelada junto: a tela avisa qual é antes de você confirmar. Quem estava no Agendado só com reunião cancelada foi levado para Em follow-up.',
    onde: 'Ficha do lead → Reuniões e “Mover para”; Pipeline e Leads',
  },
  {
    id: 'npac-107-tarefas-do-novo-sdr',
    data: '2026-12-03',
    para: ['sdr'],
    tipo: 'melhorou',
    icone: 'user',
    titulo: 'Lead trocou de SDR? As tarefas vão junto',
    texto:
      'As tarefas abertas do SDR antigo passam para o novo e aparecem no Hoje dele. As já concluídas e as da liderança ficam como estão. As que tinham ficado com o SDR antigo também foram passadas para o SDR atual do lead.',
    onde: 'Hoje → Tarefas',
    href: '/hoje',
  },
  {
    id: 'npac-105-agendar-pela-ficha',
    data: '2026-12-03',
    para: ['sdr'],
    tipo: 'corrigido',
    icone: 'calendar',
    titulo: 'Agendou a reunião pela ficha? O lead já vai para Agendado',
    texto:
      'Ao usar “Agendar reunião” na ficha, o lead sai sozinho de Criando Relacionamento para Agendado Direto, e de Em follow-up para Agendado do Follow. Antes ele ficava na etapa antiga. Quem já tinha reunião marcada e ficou para trás foi levado para o Agendado.',
    onde: 'Ficha do lead → Reuniões → “Agendar reunião”',
  },
  {
    id: 'npac-54-dica-acessos',
    data: '2026-12-03',
    para: ['acompanhamento-admin'],
    tipo: 'melhorou',
    icone: 'user',
    titulo: 'Acessos: veja o que cada opção libera',
    texto:
      'Toque em “Acessos” na linha da pessoa: “Carteira” e “Todos os mentorados” aparecem juntas, cada uma com o que libera. Em “Convidar” e nos pedidos de acesso, as duas já ficam abertas.',
    onde: 'Acompanhamento → Configurações → Perfis',
    href: '/acompanhamento/configuracoes?aba=perfis',
  },
  {
    id: 'npac-102-chat-responder-reagir',
    data: '2026-12-02',
    para: ['comercial'],
    tipo: 'novo',
    icone: 'chat',
    titulo: 'Chat: responda uma mensagem e reaja',
    texto:
      'No celular, arraste a mensagem para a esquerda para responder, ou segure nela para escolher uma reação: 👍 ❤️ 😂 🔥 👏 🎉. No computador, passe o mouse na mensagem e use os botões ao lado dela. A resposta mostra a mensagem original em cima; toque nela para ir até lá. Reagir não manda aviso para ninguém.',
    onde: 'Chat → arraste ou segure a mensagem (celular) ou passe o mouse nela (computador)',
    href: '/chat',
  },
  {
    id: 'npac-102-chat-foto-pdf',
    data: '2026-12-02',
    para: ['comercial'],
    tipo: 'novo',
    icone: 'chat',
    titulo: 'Chat: mande foto, print e PDF',
    texto:
      'Toque no clipe, dentro do campo “Mensagem”, e escolha até 5 fotos ou PDFs por vez, com até 20 MB cada. No computador, dá também para colar o print com Ctrl+V ou arrastar o arquivo para a conversa. Vídeo vai pelo link do Google Drive: cole o link na mensagem e ele abre aqui mesmo.',
    onde: 'Chat → clipe no campo “Mensagem”',
    href: '/chat',
  },
  {
    id: 'npac-102-chat-editar-apagar',
    data: '2026-12-02',
    para: ['comercial'],
    tipo: 'novo',
    icone: 'chat',
    titulo: 'Chat: edite e apague a sua mensagem',
    texto:
      'No celular, segure a mensagem; no computador, passe o mouse nela e clique em “…”. Dá para editar e apagar até 48 horas depois do envio. A editada mostra “editada” ao lado do texto, e a apagada some para todos, sem deixar aviso. No Geral, o Head e a Diretoria também podem apagar a mensagem de qualquer pessoa.',
    onde: 'Chat → segure a mensagem (celular) ou clique em “…” (computador)',
    href: '/chat',
  },
  {
    id: 'npac-103-agenda-do-dia-9h',
    data: '2026-12-02',
    para: ['closer'],
    tipo: 'novo',
    icone: 'calendar',
    titulo: 'As reuniões do dia, às 9h da manhã',
    texto:
      'Todo dia às 9h, o closer recebe um aviso só com a hora e o nome de cada reunião dele no dia. Dia sem reunião não tem aviso, e os avisos de 1 hora, 15 minutos e 1 minuto antes continuam. Para receber no celular, toque em “Conectar Telegram” no seu perfil ou ative os avisos no aparelho.',
    onde: 'Meu perfil → “Avisos pelo Telegram” ou “Avisos neste aparelho”',
    href: '/conta/perfil',
  },
  {
    id: 'npac-99-reuniao-do-sdr-da-epoca',
    data: '2026-12-02',
    para: ['sdr'],
    tipo: 'melhorou',
    icone: 'calendar',
    titulo: 'A reunião fica com o SDR que cuidava do lead',
    texto:
      'Quando um lead passa para outro SDR, as reuniões que já aconteceram e o valor delas continuam com quem cuidava do lead na época. Os meses fechados não mudam mais de pessoa. A reunião que ainda vai acontecer vai junto com o lead, para o novo SDR. Quem passou o lead continua vendo o próprio valor, sem o nome do lead. Trocas feitas antes desta atualização ficam como estão.',
    onde: 'Dashboard, Relatórios, Painel comercial e planilhas exportadas',
  },
  {
    id: 'npac-97-meta-e-ritmo',
    data: '2026-12-02',
    para: ['comercial'],
    cargos: ['HEAD'],
    tipo: 'novo',
    icone: 'growth',
    titulo: 'Painel comercial: meta e ritmo do mês',
    texto:
      'Digite a “Meta de ganhos do mês” no Painel comercial: ela salva quando você sai do campo. O bloco “Meta e ritmo do mês” mostra quantos ganhos faltam, a porcentagem da meta, os dias restantes, o ritmo necessário e o atual, a projeção do mês e a situação, com as mesmas contas da planilha de controle. Cada mês tem a sua meta, e ela vale para toda a equipe.',
    onde: 'Menu → “Painel comercial” → “Meta e ritmo do mês”',
    href: '/relatorios/painel',
  },
  {
    id: 'npac-100-aviso-1h-closer',
    data: '2026-12-02',
    para: ['closer'],
    tipo: 'melhorou',
    icone: 'bell',
    titulo: 'Aviso da reunião também 1 hora antes',
    texto:
      'O closer da reunião agora é avisado 1 hora antes, além dos avisos de 15 minutos e de 1 minuto. Para receber no celular, toque em “Conectar Telegram” no seu perfil ou ative os avisos no aparelho.',
    onde: 'Meu perfil → “Avisos pelo Telegram” ou “Avisos neste aparelho”',
    href: '/conta/perfil',
  },
  {
    id: 'npac-94-planilha-de-exemplo',
    data: '2026-12-02',
    para: ['sdr'],
    tipo: 'melhorou',
    icone: 'list',
    titulo: 'Planilha de exemplo para importar leads',
    texto:
      'Em Leads, toque em “Importar” e depois em “Baixar planilha de exemplo”. A aba “Exemplo” mostra três pessoas preenchidas; preencha a aba “Leads” e envie a planilha na mesma tela. O exemplo não entra no CRM.',
    onde: 'Leads → “Importar” → “Baixar planilha de exemplo”',
    href: '/leads/importar',
  },
  {
    id: 'npac-101-aviso-troca-de-etapa',
    data: '2026-12-02',
    para: ['sdr'],
    tipo: 'melhorou',
    icone: 'bell',
    titulo: 'Aviso quando o closer muda a etapa do seu lead',
    texto:
      'Quando o closer muda a etapa de um lead seu, você recebe o aviso no sino, no celular e no Telegram, como já acontece com as notas e o resultado da reunião.',
    onde: 'Sino de avisos',
  },
  {
    id: 'npac-98-no-show-dia-da-reuniao',
    data: '2026-12-02',
    para: ['comercial'],
    tipo: 'melhorou',
    icone: 'calendar',
    titulo: 'No-show conta no dia da reunião',
    texto:
      'A quantidade de “No-show” agora conta no dia em que a reunião estava marcada, e não no dia em que o resultado foi anotado. Uma reunião de 30/11 com o no-show anotado em 01/12 entra em novembro. O “Comparecimento” segue a mesma data, então os números de meses anteriores podem mudar. As remarcadas continuam no dia em que foram anotadas.',
    onde: 'Dashboard, Relatórios e planilhas exportadas',
  },
  {
    id: 'npac-98-closer-proprio-lead',
    data: '2026-12-02',
    para: ['sdr', 'closer'],
    tipo: 'melhorou',
    icone: 'cash',
    titulo: 'SDR e Closer: o próprio lead não soma no valor a receber',
    texto:
      'Para quem é SDR e Closer: quando você faz a reunião ou a venda de um lead seu, ela conta nos números, mas não soma no “Valor a receber por reunião realizada” nem no “Valor a receber por venda feita”. Vale também para os meses anteriores. Se o closer for outra pessoa, você recebe como antes.',
    onde: 'Dashboard → “Valor a receber” e Relatórios',
  },
  {
    id: 'npac-97-painel-por-sdr',
    data: '2026-12-02',
    para: ['comercial'],
    cargos: ['HEAD'],
    tipo: 'novo',
    icone: 'chart',
    titulo: 'Painel comercial: Por SDR',
    texto:
      'O bloco “Por SDR” do Painel comercial mostra, para cada SDR, as reuniões feitas por perfil, ganhos, no show, as porcentagens e o valor a pagar pelas reuniões, com a linha “Total”. Também traz o “Custo do SDR por venda” (valor das reuniões mais a renda extra, dividido pelos ganhos) e a “Participação nas vendas”. Embaixo de cada número, em cinza, fica o mês anterior.',
    onde: 'Menu → “Painel comercial” → “Por SDR”',
    href: '/relatorios/painel',
  },
  {
    id: 'npac-97-no-show-marcadas',
    data: '2026-12-02',
    para: ['comercial'],
    tipo: 'melhorou',
    icone: 'chart',
    titulo: 'No-show agora é das reuniões marcadas',
    texto:
      'O “No-show” em porcentagem passou a ser os no-shows divididos por todas as reuniões marcadas no período, pela data da reunião, como na planilha de controle. Vale no Dashboard, em Relatórios e nas planilhas exportadas, por isso o número pode mudar. O “Comparecimento” continua comparando só as realizadas com os no-shows, então os dois não somam mais 100%.',
    onde: 'Dashboard → “Funil” e Relatórios',
  },
  {
    id: 'npac-97-painel-comercial',
    data: '2026-12-02',
    para: ['comercial'],
    cargos: ['HEAD'],
    tipo: 'novo',
    icone: 'chart',
    titulo: 'Painel comercial',
    texto:
      'No menu, logo abaixo de Relatórios, toque em “Painel comercial” para ver as contas da planilha de controle: reuniões marcadas e feitas, ganhos, perdas, no show e conversão do mês contra o mês anterior, por closer, por origem e por perfil. Escolha outro mês no campo “Mês”. No celular, ele fica em “Mais”.',
    onde: 'Menu → “Painel comercial” (no celular, “Mais”)',
    href: '/relatorios/painel',
  },
  {
    id: 'npac-96-boleto-sem-renda',
    data: '2026-12-02',
    para: ['sdr', 'closer'],
    tipo: 'melhorou',
    icone: 'cash',
    titulo: 'Venda no boleto não dá renda extra',
    texto:
      'Ao marcar a venda, escolha a “Forma de pagamento”. No boleto, a venda conta, mas sem a renda extra do SDR (fica o valor da reunião realizada); quando o closer registra a venda, vale a forma que ele escolher. As vendas no boleto já registradas saíram do “Valor a receber por venda feita”.',
    onde: 'Ficha do lead → “Marcar venda”',
  },
  {
    id: 'npac-94-importar-leads',
    data: '2026-12-01',
    para: ['sdr'],
    tipo: 'novo',
    icone: 'list',
    titulo: 'Importar leads de uma planilha',
    texto:
      'Em Leads, toque em “Importar” e escolha a planilha (Excel ou CSV): só Nome e Telefone são obrigatórios. Antes de entrar, o CRM mostra quantos são novos e quantos já estão no CRM. Os leads vão para Criando Relacionamento e aparecem no seu Hoje. “Baixar modelo” traz a planilha pronta.',
    onde: 'Leads → “Importar”',
    href: '/leads/importar',
  },
  {
    id: 'npac-95-relatorio-sdr',
    data: '2026-12-01',
    para: ['sdr'],
    tipo: 'novo',
    icone: 'chart',
    titulo: 'Relatório do SDR em Excel',
    texto:
      'Em Relatórios, “Exportar meu relatório (Excel)” baixa o mês em blocos: resumo, leads por perfil, reuniões, vendas por produto, conversão e o que você tem a receber. A aba “Conferência dos ganhos” mostra cada reunião e cada venda que entrou no valor. A liderança baixa o de um SDR ou o da equipe toda.',
    onde: 'Relatórios → “Exportar relatório”',
    href: '/relatorios',
  },
  {
    id: 'npac-92-lembrete-abre-lead',
    data: '2026-12-01',
    para: ['comercial'],
    tipo: 'melhorou',
    icone: 'bell',
    titulo: 'Lembrete de reunião abre o lead',
    texto:
      'Tocar no lembrete de reunião, no celular ou em “Abrir no CRM” no Telegram, agora abre a ficha do lead. No topo estão o “WhatsApp”, para mandar a confirmação, e o “Confirmação enviada”, para registrar.',
    onde: 'Lembrete de reunião → ficha do lead',
  },
  {
    id: 'npac-91-no-show',
    data: '2026-12-01',
    para: ['comercial'],
    tipo: 'melhorou',
    icone: 'calendar',
    titulo: 'No-show pede o próximo passo',
    texto:
      'Ao marcar “No-show”, escolha o que vem agora: “Novo follow-up” (com a data), “Remarcar reunião” ou “Lead perdido”, e o lead vai para a etapa certa. A coluna No-show saiu do Pipeline: quem estava nela foi para Em follow-up, e o card mostra “No-show” com o dia. Depois de “Realizada”, o “Mover para” já abre.',
    onde: 'Ficha do lead → Reuniões e Hoje',
  },
  {
    id: 'npac-92-abrir-no-crm',
    data: '2026-12-01',
    para: ['todos'],
    tipo: 'corrigido',
    icone: 'send',
    titulo: '“Abrir no CRM” do Telegram leva ao aviso',
    texto:
      'O botão “Abrir no CRM” dos avisos no Telegram agora leva à tela do aviso. Se pedir o login, entre uma vez: depois dele, você cai direto no aviso, e não mais na tela inicial.',
    onde: 'Telegram → “Abrir no CRM”',
  },
  {
    id: 'npac-93-todos-aparelhos',
    data: '2026-12-01',
    para: ['todos'],
    tipo: 'corrigido',
    icone: 'bell',
    titulo: 'Avisos em todos os seus aparelhos',
    texto:
      'Os avisos agora chegam em todos os celulares e computadores em que você ativou, também em dois iPhones. Se um aparelho parou de receber, abra o CRM nele e toque em “Ativar avisos”.',
    onde: 'Meu perfil → Avisos neste aparelho',
    href: '/conta/avisos',
  },
  {
    id: 'npac-90-sdr-e-closer',
    data: '2026-11-30',
    para: ['comercial'],
    cargos: ['HEAD'],
    tipo: 'novo',
    icone: 'user',
    titulo: 'SDR e Closer na mesma pessoa',
    texto:
      'Em Admin → Usuários, o SDR agora tem a caixa “Atua como Closer” e o Closer, “Atua como SDR”. Marcada, a pessoa cadastra e agenda nos leads dela, faz reuniões e registra as vendas dela, sem virar Head nem ver os leads dos outros. Nos leads dela, ganha como SDR a reunião realizada e a renda extra da venda.',
    onde: 'Admin → Usuários',
    href: '/admin?aba=usuarios',
  },
  {
    id: 'npac-83-primeira-reuniao',
    data: '2026-11-30',
    para: ['comercial'],
    tipo: 'melhorou',
    icone: 'chart',
    titulo: 'Reunião realizada conta uma vez por lead',
    texto:
      'O valor por reunião realizada e o número de “Reuniões realizadas” contam só a primeira reunião realizada de cada lead, no dia da reunião, também nos meses que já passaram. Se o lead tem reunião que já passou sem resultado, “A reunião já aconteceu” pede para marcar essa reunião antes.',
    onde: 'Dashboard, Relatórios e ficha do lead → Reuniões',
    href: '/dashboard',
  },
  {
    id: 'npac-89-selo-confirmacao',
    data: '2026-11-30',
    para: ['comercial'],
    cargos: ['HEAD'],
    tipo: 'corrigido',
    icone: 'bell',
    titulo: 'Aviso de confirmação só quando dava para confirmar',
    texto:
      'Reunião cadastrada depois do horário de confirmar não mostra mais “1 h: não confirmada” nem “15 min: não confirmada”. O aviso fica só para quando o SDR tinha como confirmar.',
    onde: 'Ficha do lead → Reuniões',
  },
  {
    id: 'npac-88-outro-mes',
    data: '2026-11-30',
    para: ['comercial'],
    tipo: 'novo',
    icone: 'calendar',
    titulo: 'Ver um mês que já passou no Dashboard',
    texto:
      'No topo do Dashboard, ao lado de Hoje, 7 dias e o mês atual, toque em “Outro mês” e escolha o mês. Os quadros mostram o mês inteiro, comparando com o mês anterior. No dia seguinte, o Dashboard volta a abrir no mês atual.',
    onde: 'Dashboard → “Outro mês”',
    href: '/dashboard',
  },
  {
    id: 'npac-87-ligacoes',
    data: '2026-11-30',
    para: ['sdr'],
    tipo: 'novo',
    icone: 'phone',
    titulo: '“Ligar para a pessoa” leva para Ligações',
    texto:
      'No “Concluir tarefa”, “Ligar para a pessoa” leva o lead para Ligações, e de lá “Agendou reunião” leva para Agendado do Follow. Quem já tem reunião marcada fica onde está, também no “Novo follow-up”. A liderança escolhe a etapa em Admin → Etapas, onde também marca se ela aceita lead sem renda.',
    onde: 'Concluir tarefa e Admin → Etapas',
  },
  {
    id: 'npac-85-lead-perdido',
    data: '2026-11-30',
    para: ['sdr'],
    tipo: 'novo',
    icone: 'check',
    titulo: '“Lead perdido” no Concluir tarefa',
    texto:
      'No “Concluir tarefa” tem a opção “Lead perdido”. O lead vai para Sem Perfil sem pedir o motivo, e a reunião marcada dele é cancelada.',
    onde: 'Hoje e ficha do lead → Tarefas → “Concluir”',
  },
  {
    id: 'npac-86-sem-renda-follow',
    data: '2026-11-30',
    para: ['sdr'],
    tipo: 'melhorou',
    icone: 'list',
    titulo: 'Lead sem renda vai para Em Follow-up',
    texto:
      'Lead em “Descobrindo renda” agora também pode ficar em Em Follow-up e Sem Perfil, no cadastro ou movendo. No “Concluir tarefa”, “Novo follow-up” leva o lead para Em Follow-up. Reunião e venda continuam só depois de informar a renda.',
    onde: 'Novo lead, ficha do lead → “Mover para” e Concluir tarefa',
  },
  {
    id: 'npac-84-reuniao-ja-comecou',
    data: '2026-11-30',
    para: ['sdr'],
    tipo: 'melhorou',
    icone: 'calendar',
    titulo: 'Reunião que já começou',
    texto:
      'Agora dá para cadastrar o lead em Agendado com a reunião que já começou, de qualquer dia. No “Concluir tarefa”, “Agendou reunião” também aceita horário que já passou. Depois, marque Realizada ou No-show, como sempre.',
    onde: 'Leads → Novo lead e Concluir tarefa',
  },
  {
    id: 'npac-79-renovacoes',
    data: '2026-11-26',
    para: ['acompanhamento'],
    perfis: ['ACOMPANHAMENTO'],
    tipo: 'novo',
    icone: 'growth',
    titulo: 'Renovações e gestão',
    texto:
      'A aba nova mostra quem chega ao 12º mês nos próximos 60 dias e como está a conversa de renovação. Para renovar, abra a ficha e toque em “Registrar renovação”: a ficha continua Ativo e ganha mais 12 meses.',
    onde: 'Acompanhamento → Renovações e gestão',
    href: '/acompanhamento/renovacoes',
  },
  {
    id: 'npac-60-cronograma-importacao',
    data: '2026-11-26',
    para: ['acompanhamento-admin'],
    tipo: 'novo',
    icone: 'list',
    titulo: 'Importar a planilha do cronograma',
    texto:
      'Baixe a aba CRONOGRAMA em CSV e escolha o arquivo no card “Planilha do cronograma”. Confira as colunas em dúvida, escolha a ficha de cada uma e toque em “Importar”. Rodar de novo não duplica nada.',
    onde: 'Acompanhamento → Configurações → Importação',
  },
  {
    id: 'npac-60-cronograma-envio',
    data: '2026-11-26',
    para: ['acompanhamento'],
    perfis: ['ACOMPANHAMENTO', 'OPERACAO'],
    tipo: 'novo',
    icone: 'list',
    titulo: 'Cronograma no envio do PME',
    texto:
      'Ao registrar o envio do PME, a janela já traz as experiências, desafios, filmes, livros e EAP que a pessoa ainda não recebeu, nem em outra mentoria. Toque num item para trocar. Cada item vira tarefa do PME e conta na % dele.',
    onde: 'Ficha do mentorado → Jornada → PME atual, ou Fila do dia',
  },
  {
    id: 'npac-60-cronograma-aba',
    data: '2026-11-26',
    para: ['acompanhamento'],
    perfis: ['ACOMPANHAMENTO', 'OPERACAO'],
    tipo: 'novo',
    icone: 'check',
    titulo: 'Aba Cronograma na ficha',
    texto:
      'Tudo o que a pessoa recebeu do cronograma, PME a PME, com Feita, Não feita ou Pendente, contando o que veio de outra mentoria dela.',
    onde: 'Ficha do mentorado → Cronograma',
  },
  {
    id: 'npac-60-cronograma-banco',
    data: '2026-11-26',
    para: ['acompanhamento-admin'],
    tipo: 'novo',
    icone: 'box',
    titulo: 'Banco do cronograma',
    texto:
      'Os itens de cada bloco ficam em Configurações → Cronograma. Toque em “Novo” para incluir e num item para corrigir ou esconder. Item já enviado não se apaga: escondido, sai das sugestões.',
    onde: 'Acompanhamento → Configurações → Cronograma',
  },
  {
    id: 'npac-78-gravacao',
    data: '2026-11-25',
    para: ['acompanhamento'],
    perfis: ['ACOMPANHAMENTO', 'OPERACAO', 'ESPECIALISTA'],
    tipo: 'novo',
    icone: 'calendar',
    titulo: 'Gravação da reunião',
    texto:
      'Na reunião realizada, cole o link da gravação no Google Drive. O vídeo passa a tocar ali mesmo, com “Abrir no Drive” embaixo. Quem for assistir precisa ter acesso ao arquivo no Drive.',
    onde: 'Acompanhamento → Reuniões → abra a reunião',
    href: '/acompanhamento/reunioes',
  },
  {
    id: 'npac-77-versao',
    data: '2026-11-25',
    para: ['todos'],
    tipo: 'novo',
    icone: 'versao',
    titulo: 'Versão do CRM e “O que mudou”',
    texto:
      'No rodapé da barra lateral (no celular, em Mais) aparece a versão do CRM que está no ar. Em “O que mudou” você revê as novidades quando quiser. O ponto dourado avisa que tem novidade que você ainda não viu.',
    onde: 'Barra lateral → rodapé',
  },
  {
    id: 'npac-75-dashboard',
    data: '2026-11-25',
    para: ['acompanhamento'],
    perfis: ['ACOMPANHAMENTO', 'OPERACAO'],
    tipo: 'novo',
    icone: 'chart',
    titulo: 'Onboarding agora é Dashboard, com engajamento',
    texto:
      'No topo: total de mentorados e quantos estão Engajados, Em atenção, Em risco ou Sem marcação, com a % e os nomes de cada grupo (toque no grupo para abrir). O funil das 6 etapas do onboarding continua logo embaixo.',
    onde: 'Acompanhamento → Dashboard',
    href: '/acompanhamento/onboarding',
  },
  {
    id: 'npac-75-engajamento-ficha',
    data: '2026-11-25',
    para: ['acompanhamento'],
    perfis: ['ACOMPANHAMENTO', 'OPERACAO'],
    tipo: 'novo',
    icone: 'tag',
    titulo: 'Engajamento na ficha',
    texto:
      'Depois do Status, o campo Engajamento: Engajado, Em atenção, Em risco ou Sem marcação. Salva ao escolher e vira etiqueta no topo da ficha. Todos começam sem marcação.',
    onde: 'Ficha do mentorado → Inscrição',
  },
  {
    id: 'npac-75-barra-celular',
    data: '2026-11-25',
    para: ['acompanhamento'],
    perfis: ['ACOMPANHAMENTO', 'OPERACAO'],
    tipo: 'melhorou',
    icone: 'phone',
    titulo: 'Barra do celular começa pelo Dashboard',
    texto: 'Agora: Dashboard · Mentorados · + · Reuniões · Fila · Mais. Nenhum atalho saiu.',
    onde: 'Barra de baixo do celular',
  },
  {
    id: 'npac-74-telegram',
    data: '2026-11-25',
    para: ['todos'],
    tipo: 'novo',
    icone: 'send',
    titulo: 'Avisos pelo Telegram',
    texto:
      'Toque em “Conectar Telegram”, depois em “Começar” no bot, e pronto. Os mesmos avisos do celular (lembrete de reunião, sino, Chat, Fila) chegam também no Telegram. Dá para desconectar quando quiser.',
    onde: 'Meu perfil → Avisos pelo Telegram',
    href: '/conta/perfil',
  },
  {
    id: 'npac-76-diagnostico',
    data: '2026-11-25',
    para: ['acompanhamento'],
    perfis: ['ACOMPANHAMENTO', 'OPERACAO', 'ESPECIALISTA'],
    tipo: 'melhorou',
    icone: 'list',
    titulo: 'Diagnóstico na aba Pessoas',
    texto:
      'As 20 perguntas da planilha de diagnóstico, na mesma ordem, com até 3 dívidas e o valor de cada (o total soma sozinho). Embaixo, contato e entrega: WhatsApp, e-mail, pulseira, endereço e foto da família. A aba Momento inicial saiu; nada foi apagado.',
    onde: 'Ficha do mentorado → Pessoas',
  },
  {
    id: 'npac-73-chat-envio',
    data: '2026-11-24',
    para: ['comercial'],
    tipo: 'corrigido',
    icone: 'chat',
    titulo: 'Chat: mensagem não pisca ao enviar',
    texto:
      'A mensagem enviada não some e volta mais. No iPhone, deslizar para voltar fecha a conversa e volta para a lista, em vez de sair do Chat.',
    onde: 'Chat',
    href: '/chat',
  },
  {
    id: 'npac-71-ativar-avisos',
    data: '2026-11-24',
    para: ['todos'],
    tipo: 'acao',
    icone: 'bell',
    titulo: 'Ative os avisos de novo neste aparelho',
    texto:
      'Os avisos do iPhone atrasavam ou sumiam. Consertamos e, para começar do zero, desligamos todos os aparelhos. Toque em “Ativar avisos” no convite que aparece no topo da tela.',
    onde: 'Meu perfil → Avisos neste aparelho',
    href: '/conta/perfil',
  },
  {
    id: 'npac-73-chat-novo',
    data: '2026-11-24',
    para: ['comercial'],
    tipo: 'novo',
    icone: 'chat',
    titulo: 'Chat de cara nova',
    texto:
      'Balões como no iMessage, separação por dia (Hoje, Ontem), prévia da última mensagem na lista e mensagens antigas que carregam ao rolar para cima. “Nova conversa” busca a pessoa pelo nome. Lead citado vira um cartão “Abrir ficha”.',
    onde: 'Chat',
    href: '/chat',
  },
  {
    id: 'npac-72-chat-celular',
    data: '2026-11-24',
    para: ['comercial'],
    tipo: 'corrigido',
    icone: 'phone',
    titulo: 'Chat no celular abre com as mensagens',
    texto:
      'A conversa às vezes abria vazia e as não lidas sumiam sozinhas. Agora abre com as mensagens e só marca como lida o que você viu.',
    onde: 'Chat',
    href: '/chat',
  },
  {
    id: 'npac-70-excluir-registro',
    data: '2026-11-24',
    para: ['acompanhamento-admin'],
    tipo: 'novo',
    icone: 'trash',
    titulo: 'Excluir contato e anotação',
    texto:
      'Na aba Histórico, cada contato e anotação tem “Excluir”, com confirmação. Só a Admin vê o botão. O histórico guarda “Anotação excluída por …”, sem o texto.',
    onde: 'Ficha do mentorado → Histórico',
  },
  {
    id: 'npac-69-listas-rapidas',
    data: '2026-11-24',
    para: ['acompanhamento'],
    perfis: ['ACOMPANHAMENTO', 'OPERACAO', 'ESPECIALISTA'],
    tipo: 'melhorou',
    icone: 'bolt',
    titulo: 'Onboarding e Mentorados mais rápidos',
    texto:
      'O painel do Onboarding e os filtros de mês e semáforo em Mentorados abrem em menos de 0,1 segundo (antes, até meio segundo).',
    onde: 'Acompanhamento → Mentorados',
    href: '/acompanhamento/mentorados',
  },
  {
    id: 'npac-73-tablet',
    data: '2026-11-24',
    para: ['todos'],
    tipo: 'melhorou',
    icone: 'tablet',
    titulo: 'Tablet em pé: barra lateral em ícones',
    texto:
      'Entre 768 e 1023 px a barra lateral fica recolhida, só com os ícones. Um toque abre; escolher a tela recolhe de novo.',
    onde: 'Barra lateral',
  },
  {
    id: 'npac-65-venda-direta',
    data: '2026-11-23',
    para: ['sdr'],
    cargos: ['SDR'],
    tipo: 'novo',
    icone: 'cash',
    titulo: 'Venda direta',
    texto:
      'Vendeu sem reunião, à vista, no cartão ou no boleto? Use “Venda direta” ao lado de “Mover para”: escolha o closer e o produto. A renda extra entra para você; o closer põe o valor.',
    onde: 'Ficha do lead',
  },
  {
    id: 'npac-68-sdr-marca-venda',
    data: '2026-11-23',
    para: ['sdr'],
    cargos: ['SDR'],
    tipo: 'novo',
    icone: 'check',
    titulo: 'Você marca a venda de quem pagou',
    texto:
      'Em Agendou Pagamento, “Marcar venda” fica ao lado de “Mover para”, já com o produto. Sem esperar o closer.',
    onde: 'Ficha do lead → Agendou Pagamento',
  },
  {
    id: 'npac-68-closer-vendas',
    data: '2026-11-23',
    para: ['closer'],
    tipo: 'novo',
    icone: 'cash',
    titulo: 'Vendas que o SDR marcou chegam para você',
    texto:
      'Venda direta ou marcada em Agendou Pagamento vira “Venda a registrar” com o seu nome: você recebe o aviso e põe o valor na ficha. Venda direta é só à vista, cartão ou boleto.',
    onde: 'Hoje → Vendas a registrar',
    href: '/hoje',
  },
  {
    id: 'npac-67-concluir-tarefa',
    data: '2026-11-23',
    para: ['sdr'],
    tipo: 'novo',
    icone: 'check',
    titulo: 'Concluir tarefa pede o próximo passo',
    texto:
      'Ao concluir, conte o que aconteceu e escolha: Agendou reunião, Novo follow-up ou Ligar para a pessoa. O lead já anda sozinho para a etapa certa.',
    onde: 'Hoje e ficha do lead → Tarefas',
    href: '/hoje',
  },
  {
    id: 'npac-65-reuniao-na-etapa',
    data: '2026-11-23',
    para: ['sdr'],
    tipo: 'melhorou',
    icone: 'calendar',
    titulo: 'Agendou Pagamento com a reunião que já aconteceu',
    texto:
      'Sem reunião realizada? Informe ali mesmo quando foi e com qual closer, ao mover ou ao cadastrar.',
    onde: 'Pipeline, lista e ficha do lead',
    href: '/pipeline',
  },
  {
    id: 'npac-63-busca-digitando',
    data: '2026-11-23',
    para: ['comercial'],
    tipo: 'melhorou',
    icone: 'search',
    titulo: 'Busca enquanto você digita',
    texto:
      'Leads e Pipeline buscam enquanto você digita, sem Enter. Apagar o texto traz a lista de volta. Telefone e e-mail continuam só completos.',
    onde: 'Leads e Pipeline',
    href: '/leads',
  },
  {
    id: 'npac-64-coluna-oculta',
    data: '2026-11-23',
    para: ['comercial'],
    tipo: 'corrigido',
    icone: 'search',
    titulo: 'Pipeline acha leads em coluna oculta',
    texto: 'Com texto buscado, a coluna oculta que tem resultado aparece, marcada “Oculta”.',
    onde: 'Pipeline',
    href: '/pipeline',
  },
  {
    id: 'npac-66-filtro-sdr',
    data: '2026-11-23',
    para: ['sdr'],
    cargos: ['SDR'],
    tipo: 'melhorou',
    icone: 'filter',
    titulo: 'Filtro de SDR fica no seu nome',
    texto: 'Em Relatórios, Leads e Pipeline, o filtro de SDR mostra só você.',
    onde: 'Relatórios, Leads e Pipeline',
    href: '/relatorios',
  },
  {
    id: 'npac-56-venda-vira-mentorado',
    data: '2026-11-23',
    para: ['acompanhamento'],
    perfis: ['ACOMPANHAMENTO', 'OPERACAO'],
    tipo: 'novo',
    icone: 'user',
    titulo: 'Venda vira mentorado sozinha',
    texto:
      'Venda de RDV, 2M ou 6M no comercial cria o mentorado em Onboarding, com nome e contato. Ele aparece na Fila da Admin para escolher a responsável. Estorno da venda cancela a inscrição.',
    onde: 'Acompanhamento → Fila',
    href: '/acompanhamento/fila',
  },
  {
    id: 'npac-57-evolucao',
    data: '2026-11-23',
    para: ['acompanhamento'],
    perfis: ['ACOMPANHAMENTO', 'OPERACAO'],
    tipo: 'novo',
    icone: 'growth',
    titulo: 'Aba Evolução',
    texto:
      'Antes → hoje em cartões, Momento inicial × Momento atual com foto, os 4 pilares e as conquistas. “Baixar PDF” gera o relatório para entregar.',
    onde: 'Ficha do mentorado → Evolução',
  },
  {
    id: 'npac-56-envios',
    data: '2026-11-23',
    para: ['acompanhamento'],
    perfis: ['ACOMPANHAMENTO', 'OPERACAO', 'ENVIOS'],
    tipo: 'novo',
    icone: 'box',
    titulo: 'Envios físicos',
    texto:
      'Caixa, presente da família, kit e certificado numa lista só, do pedido à entrega. A Caixa entregue conclui a etapa do onboarding sozinha.',
    onde: 'Acompanhamento → Envios',
    href: '/acompanhamento/envios',
  },
  {
    id: 'npac-62-reuniao-realizada',
    data: '2026-11-23',
    para: ['sdr'],
    tipo: 'novo',
    icone: 'calendar',
    titulo: 'Lançar reunião que já aconteceu',
    texto:
      '“A reunião já aconteceu” na ficha registra uma reunião passada. O valor por reunião conta no dia em que ela aconteceu.',
    onde: 'Ficha do lead → Reuniões',
  },
  {
    id: 'npac-59-pagamento-depois-reuniao',
    data: '2026-11-23',
    para: ['comercial'],
    tipo: 'melhorou',
    icone: 'calendar',
    titulo: 'Agendou Pagamento só depois da reunião',
    texto:
      'Para pôr em Agendou Pagamento, a reunião precisa estar marcada como realizada. Ordem: cadastrou → reunião → realizada → agendou pagamento → pagou.',
    onde: 'Pipeline e ficha do lead',
    href: '/pipeline',
  },
  {
    id: 'npac-59-renda-extra',
    data: '2026-11-23',
    para: ['sdr'],
    cargos: ['SDR'],
    tipo: 'corrigido',
    icone: 'cash',
    titulo: 'Renda extra da venda de Agendou Pagamento',
    texto:
      'A venda registrada a partir de Agendou Pagamento passa a contar como venda sua, com a renda extra do produto (vendas desde 17/11 foram acertadas).',
    onde: 'Dashboard → Valor a receber por venda feita',
    href: '/dashboard',
  },
];

/** A mais nova: o que uma conta nova (ou coluna vazia) grava como "já vi" (S2). */
export const ULTIMA_NOVIDADE: string = NOVIDADES[0]!.id;

const POSICAO = new Map(NOVIDADES.map((n, i) => [n.id, i]));

/** O id existe no arquivo. */
export const novidadeExiste = (id: string): boolean => POSICAO.has(id);

/**
 * Número da versão na tela (D1): a tag no ar sem o "v" e sem `-rc`, `-hf`, `-hf-rc` ou `-rc.N`
 * (a produção roda a última rc, que tem o mesmo número da final). Sem tag (local, e2e) ou fora do
 * formato: "dev".
 */
export function versaoNaTela(tag: string | null | undefined): string {
  const m = /^v?(\d+\.\d+\.\d+)(?:-(?:hf-rc|hf|rc(?:\.\d+)?))?$/.exec((tag ?? '').trim());
  return m ? m[1]! : 'dev';
}

/** A pessoa vê a entrada. A Diretoria vê tudo. */
export function novidadeVisivel(n: Novidade, p: PessoaNovidades): boolean {
  if (p.mestre) return true;
  const comercial = p.areas.find((a) => a.area === 'COMERCIAL');
  const acomp = p.areas.find((a) => a.area === 'ACOMPANHAMENTO');
  const lider = comercial?.cargo === 'HEAD';
  const publico = n.para.some((x) => {
    switch (x) {
      case 'todos':
        return true;
      case 'comercial':
        return !!comercial;
      case 'sdr':
        return comercial?.cargo === 'SDR' || lider;
      case 'closer':
        return comercial?.cargo === 'CLOSER' || lider;
      case 'acompanhamento':
        return !!acomp;
      case 'acompanhamento-admin':
        return !!acomp?.head;
    }
  });
  if (!publico) return false;
  if (n.cargos && !(comercial?.cargo && n.cargos.includes(comercial.cargo))) return false;
  if (n.perfis && !(acomp?.cargo && n.perfis.includes(acomp.cargo))) return false;
  return true;
}

/** Todas as entradas que a pessoa vê, a mais nova primeiro (histórico do "O que mudou"). */
export const novidadesPara = (p: PessoaNovidades, lista: readonly Novidade[] = NOVIDADES) =>
  lista.filter((n) => novidadeVisivel(n, p));

/**
 * O que a pessoa ainda não viu: as entradas visíveis acima de `vista` (id da mais nova que ela
 * viu). Sem `vista` ou id que saiu do arquivo: nada (não despeja o histórico, S2).
 */
export function naoVistas(
  p: PessoaNovidades,
  vista: string | null | undefined,
  lista: readonly Novidade[] = NOVIDADES,
): Novidade[] {
  if (!vista) return [];
  const ate = lista.findIndex((n) => n.id === vista);
  if (ate < 0) return [];
  return lista.slice(0, ate).filter((n) => novidadeVisivel(n, p));
}

/**
 * Marcar "já vi até `ate`" só avança: `ate` precisa existir e ser mais nova que `atual`. Sem
 * `atual` ou com um id que saiu do arquivo, qualquer id existente vale.
 */
export function vistaAvanca(atual: string | null | undefined, ate: string): boolean {
  const novo = POSICAO.get(ate);
  if (novo === undefined) return false;
  const antes = atual ? POSICAO.get(atual) : undefined;
  return antes === undefined || novo < antes;
}
