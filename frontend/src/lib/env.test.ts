/** 읽기를 화면과 같은 주소로 보낼지 정하는 규칙 */
import { describe, expect, it } from 'vitest'
import { proxyReadsFor } from './env'

describe('proxyReadsFor', () => {
  it('API 가 다른 주소에 있는 Vercel 배포에서만 켠다', () => {
    expect(proxyReadsFor('https://api.example.com', undefined, 'hooply-green.vercel.app')).toBe(true)
    expect(proxyReadsFor('https://api.example.com', undefined, 'localhost')).toBe(false)  // 로컬 · CI 의 미리보기 서버에는 넘겨 주는 규칙이 없다
    expect(proxyReadsFor('https://api.example.com', undefined, 'hooply.example.com')).toBe(false)
    expect(proxyReadsFor('', undefined, 'hooply-green.vercel.app')).toBe(false)  // 이미 같은 주소로 받는 배포
  })

  it('빌드 변수 VITE_API_PROXY 가 1 · 0 이면 그 값을 따른다', () => {
    expect(proxyReadsFor('https://api.example.com', '0', 'hooply-green.vercel.app')).toBe(false)
    expect(proxyReadsFor('https://api.example.com', '1', 'hooply.example.com')).toBe(true)
    expect(proxyReadsFor('', '1', 'hooply.example.com')).toBe(false)
    expect(proxyReadsFor('https://api.example.com', '', 'hooply-green.vercel.app')).toBe(true)  // 빈 값은 없는 것
  })
})
