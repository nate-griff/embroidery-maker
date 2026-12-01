import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: { __E2E__: false },
  test: {
    environment: 'happy-dom',
    setupFiles: ['test/setup.ts'],
    include: ['test/**/*.test.{ts,tsx}'],
  },
});
