import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
export default defineConfig({
  plugins: [react()], clearScreen: false,
  server: { port: 1450, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 1600 },
});
