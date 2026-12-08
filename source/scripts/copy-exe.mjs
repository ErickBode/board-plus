import { copyFile, mkdir } from 'node:fs/promises';
import { constants } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = new URL('../../', import.meta.url);
await mkdir(new URL('data/cache/migration/', root), { recursive: true });
// Keep the native build available until visual and performance validation is complete.
await copyFile(new URL('Board+.exe', root), new URL('data/cache/migration/Board+-previous.exe', root), constants.COPYFILE_EXCL).catch(error => { if (!['ENOENT','EEXIST'].includes(error.code)) throw error; });
const exe = new URL('../src-tauri/target/release/board-plus-webview.exe', import.meta.url);
await copyFile(exe, new URL('Board+.exe', root));
console.log(`Built ${fileURLToPath(new URL('Board+.exe', root))}`);
