import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  return {
    plugins: [react(), tailwindcss()],
    server: {
      proxy: {
        '/api/fal': {
          target: 'https://fal.run',
          changeOrigin: true,
          secure: true,
          rewrite: (path) => path.replace(/^\/api\/fal/, ''),
          configure: (proxy) => {
            proxy.on('proxyReq', (proxyReq) => {
              if (env.FAL_KEY) {
                proxyReq.setHeader('Authorization', `Key ${env.FAL_KEY}`)
              }
            })
          },
        },
        '/api/fal-queue': {
          target: 'https://queue.fal.run',
          changeOrigin: true,
          secure: true,
          rewrite: (path) => path.replace(/^\/api\/fal-queue/, ''),
          configure: (proxy) => {
            proxy.on('proxyReq', (proxyReq) => {
              if (env.FAL_KEY) {
                proxyReq.setHeader('Authorization', `Key ${env.FAL_KEY}`)
              }
            })
          },
        },
      },
    },
  }
})
