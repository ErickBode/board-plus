# Assistentes de IA (MCP)

[English](../en/mcp.md)

O Board+ tem um servidor [MCP](https://modelcontextprotocol.io) embutido, para o Claude listar, ler, criar e editar seus boards. Você pede em linguagem comum ("crie um board com um fluxograma do nosso onboarding") e o resultado aparece ao vivo no app.

O servidor é o próprio app: `Board+.exe --mcp`. Não é preciso instalar mais nada.

## Como funciona

- **Leitura** (listar boards, ler o conteúdo) funciona mesmo com o Board+ fechado.
- **Edição** acontece no app aberto: você vê as mudanças sendo feitas, cada uma pode ser desfeita com **Ctrl+Z**, e o app salva normalmente. Se o Board+ estiver fechado, a primeira edição abre o app.
- O Claude pode criar retângulos, elipses, losangos, textos, linhas, setas ligadas a formas, traços à mão livre, cards de nota, imagens (de um arquivo ou de um endereço da web) e frames, e pode tirar um screenshot do board para conferir o resultado.
- Tudo fica no seu computador: o servidor fala com o app só por uma conexão local.

## Claude Code

No terminal, troque o caminho pelo local do seu `Board+.exe`:

```powershell
claude mcp add board-plus --scope user -- "C:\Apps\Board+\Board+.exe" --mcp
```

Abra uma sessão nova do Claude Code e peça, por exemplo: *"Liste meus boards do Board+"*.

## Claude Desktop

1. Abra **Settings → Developer → Edit Config**. Isso abre o `claude_desktop_config.json`.
2. Adicione o Board+ em `mcpServers` (use barras invertidas duplas no caminho):

```json
{
  "mcpServers": {
    "board-plus": {
      "command": "C:\\Apps\\Board+\\Board+.exe",
      "args": ["--mcp"]
    }
  }
}
```

3. Salve o arquivo e reinicie o Claude Desktop. As ferramentas do Board+ aparecem no menu de ferramentas de um chat novo.

## Ferramentas

| Ferramenta | O que faz |
|---|---|
| `list_folders`, `list_boards` | Lista a biblioteca |
| `read_board` | Lê os elementos de um board (funciona com o app fechado) |
| `create_folder`, `create_board`, `open_board`, `rename_board`, `move_board` | Gerencia boards |
| `add_elements` | Adiciona formas, textos, setas, notas, imagens e frames |
| `update_elements`, `delete_elements`, `group_elements` | Altera elementos existentes |
| `screenshot_board` | Gera uma imagem do board |

## Ideias para testar

- "Crie um board chamado *Plano de viagem* com uma coluna por dia e os lugares que combinamos."
- "Leia meu board *Lançamento* e adicione um risco para cada etapa, ligado por setas."
- "Transforme esta lista num mapa mental num board novo."
- "Tire um screenshot do board e arrume o que estiver sobreposto."

## Problemas comuns

- **As ferramentas não aparecem**: confira o caminho do `Board+.exe` e reinicie o cliente.
- **"Board+ did not start in time"**: abra o Board+ uma vez manualmente (por exemplo, para passar pelo [aviso do SmartScreen](../../README.pt-BR.md#o-windows-protegeu-o-computador--por-que-aparece-e-o-que-fazer)) e tente de novo.
