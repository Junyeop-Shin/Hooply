/**
 * 배포 설정(vercel.json)의 주소 규칙 — Vercel 은 맞는 규칙 중 **첫 번째**를 쓴다.
 * 화면 주소는 모두 index.html 로 보내므로(SPA), 서버(Render)로 넘기는 규칙은 그보다 앞에 있어야 한다.
 * 넘기는 것은 /health 와 API 읽기(/api/v1/…)다 — 한국에서는 화면 주소를 거치는 쪽이 서버로 바로 가는 것보다 빠르다 (docs/10 C-11).
 * 로그인 · 비밀번호 경로는 넘기지 않는다: 서버가 그 경로의 요청 횟수를 접속 IP 로 세는데, 넘겨받으면 IP 가 Vercel 의 것이 된다.
 */
import { describe, expect, it } from 'vitest'
import vercelRaw from '../../vercel.json?raw'

interface Rewrite { source: string; destination: string }
const rewrites = (JSON.parse(vercelRaw) as { rewrites: Rewrite[] }).rewrites
const spa = rewrites.findIndex((r) => r.destination === '/index.html')
const api = rewrites.find((r) => /^https:\/\/[^/]+\/api\/v1\/\$1$/.test(r.destination))
const matches = (r: Rewrite | undefined, path: string) => !!r && new RegExp(`^${r.source}$`).test(path)

describe('vercel.json 주소 규칙', () => {
  it('/health 는 서버의 /health 로 넘긴다', () => {
    const health = rewrites.find((r) => r.source === '/health')
    expect(health?.destination).toMatch(/^https:\/\/[^/]+\/health$/)
  })

  it('API 읽기 경로를 서버의 같은 경로로 넘긴다', () => {
    for (const path of ['/api/v1/me', '/api/v1/me/teams', '/api/v1/teams/4/events', '/api/v1/events/310/assignment/adopted', '/api/v1/users/7/avatar']) {
      expect(matches(api, path), path).toBe(true)
    }
  })

  it('로그인 · 비밀번호 경로는 넘기지 않는다', () => {
    for (const path of ['/api/v1/auth/login', '/api/v1/auth/refresh', '/api/v1/auth/kakao/callback', '/api/v1/auth/password/forgot', '/api/v1/me/password']) {
      expect(matches(api, path), path).toBe(false)
    }
    // 넘기지 않은 경로와 /admin 은 화면 규칙으로 떨어진다 — 서버로 가는 다른 규칙이 없다
    const external = rewrites.filter((r) => r.destination.startsWith('https://'))
    expect(external.some((r) => matches(r, '/admin') || matches(r, '/admin/login') || matches(r, '/api/v1/auth/login'))).toBe(false)
  })

  it('서버로 넘기는 규칙은 화면 주소 규칙(index.html)보다 앞에 있다', () => {
    expect(spa).toBeGreaterThanOrEqual(0)
    const external = rewrites.map((r, i) => (r.destination.startsWith('https://') ? i : -1)).filter((i) => i >= 0)
    expect(external.length).toBe(2)
    for (const i of external) expect(i).toBeLessThan(spa)
  })

  it('화면 주소 규칙은 빌드 파일(/assets)을 건드리지 않는다', () => {
    expect(new RegExp(`^${rewrites[spa].source}$`).test('/assets/index-abc.js')).toBe(false)
    expect(new RegExp(`^${rewrites[spa].source}$`).test('/teams/1')).toBe(true)
  })
})
