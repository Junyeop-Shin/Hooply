/**
 * 배포 설정(vercel.json)의 주소 규칙 — Vercel 은 맞는 규칙 중 **첫 번째**를 쓴다.
 * 화면 주소는 모두 index.html 로 보내므로(SPA), 서버(Render)로 넘기는 규칙은 그보다 앞에 있어야 한다.
 * 지금 넘기는 것은 /health 하나다 — API 를 화면과 같은 주소로 받으면 빨라지는지 운영에서 재 보기 위한 길 (docs/10 C-11).
 */
import { describe, expect, it } from 'vitest'
import vercelRaw from '../../vercel.json?raw'

interface Rewrite { source: string; destination: string }
const rewrites = (JSON.parse(vercelRaw) as { rewrites: Rewrite[] }).rewrites
const spa = rewrites.findIndex((r) => r.destination === '/index.html')

describe('vercel.json 주소 규칙', () => {
  it('/health 는 서버의 /health 로 넘긴다', () => {
    const health = rewrites.find((r) => r.source === '/health')
    expect(health?.destination).toMatch(/^https:\/\/[^/]+\/health$/)
  })

  it('서버로 넘기는 규칙은 화면 주소 규칙(index.html)보다 앞에 있다', () => {
    expect(spa).toBeGreaterThanOrEqual(0)
    const external = rewrites.map((r, i) => (r.destination.startsWith('https://') ? i : -1)).filter((i) => i >= 0)
    expect(external.length).toBeGreaterThan(0)
    for (const i of external) expect(i).toBeLessThan(spa)
  })

  it('화면 주소 규칙은 빌드 파일(/assets)을 건드리지 않는다', () => {
    expect(new RegExp(`^${rewrites[spa].source}$`).test('/assets/index-abc.js')).toBe(false)
    expect(new RegExp(`^${rewrites[spa].source}$`).test('/teams/1')).toBe(true)
  })
})
