import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), tailwindcss()],
  resolve: { dedupe: ['react', 'react-dom', 'three'] },
  // Local only. WORKSPACE_DEV_PUBLIC=1 opens it to a preview proxy.
  server: process.env.WORKSPACE_DEV_PUBLIC
    ? { port: 5197, host: true, allowedHosts: true }
    : { port: 5197 },
});
