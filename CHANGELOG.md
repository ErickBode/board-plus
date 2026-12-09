# Changelog

## 0.5.0

- Tabs: open several boards at once (the canvas Home button moved to the title bar). Ctrl+click or middle-click a board in the library to open it in a new tab; Ctrl+Tab / Ctrl+Shift+Tab switch tabs and Ctrl+W closes one. Each tab keeps its view and undo history, switching between recent tabs is instant (their boards stay loaded), and open tabs are restored on the next start.
- Fixed "Cannot read properties of null (reading 'clear')" when switching boards (closing a board released Pixi's shared batch pool still used by the next one).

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
