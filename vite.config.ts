import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

const rootDir = import.meta.dirname;

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generated image output) still resolve
      // in production builds. Keep this until asset references are migrated.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(rootDir, 'dist');
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(rootDir, 'src'),
      },
    },
    build: {
      rolldownOptions: {
        output: {
          // Keep framework code out of the application entry chunk. Split
          // icons by importer set so lazy modules do not preload every icon.
          // Preserve module evaluation order because this is a manual split.
          strictExecutionOrder: true,
          codeSplitting: {
            groups: [
              {
                name: 'framework',
                test: /node_modules[\\/](react|react-dom|scheduler)([\\/]|$)/,
                priority: 20,
              },
              {
                name: 'ui-icons',
                test: /node_modules[\\/]lucide-react([\\/]|$)/,
                entriesAware: true,
                priority: 10,
              },
            ],
          },
        },
      },
    },
    server: {
      // Preserve the existing AI Studio opt-out for HMR/file watching.
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
