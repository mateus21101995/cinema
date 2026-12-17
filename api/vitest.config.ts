import tsconfigPaths from 'vite-tsconfig-paths';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Resolve os aliases do tsconfig.json, incluindo os criados por `nest g library`.
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    setupFiles: ['reflect-metadata'],
    include: ['src/**/*.spec.ts'],
  },
});
