import { defineConfig, type Plugin } from 'vite';
import solidPlugin from 'vite-plugin-solid';
import path from 'path';

/**
 * Fail the build when output chunks import each other in a circle. One of them
 * then runs before the other has defined its exports, which can throw
 * "Cannot access 'x' before initialization" before anything is rendered. The
 * type check, the unit tests and the bundler all pass in that case.
 */
function failOnCircularChunks(): Plugin {
  return {
    name: 'ogmara-fail-on-circular-chunks',
    generateBundle(_options, bundle) {
      const done = new Set<string>();
      const visit = (file: string, trail: string[]): void => {
        if (trail.includes(file)) {
          this.error(`Circular chunks: ${[...trail.slice(trail.indexOf(file)), file].join(' -> ')}`);
        }
        const chunk = bundle[file];
        if (done.has(file) || chunk?.type !== 'chunk') return;
        for (const dep of chunk.imports) visit(dep, [...trail, file]);
        done.add(file);
      };
      for (const file of Object.keys(bundle)) visit(file, []);
    },
  };
}

export default defineConfig({
  plugins: [solidPlugin(), failOnCircularChunks()],
  define: {
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version || '0.1.0'),
  },
  resolve: {
    alias: {
      // Force Vite to use the local node_modules version of @noble packages,
      // not a stale system-level ~/node_modules version missing async APIs.
      // @ogmara/sdk is linked via `file:` (a symlink), so resolution of its
      // @noble imports starts from the SDK's real path — OUTSIDE this app's
      // node_modules — and fails. Aliasing pins them to the app's copy.
      // @noble/ciphers (XChaCha20 for E2E DM/channel/media content, incl. P5
      // encrypted media) needs the same treatment as ed25519/hashes.
      '@noble/ed25519': path.resolve(__dirname, 'node_modules/@noble/ed25519/index.js'),
      '@noble/hashes': path.resolve(__dirname, 'node_modules/@noble/hashes'),
      '@noble/ciphers': path.resolve(__dirname, 'node_modules/@noble/ciphers'),
    },
  },
  // Tauri expects a fixed port during dev
  server: {
    port: 1420,
    strictPort: true,
  },
  build: {
    target: 'esnext',
    // This is a Tauri app — assets load from the local app bundle, not over
    // the network, so the default 500 kB chunk-size advisory isn't
    // actionable here. Raise it past the app chunk so the build output stays
    // clean.
    chunkSizeWarningLimit: 2000,
    // No manualChunks here. The app is loaded from the local bundle, so
    // splitting out a vendor cache gains nothing, and hand-made groups can
    // import each other: `sdk` <-> `vendor` did, and 1.89.0-1.89.2 started to a blank
    // window (see failOnCircularChunks).
  },
  // Prevent vite from obscuring Rust errors
  clearScreen: false,
});
