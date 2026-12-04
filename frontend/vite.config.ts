import { fileURLToPath, URL } from 'node:url'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue(), vueDevTools(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: '0.0.0.0',
    proxy: {
      '/api': {
        // Overridden in docker-compose.dev.yml, where the backend is reachable as `backend`
        target: process.env.API_PROXY_TARGET ?? 'http://localhost:8080',
        changeOrigin: true,
        // A response the backend breaks off (a zip it can't go on with) has to break off
        // for the browser too: by itself the proxy leaves it waiting for the rest.
        configure: (proxy) => {
          proxy.on('proxyRes', (proxyResponse, _request, response) => {
            proxyResponse.on('close', () => { if (!proxyResponse.complete) response.destroy() })
          })
        },
      },
    },
  },
})
