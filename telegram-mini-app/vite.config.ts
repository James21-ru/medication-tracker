import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { buildPrescriptionCatalog } from './src/rebuild/domain/prescription-catalog.ts';

const cacheVersion = process.env.MINI_APP_VERSION ?? 'local';
const localScanner = process.env.LIFECARE_SCANNER_LOCAL === '1';

// Обрабатываем открытые данные об упаковках по частям, не сохраняя исходные записи в индексе.
function* catalogRows(emitPart?: (part: number, source: Buffer) => void) {
  let date: string | undefined;
  for (let part = 0; part < 10; part++) {
    const source = readFileSync(new URL(`./catalog-dev/${part}.json.gz`, import.meta.url));
    const data = JSON.parse(gunzipSync(source).toString('utf8'));
    date ??= data.date;
    if (!date || date !== data.date || data.version !== 1 || data.part !== part || !Object.keys(data.items).length) {
      throw new Error(`Проверьте часть ${part} справочника и дату выгрузки.`);
    }
    yield* Object.values<{ name?: string; form?: string | null; dosage?: string | null }>(data.items);
    emitPart?.(part, source);
  }
}

function readCatalog(emitPart?: (part: number, source: Buffer) => void) {
  const catalog = buildPrescriptionCatalog(catalogRows(emitPart));
  if (!catalog.names.length || !catalog.combinations.length) throw new Error('В справочнике нет данных для проверки назначений.');
  return JSON.stringify(catalog);
}

// Приложение загружает распознаватель со своего сайта только после выбора снимка.
function prescriptionAssets(): Plugin {
  const files = new Map([
    ['worker.min.js', 'tesseract.js/dist/worker.min.js'],
    ['worker.min.js.LICENSE.txt', 'tesseract.js/dist/worker.min.js.LICENSE.txt'],
    ['tesseract.LICENSE.txt', 'tesseract.js/LICENSE.md'],
    ['core.LICENSE.txt', 'tesseract.js-core/LICENSE'],
    ['tesseract-core-lstm.wasm.js', 'tesseract.js-core/tesseract-core-lstm.wasm.js'],
    ['tesseract-core-simd-lstm.wasm.js', 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js'],
    ['rus.traineddata.gz', '@tesseract.js-data/rus/4.0.0_best_int/rus.traineddata.gz'],
    ['eng.traineddata.gz', '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'],
  ]);
  const read = (file: string) => readFileSync(new URL(`./node_modules/${file}`, import.meta.url));
  return {
    name: 'prescription-assets',
    configureServer(server) {
      const prefix = `${server.config.base}ocr/`;
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0] ?? '';
        if (req.method !== 'GET' || !path.startsWith(prefix)) return next();
        const file = files.get(path.slice(prefix.length));
        if (!file) return next();
        res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
        res.end(read(file));
      });
    },
    generateBundle() {
      for (const [name, file] of files) {
        this.emitFile({ type: 'asset', fileName: `ocr/${name}`, source: read(file) });
      }
    },
  };
}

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
          "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob:",
          "media-src 'self' blob:",
          "connect-src 'self' ws://127.0.0.1:5173 http://127.0.0.1:8001",
        ].join('; '),
      },
    } : undefined,
    plugins: [
      react(),
      prescriptionAssets(),
      {
        name: 'package-catalog',
        configureServer(server) {
          const path = `${server.config.base}ocr/names.json`;
          let catalog: string | undefined;
          server.middlewares.use((req, res, next) => {
            if (req.method !== 'GET' || req.url?.split('?')[0] !== path) return next();
            catalog ??= readCatalog();
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(catalog);
          });
        },
        generateBundle() {
          const catalog = readCatalog((part, source) => {
            if (bundledCatalog) this.emitFile({ type: 'asset', source, fileName: `catalog/${part}.json.gz` });
          });
          this.emitFile({ type: 'asset', source: catalog, fileName: 'ocr/names.json' });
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
