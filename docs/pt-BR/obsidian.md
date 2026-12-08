# Integração com o Obsidian

[English](../en/obsidian.md)

O Obsidian é opcional. O Board+ funciona sozinho, e os boards nunca dependem de um vault. Quando você escolhe um vault, o Board+ pode mostrar suas notas e imagens e importar seus desenhos. **O Board+ só lê o vault; ele nunca cria, altera nem apaga nada lá.**

## Escolher o vault

1. Abra as **Settings** (**Ctrl+,**).
2. Em **Obsidian → Vault**, clique em **Choose…** e escolha a pasta do vault (a que tem a pasta `.obsidian`).
3. Se o vault aparece no Obsidian com um nome diferente do nome da pasta, escreva esse nome em **Vault name in links**, para os links abrirem o vault certo.

## Notas no board

- Clique em **Insert note** na barra de ferramentas, ou arraste arquivos `.md` do Explorer para o board. Cada um vira um card de nota que mostra o Markdown (títulos, listas, caixas de seleção, código, tabelas, imagens e wikilinks).
- As notas são lidas do arquivo, então o que você muda no Obsidian aparece no board.
- Links dentro de uma nota abrem no Obsidian (notas) ou no navegador (endereços da web).
- As notas e imagens não precisam estar dentro do vault, mas `[[wikilinks]]` e imagens incorporadas são encontrados pelo vault.

## Links

Qualquer elemento pode ter um link: um endereço da web, uma `[[Nota]]` do vault ou outro board. Clique no ícone de link do elemento, ou segure **Ctrl** e clique no elemento, para seguir o link.

## Importar desenhos e canvases

Na Home, clique no ícone **Import** no rodapé da barra lateral e depois em **Scan vault for boards**. O Board+ lista:

- desenhos feitos com o **plugin Excalidraw** (arquivos `.md` com `excalidraw-plugin` no frontmatter);
- arquivos **Canvas** do Obsidian (`.canvas`): grupos viram retângulos com rótulo, cards de texto viram cards de nota, cards de arquivo viram notas ou imagens, e as conexões viram setas ligadas.

Escolha os que quiser e clique em **Import**. Cada importação cria um board novo e independente na biblioteca; os arquivos originais não são tocados, e o que você muda depois no Board+ não altera os originais.
