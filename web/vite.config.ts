import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig(({ command }) => {
  const apiTarget = process.env.API_PROXY_TARGET;
  if (command === 'serve' && !apiTarget) {
    throw new Error('API_PROXY_TARGET is required for the dev server');
  }
  return {
    plugins: [react(), tailwindcss()],
    resolve: { tsconfigPaths: true },
    server: {
      host: true,
      port: 5173,
      strictPort: true,
      // Keeps the browser's Host header (the server compares it with Origin) and adds X-Forwarded-For.
      proxy: apiTarget
        ? { '/api': { target: apiTarget, xfwd: true } }
        : undefined,
    },
  };
});
