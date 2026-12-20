import { afterEach, describe, expect, it, vi } from 'vitest'
import { shareText } from './kakao'

const setNav = (share: unknown, writeText: unknown) => {
  Object.defineProperty(navigator, 'share', { value: share, configurable: true })
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
}

describe('loadKakao — SDK 불러오기', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('SDK 스크립트에 무결성 값(integrity)을 붙인다 — CDN 의 파일이 바뀌면 브라우저가 실행하지 않는다', async () => {
    vi.stubEnv('VITE_KAKAO_JS_KEY', 'test-key')
    const { loadKakao, SDK_URL } = await import('./kakao')
    void loadKakao()  // jsdom 은 스크립트를 받지 않으므로 끝나기를 기다리지 않는다
    const tag = document.head.querySelector<HTMLScriptElement>(`script[src="${SDK_URL}"]`)
    expect(tag).not.toBeNull()
    expect(tag!.integrity).toMatch(/^sha384-[A-Za-z0-9+/]{64}$/)
    expect(tag!.crossOrigin).toBe('anonymous')
  })
})

describe('shareText — 카카오 키 없음', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('공유 창을 사용자가 닫으면 아무것도 안 한다', async () => {
    vi.stubEnv('VITE_KAKAO_JS_KEY', '')
    const write = vi.fn()
    setNav(vi.fn().mockRejectedValue(new DOMException('', 'AbortError')), write)
    expect(await shareText('t', 'u')).toBe('none')
    expect(write).not.toHaveBeenCalled()
  })

  it('공유 창이 막히면(권한) 복사로 넘긴다', async () => {
    vi.stubEnv('VITE_KAKAO_JS_KEY', '')
    const write = vi.fn().mockResolvedValue(undefined)
    setNav(vi.fn().mockRejectedValue(new DOMException('', 'NotAllowedError')), write)
    expect(await shareText('t', 'u')).toBe('clipboard')
    expect(write).toHaveBeenCalledWith('t\nu')
  })
})
