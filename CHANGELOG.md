# Changelog

## 0.4.1

- Arrow and line labels no longer sit on the stroke: the line now leaves a gap under its label, like Excalidraw.

## 0.4.0

First public release.

- Infinite canvas with the Excalidraw look: rectangles, ellipses, diamonds, arrows, lines, pencil, text, images and frames.
- Connected arrows (straight, curved and elbow) that follow the shapes they link.
- Markdown note cards, written in the board or embedded from an Obsidian vault.
- Library with folders and subfolders, search, pinned and recent boards and thumbnails.
- Optional Obsidian integration: notes, images, links, and import of Excalidraw drawings and `.canvas` files (the vault is only read).
- Built-in MCP server (`Board+.exe --mcp`) so Claude can create and edit boards.
- Portable: boards, images, settings and caches stay in the `data` folder next to `Board+.exe`.
- Welcome board on first run, **Settings → Open folder** and an **About** tab with the licenses.
