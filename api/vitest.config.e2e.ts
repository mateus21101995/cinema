import tsconfigPaths from 'vite-tsconfig-paths';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Resolve os aliases do tsconfig.json, incluindo os criados por `nest g library`.
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    setupFiles: ['reflect-metadata'],
    globalSetup: ['test/containers.ts'],
    include: ['test/**/*.e2e-spec.ts'],
    fileParallelism: false, // partilham a mesma base de dados
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
