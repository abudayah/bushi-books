import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests-e2e/**/*.e2e.test.ts'],
    exclude: ['node_modules/**', '.next/**'],
    reporters: ['default'],
  },
});
