# Guia de uso

[English](../en/getting-started.md)

## Biblioteca (Home)

O Board+ abre na sua biblioteca, ou no board que ficou aberto da última vez. **Ctrl+O** volta para ela de qualquer board.

- **New board** (**Ctrl+N**) cria um board na pasta que você está vendo.
- As **pastas** da barra lateral podem ter subpastas. Use **+** para criar uma e o menu **⋮** para criar subpasta, renomear ou apagar. Arraste boards ou pastas para cima de uma pasta para movê-los.
- Cada card de board tem um menu **⋮** para fixar no topo, renomear, duplicar, mover para uma pasta ou apagar. Boards apagados vão para a Lixeira do Windows.
- A busca e a ordenação ficam no alto da biblioteca.

## Abas

Cada board aberto ganha uma aba na barra de título, e o ícone de casa ao lado delas volta para a biblioteca.

- Clicar num board da biblioteca abre ele no lugar da última aba em que você estava. **Ctrl+clique** ou clique do meio abre numa aba nova.
- **Ctrl+Tab** / **Ctrl+Shift+Tab** trocam de aba e **Ctrl+W** fecha a atual (o clique do meio também fecha uma aba). Cada aba guarda a sua visão e o histórico de desfazer.
- As abas abertas voltam na próxima vez que você abrir o Board+.

## Desenhar

Escolha uma ferramenta na barra do topo ou aperte a tecla dela:

| Ferramenta | Tecla | Ferramenta | Tecla |
|---|---|---|---|
| Seleção | V ou 1 | Seta | A ou 5 |
| Retângulo | R ou 2 | Linha | L ou 6 |
| Losango | D ou 3 | Lápis | P ou 7 |
| Elipse | O ou 4 | Texto | T ou 8 |
| Mão (mover a tela) | H | Imagem | 9 |
| Borracha | E ou 0 | Manter a ferramenta ativa | Q |

- Clique duas vezes numa forma (ou selecione e aperte **Enter**) para escrever dentro dela. Para texto solto, use a ferramenta Texto (**T**).
- Passe o mouse sobre uma forma para ver os pontos nas laterais; arraste a partir de um ponto para criar uma seta ligada à forma. Setas ligadas acompanham quando você move as formas.
- O painel de propriedades muda traço, preenchimento, estilo do traço, aspecto rabiscado, cantos, fontes, tipo de seta e pontas.
- O botão direito abre o menu de contexto (copiar e colar estilos, camadas, espelhar, travar, copiar como PNG e mais).

## Navegar

- A roda do mouse dá zoom. Arraste com o botão do meio, ou segure **Espaço** e arraste, para mover a tela.
- **Shift+1** enquadra tudo; **Shift+2** enquadra a seleção; **Shift+0** volta a 100%.
- **Ctrl+F** procura texto no board.
- Os botões de voltar e avançar do mouse andam entre os boards que você visitou.

## Atalhos úteis

| Ação | Teclas |
|---|---|
| Desfazer / refazer | Ctrl+Z / Ctrl+Y |
| Duplicar | Ctrl+D |
| Agrupar / desagrupar | Ctrl+G / Ctrl+Shift+G |
| Travar / destravar | Ctrl+Shift+L |
| Copiar como PNG | Shift+Alt+C |
| Mostrar grade | Ctrl+' |
| Modo de visualização (só leitura) | Alt+R |
| Tela cheia | F11 |
| Todos os atalhos | F1 |

Todos os atalhos podem ser trocados em **Settings → Shortcuts**.

## Imagens e notas

- Arraste imagens (PNG, JPG, WebP, GIF, SVG) do Explorer ou do navegador para o board, ou cole com **Ctrl+V**. Elas são copiadas para `data\images`.
- Arraste arquivos Markdown (`.md`) para o board para criar cards de nota. O card mostra o conteúdo do arquivo.
- Com um vault do Obsidian escolhido nas Settings, notas e imagens também podem vir do vault. Veja a [integração com o Obsidian](obsidian.md).

## Salvamento e backup

Os boards são salvos sozinhos logo depois de cada mudança; o canto inferior direito mostra **Saved**. Cada board é um arquivo JSON em `data\boards`. Copie a pasta `data` para fazer backup de tudo, ou abra-a em **Settings → Open folder**.
