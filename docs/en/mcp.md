# AI assistants (MCP)

[Português](../pt-BR/mcp.md)

Board+ includes an [MCP](https://modelcontextprotocol.io) server, so Claude can list, read, create and edit your boards. You ask in plain language ("create a board with a flowchart of our onboarding") and the result appears live in the app.

The server is the app itself: `Board+.exe --mcp`. Nothing else needs to be installed.

## How it works

- **Reading** (listing boards, reading their content) works even with Board+ closed.
- **Editing** happens in the open app: you see the changes as they are made, each change can be undone with **Ctrl+Z**, and the app saves as usual. If Board+ is closed, the first edit opens it.
- Claude can create rectangles, ellipses, diamonds, text, lines, arrows connected to shapes, freehand strokes, note cards, images (from a file or a web address) and frames, and it can take a screenshot of the board to check its work.
- Everything stays on your computer: the server talks to the app through a local connection only.

## Claude Code

In a terminal, replace the path with the location of your `Board+.exe`:

```powershell
claude mcp add board-plus --scope user -- "C:\Apps\Board+\Board+.exe" --mcp
```

Start a new Claude Code session and ask, for example: *"List my Board+ boards"*.

## Claude Desktop

1. Open **Settings → Developer → Edit Config**. This opens `claude_desktop_config.json`.
2. Add Board+ under `mcpServers` (use double backslashes in the path):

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

3. Save the file and restart Claude Desktop. Board+'s tools appear in the tools menu of a new chat.

## Tools

| Tool | What it does |
|---|---|
| `list_folders`, `list_boards` | List the library |
| `read_board` | Read a board's elements (works with the app closed) |
| `create_folder`, `create_board`, `open_board`, `rename_board`, `move_board` | Manage boards |
| `add_elements` | Add shapes, text, arrows, notes, images and frames |
| `update_elements`, `delete_elements`, `group_elements` | Change existing elements |
| `screenshot_board` | Render the board to an image |

## Ideas to try

- "Create a board called *Trip plan* with a column for each day and the places we talked about."
- "Read my *Product launch* board and add a risk for each step, linked with arrows."
- "Turn this list into a mind map on a new board."
- "Take a screenshot of the board and tidy up anything that overlaps."

## Troubleshooting

- **The tools do not show up**: check that the path to `Board+.exe` is correct and restart the client.
- **"Board+ did not start in time"**: open Board+ once by hand (for example to get past the [SmartScreen warning](../../README.md#windows-protected-your-pc--why-it-appears-and-what-to-do)) and try again.
