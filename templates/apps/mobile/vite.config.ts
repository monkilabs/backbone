import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  root: __dirname,
  // Vite empties only an outDir inside the project root; this one is outside,
  // and `cap sync` copies all of it, so stale chunks would ship in the app.
  build: { outDir: '../../dist/apps/mobile', emptyOutDir: true },
});
