/**
 * 서버가 잠에서 깨는 동안(무료 등급 Render 는 한동안 요청이 없으면 멈췄다가 첫 요청에 30~60초 걸려 깬다)
 * 빙글빙글만 돌면 고장 난 줄 안다. 5초가 넘으면 농구 이야기로 기다림을 달랜다.
 */
import { L } from './i18n'

export const WAIT_MESSAGES = [
  L('코트 바닥 닦는 중…', 'Mopping the court…'),
  L('골망 새로 거는 중…', 'Hanging a fresh net…'),
  L('공에 바람 넣는 중…', 'Pumping up the ball…'),
  L('농구화 끈 묶는 중…', 'Lacing up the sneakers…'),
  L('몸 풀고 레이업 몇 개 넣는 중…', 'Warming up with a few layups…'),
] as const

export const WAIT_SUBLINE = L('처음 접속하면 최대 1분쯤 걸려요', 'The first visit can take up to a minute')

/**
 * 요청이 서버에 아예 닿지 못해 기다리는 동안 (api/client 의 waitForServer). 2026-12 부터 Render 앞단이 가끔 몇 분 동안
 * 요청을 차단 화면으로 돌려보낸다 — 겪은 것은 모두 서버가 잠들어 있을 때였다. 몇 분을 기다릴 수 있으므로 농구 문구 대신
 * 까닭과 걸리는 시간을 말한다
 */
export const WAKE_MESSAGE = L('서버를 깨우는 중이에요…', 'Waking up the server…')
export const WAKE_SUBLINE = L('서버가 잠들어 있으면 깨는 데 2~3분쯤 걸려요. 닫지 말고 기다려 주세요', 'If the server was asleep, waking it takes 2–3 minutes. Keep this page open')

/** 이만큼 넘게 기다리면 문구를 띄운다 */
export const SLOW_AFTER_MS = 5_000
/** 문구를 바꾸는 간격 */
export const ROTATE_MS = 6_000

/** 무작위로 하나 고른다. 바로 앞 문구와는 겹치지 않게 (같은 문구가 연달아 나오면 멈춘 것처럼 보인다) */
export function pickWaitMessage(prev: string | null = null, rand: () => number = Math.random): string {
  const pool = prev === null ? [...WAIT_MESSAGES] : WAIT_MESSAGES.filter((m) => m !== prev)
  const i = Math.min(pool.length - 1, Math.floor(rand() * pool.length))
  return pool[i]
}
