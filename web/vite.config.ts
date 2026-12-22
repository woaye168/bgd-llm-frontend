import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: { assetsDir: 'bgd-assets' },
  server: {
    proxy: {
      ...(process.env.NEW_API_URL
        ? { '/api/': { target: process.env.NEW_API_URL, changeOrigin: true } }
        : {}),
      '/bgd-api/': 'http://127.0.0.1:8080',
    },
  },
})
