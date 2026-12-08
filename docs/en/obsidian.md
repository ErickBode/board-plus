# Obsidian integration

[Português](../pt-BR/obsidian.md)

Obsidian is optional. Board+ works on its own, and its boards never depend on a vault. When you choose a vault, Board+ can show your notes and images and import your drawings. **Board+ only reads the vault; it never creates, changes or deletes anything in it.**

## Choose the vault

1. Open **Settings** (**Ctrl+,**).
2. Under **Obsidian → Vault**, click **Choose…** and pick your vault folder (the one that contains `.obsidian`).
3. If your vault is opened in Obsidian under a different name than its folder, type that name in **Vault name in links**, so links open the right vault.

## Notes on a board

- Click **Insert note** in the toolbar, or drag `.md` files from Explorer onto the board. Each one becomes a note card that renders the Markdown (headings, lists, checkboxes, code, tables, images and wikilinks).
- Notes are read from the file every time, so edits made in Obsidian show up on the board.
- Links inside a note open in Obsidian (notes) or in your browser (web addresses).
- Notes and images do not have to be inside the vault, but `[[wikilinks]]` and embedded images are resolved through the vault.

## Links

Any element can have a link: a web address, a `[[Note]]` from the vault or another board. Click the link icon on the element, or hold **Ctrl** and click the element, to follow it.

## Importing drawings and canvases

On Home, click the **Import** icon at the bottom of the sidebar, then **Scan vault for boards**. Board+ lists:

- drawings made with the **Excalidraw plugin** (`.md` files with `excalidraw-plugin` in the frontmatter);
- Obsidian **Canvas** files (`.canvas`): groups become labeled rectangles, text cards become note cards, file cards become notes or images, and edges become connected arrows.

Pick the ones you want and click **Import**. Each import creates a new, independent board in your library; the original files stay untouched, and later edits in Board+ do not change them.
