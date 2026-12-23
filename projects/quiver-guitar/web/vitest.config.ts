import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@music-core': path.resolve(__dirname, 'packages/music-core'),
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    environment: 'node',
    include: ['packages/music-core/__tests__/**/*.test.ts', 'src/**/*.test.ts'],
  },
});
