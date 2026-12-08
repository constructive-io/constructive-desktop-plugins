import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), tailwindcss()],
  resolve: { dedupe: ['react', 'react-dom', 'three'] },
  // The 3D plugins pin different Vim3D versions. Pre-bundling keys packages by
  // name and would hand every plugin the same copy, so leave them unbundled.
  optimizeDeps: {
    exclude: ['@vim3d/core', '@vim3d/parser', '@vim3d/threejs'],
    // CommonJS, so it still needs bundling.
    include: ['@constructive-desktop/plugin-vim3d > @vim3d/core > earcut'],
  },
  // Local only. WORKSPACE_DEV_PUBLIC=1 opens it to a preview proxy.
  server: process.env.WORKSPACE_DEV_PUBLIC
    ? { port: 5197, host: true, allowedHosts: true }
    : { port: 5197 },
});
