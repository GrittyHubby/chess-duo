import { defineConfig, type Plugin } from 'vite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

/** Emits sw.js with a precache list of every built file and a content-hash version. */
function serviceWorker(): Plugin {
  return {
    name: 'chess-duo-sw',
    apply: 'build',
    enforce: 'post',
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      const pub = ['index.html', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png'];
      const assets = ['./', ...[...new Set([...files, ...pub])].map((f) => './' + f)];
      const hash = createHash('sha256');
      for (const f of files.sort()) {
        const o = bundle[f];
        hash.update(f + (o.type === 'chunk' ? o.code : typeof o.source === 'string' ? o.source : Buffer.from(o.source)));
      }
      const version = pkg.version + '-' + hash.digest('hex').slice(0, 10);
      const src = readFileSync(new URL('./sw-template.js', import.meta.url), 'utf8')
        .replace('__VERSION__', version)
        .replace('__ASSETS__', JSON.stringify(assets, null, 2));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}

export default defineConfig({
  // Relative base: the same build works at a domain root or under /chess-duo/ on GitHub Pages.
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [serviceWorker()],
  build: { target: 'es2020', sourcemap: false, assetsInlineLimit: 4096 },
  test: { include: ['test/**/*.test.ts'] },
} as any);
