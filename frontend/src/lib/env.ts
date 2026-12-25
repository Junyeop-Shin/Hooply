/**
 * API 서버 주소. 같은 도메인에 nginx 프록시가 있으면 비워 두고(기본), 프론트와 API 를 따로 배포하면
 * VITE_API_URL=https://api.example.com 으로 지정. api/client 와 store/auth 가 함께 쓴다 (서로 import 하면 순환이라 따로 둔다)
 */
export const API_ORIGIN = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? ''

/**
 * 읽기(GET)를 화면과 같은 주소로 보낼지 — `vercel.json` 이 `/api/v1/…` 을 서버로 넘겨 준다 (docs/10 C-11).
 * 한국에서는 서버(Render)로 바로 가는 길이 일본을 거쳐서, 서울에 있는 화면 주소(Vercel)를 거치는 쪽이 요청 하나에 0.1초쯤 빠르고
 * 다른 주소라서 생기는 사전 확인(preflight)도 없다. API 가 다른 주소에 있는 Vercel 배포(*.vercel.app)에서만 켠다.
 * 빌드 변수 `VITE_API_PROXY` 가 1 · 0 이면 그 값을 따른다 (다른 주소에 올리거나 꺼야 할 때)
 */
export function proxyReadsFor(apiOrigin: string, flag: string | undefined, hostname: string): boolean {
  if (!apiOrigin) return false
  if (flag === '1' || flag === '0') return flag === '1'
  return hostname.endsWith('.vercel.app')
}
export const PROXY_READS = proxyReadsFor(API_ORIGIN, import.meta.env.VITE_API_PROXY as string | undefined, typeof location === 'undefined' ? '' : location.hostname)
