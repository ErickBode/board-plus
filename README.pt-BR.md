<p align="center"><img src="source/assets/icon.png" width="96" alt="Ícone do Board+"></p>

<h1 align="center">Board+</h1>

<p align="center">Um quadro branco infinito, rápido e com traço de desenho à mão, para Windows.<br>Os boards são arquivos comuns numa pasta ao lado do app — sem conta, sem nuvem, sem instalação.</p>

<p align="center"><a href="README.md">English</a> · <b>Português</b></p>

![Board de boas-vindas do Board+](docs/screenshots/welcome.png)

## Recursos

- **Canvas infinito** com o visual do Excalidraw: retângulos, elipses, losangos, setas, linhas, lápis, texto, imagens e frames, com as mesmas fontes e o mesmo traço.
- **Setas ligadas** que acompanham as formas que conectam (retas, curvas ou em ângulo).
- **Cards de nota** que mostram Markdown, escritos no próprio board ou trazidos de um vault do Obsidian.
- **Biblioteca** com pastas e subpastas, busca, boards fixados e recentes, e miniaturas.
- **Abas** para manter vários boards abertos, restauradas quando você abre o app de novo.
- **Rápido em boards grandes**: a renderização na GPU (WebGL) mantém milhares de elementos fluidos.
- **Integração com o Obsidian (opcional)**: notas e imagens do vault e importação de desenhos do Excalidraw e de arquivos `.canvas`. O Board+ só lê o vault.
- **Pronto para IA**: o Claude cria e edita boards pelo [servidor MCP](docs/pt-BR/mcp.md) embutido.
- **Portátil**: tudo fica na pasta `data` ao lado do `Board+.exe`.

![Biblioteca do Board+](docs/screenshots/library.png)

## Download

1. Abra a [versão mais recente](../../releases/latest).
2. Baixe `BoardPlus-<versão>-windows-portable.zip`.
3. Extraia numa pasta da sua escolha (por exemplo `Documentos\Board+`).
4. Abra o `Board+.exe`.

Requisitos: Windows 10 ou 11 (64 bits) com o Microsoft Edge WebView2 Runtime, que o Windows 11 e o Windows 10 atualizado já têm. Se o app não abrir, instale o [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).

## "O Windows protegeu o computador" — por que aparece e o que fazer

Na primeira vez que você abre o Board+, o Windows pode mostrar uma janela azul do **Microsoft Defender SmartScreen** dizendo *"O Windows protegeu o computador"*.

**Por que aparece.** O SmartScreen avisa sobre todo programa baixado que não tem assinatura digital (certificado de assinatura de código) e que ainda foi baixado por poucas pessoas. O Board+ é um projeto gratuito e de código aberto e ainda não é assinado, porque esses certificados são pagos todo ano. O aviso quer dizer que o app é **desconhecido** para a Microsoft, não que algo foi encontrado nele.

**Como conferir.** Todo o código está neste repositório, e cada versão é compilada pelo [GitHub Actions](.github/workflows/release.yml) direto daqui, nunca num computador pessoal. Cada versão traz o SHA-256 do arquivo para você comparar (`Get-FileHash .\Board+.exe` no PowerShell).

**Como abrir o app:**

1. Na janela azul, clique em **Mais informações**.
2. Clique em **Executar assim mesmo**.

O Windows lembra a escolha para aquele arquivo, então isso acontece só uma vez por versão.

Se o navegador barrar o download ("não é baixado com frequência"), abra a lista de downloads, clique em **⋯** ao lado do arquivo e escolha **Manter** → **Mostrar mais** → **Manter assim mesmo**.

## Primeiros passos

O app abre num board de **boas-vindas** com o básico. Aperte **F1** para ver todos os atalhos e **Ctrl+O** para ir à biblioteca. Mais no [guia de uso](docs/pt-BR/getting-started.md).

## Seus dados

| O quê | Onde |
|---|---|
| Boards (`.board`, JSON) | `data\boards` |
| Imagens que você adiciona | `data\images` |
| Configurações | `data\settings.json` |
| Miniaturas e caches (podem ser apagados) | `data\cache` |

**Settings → Open folder** mostra a pasta. Para fazer backup, copie a pasta `data`. Para levar o Board+ para outro PC, copie a pasta inteira. Para atualizar, troque o `Board+.exe` e mantenha a `data`.

## Guias

- [Guia de uso](docs/pt-BR/getting-started.md)
- [Integração com o Obsidian](docs/pt-BR/obsidian.md)
- [Assistentes de IA (MCP)](docs/pt-BR/mcp.md)
- [Compilar a partir do código](docs/pt-BR/building.md)

## Licença

O Board+ é software livre sob a [licença MIT](LICENSE). Ele inclui fontes, ícones e bibliotecas de outros projetos; veja os [avisos de terceiros](THIRD_PARTY_NOTICES.md). O Board+ é um projeto independente, sem vínculo com o Excalidraw ou o Obsidian.
