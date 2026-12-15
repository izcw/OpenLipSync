import { defineConfig } from 'vite';

// The static server has no /api or /data endpoints. Its root must open the
// standalone player, and a missing JSON file must not return the workbench.
export default defineConfig({
  appType: 'mpa',
  build: { outDir: 'dist/web' },
  preview: { host: '127.0.0.1', port: 8080, strictPort: true },
  plugins: [
    {
      name: 'standalone-player',
      configurePreviewServer({ middlewares }) {
        middlewares.use((req, _res, next) => {
          if (req.url?.split('?')[0] === '/') req.url = '/embed.html' + req.url.slice(1);
          next();
        });
      },
    },
  ],
});
