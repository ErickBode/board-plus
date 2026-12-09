# User guide

[Português](../pt-BR/getting-started.md)

## Library (Home)

Board+ opens on your library, or on the board you left open last time. **Ctrl+O** comes back to it from any board.

- **New board** (**Ctrl+N**) creates a board in the folder you are looking at.
- **Folders** in the sidebar can have subfolders. Use **+** to create one and the **⋮** menu to add a subfolder, rename or delete it. Drag boards or folders onto a folder to move them.
- Each board card has a **⋮** menu to pin it to the top, rename, duplicate, move to a folder or delete it. Deleted boards go to the Windows Recycle Bin.
- Search and sort sit at the top of the library.

## Tabs

Every board you open gets a tab in the title bar, and the house icon next to them goes back to the library.

- Clicking a board in the library opens it in place of the last tab you were on. **Ctrl+click** or middle-click opens it in a new tab.
- **Ctrl+Tab** / **Ctrl+Shift+Tab** switch tabs and **Ctrl+W** closes the current one (middle-click also closes a tab). Each tab keeps its view and undo history.
- Open tabs come back the next time you start Board+.

## Drawing

Pick a tool in the toolbar at the top, or press its key:

| Tool | Key | Tool | Key |
|---|---|---|---|
| Select | V or 1 | Arrow | A or 5 |
| Rectangle | R or 2 | Line | L or 6 |
| Diamond | D or 3 | Pencil | P or 7 |
| Ellipse | O or 4 | Text | T or 8 |
| Hand (pan) | H | Image | 9 |
| Eraser | E or 0 | Keep tool active | Q |

- Double-click a shape (or select it and press **Enter**) to type text inside it. Use the Text tool (**T**) for free text.
- Hover a shape to see dots on its sides; drag from a dot to draw an arrow connected to the shape. Connected arrows follow when you move the shapes.
- The properties panel changes stroke, fill, stroke style, sloppiness, corners, fonts, arrow type and arrowheads.
- Right-click opens the context menu (copy and paste styles, layers, flip, lock, copy as PNG and more).

## Navigating

- Scroll the mouse wheel to zoom. Drag with the middle mouse button, or hold **Space** and drag, to pan.
- **Shift+1** fits everything on screen; **Shift+2** zooms to the selection; **Shift+0** resets to 100%.
- **Ctrl+F** finds text on the board.
- The mouse back and forward buttons move between the boards you visited.

## Useful shortcuts

| Action | Keys |
|---|---|
| Undo / redo | Ctrl+Z / Ctrl+Y |
| Duplicate | Ctrl+D |
| Group / ungroup | Ctrl+G / Ctrl+Shift+G |
| Lock / unlock | Ctrl+Shift+L |
| Copy as PNG | Shift+Alt+C |
| Toggle grid | Ctrl+' |
| View mode (read only) | Alt+R |
| Full screen | F11 |
| All shortcuts | F1 |

Every shortcut can be changed in **Settings → Shortcuts**.

## Images and notes

- Drag images (PNG, JPG, WebP, GIF, SVG) from Explorer or a browser onto the board, or paste them with **Ctrl+V**. They are copied into `data\images`.
- Drag Markdown files (`.md`) onto the board to add them as note cards. The note shows the file's content and opens it on click.
- With an Obsidian vault chosen in Settings, notes and images can also come from the vault. See [Obsidian integration](obsidian.md).

## Saving and backups

Boards save automatically a moment after each change; the status in the bottom-right corner shows **Saved**. Every board is a JSON file in `data\boards`. Copy the `data` folder to back everything up, or open it from **Settings → Open folder**.
