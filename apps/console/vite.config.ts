import path from 'path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { inspectAttr } from 'kimi-plugin-inspect-react'

export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [inspectAttr(), react()],
  server: {
    host: '0.0.0.0',
    port: 7100,
    proxy: {
      '/connector': 'http://127.0.0.1:18080',
      '/healthz': 'http://127.0.0.1:18080',
    },
  },
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
})
