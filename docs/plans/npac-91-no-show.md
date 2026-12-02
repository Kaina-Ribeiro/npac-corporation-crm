# NPAC-91 — No-show com "Próximo passo" e sem a etapa No-show

Pedido do Igor (01/12/2026): marcou a reunião como No-show e o lead ficou em Agendado Direto. Decisões dele, na caixa
(`docs/pedidos/caixa.md`, NPAC-91): rodada 1 "1C, 2B, 3A, 4A"; rodada 2 "1A, 2A, 3A" (substitui o 1C e o 4A).

Regra: no-show é **resultado da reunião** (fica na reunião, no relatório e na ficha), não etapa do funil. A etapa diz o
que a equipe faz com o lead agora.

## Decidido (não revisitar)

- Marcar No-show abre a janelinha **"Próximo passo"**, como a do "Concluir tarefa": **Novo follow-up** (já escolhido,
  pede a data) → Em follow-up; **Remarcar reunião** (data e closer) → Agendado do Follow, reunião nova de origem Follow;
  **Lead perdido** → Sem Perfil sem motivo, reuniões futuras canceladas (como o NPAC-85).
- Fechar a janelinha não salva nada: o No-show só entra junto com o próximo passo (uma transação).
- O card do Pipeline mostra **"No-show DD/MM"**.
- A etapa **No-show sai do Pipeline**; quem está nela vai para Em follow-up, com a marca.
- Quem deu no-show e ficou em Agendado Direto/Agendado do Follow (sem outra reunião marcada) vai para Em follow-up.
- **Realizada** abre o "Mover para" (2B).
- **Correção da liderança** também exige escolher um caminho (3A): Realizada → No-show abre o "Próximo passo".
- Decisões minhas (proteção, a conferir): de Agendou Pagamento e Venda o "Novo follow-up" só muda a data, como no
  Concluir tarefa (NPAC-87); a etapa No-show fica guardada no banco, só aposentada (vendas antigas apontam para ela no
  estorno, que passa a voltar para Em follow-up).

## Rodada 3 (Igor, 01/12): "1A, 2A (fica em agendado direto ou agendado do follow com aviso de reunião realizada), 3B"

1. **Closer** marca No-show: o lead vai sozinho para Em follow-up (sem janelinha) e o SDR recebe o aviso para pôr a data.
2. Depois de **Realizada**, o "Mover para" abre e pode ser fechado: o lead fica no Agendado e o card mostra o aviso
   "Reunião realizada DD/MM" (enquanto a última reunião do lead for essa e ele estiver num Agendado).
3. A marca **"No-show DD/MM" fica para sempre** (o último no-show do lead), como histórico.

## Tarefas

| # | Tarefa | Depende do Igor | Status |
|---|---|---|---|
| 1 | API: `POST /meetings/:id/outcome` com `next` no NO_SHOW (follow-up, remarcar, perdido), mesma transação; lógica de etapa do Concluir tarefa num módulo comum | não (closer: pergunta 1) | ✅ |
| 2 | Banco (0099): aposenta a etapa No-show (some de Pipeline, Mover para, filtros, Admin → Etapas); move os leads dela e os parados em Agendado depois de no-show para Em follow-up; estorno e importação do legado vão para Em follow-up | não | ✅ |
| 3 | Web: janelinha "Próximo passo" (`next/dynamic`) no "No-show" da ficha → Reuniões e do Hoje → Reuniões de hoje; correção da liderança | não | ✅ |
| 4 | Marca "No-show DD/MM" no card do Pipeline | regra do fim: 3B, para sempre | ✅ |
| 5 | Realizada abre o "Mover para" (ficha; no Hoje, abre a ficha no "Mover para") | 2A, pode fechar | ✅ |
| 6 | Closer marca No-show | 1A, Em follow-up sozinho | ✅ |
| 7 | Novidade em `NOVIDADES`, `CLAUDE.md`, testes (API e2e, Playwright, celular), ITODEV por cargo, prod | não | ⏳ |

Pronto quando: no ITODEV, como SDR, "No-show" na ficha e no Hoje abre "Próximo passo" e cada opção leva o lead para a
etapa certa; o Pipeline não tem a coluna No-show e o card mostra "No-show DD/MM"; Realizada abre o "Mover para".
