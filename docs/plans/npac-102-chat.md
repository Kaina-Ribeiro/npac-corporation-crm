# NPAC-102 — Chat parecido com o Telegram

Pedido do Igor (02/12/2026): "melhorar o que puder no chat, editar msg, ter um tempo pra apagar, anexar print,
vídeo, etc, parecido com telegram". Detalhe em `docs/pedidos/caixa.md` (NPAC-102).

**Status por parte**

| Parte | O quê | Status |
|---|---|---|
| Desenho | Telas em 375, 768, 1024 e 1440, claro e escuro (`docs/prototipos/npac-102/`) | ⏳ pronto, espera o ok do Gabriel |
| 1 | Editar e apagar a própria mensagem | ⏳ não começou (só depois do ok) |
| 2 | Foto, vídeo, PDF e print colado | ⏳ não começou (sessão própria, depois da 1) |
| 3 | Responder uma mensagem e reagir | ⏳ não começou (sessão própria, depois da 2) |

**Objetivo:** quem usa o Chat conserta uma mensagem errada, manda um print com Ctrl+V e responde a uma mensagem certa, sem
sair do CRM e sem deixar o Chat pesado no iPhone (NPAC-72).

**Como trabalhar:** uma sessão nova por parte, um PR por parte contra a `release/v0.33` (o merge é da sessão dos PRs)
(`feat/NPAC-102-chat-telegram`, `feat/NPAC-102-chat-anexos`, `feat/NPAC-102-chat-respostas`). Cada parte sobe sozinha e
fica útil sozinha. Teste que falha antes do código.

## Decidido e sugerido

O Igor não deu números. O que está como **sugestão** é nosso e muda com a resposta do Gabriel (dúvidas no fim).

| Regra | Situação |
|---|---|
| Partir do Chat de hoje (NPAC-73), sem tirar nada que o Igor usa | Decidido |
| Conversa privada continua fechada pela RLS, até para a liderança | Decidido |
| Push e Telegram nunca levam o texto da mensagem | Decidido |
| Texto, nome de arquivo e nome de lead nunca em URL, log ou auditoria | Decidido |
| O aviso ao vivo não recarrega a conversa à toa (NPAC-72) | Decidido |
| 48 horas para editar e apagar | Sugestão (dúvida 1) |
| A mensagem apagada some sem deixar aviso | Sugestão (dúvida 2) |
| Head e Diretoria apagam mensagem dos outros no Geral, nunca nas privadas | Sugestão (dúvida 3) |
| Foto e PDF até 20 MB; vídeo até 50 MB | Sugestão (dúvida 4) |
| Parte 3 inteira; seis reações fixas | Sugestão (dúvida 5) |

## Desenho

`docs/prototipos/npac-102/`: `prototipo.html` (usa o `globals.css` e o `chat.css` de verdade), `chat-novo.css` (só o que é
novo; vira a base do CSS de cada parte), `fotografar.mjs`, `pranchas.mjs` e `LEIA-ME.md`.

- **Menu da mensagem.** Com mouse: passar em cima mostra "…" ao lado da bolha, e o botão direito abre o mesmo menu. No
  toque: segurar a bolha (~450 ms); o resto da tela fica atrás de um véu **liso, sem desfoque**, por causa do iPhone antigo.
  Segurar tira a seleção de texto do sistema, por isso existe "Copiar texto".
- **Cores** pelo significado de sempre: dourado = o que está sendo editado, a citação e a sua reação; vermelho = apagar e
  erro; cinza = o resto. O vidro continua só nos controles que flutuam; menus e janelinha são sólidos.
- **O campo não muda de lugar.** O `#` fica onde está; o clipe entra na cápsula, à direita. Edição, resposta e arquivos
  aparecem dentro da própria cápsula, em cima do texto.
- Acerto de acabamento que entra na Parte 1: na bolha própria de duas linhas o rabinho aparece hoje como um quadrado mais
  escuro (`.ch-b.cauda::before`).

---

## Parte 1 — Editar e apagar

### Regras

1. Só quem escreveu edita. Só quem escreveu apaga (mais a liderança no Geral, se a dúvida 3 for B).
2. Prazo contado do envio, no relógio do banco: até 48 h. Editar não renova o prazo. A liderança no Geral apaga sem prazo.
3. O menu da própria mensagem diz até quando ("Dá para editar e apagar até 04/12 às 09:24."). Passado o prazo, só "Copiar
   texto" e "Passou de 48 horas: não dá mais para editar nem apagar."
4. Editada mostra "editada", pequeno, depois do texto. O texto antigo **não fica guardado**: quem apaga um telefone escrito
   por engano espera que ele suma.
5. Editar troca também a menção do lead (trocar, pôr ou tirar). Texto igual e mesma menção: não salva nem marca "editada".
6. Apagar pergunta antes, com o trecho. No Geral: "Ela some para toda a equipe, sem deixar aviso. Não dá para desfazer."
   Na privada: "Ela some para você e para <nome>, …". O texto e a menção saem do banco de verdade; fica só a linha vazia.
7. Editar e apagar **não geram** push, Telegram nem não lida. Apagar uma mensagem ainda não lida diminui a contagem.
8. Editando: Enter salva, Shift+Enter pula linha, Esc ou X cancela e devolve o rascunho que estava no campo. Com o campo
   vazio, a seta para cima abre a edição da última mensagem própria ainda no prazo (só com teclado físico).
9. Se a mensagem passou do prazo ou foi apagada em outro aparelho durante a edição, o texto novo fica no campo e aparece a
   frase do erro; nada se perde.

### Banco (migration com o próximo número livre e `when` maior que o da última da release)

As `0105`, `0106` e `0107` já têm dono (02/12/2026). A migration do Chat é criada por último, e o número é pedido à sessão
que cuida dos PRs e releases **antes** de abrir o PR. Conferir `_journal.json` na hora.

- `chat_messages`: `edited_at timestamptz`, `deleted_at timestamptz`, `rev bigint not null default 0`.
- `chat_channels`: `rev bigint not null default 0`: sobe 1 a cada edição ou exclusão na conversa. Mensagem nova não mexe.
- `chat_body_length` refeito: `deleted_at is null` ⇒ 1 a 2000 caracteres; `deleted_at` preenchido ⇒ corpo vazio e
  `lead_id` nulo. Assim a LGPD (`lgpd_anonymize`, que escreve por `lead_id`) nunca toca numa apagada.
- `npac_app` **continua só com SELECT e INSERT**. Escrita por funções `SECURITY DEFINER`, `search_path` fixo, dono
  `npac_owner`, `EXECUTE` só para `npac_app`:
  - `chat_editar(msg bigint, corpo text, lead uuid)` e `chat_apagar(msg bigint)`.
  - As duas: `app_user_id()` não nulo e ativo, `chat_can_read(channel_id)`, não apagada, autor = quem chama. Caso contrário
    não acham a linha (a API responde 404). Fora do prazo: erro próprio (`P0001` com o código `CHAT_PRAZO`).
  - Travam a linha da conversa (`UPDATE chat_channels SET rev = rev + 1 … RETURNING rev`) e gravam esse número em
    `chat_messages.rev`, na mesma transação.
  - Prazo numa constante só: `chat_prazo()` IMMUTABLE (`interval '48 hours'`), igual a `CHAT_PRAZO_MS` do shared, com teste
    que compara.
- Índice parcial `(channel_id, rev) where rev > 0`.
- Gatilho do canal ao vivo: já existe em `chat_messages` para UPDATE (0062); nada novo.

### API (`apps/api/src/collab/chat.*`)

| Rota | Corpo | Respostas |
|---|---|---|
| `PATCH /chat/messages/:id` | `{ body, leadId: uuid ou null }` | 200 `{ rev }` · 400 lead indisponível · 404 invisível, de outro ou apagada · 409 `CHAT_PRAZO` "Passou de 48 horas: não dá mais para editar." |
| `DELETE /chat/messages/:id` | — | 204 · 404 · 409 `CHAT_PRAZO` "Passou de 48 horas: não dá mais para apagar." |

- `GET /chat/channels`: cada conversa ganha `rev`; não lidas e prévia ignoram as apagadas (conversa em que tudo foi apagado
  fica sem prévia). O mesmo filtro no `chatUnread` de `GET /notifications` (`notifications.ts`), senão o selo não zera.
- `GET /chat/channels/:id/messages`: traz `rev` da conversa e, em cada mensagem, `editedAt`; nunca devolve apagada.
  Com `?rev=N`, traz também `changed` (editadas com `rev > N` que não estão na página) e `removed` (ids apagados com
  `rev > N`). Mais de 200 mudanças: `reset: true`, e a tela fica só com a página nova. O `rev` é lido **antes** das
  mensagens, então no pior caso a tela confere de novo, nunca perde uma mudança.
- Auditoria `chat.message.edited` e `chat.message.deleted` só com o id da mensagem e o tipo da conversa, sem texto e sem lead.

### Tela (`apps/web/components/chat.tsx` e arquivos novos)

- `chat-menu.tsx` (menu, gesto de segurar, teclado) e `chat-apagar.tsx` (`<dialog class="dlg">` com `closeWithMotion`), por
  `next/dynamic`. Nada na casca: o JS de `/leads` está no teto de 150 KB.
- Regras puras em `apps/web/lib/chat-mensagem.ts`: `podeMexer(mensagem, eu, agora)`, `textoDoPrazo`, `juntarMudancas`.
- **Ao vivo sem recarregar à toa:** o efeito que confere a lista passa a rebuscar as mensagens também quando `rev` mudou, com
  `?rev=<o que a tela tem>`. Edição em outra conversa não busca nada. Editar, apagar e "editada" aparecem na hora
  (otimista) e voltam atrás com a frase da API se falhar.
- Quem está lendo mais acima não é puxado para o fim: a posição é mantida pela mensagem do topo, como nas antigas.
- Acessibilidade: "…" é um botão com nome ("Opções da mensagem"), alcançável por Tab; menu com setas, Enter e Esc; o foco
  volta para a mensagem; alvo de 44 px no toque.

### Testes

- `packages/db/test/chat-mensagens.test.ts`: `npac_app` sem UPDATE/DELETE; autor edita e apaga; outro membro, a Diretoria numa
  privada alheia e conta desativada não; 47h59 passa e 48h01 não; apagada fica sem texto e sem lead; `rev` sobe em ordem com
  duas edições ao mesmo tempo; LGPD depois de apagar e depois de editar.
- `apps/api/test/chat-editar-apagar.e2e.test.ts`: 404 × 409; `rev`, `changed`, `removed` e `reset`; não lidas, prévia e
  `chatUnread`; nenhum push (`PUSH_SENDER` de teste); corpo, log e auditoria sem o texto; aviso ao vivo sai uma vez.
- `packages/shared/test`: prazo do shared = `chat_prazo()` (no teste do banco).
- `apps/web/e2e/chat-editar-apagar.spec.ts`: menu pelo "…", pelo botão direito e segurando (projeto `iphone`); editar com
  Enter, Esc devolve o rascunho; a outra pessoa vê "editada" e vê sumir sem recarregar; mensagem antiga só copia; conferir
  pela rede que uma edição em outra conversa **não** busca mensagens (NPAC-72).
- `mobile-layout` do Chat em 375, 390, 768 e 1024; capturas reais nas 4 larguras, claro e escuro, lado a lado com as
  pranchas (`capturas-chat.spec.ts`); contraste 4,5:1; JS de `/leads` < 150 KB.
- Os testes atuais do Chat (`collab`, `chat-celular`, `chat-redesign`) seguem passando.

### Junto no PR

`packages/shared/src/novidades.ts` ("Agora dá para editar e apagar a sua mensagem no Chat"), `CLAUDE.md` (o bullet do Chat e a
linha "mensagens append-only", que vira "só mudam por `chat_editar` e `chat_apagar`") e o roteiro no ITODEV.

---

## Parte 2 — Foto, vídeo e PDF

### Regras

1. Aceita foto (JPEG, PNG, WebP), vídeo (MP4, MOV) e PDF, conferidos **pelos bytes** (`farejar`), nunca pelo nome. A foto
   HEIC do iPhone chega como JPEG quando o campo pede JPEG (conferir no aparelho); HEIC solto no computador é recusado.
   Outro tipo: "Esse arquivo não dá para enviar. Mande foto, vídeo ou PDF."
2. Foto e PDF até 20 MB; vídeo até 50 MB. A tela recusa antes de subir e diz o tamanho; a API confere de novo.
3. Formas de anexar: clipe, Ctrl+V (print) e arrastar para a conversa. No celular o clipe abre direto o menu do aparelho.
4. Até 5 arquivos por vez. **Cada arquivo vira uma mensagem**, na ordem; o texto vai junto do primeiro. Sem texto também vale.
5. Antes de enviar aparece a prévia na cápsula, com X em cada um.
6. Enviando: porcentagem e X para cancelar. Deu erro: "Não enviada", "Tentar de novo" e "Descartar" (o mesmo passa a valer
   para o texto que falha). Trocar de conversa não perde o envio; fechar a aba, sim.
7. Foto sai sem localização (`semMetadados`) e é reduzida no navegador para até 2560 px, com uma miniatura de 640 px: a
   conversa carrega só a miniatura, a foto inteira só em tela cheia. É o que mantém o iPhone leve.
8. Vídeo toca dentro da conversa, só depois do toque, e não baixa sozinho. Vídeo que o navegador não toca (alguns do iPhone
   no Windows) mostra "Baixar".
9. Editar muda só o texto, nunca o arquivo. Apagar apaga o arquivo de verdade.
10. Prévia na lista: ícone + o texto ou "Foto", "Vídeo", "PDF". Push continua "Nova mensagem no Chat".

### Banco

- `chat_anexos`: `message_id` (PK e FK), `tipo` (`FOTO`, `VIDEO`, `PDF`), `mime`, `bytes`, `nome` (até 200; só para baixar),
  `largura`, `altura`, `duracao_ms`, `chave`, `chave_mini`, `created_at`. CHECK de tipo × mime e tamanho.
- RLS de leitura no formato das políticas sem função por linha (`rls-por-consulta`), pela conversa da mensagem. `npac_app` sem
  UPDATE e sem DELETE; INSERT só na própria mensagem, na mesma transação.
- Corpo vazio passa a valer quando há anexo (CHECK refeito com a coluna `tem_anexo`, gravada no INSERT).
- `request_key` único por autor: "Tentar de novo" nunca duplica a mensagem.
- `chat_apagar` e `lgpd_anonymize` põem as chaves numa fila (`chat_midia_apagar`), que o `media-worker` já existente esvazia.

### API

| Rota | O quê |
|---|---|
| `POST /chat/channels/:id/anexos` (multipart: `arquivo`, `mini`, `body`, `leadId`, `requestKey`, medidas) | Cria a mensagem com o anexo. 413 com o tamanho, 415 com o tipo. Grava em disco **por fluxo** (o `toBuffer()` da mídia do Acompanhamento poria 50 MB na memória por envio) |
| `GET /chat/anexos/:messageId` e `/mini` | Só quem lê a conversa (RLS); os demais 404. `Range` com 206 (o Safari exige para vídeo), `nosniff`, `private, max-age`, PDF como download. O nome vai no cabeçalho, nunca na URL |

- `MediaStore` ganha `putStream` e `get(chave, { start, end })`. Sair de `api/mentoria` para `api/common/media`, sem mudar o
  comportamento do Acompanhamento.
- A limpeza do vídeo (`mp4Limpo`) hoje recebe o arquivo inteiro na memória: passa a zerar os trechos direto no arquivo em
  disco, antes de a mensagem existir. Falhou no meio: arquivo apagado e nenhuma mensagem.
- Auditoria de envio e exclusão (id, tipo, tamanho). Abrir a foto **não** audita: seria uma linha por pessoa por foto.
- Limite por pessoa: 60 arquivos por hora.

### Tela

- `chat-anexos.tsx` (escolher, colar, arrastar, prévia) e `chat-visor.tsx` (tela cheia, setas, Esc, baixar), por
  `next/dynamic`. Envio por `XMLHttpRequest`, o único com porcentagem de subida.
- `proxy.ts`: a CSP ganha `media-src 'self' blob:` e `blob:` em `img-src` só para a prévia local.
- Toda mídia tem `width`/`height` gravados: a conversa não pula quando a imagem chega.

### Conferir antes de codar

- **Espaço:** 100 vídeos de 50 MB = 5 GB, e o backup guarda 14 cópias da pasta inteira (`infra/backup/backup.sh`): até ~70 GB.
  Ver o disco da produção (só leitura) e, se apertar, o backup da mídia do Chat passa a ser incremental na mesma parte.
- **Rede:** o envio passa pelo Next (`rewrites`), que corta a conexão parada por 30 s. Medir 50 MB numa rede lenta no ITODEV.
- **iPhone real:** vídeo da câmera (HEVC) do Igor abrindo no Chrome do Windows.

### Testes

- Banco: RLS do anexo (Geral, privada, Diretoria fora da privada), CHECKs, fila ao apagar e na LGPD, `request_key`.
- API: tipo falso (PDF com nome `.jpg`), 20 MB e 50 MB no limite e um byte acima, `Range` (206, 416), 404 para quem não lê,
  foto com GPS sai sem GPS, nome com aspas e acento, memória estável com 3 vídeos ao mesmo tempo.
- e2e: clipe, Ctrl+V, arrastar, cancelar, falhar e tentar de novo sem duplicar, tela cheia, vídeo no WebKit, apagar some para
  a outra pessoa e o endereço do arquivo vira 404; capturas nas 4 larguras; peso da conversa com 30 fotos no iPhone.

---

## Parte 3 — Responder e reagir

### Regras

1. Responder: pelo menu, pela seta ao lado da bolha (mouse) ou arrastando a mensagem para a esquerda (toque). A cápsula mostra
   "Respondendo a <nome>" com X. Só dentro da mesma conversa.
2. A resposta mostra a original em cima, com barra dourada; tocar leva até ela (busca as antigas se precisar) e ela pisca uma
   vez. A citação é **lida na hora**, nunca copiada: original editada aparece editada; apagada vira "Mensagem apagada".
3. Reações: 👍 ❤️ 😂 🔥 👏 🎉. Uma por pessoa por mensagem; tocar em outra troca, tocar na mesma tira. A sua fica dourada;
   passar o mouse ou segurar mostra quem reagiu.
4. Responder avisa como mensagem normal. Reagir **não** gera push, Telegram nem não lida.
5. Sem prazo para reagir ou responder. Mensagem apagada perde as reações.

### Banco

- `chat_messages.reply_to_id` (FK, nula), com gatilho que exige a mesma conversa e original não apagada no envio.
- `chat_reacoes` (PK `message_id, user_id`; `emoji` com CHECK da lista), leitura pela conversa; escrita só por
  `chat_reagir(msg, emoji ou nulo)`, que sobe o `rev` da conversa e da mensagem (a tela atualiza pelo caminho da Parte 1).
- Gatilho do canal ao vivo em `chat_reacoes` não é preciso: o `rev` já escreve em `chat_messages`.

### API

- `POST /chat/channels/:id/messages` e `…/anexos` aceitam `replyToId` (400 se não for da conversa).
- `PUT /chat/messages/:id/reaction` `{ emoji }` e `DELETE …/reaction` → 204; invisível ou apagada 404.
- A mensagem ganha `reply: { id, authorId, authorName, text, kind } | null` (texto cortado no SQL; apagada = `kind: 'DELETED'`
  sem texto) e `reactions: [{ emoji, count, mine, names }]`, por subconsulta: uma linha por mensagem.

### Testes

- Banco: resposta para outra conversa recusada; reagir numa privada alheia não acha; trocar e tirar; apagar limpa.
- API: citação de editada, apagada e de lead que o leitor não vê; contagem com duas pessoas ao mesmo tempo; nenhum push.
- e2e: responder por cada gesto, ir até uma original antiga, reagir e ver no outro navegador sem recarregar a conversa;
  arrastar não briga com o voltar do iPhone (gesto da borda esquerda); capturas nas 4 larguras.

---

## Fora do escopo (só se pedirem)

Áudio gravado, figurinha, encaminhar, fixar mensagem, buscar no Chat, "digitando…", visto por quem, planilha e Word, grupos
novos, e enviar do Chat direto para a ficha do lead.

## Dúvidas para o Gabriel (recomendação em negrito)

1. **Prazo.** **A) 48 h para editar e para apagar.** B) 48 h para editar; apagar a qualquer momento.
2. **Mensagem apagada.** **A) Some sem deixar nada, como no Telegram.** B) Fica "Mensagem apagada" no lugar.
3. **Apagar mensagem dos outros no Geral.** A) Ninguém, só quem escreveu. **B) Head e Diretoria também, a qualquer momento**
   (print com dado de cliente postado por engano não fica para sempre). Nas privadas, nunca.
4. **Tamanho do vídeo.** A) 20 MB, uns 20 segundos de iPhone. **B) 50 MB, perto de 50 segundos.** Foto e PDF: 20 MB nas duas.
5. **Reações.** **A) As seis do desenho.** B) Qualquer emoji. C) Sem reação, só responder.
