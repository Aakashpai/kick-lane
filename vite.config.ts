import { defineConfig } from 'vite';

// Relative base: the built files work from any host subpath.
export default defineConfig({ base: './', build: { target: 'es2022', chunkSizeWarningLimit: 900 } });
