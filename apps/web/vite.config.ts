import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// E2E=1 adds the GEOS smoke page as an extra build input. The production build is unchanged.
const e2e = process.env.E2E
  ? { rollupOptions: { input: { main: 'index.html', geos: 'e2e/geos.html' } } }
  : {};

export default defineConfig({
  plugins: [react()],
  build: e2e,
});
