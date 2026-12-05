import { afterEach, describe, expect, it, vi } from 'vitest'
import { shareText } from './kakao'

const setNav = (share: unknown, writeText: unknown) => {
  Object.defineProperty(navigator, 'share', { value: share, configurable: true })
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
}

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
