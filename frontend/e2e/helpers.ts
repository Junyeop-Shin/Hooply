import { expect, type Page } from '@playwright/test'

export const MANAGER = { email: 'manager@demo.com', password: 'demo1234' }
export const PLAYER = { email: 'm01@demo.com', password: 'demo1234' }

export async function login(page: Page, who = MANAGER) {
  await page.goto('/login')
  await page.getByLabel('이메일').fill(who.email)
  await page.getByLabel('비밀번호').fill(who.password)
  await page.getByRole('button', { name: '로그인' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('button', { name: '일요 코트메이트 팀 열기' })).toBeVisible()
}

/**
 * 팀 일정 탭의 "일요 정기전" 카드 (backend/scripts/seed_demo.py 기준).
 * 일정 탭은 예정 일정(가까운 순 — 이번 주부터 5건, UPCOMING_WEEKS)과 지난 일정(최근 순)을 따로 묶어 보여 준다.
 * 예정 일정은 가까운 3개가 먼저 보이고(frontend/src/pages/team.tsx 의 UPCOMING_SHOWN), 지난 일정은 5개씩 넘긴다.
 * NEXT_WEEK 는 어떤 스펙도 팀을 배정하지 않는 일정이다.
 */
export type EventRef = { list: 'upcoming' | 'past'; nth: number }
export const EVENT = {
  THIS_WEEK: { list: 'upcoming', nth: 0 },
  NEXT_WEEK: { list: 'upcoming', nth: 1 },
  LAST_WEEK: { list: 'past', nth: 0 },
} as const satisfies Record<string, EventRef>

/** 홈 → 팀 → 일정 탭에서 그 묶음의 n번째 "일요 정기전" 카드. `EVENT` 참고 */
export async function openEvent(page: Page, which: EventRef) {
  await page.getByRole('button', { name: '일요 코트메이트 팀 열기' }).click()  // 카드의 접근성 이름 — 시드 인원수에 의존하지 않는다
  await expect(page.getByRole('heading', { name: '일요 코트메이트' })).toBeVisible()
  const list = page.getByRole('region', { name: which.list === 'upcoming' ? '예정 일정' : '지난 일정' })
  await list.getByText('일요 정기전').nth(which.nth).click()
  await expect(page.getByRole('heading', { name: '일요 정기전' })).toBeVisible()
  // 응답 중이면 질문형, 끝난 일정이면 '참석 응답', 배정이 확정된 일정이면 화면이 곧 팀 배정 결과
  await expect(page.getByText(/참석하시나요|참석 응답|배정 결과/).first()).toBeVisible()
}
