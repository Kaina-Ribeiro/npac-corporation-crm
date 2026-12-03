# NPAC-102 — telas do Chat parecido com o Telegram

Plano em `docs/plans/npac-102-chat.md`. Pessoas, textos, foto e print são fictícios (dados do seed).

- `prototipo.html`: as 18 telas. Lê os tokens do `globals.css` e o `chat.css` de verdade; por isso precisa de um servidor na
  raiz do repositório. Endereço: `?tela=<nome>&tema=claro|escuro`.
- `chat-novo.css`: só o CSS que ainda não existe no app. É a base de cada parte.
- `fotografar.mjs`: fotografa tudo em 375, 768, 1024 e 1440 px, claro e escuro, e avisa se algo sai da tela.
- `pranchas.mjs`: junta as fotos em 11 imagens com legenda. Ficam em `pranchas/`, fora do git.

```sh
export PLAYWRIGHT=$PWD/apps/web/node_modules/@playwright/test
node docs/prototipos/npac-102/fotografar.mjs /tmp/fotos            # ou um filtro: /tmp/fotos '^menu'
node docs/prototipos/npac-102/pranchas.mjs /tmp/fotos docs/prototipos/npac-102/pranchas
```

| Parte | Telas |
|---|---|
| 1 | `menu`, `menu-antigo`, `editando`, `editada`, `apagar` |
| 2 | `anexar`, `previa`, `colar`, `soltar` (só 1440), `enviando`, `erro`, `midia`, `drive`, `assistir`, `cheia` |
| 3 | `reagir`, `respondendo`, `respostas` |

O menu "Fototeca / Tirar Foto / Escolher Arquivos" e o teclado são do próprio aparelho: aparecem só para mostrar o
que a pessoa vê, não são telas nossas.
