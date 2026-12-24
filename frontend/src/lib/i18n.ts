/**
 * 화면 언어 — 한국어(기본) · 영어.
 *
 * 문구는 쓰는 자리에 두 말을 나란히 적는다: `L('참석', 'Going')`. 열쇠 이름을 따로 짓지 않으므로 한국어 문구가 코드에 그대로
 * 남고(테스트가 이름으로 찾는다), 영어가 바로 옆에 있어 빠뜨리거나 어긋난 것이 눈에 보인다.
 * 남은 한국어 문구는 `npm run check:i18n` 이 센다 (scripts/check-i18n.mjs).
 *
 * 언어는 앱을 여는 순간 한 번 정해진다(이 기기에 저장한 값). 파일 맨 위에 적어 둔 표(`const LABEL = { … }`)도 그때의
 * 언어로 만들어지므로, 언어를 바꾸면 화면을 새로 연다(`setLang`). 계정에 저장한 언어(`users.locale`)가 기기와 다르면
 * 로그인한 뒤 맞춘다(`reconcileLang`). 서버 문구(오류 · 안내)는 요청에 실어 보내는 `Accept-Language` 로 고른다 (api/client).
 *
 * 쓰는 법
 *   L('한국어', 'English')                      문구 하나
 *   L(`${n}명`, people(n))                      숫자가 든 문구 — 영어는 단수 · 복수를 가른다 (count · people)
 *   isEn ? <>…</> : <>…</>                      말의 순서가 달라 태그 배치까지 달라질 때
 */

import { dropSavedCache } from './saved-cache'

export type Lang = 'ko' | 'en'

const KEY = 'hooply-lang'

function stored(): Lang {
  try {
    return localStorage.getItem(KEY) === 'en' ? 'en' : 'ko'
  } catch {
    return 'ko'  // 저장소를 못 쓰는 환경(사생활 보호 모드 일부)에서는 기본 언어
  }
}

/** 이번에 연 화면의 언어. 앱이 떠 있는 동안 바뀌지 않는다 */
export const lang: Lang = stored()
export const isEn = lang === 'en'

/** 지금 언어의 문구 */
export function L(ko: string, en: string): string {
  return isEn ? en : ko
}

/**
 * 언어를 바꾸고 화면을 새로 연다 — 이미 만들어진 표 · 문구까지 한 번에 바뀌게.
 * 기기에 남겨 둔 지난 화면(lib/saved-cache)도 버린다: 서버가 예전 언어로 준 문장(전술 이름 · AI 문장 · 설문)이
 * 새 언어 화면에 먼저 뜨지 않게. 떠날 때 다시 남기지도 않는다.
 */
export function setLang(next: Lang): void {
  if (next === lang) return
  try { localStorage.setItem(KEY, next) } catch { return }
  dropSavedCache()
  window.location.reload()
}

const CHOSEN = 'hooply-lang-chosen'

/**
 * 사람이 이 기기에서 언어를 직접 고른다 (프로필 · 로그인 화면의 언어 버튼).
 * 고른 사실을 표시해 두고 화면을 새로 연다 — 로그인해 있으면(또는 로그인하면) 계정에도 이 언어를 남긴다 (reconcileLang).
 */
export function chooseLang(next: Lang): void {
  if (next === lang) return
  try { localStorage.setItem(CHOSEN, '1') } catch { /* 저장소를 못 쓰면 setLang 도 아무 일 없이 끝난다 */ }
  setLang(next)
}

/**
 * 로그인한 뒤 계정의 언어(`users.locale`)와 이 기기의 언어를 맞춘다. 내 정보를 받을 때마다 부른다.
 *
 * - 이 기기에서 직접 고른 표시가 남아 있으면 기기 쪽이 이긴다 — `save` 로 계정에 저장하고, 저장되면 표시를 지운다.
 *   (저장에 실패하면 표시가 남아 다음에 다시 시도한다)
 * - 표시가 없고 계정의 언어가 다르면 계정 쪽으로 맞춘다 (다른 기기에서 바꾼 경우). 이때는 방금 서버에서 받은 값(`fresh`)만
 *   믿는다 — 기기에 저장해 둔 지난 화면(lib/saved-cache)의 옛 값으로 언어가 되돌아가지 않게.
 */
export function reconcileLang(accountLang: string | null | undefined, fresh: boolean, save: (l: Lang) => Promise<unknown>): void {
  if (accountLang !== 'ko' && accountLang !== 'en') return
  let chosen = false
  try { chosen = localStorage.getItem(CHOSEN) === '1' } catch { /* 표시를 못 읽으면 고르지 않은 것으로 */ }
  const clear = () => { try { localStorage.removeItem(CHOSEN) } catch { /* 지우지 못해도 다음에 다시 저장할 뿐이다 */ } }
  if (chosen) {
    if (accountLang === lang && fresh) clear()
    else if (accountLang !== lang) void save(lang).then(clear, () => {})
    return
  }
  if (fresh && accountLang !== lang) setLang(accountLang)
}

/**
 * `<html lang>` 을 지금 언어로 — 스크린리더가 맞는 발음으로 읽는다. 앱이 뜰 때 한 번 부른다.
 * index.html 의 탭 제목(홈처럼 제목을 따로 달지 않는 화면에 그대로 보인다)도 영어일 때는 영어로 바꾼다.
 */
export function applyHtmlLang(): void {
  document.documentElement.lang = lang
  if (isEn) document.title = 'HOOPLY — A new way to enjoy basketball'
}

/** 영어의 단수 · 복수: count(1, 'quarter') → "1 quarter", count(3, 'quarter') → "3 quarters", count(2, 'person', 'people') */
export function count(n: number, one: string, many: string = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

/** "3 people" · "1 person" — 한국어의 "N명" 자리 */
export const people = (n: number) => count(n, 'person', 'people')

/** 서수: 1st · 2nd · 3rd · 4th · 11th · 22nd — 한국어의 "N번째" · "N위" 자리 */
export function ordinal(n: number): string {
  const tens = n % 100
  if (tens >= 11 && tens <= 13) return `${n}th`
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
}

/** 서버에 보낼 언어 머리말 값 */
export const acceptLanguage = isEn ? 'en' : 'ko'
