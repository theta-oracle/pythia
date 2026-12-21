import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const gateway = 'http://localhost:4000'

const proxy = {
  '/graphql': {
    target: gateway,
    changeOrigin: true,
  },
  '/monitoring': {
    target: gateway,
    changeOrigin: true,
  },
  '/health': {
    target: gateway,
    changeOrigin: true,
  },
  '/api': {
    target: gateway,
    changeOrigin: true,
  },
  '/share': {
    target: 'http://localhost:4001',
    changeOrigin: true,
  },
  '/og': {
    target: 'http://localhost:4001',
    changeOrigin: true,
  },
}

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy,
  },
  preview: {
    port: 4173,
    proxy,
  },
})
