import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createProxyMiddleware } from './proxy-handler.mjs';

function nineRouterProxyPlugin() {
  const middleware = createProxyMiddleware();
  return {
    name: 'ninerouter-proxy',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig({
  plugins: [react(), nineRouterProxyPlugin()],
  server: {
    host: '127.0.0.1',
    port: 3456,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('highlight.js')) return 'highlight';
          if (id.includes('motion')) return 'motion';
          if (id.includes('marked') || id.includes('dompurify')) return 'markdown';
          if (id.includes('react-dom') || id.includes('react')) return 'react';
          return undefined;
        },
      },
    },
  },
});
