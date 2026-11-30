import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const studioSrc = fileURLToPath(new URL('../studio/src', import.meta.url))

export default defineConfig({
  plugins: [react()],
  resolve: {
    // 쇼츠 미리보기는 ../studio/src 의 Remotion 구성을 그대로 가져온다.
    // (ShortPreview 는 tsc 가 따라갈 수 있게 상대 경로로 import 한다. @studio 를 쓰려면 tsconfig paths 도 필요.)
    alias: { '@studio': studioSrc },
    // studio/node_modules 에도 react·remotion 이 있으므로 web 쪽 한 벌만 쓰게 한다(두 벌이면 훅·컨텍스트가 깨진다).
    dedupe: ['react', 'react-dom', 'remotion'],
  },
  server: {
    host: true, // Tailscale 등 다른 기기에서 접속
    port: 5173,
    proxy: { '/api': 'http://localhost:8000' },
    fs: { allow: ['.', studioSrc] },
  },
})
