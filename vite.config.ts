import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import {defineConfig, loadEnv, type Plugin} from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import type { IncomingMessage, ServerResponse } from 'node:http';

const rootDir = process.cwd();

type ApiHandler = (req: IncomingMessage, res: ServerResponse) => void;

/**
 * Without Firebase Admin credentials (mock mode, or a first local run) the server cannot verify a
 * sign-in, so answer the two calls the app needs before it can open the dashboard.
 */
function handleWithoutFirebaseAdmin(req: IncomingMessage, res: ServerResponse) {
  const path = (req.url || '').split('?')[0];
  let body: unknown;
  if (path === '/api/user/workspace-ownership') {
    body = { ownership: req.method === 'PUT' ? { mode: 'hosted' } : null };
  } else if (path === '/api/user/onboarding') {
    const now = Date.now();
    body = {
      onboarding: {
        uid: 'dev',
        status: 'completed',
        currentStep: 999,
        primaryCountry: 'CA',
        primaryCurrency: 'CAD',
        secondaryCountry: 'IN',
        secondaryCurrency: 'INR',
        selectedAssetClasses: [],
        providerSelections: [],
        integrationSelections: [],
        members: [],
        createdAt: now,
        updatedAt: now,
        completedAt: now,
      },
    };
  } else {
    return false;
  }
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
  return true;
}

function localApi(): Plugin {
  const hasFirebaseAdmin = () => Boolean(process.env.FIREBASE_ADMIN_PRIVATE_KEY?.trim())
    && process.env.VITE_MOCK_MODE !== 'mock';

  return {
    name: 'nexus-local-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith('/api/')) return next();
        if (!hasFirebaseAdmin() && handleWithoutFirebaseAdmin(req, res)) return;
        server.ssrLoadModule('/src/server/dev.ts')
          .then((module) => (module.default as ApiHandler)(req, res))
          .catch(next);
      });
    },
    configurePreviewServer(server) {
      let app: Promise<ApiHandler> | null = null;
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith('/api/')) return next();
        app ??= import('./src/server/app').then(({ createApiApp }) => createApiApp() as unknown as ApiHandler);
        app.then((handler) => handler(req, res)).catch(next);
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  // The API reads process.env. `VITE_`/`NEXT_PUBLIC_` values reach the browser separately.
  for (const [key, value] of Object.entries(env)) {
    if (value && !process.env[key]) process.env[key] = value;
  }

  return {
    envPrefix: ['VITE_', 'NEXT_PUBLIC_'],
    plugins: [
      react(), 
      tailwindcss(),
      localApi(),
      VitePWA({
        registerType: 'autoUpdate',
        // Registered in src/lib/serviceWorker.ts, which copes with browsers that refuse service workers.
        injectRegister: false,
        devOptions: {
          enabled: false,
        },
        workbox: {
          // Without these an open or restored tab keeps the old version, even after a reload, until every
          // Nexus tab is closed. The plugin only sets them when it registers the service worker itself.
          skipWaiting: true,
          clientsClaim: true,
          // The PDF reader is 2 MB and only for Indian statements, so it is fetched when somebody uses it.
          globIgnores: ['**/node_modules/**/*', '**/pdf*'],
          // Sign-in and OAuth callbacks must reach the server, not the cached app shell.
          navigateFallbackDenylist: [/^\/api\//, /^\/__\//, /\.txt$/],
        },
        manifest: {
          name: 'Nexus Portfolio',
          short_name: 'Nexus',
          description: 'A private, multi-currency global wealth tracker.',
          theme_color: '#12141D',
          background_color: '#ECEEF4',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: 'pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png'
            },
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png'
            }
          ]
        }
      })
    ],
    resolve: {
      alias: {
        '@': rootDir,
      },
    },
    build: {
      rollupOptions: {
        output: {
          // A server that does not know `.mjs` would send the PDF worker with a type browsers refuse to run.
          assetFileNames: ({ names }) => (names[0]?.endsWith('.mjs') ? 'assets/[name]-[hash].js' : 'assets/[name]-[hash][extname]'),
        },
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
    },
  };
});
