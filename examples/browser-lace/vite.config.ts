import { defineConfig, type Plugin } from 'vite';
import wasm from 'vite-plugin-wasm';
import topLevelAwait from 'vite-plugin-top-level-await';
import { nodePolyfills } from 'vite-plugin-node-polyfills';
import { resolve } from 'path';
import { readFile } from 'fs/promises';

/**
 * Vite plugin to serve ZK config artifacts with the URL pattern expected by HttpZkConfigProvider.
 *
 * The SDK's HttpZkConfigProvider expects:
 *   - GET /zk-config/{circuitId}/zkir -> zkir/{circuitId}.bzkir
 *   - GET /zk-config/{circuitId}/prover-key -> keys/{circuitId}.prover
 *   - GET /zk-config/{circuitId}/verifier-key -> keys/{circuitId}.verifier
 */
function zkConfigMiddleware(contractPath: string): Plugin {
  return {
    name: 'zk-config-middleware',
    configureServer(server) {
      server.middlewares.use('/zk-config', async (req, res, next) => {
        const url = req.url || '';
        if (url === '/compiler/contract-info.json') {
          res.setHeader('Content-Type', 'application/json');
          await readFile(resolve(contractPath, 'compiler/contract-info.json')).then((data) => res.end(data), next);
          return;
        }
        // Match pattern: /{circuitId}/{type}
        // Use (.+) not ([^/]+) — built-in circuits have multi-segment IDs
        // like midnight/zswap/output, midnight/zswap/input, etc.
        const match = url.match(/^\/(.+)\/(zkir|prover-key|verifier-key)$/);

        if (!match) {
          return next();
        }

        const [, circuitId, type] = match;
        let filePath: string;

        switch (type) {
          case 'zkir':
            filePath = resolve(contractPath, 'zkir', `${circuitId}.bzkir`);
            break;
          case 'prover-key':
            filePath = resolve(contractPath, 'keys', `${circuitId}.prover`);
            break;
          case 'verifier-key':
            filePath = resolve(contractPath, 'keys', `${circuitId}.verifier`);
            break;
          default:
            return next();
        }

        try {
          const content = await readFile(filePath);
          res.setHeader('Content-Type', 'application/octet-stream');
          res.setHeader('Content-Length', content.length);
          res.end(content);
        } catch {
          res.statusCode = 404;
          res.end(`ZK artifact not found: ${filePath}`);
        }
      });
    },
  };
}

const contractsDir = resolve(__dirname, '../../contracts/counter');

export default defineConfig({
  plugins: [
    nodePolyfills({ include: ['buffer', 'process'] }),
    wasm(),
    topLevelAwait(),
    zkConfigMiddleware(contractsDir),
  ],
  build: {
    target: 'esnext',
  },
  optimizeDeps: {
    // Exclude SDK from pre-bundling (it's a workspace link)
    // but include deps that contain Wasm so vite-plugin-wasm can handle them
    exclude: ['@no-witness-labs/midday-sdk'],
    include: [
      '@midnightntwrk/ledger-v9',
      '@midnight-ntwrk/compact-runtime',
    ],
  },
  resolve: {
    // Ensure compact-js is loaded only once — it uses Symbol() (not Symbol.for())
    // for its internal TypeId, so dual instances cause "ctor" undefined errors.
    dedupe: ['@midnight-ntwrk/compact-js'],
  },
  server: {
    fs: {
      // Allow serving files from the contracts directory
      allow: ['.', resolve(__dirname, '../../contracts')],
    },
  },
});
