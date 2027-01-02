/**
 * The server tier's build: one self-contained ES module per process, for Node.
 *
 * Bundled rather than run from source, because the workspace packages are TypeScript that
 * Node cannot load as they stand, and a production process should start from what was
 * built and tested, not from a transpiler at boot. Node's own modules stay external.
 */

import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    ssr: true,
    outDir: 'dist',
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    rollupOptions: {
      input: {
        server: 'src/main/server.ts',
        worker: 'src/main/worker.ts',
        settings: 'src/main/settings.ts',
        analytics: 'src/main/analytics.ts',
      },
      output: { format: 'es', entryFileNames: '[name].js' },
    },
  },
  ssr: { noExternal: true, target: 'node' },
});
