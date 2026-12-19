import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'path';
import { defineConfig, loadEnv } from 'vite';

const pwaBuildVersionPlugin = () => ({
  name: 'chat-task-pwa-build-version',
  apply: 'build' as const,
  async closeBundle() {
    const serviceWorkerPath = path.resolve(__dirname, 'dist/sw.js');
    const source = await readFile(serviceWorkerPath, 'utf8');
    const buildMarker = "'__CHAT_TASK_BUILD_VERSION__'";
    if (!source.includes(buildMarker)) {
      throw new Error('The service worker build-version marker is missing.');
    }
    await writeFile(
      serviceWorkerPath,
      source.replace(buildMarker, `'${Date.now().toString(36)}'`),
      'utf8',
    );
  },
});

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const dmsApiTarget =
    process.env.VITE_DMS_API_URL ||
    env.VITE_DMS_API_URL ||
    process.env.VITE_API_URL ||
    env.VITE_API_URL ||
    'http://localhost:3000';

  return {
    plugins: [react(), tailwindcss(), pwaBuildVersionPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3002,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      proxy: {
        '/dms-api': {
          target: dmsApiTarget,
          changeOrigin: true,
          rewrite: (p) => p.replace(/^\/dms-api/, ''),
        },
      },
    },
  };
});
