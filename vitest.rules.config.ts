import { defineConfig } from 'vitest/config';

/** Needs the Firestore emulator, so `npm test` leaves these out. Run with `npm run test:rules`. */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/firestore/**/*.rules.ts'],
    // The files share one emulator database and clear it.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
