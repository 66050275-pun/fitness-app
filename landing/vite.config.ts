import { sampleMenu } from './menu';
import { build, defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const appUrl = loadEnv(mode, process.cwd()).VITE_APP_URL;
  if (appUrl && !/^https?:\/\//.test(appUrl)) throw new Error('VITE_APP_URL must be an HTTP(S) URL');
  return {
    root: 'landing',
    define: { __SAMPLE_MENU__: JSON.stringify(sampleMenu) },
    base: './',
    envDir: '..',
    server: { port: 5174 },
    preview: { port: 4174 },
    build: { outDir: '../dist-landing', emptyOutDir: true },
    plugins: [
      {
        name: 'standalone-app-link',
        apply: 'build',
        async closeBundle() {
          // Keep the optional app separate so the marketing page never boots the vault.
          if (!appUrl) await build({ configFile: 'vite.config.ts', build: { outDir: 'dist-landing/app' } });
        },
      },
    ],
  };
});
