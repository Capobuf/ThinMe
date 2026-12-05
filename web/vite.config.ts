import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig(({ command }) => {
  const apiTarget = process.env.API_PROXY_TARGET;
  const mqttTarget = process.env.MQTT_WS_PROXY_TARGET;
  if (command === 'serve' && !(apiTarget && mqttTarget)) {
    throw new Error(
      'API_PROXY_TARGET and MQTT_WS_PROXY_TARGET are required for the dev server',
    );
  }
  return {
    plugins: [react(), tailwindcss()],
    resolve: { tsconfigPaths: true },
    server: {
      host: true,
      port: 5173,
      strictPort: true,
      // The simulated agents reach the console by its Compose service name.
      allowedHosts: ['web'],
      // Keeps the browser's Host header (the server compares it with Origin) and adds X-Forwarded-For.
      // Agents reach the broker over WebSocket on the same port as the console (SPEC 07.2), and so does the
      // remote assistance viewer's tunnel to the server.
      proxy:
        apiTarget && mqttTarget
          ? {
              '/api': { target: apiTarget, xfwd: true, ws: true },
              '/mqtt': { target: mqttTarget, ws: true },
            }
          : undefined,
    },
  };
});
