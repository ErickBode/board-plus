# Building from source

[Português](../pt-BR/building.md)

Board+ is a [Tauri 2](https://tauri.app) app: a Rust backend (`source/src-tauri`) and a React + PixiJS (WebGL) frontend (`source/src`).

## Requirements

- Windows 10 or 11 (64-bit) with the WebView2 Runtime
- [Rust](https://rustup.rs) stable with the MSVC toolchain and Visual Studio Build Tools (C++ workload)
- [Node.js](https://nodejs.org) 22.12 or newer

## Run in development

```powershell
cd source
npm ci
npm run tauri -- dev
```

`npm run dev` starts only the Vite frontend; file and note commands need the Tauri backend.

In development the app's root folder is the repository root, so it uses the `data` folder there (it is ignored by git).

## Tests

```powershell
cd source
npx tsc --noEmit
npm test
cargo test --release --manifest-path src-tauri/Cargo.toml
```

## Build the executable

```powershell
cd source
npx tauri build --no-bundle
```

The executable is `source/src-tauri/target/release/board-plus-webview.exe`. Copy it next to a `data` folder (or into an empty folder) as `Board+.exe`.

## Releases

Pushing a tag such as `v0.4.0` runs [the release workflow](../../.github/workflows/release.yml): it tests, builds the portable ZIP on GitHub's Windows runners and publishes a GitHub Release with the notes from [CHANGELOG.md](../../CHANGELOG.md) and the SHA-256 of the files.

## Project layout

| Path | Contents |
|---|---|
| `source/src` | Frontend: editor (`lib/editor.ts`), WebGL renderer (`canvas/`), UI (`components/`) |
| `source/src-tauri/src` | Backend: board files, library and folders, Obsidian import, MCP server (`mcp.rs`) |
| `source/assets` | Fonts, icons and app icon |
| `docs` | Guides and screenshots |
