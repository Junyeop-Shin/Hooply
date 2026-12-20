/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { readFileSync } from 'node:fs'

// 운영(Vercel)이 모든 경로에 붙이는 보안 헤더(CSP 등)를 vercel.json 에서 읽어 `vite preview` 에도 똑같이 붙인다.
// CI 의 E2E 가 preview 서버로 도니, CSP 가 앱의 스크립트를 막으면 운영에 나가기 전에 E2E 에서 먼저 깨진다.
// dev 서버에는 붙이지 않는다 — HMR 이 인라인 스크립트를 쓴다.
const vercel = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf-8')) as { headers: { source: string; headers: { key: string; value: string }[] }[] }
const securityHeaders = Object.fromEntries(vercel.headers.filter((r) => r.source === '/(.*)').flatMap((r) => r.headers).map((h) => [h.key, h.value]))

// 개발 중에는 /api 요청을 FastAPI(8000)로 프록시해 CORS 없이 같은 출처처럼 쓴다.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  preview: { headers: securityHeaders },
  // 라이브러리는 앱 코드와 분리해 둔다 — 화면을 고쳐도 브라우저가 라이브러리 청크는 다시 받지 않는다
  build: {
    rollupOptions: {
      output: {
        manualChunks: (id: string) => (id.includes('node_modules') ? 'vendor' : undefined),
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:8000', changeOrigin: true },
    },
  },
  // 단위·컴포넌트 테스트 (Vitest + Testing Library). E2E 는 playwright.config.ts
  test: {
    environment: 'jsdom',
    globals: false,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
  },
})
