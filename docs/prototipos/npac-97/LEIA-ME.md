# NPAC-97, Parte 2: desenho do "Painel comercial" (02/12/2026)

**Esperando a escolha do Gabriel: A, B ou C.** A tela de verdade só começa depois.

Protótipo estático (`prototipo.html`) com os tokens e as classes do CRM (`apps/web/app/globals.css`) e os números de
novembro/2026 da planilha "CONTROLE COMERCIAL". Blocos desta parte: 1 Resumo do mês, 2 Por closer (com o funil),
4 Por origem, 5 Conferência, 6 Conversão por perfil. "Por SDR" (Parte 3) e "Meta e ritmo do mês" (Parte 4) aparecem só
como lugar reservado, com "Em breve".

## As opções

| Opção | O que é | Ponto forte | Ponto fraco |
| --- | --- | --- | --- |
| **A, recomendada** | Resumo num painel escuro (o mesmo do balão preto do Dashboard e de Renovações): dois anéis das taxas, as 183 marcadas numa barra que mostra para onde foram, e tabelas largas embaixo | Mais impacto no topo; continua bonito com poucos dados; tabela aguenta a equipe crescer | Página mais alta que a C |
| B | Tudo claro: régua "mês analisado × mês anterior" com duas barras por linha e um cartão por closer, lado a lado | A comparação com o mês anterior fica mais fácil de ler; closer contra closer | A mais longa; com 5 ou mais closers vira muita rolagem |
| C | Indicadores nas linhas, como a planilha: Resumo e Por closer lado a lado, o resto embaixo | Cabe quase tudo em uma tela no computador; quem usa a planilha se acha na hora | A menos "uau"; passa de 5 ou 6 closers e as colunas apertam |

Imagens (geradas, fora do commit até a escolha): `comparativo-1440.png`, `comparativo-375.png`,
`comparativo-1440-escuro.png` e, por opção, `<A|B|C>-1440.png`, `-1440-escuro.png`, `-375.png`, `-375-escuro.png`,
mais `-1024.png` e `-768.png` (conferência de que nada rola de lado), `-quase-vazio-1440.png` (mês com um closer e mês
anterior zerado; **números inventados**) e `-conferencia-alerta-1440.png` (Conferência com 7 e 2).

Refazer as capturas (da raiz do repo): `node docs/prototipos/npac-97/fotografar.mjs [filtro]`. O script avisa
"ROLA DE LADO" se alguma largura passar da tela; hoje todas dão "ok".

## Regras que valem nas três

- Rótulos copiados da planilha. Divisor zero mostra "-", nunca "0%".
- Variação é uma etiqueta cinza com o sinal ("-15", "+6,8 pp"). Negativo não é erro: nada de vermelho.
- Dourado = avanço e seleção (ganhos, conversão, funil, mês analisado). % No Show usa barra neutra.
- Vermelho só na Conferência com número acima de zero (reunião atrasada sem resultado, dado a corrigir).
- Barra das marcadas: Ganhos (dourado), Agendou (dourado listrado), Perdas (cinza escuro), Reagendou (cinza), No Show
  (tracejado). O que sobra da faixa é reunião ainda sem resultado. Cada fatia tem rótulo e número, a cor não é a única pista.
- Abaixo de 900 px de página cada linha de tabela vira cartão (na C, o closer continua em colunas).

## O que eu escrevi e não está na planilha (aprovar ou trocar)

1. Subtítulo: "Novembro de 2026 contra outubro de 2026, pela data da reunião."
2. Rótulo "Mês" do seletor e o link "Relatórios" para voltar.
3. Dicas da Conferência: "Já passaram do horário e ninguém marcou o resultado." e "Contam em Marcadas; só a primeira
   conta como feita."
4. Só na A: a linha "Feitas = Ganhos + Perdas + Agendou" embaixo da barra (é a frase do Leia-me da planilha).
5. Etiqueta "Em breve" nos dois lugares reservados.

## Diferenças para a planilha

- A planilha mostra zero como "-". No CRM, contagem zero aparece "0" (apagado) e só a taxa com divisor zero vira "-".
  Por isso "Outro" aparece com Ganhos 0 e % Conversão 0,0% (7 feitas, nenhum ganho).
- "% das feitas" do protótipo é o número da planilha (29,9% · 43,7% · 19,5%), que lá inclui o P3. Na tela de verdade a
  conta é só entre os perfis do CRM, então P0 + P1 + P2 + Descobrindo renda somam 100%.
- "Por origem" traz só as três origens que o pedido listou (Evento, Outro, Sala Secreta), da mais marcada para a menos.
