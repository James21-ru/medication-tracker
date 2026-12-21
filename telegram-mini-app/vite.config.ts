import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const cacheVersion = process.env.MINI_APP_VERSION ?? 'local';
const localScanner = process.env.LIFECARE_SCANNER_LOCAL === '1';

export default defineConfig(({ command, mode }) => {
  const catalogDev = mode === 'catalog-dev';
  const isolated = localScanner || catalogDev;
  // И Telegram, и автономная сборка ищут упаковки на том же сайте.
  const bundledCatalog = command === 'build' && !localScanner;
  if (localScanner && catalogDev) throw new Error('Выберите один режим проверки сканера.');
  return {
    base: catalogDev ? './' : localScanner ? '/' : process.env.MINI_APP_BASE ?? '/',
    envDir: isolated ? false : undefined,
    envPrefix: catalogDev ? [] : localScanner ? 'VITE_CATALOG_API_BASE_URL' : undefined,
    define: {
      'import.meta.env.LIFECARE_SCANNER_LOCAL': JSON.stringify(isolated),
      'import.meta.env.LIFECARE_BUNDLED_CATALOG': JSON.stringify(bundledCatalog),
    },
    server: localScanner ? {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      headers: {
        'Content-Security-Policy': [
          "default-src 'self'",
          "script-src 'self' 'unsafe-inline'",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob:",
          "media-src 'self' blob:",
          "connect-src 'self' ws://127.0.0.1:5173 http://127.0.0.1:8001",
        ].join('; '),
      },
    } : undefined,
    plugins: [
      react(),
      bundledCatalog && {
        name: 'package-catalog',
        generateBundle() {
          let date: string | undefined;
          for (let part = 0; part < 10; part++) {
            const source = readFileSync(new URL(`./catalog-dev/${part}.json.gz`, import.meta.url));
            const data = JSON.parse(gunzipSync(source).toString('utf8'));
            date ??= data.date;
            if (!date || date !== data.date || data.version !== 1 || data.part !== part || !Object.keys(data.items).length) {
              throw new Error(`Проверьте часть ${part} справочника и дату выгрузки.`);
            }
            this.emitFile({ type: 'asset', source, fileName: `catalog/${part}.json.gz` });
          }
        },
      },
      isolated && {
        name: 'local-scanner',
        transformIndexHtml: {
          order: 'pre',
          handler: (html) => html.replace('<script src="https://telegram.org/js/telegram-web-app.js"></script>', ''),
        },
      },
      {
        name: 'lifecare-release-cache-version',
        transformIndexHtml: {
          order: 'post',
          handler: (html) => html.replace(/(assets\/(?:app\.js|index\.css))(?=["'])/g, `$1?v=${encodeURIComponent(cacheVersion)}`),
        },
      },
    ],
    // Telegram's webview can keep index.html in its cache longer than a Pages
    // deployment. Stable filenames mean a cached shell never points to a
    // non-existent hashed bundle after the next release.
    build: {
      outDir: catalogDev ? 'dist-dev' : 'dist',
      rollupOptions: {
        output: {
          entryFileNames: 'assets/app.js',
          chunkFileNames: 'assets/[name].js',
          assetFileNames: 'assets/[name][extname]',
        },
      },
    },
  };
});
