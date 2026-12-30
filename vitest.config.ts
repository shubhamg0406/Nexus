import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': rootDir,
    },
  },
  test: {
    environment: 'node',
    globals: true,
    pool: 'threads',
    restoreMocks: true,
    clearMocks: true,
    setupFiles: ['./src/test/setup.ts'],
    testTimeout: 20_000,
  },
});
