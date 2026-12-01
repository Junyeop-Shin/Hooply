import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from './queryClient'
// 숫자 · 영문 라벨용 글꼴(좁고 굵은 숫자체). 앱에 함께 실어 외부 요청이 없고, 라틴 글자만 22KB씩 두 굵기 (docs/11 규칙 2)
import '@fontsource/barlow-condensed/latin-600.css'
import '@fontsource/barlow-condensed/latin-700.css'
import './index.css'
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ToastHost } from './components/toast'
import { ConfirmHost } from './components/confirm-sheet'
import { LoadingHost } from './components/loading'
import { reloadForNewVersion } from './lib/stale-chunk'
import { API_ORIGIN } from './lib/env'

// 무료 서버는 잠들어 있으면 깨는 데 1분쯤 걸린다 — 로그인 화면을 보는 동안 미리 깨운다 (docs/10 C-10). 결과는 보지 않는다
fetch(`${API_ORIGIN}/health`, { mode: 'no-cors' }).catch(() => {})

// 미리 불러오기(modulepreload · CSS)가 예전 파일 이름으로 실패할 때도 새 버전을 받는다 (lazy 화면은 App.tsx 에서)
window.addEventListener('vite:preloadError', (e) => { if (reloadForNewVersion()) e.preventDefault() })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <App />
          <ToastHost />
          <ConfirmHost />
          <LoadingHost />
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
)
