import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const page = name => fileURLToPath(new URL('./outlook/' + name + '.html', import.meta.url));

export default defineConfig({
  publicDir: false,
  plugins: [react()],
  build: {
    target: 'es2022',
    emptyOutDir: false,
    assetsDir: 'outlook/assets',
    rollupOptions: { input: [page('nom-b-startup'), page('nom-b-startup-review')] },
  },
});
