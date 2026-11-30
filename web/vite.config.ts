import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  server: {
    host: true, // Tailscale 등 다른 기기에서 접속
    port: 5173,
    proxy: { '/api': 'http://localhost:8000' },
  },
})
