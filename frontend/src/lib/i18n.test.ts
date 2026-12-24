/**
 * 화면 언어 (lib/i18n) — 기본은 한국어, 이 기기에 영어를 저장해 두면 영어. 언어는 여는 순간 한 번 정해진다.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

const load = async (saved?: string) => {
  vi.resetModules()
  localStorage.clear()
  if (saved !== undefined) localStorage.setItem('hooply-lang', saved)
  return import('./i18n')
}

describe('i18n', () => {
  afterEach(() => { localStorage.clear(); vi.restoreAllMocks() })

  // 홈처럼 제목을 따로 달지 않는 화면은 index.html 의 탭 제목이 그대로 보인다 — 영어일 때는 그 제목도 영어로
  it('앱이 뜰 때 html 의 언어와 기본 탭 제목을 지금 언어로 맞춘다', async () => {
    document.title = 'HOOPLY — 농구를 즐기는 새로운 방식'
    const ko = await load()
    ko.applyHtmlLang()
    expect(document.documentElement.lang).toBe('ko')
    expect(document.title).toBe('HOOPLY — 농구를 즐기는 새로운 방식')
    const en = await load('en')
    en.applyHtmlLang()
    expect(document.documentElement.lang).toBe('en')
    expect(document.title).toBe('HOOPLY — A new way to enjoy basketball')
  })

  it('저장한 언어가 없으면 한국어다', async () => {
    const m = await load()
    expect(m.lang).toBe('ko')
    expect(m.isEn).toBe(false)
    expect(m.L('참석', 'Going')).toBe('참석')
    expect(m.acceptLanguage).toBe('ko')
  })

  it('영어를 저장해 두면 영어 문구를 고른다', async () => {
    const m = await load('en')
    expect(m.lang).toBe('en')
    expect(m.L('참석', 'Going')).toBe('Going')
    expect(m.acceptLanguage).toBe('en')
  })

  it('모르는 값이 저장돼 있으면 한국어로 본다', async () => {
    expect((await load('fr')).lang).toBe('ko')
  })

  it('언어를 바꾸면 저장하고 화면을 새로 연다. 같은 언어면 아무 일도 없다', async () => {
    const m = await load()
    const reload = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload })
    m.setLang('ko')
    expect(reload).not.toHaveBeenCalled()
    m.setLang('en')
    expect(localStorage.getItem('hooply-lang')).toBe('en')
    expect(reload).toHaveBeenCalledTimes(1)
    vi.unstubAllGlobals()
  })

  it('언어를 바꾸면 기기에 남겨 둔 지난 화면을 버린다 — 서버가 예전 언어로 준 문장이 새 언어 화면에 먼저 뜨지 않게', async () => {
    const m = await load()
    localStorage.setItem('hooply-cache-v1', '{"state":{"queries":[],"mutations":[]}}')
    vi.stubGlobal('location', { ...window.location, reload: vi.fn() })
    m.setLang('ko')
    expect(localStorage.getItem('hooply-cache-v1')).not.toBeNull()  // 같은 언어면 그대로
    m.setLang('en')
    expect(localStorage.getItem('hooply-cache-v1')).toBeNull()
    vi.unstubAllGlobals()
  })

  it('계정의 언어가 기기와 다르면 계정 쪽으로 맞춘다 — 방금 받은 값일 때만', async () => {
    const m = await load()
    const reload = vi.fn()
    const save = vi.fn(() => Promise.resolve())
    vi.stubGlobal('location', { ...window.location, reload })
    m.reconcileLang(null, true, save)
    m.reconcileLang('ko', true, save)
    m.reconcileLang('xx', true, save)
    m.reconcileLang('en', false, save)  // 기기에 저장해 둔 옛 값은 믿지 않는다
    expect(reload).not.toHaveBeenCalled()
    m.reconcileLang('en', true, save)
    expect(localStorage.getItem('hooply-lang')).toBe('en')
    expect(reload).toHaveBeenCalledTimes(1)
    expect(save).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('이 기기에서 직접 고른 언어는 계정에 저장한다 — 저장되면 고른 표시를 지운다', async () => {
    const m = await load()
    const reload = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload })
    m.chooseLang('en')
    expect(localStorage.getItem('hooply-lang')).toBe('en')
    expect(localStorage.getItem('hooply-lang-chosen')).toBe('1')
    expect(reload).toHaveBeenCalledTimes(1)
    vi.unstubAllGlobals()

    // 새로 열린 화면(영어): 계정은 아직 한국어 → 계정을 바꾸지, 기기를 되돌리지 않는다
    vi.resetModules()
    const en = await import('./i18n')
    const reload2 = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload: reload2 })
    const save = vi.fn(() => Promise.resolve())
    en.reconcileLang('ko', true, save)
    expect(save).toHaveBeenCalledWith('en')
    expect(reload2).not.toHaveBeenCalled()
    await Promise.resolve()
    expect(localStorage.getItem('hooply-lang-chosen')).toBeNull()
    vi.unstubAllGlobals()
  })

  it('계정 저장에 실패하면 고른 표시가 남아 다음에 다시 시도한다', async () => {
    const m = await load('en')
    localStorage.setItem('hooply-lang-chosen', '1')
    const save = vi.fn(() => Promise.reject(new Error('offline')))
    m.reconcileLang('ko', true, save)
    await Promise.resolve(); await Promise.resolve()
    expect(localStorage.getItem('hooply-lang-chosen')).toBe('1')
    expect(localStorage.getItem('hooply-lang')).toBe('en')
  })

  it('영어의 단수 · 복수와 서수', async () => {
    const m = await load('en')
    expect(m.count(1, 'quarter')).toBe('1 quarter')
    expect(m.count(3, 'quarter')).toBe('3 quarters')
    expect(m.count(0, 'win')).toBe('0 wins')
    expect(m.people(1)).toBe('1 person')
    expect(m.people(12)).toBe('12 people')
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(m.ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th'])
  })
})
