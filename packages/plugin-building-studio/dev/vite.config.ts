import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), tailwindcss()],
  resolve: { dedupe: ['react', 'react-dom', 'three'] },
  server: process.env.WORKSPACE_DEV_PUBLIC
    ? { port: 5195, host: true }
    : { port: 5195 },
});
