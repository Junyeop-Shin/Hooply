/**
 * 배포 설정(vercel.json)의 보안 헤더 — 로그인 토큰이 localStorage 에 있으므로, 끼어든 스크립트가 실행되지 못하게
 * 스크립트 출처를 우리 사이트와 카카오 SDK 로만 묶는다. SDK 주소를 바꾸면 여기 CSP 도 같이 바꿔야 공유가 깨지지 않는다.
 */
import { describe, expect, it } from 'vitest'
import vercelRaw from '../../vercel.json?raw'
import { SDK_URL } from './kakao'

interface HeaderRule { source: string; headers: { key: string; value: string }[] }
const rules = (JSON.parse(vercelRaw) as { headers: HeaderRule[] }).headers
/** 모든 경로에 붙는 규칙의 헤더 값 */
const everywhere = (key: string) => rules.filter((r) => r.source === '/(.*)').flatMap((r) => r.headers).find((h) => h.key.toLowerCase() === key.toLowerCase())?.value

describe('vercel.json 보안 헤더', () => {
  const csp = everywhere('Content-Security-Policy') ?? ''
  const directive = (name: string) => csp.split(';').map((d) => d.trim()).find((d) => d.startsWith(`${name} `))?.split(/\s+/).slice(1) ?? []

  it('스크립트는 우리 사이트와 카카오 SDK 출처에서만 — 인라인 · eval 은 막는다', () => {
    const scriptSrc = directive('script-src')
    expect(scriptSrc).toContain("'self'")
    expect(scriptSrc).toContain(new URL(SDK_URL).origin)
    expect(scriptSrc).not.toContain("'unsafe-inline'")
    expect(scriptSrc).not.toContain("'unsafe-eval'")
    expect(scriptSrc).not.toContain('*')
  })

  it('다른 사이트가 이 앱을 프레임에 끼워 넣지 못한다 · 플러그인과 base 바꿔치기를 막는다', () => {
    expect(directive('frame-ancestors')).toEqual(["'none'"])
    expect(directive('object-src')).toEqual(["'none'"])
    expect(directive('base-uri')).toEqual(["'self'"])
  })

  it('콘텐츠 종류 추측 금지 · 주소(재설정 토큰 등)를 다른 사이트로 보내지 않는다', () => {
    expect(everywhere('X-Content-Type-Options')).toBe('nosniff')
    expect(everywhere('Referrer-Policy')).toBe('strict-origin-when-cross-origin')
  })
})
