<p align="center"><img src="source/assets/icon.png" width="96" alt="Board+ icon"></p>

<h1 align="center">Board+</h1>

<p align="center">A fast, hand-drawn style infinite whiteboard for Windows.<br>Your boards are plain files in a folder next to the app — no account, no cloud, no install.</p>

<p align="center"><b>English</b> · <a href="README.pt-BR.md">Português</a></p>

![Board+ welcome board](docs/screenshots/welcome.png)

## Features

- **Infinite canvas** with the Excalidraw look: rectangles, ellipses, diamonds, arrows, lines, pencil, text, images and frames, with the same fonts and sketchy style.
- **Connected arrows** that follow the shapes they link (straight, curved or elbow).
- **Note cards** that render Markdown, written in the board or embedded from an Obsidian vault.
- **Library** with folders and subfolders, search, pinned and recent boards, and thumbnails.
- **Tabs** to keep several boards open, restored when you start the app again.
- **Fast on big boards**: GPU rendering (WebGL) keeps thousands of elements smooth.
- **Obsidian friendly (optional)**: embed notes and images from your vault and import Excalidraw drawings and `.canvas` files. Board+ only reads the vault.
- **AI ready**: Claude can create and edit boards through the built-in [MCP server](docs/en/mcp.md).
- **Portable**: everything lives in the `data` folder next to `Board+.exe`.

![Board+ library](docs/screenshots/library.png)

## Download

1. Open the [latest release](../../releases/latest).
2. Download `BoardPlus-<version>-windows-portable.zip`.
3. Extract it to any folder you like (for example `Documents\Board+`).
4. Run `Board+.exe`.

Requirements: Windows 10 or 11 (64-bit) with the Microsoft Edge WebView2 Runtime, which Windows 11 and up-to-date Windows 10 already include. If the app does not open, install the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).

## "Windows protected your PC" — why it appears and what to do

The first time you open Board+, Windows may show a blue **Microsoft Defender SmartScreen** window saying *"Windows protected your PC"*.

**Why it appears.** SmartScreen warns about every downloaded program that is not signed with a code-signing certificate and that few people have downloaded so far. Board+ is a free, open-source project and is not signed yet, because those certificates are paid every year. The warning is about the app being **unknown** to Microsoft, not about anything found inside it.

**How you can check it.** The full source code is in this repository, and every release is built by [GitHub Actions](.github/workflows/release.yml) straight from it, never on a personal computer. Each release lists the file's SHA-256 so you can compare it (`Get-FileHash .\Board+.exe` in PowerShell).

**How to open the app:**

1. In the blue window, click **More info**.
2. Click **Run anyway**.

Windows remembers the choice for that file, so this happens only once per version.

If your browser stops the download ("isn't commonly downloaded"), open the downloads list, click **⋯** next to the file and choose **Keep** → **Show more** → **Keep anyway**.

## Getting started

The app opens on a **Welcome** board with the basics. Press **F1** to see every keyboard shortcut and **Ctrl+O** to go to your library. More in the [user guide](docs/en/getting-started.md).

## Your data

| What | Where |
|---|---|
| Boards (`.board`, JSON) | `data\boards` |
| Images you add | `data\images` |
| Settings | `data\settings.json` |
| Thumbnails and caches (safe to delete) | `data\cache` |

**Settings → Open folder** shows it. To back up, copy the `data` folder. To move Board+ to another PC, copy the whole folder. To update, replace `Board+.exe` and keep `data`.

## Guides

- [User guide](docs/en/getting-started.md)
- [Obsidian integration](docs/en/obsidian.md)
- [AI assistants (MCP)](docs/en/mcp.md)
- [Building from source](docs/en/building.md)

## License

Board+ is free software under the [MIT License](LICENSE). It bundles fonts, icons and libraries from other projects; see [third-party notices](THIRD_PARTY_NOTICES.md). Board+ is an independent project, not affiliated with Excalidraw or Obsidian.
