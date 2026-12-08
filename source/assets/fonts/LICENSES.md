# Bundled fonts

Board+ draws text with the same fonts as Excalidraw (`fontFamily` ids below), plus JetBrains Mono NL for note cards. The full license texts are in [`licenses/`](licenses/).

| `fontFamily` | File | Font | Copyright | License | Source and changes |
|---|---|---|---|---|---|
| 1 | `Virgil-Regular.woff2` | Virgil | © 2021–present Ellinor Rapp, Reserved Font Name "Virgil" | SIL OFL 1.1 ([text](licenses/Virgil-OFL.md)) | [excalidraw/virgil](https://github.com/excalidraw/virgil) `Virgil.woff2`, unmodified (renamed file only) |
| 2, 9 | `LiberationSans-Regular.ttf` | Liberation Sans 2.1.5 | © 2010 Google Corporation, © 2012 Red Hat, Reserved Font Name "Liberation" | SIL OFL 1.1 ([text](licenses/LiberationSans-OFL.txt)) | [liberationfonts/liberation-fonts](https://github.com/liberationfonts/liberation-fonts) release 2.1.5, unmodified |
| 3 | `CascadiaCode-Regular.woff2` | Cascadia Code 2407.24 | © 2019–present Microsoft Corporation, Reserved Font Name "Cascadia Code" | SIL OFL 1.1 ([text](licenses/CascadiaCode-OFL.txt)) | [microsoft/cascadia-code](https://github.com/microsoft/cascadia-code) release v2407.24, `woff2/static`, unmodified |
| 4, 5 | `Excalifont-Regular.ttf` | Excalifont | © 2024 Excalidraw | SIL OFL 1.1, no Reserved Font Name ([text](licenses/Excalifont-OFL.txt)) | Excalidraw's `.woff2` Unicode-range parts, converted to TTF and merged with fontTools; glyphs unchanged |
| 6 | `Nunito-Regular.ttf` | Nunito | © 2014 The Nunito Project Authors | SIL OFL 1.1, no Reserved Font Name ([text](licenses/Nunito-OFL.txt)) | Excalidraw's `.woff2` parts, converted to TTF and merged with fontTools; glyphs unchanged |
| 7 | `LilitaOne-Regular.ttf` | Lilita One | © 2011 Juan Montoreano, Reserved Font Name "Lilita" | SIL OFL 1.1 ([text](licenses/LilitaOne-OFL.txt)) | [google/fonts](https://github.com/google/fonts/tree/main/ofl/lilitaone), unmodified |
| 8 | `ComicShanns-Regular.ttf` | Comic Shanns | © 2018 Shannon Miwa; © 2023–2024 Jesus Gonzalez, Rodrigo Batista de Moraes, Fini Jastrow, Kyle Beechly | MIT ([text](licenses/ComicShanns-MIT.txt)) | Excalidraw's `.woff2` parts, converted to TTF and merged with fontTools; glyphs unchanged |
| notes | `JetBrainsMonoNL-*.ttf` | JetBrains Mono NL 2.304 | © 2020 The JetBrains Mono Project Authors | SIL OFL 1.1, no Reserved Font Name ([text](licenses/JetBrainsMonoNL-OFL.txt)) | [JetBrains/JetBrainsMono](https://github.com/JetBrains/JetBrainsMono) release files, unmodified |

Fonts with a Reserved Font Name are shipped exactly as published by their authors. The converted fonts have no Reserved Font Name, so the OFL allows the conversion as long as the license travels with them.

Characters these fonts lack (emoji, symbols) fall back to the fonts installed with Windows (Segoe UI, Segoe UI Symbol, Segoe UI Emoji); those are read from the system and not bundled.
