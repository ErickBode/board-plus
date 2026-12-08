# Compilar a partir do código

[English](../en/building.md)

O Board+ é um app [Tauri 2](https://tauri.app): backend em Rust (`source/src-tauri`) e frontend em React + PixiJS (WebGL) (`source/src`).

## Requisitos

- Windows 10 ou 11 (64 bits) com o WebView2 Runtime
- [Rust](https://rustup.rs) estável com o toolchain MSVC e o Visual Studio Build Tools (carga de trabalho C++)
- [Node.js](https://nodejs.org) 22.12 ou mais novo

## Rodar em desenvolvimento

```powershell
cd source
npm ci
npm run tauri -- dev
```

`npm run dev` inicia só o frontend Vite; os comandos de arquivos e notas precisam do backend Tauri.

Em desenvolvimento, a pasta raiz do app é a raiz do repositório, então ele usa a pasta `data` de lá (ignorada pelo git).

## Testes

```powershell
cd source
npx tsc --noEmit
npm test
cargo test --release --manifest-path src-tauri/Cargo.toml
```

## Gerar o executável

```powershell
cd source
npx tauri build --no-bundle
```

O executável sai em `source/src-tauri/target/release/board-plus-webview.exe`. Copie-o como `Board+.exe` para junto de uma pasta `data` (ou para uma pasta vazia).

## Versões

Enviar uma tag como `v0.4.0` roda [o workflow de release](../../.github/workflows/release.yml): ele testa, gera o ZIP portátil nas máquinas Windows do GitHub e publica uma Release com as notas do [CHANGELOG.md](../../CHANGELOG.md) e o SHA-256 dos arquivos.

## Estrutura

| Caminho | Conteúdo |
|---|---|
| `source/src` | Frontend: editor (`lib/editor.ts`), renderizador WebGL (`canvas/`), interface (`components/`) |
| `source/src-tauri/src` | Backend: arquivos dos boards, biblioteca e pastas, importação do Obsidian, servidor MCP (`mcp.rs`) |
| `source/assets` | Fontes, ícones e ícone do app |
| `docs` | Guias e screenshots |
