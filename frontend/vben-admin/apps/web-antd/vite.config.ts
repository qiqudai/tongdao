import { resolve } from 'node:path';
import process from 'node:process';

import { defineConfig } from '@vben/vite-config';

import { loadEnv } from 'vite';

export default defineConfig(async ({ mode }) => {
  const environment = loadEnv(mode, process.cwd(), '');
  const portal = environment.VITE_PORTAL ?? 'manage';
  const targets = {
    agent: 'http://127.0.0.1:12310',
    channel: 'http://127.0.0.1:12307',
    manage: 'http://127.0.0.1:12309',
    merchant: 'http://127.0.0.1:12306',
  } as const;
  const defaultTarget = targets[portal as keyof typeof targets];
  // Test runners may inject an isolated local API origin. Production builds
  // always retain the fixed same-portal proxy mapping above.
  const target =
    mode === 'production'
      ? defaultTarget
      : environment.VITE_LOCAL_API_PROXY_TARGET || defaultTarget;
  if (!target) throw new Error(`Unsupported portal build: ${portal}`);

  return {
    application: {},
    vite: {
      cacheDir: `node_modules/.vite-${portal}`,
      build: {
        outDir: portal === 'manage' ? 'dist' : `dist-${portal}`,
      },
      resolve: {
        alias: {
          '#/portal-routes': resolve(
            process.cwd(),
            `src/router/routes/portals/${portal}.ts`,
          ),
        },
      },
      server: {
        proxy: {
          '/api': {
            changeOrigin: true,
            rewrite: (path) => path.replace(/^\/api/, `/api/v1/${portal}`),
            target,
            ws: true,
          },
        },
      },
    },
  };
});
