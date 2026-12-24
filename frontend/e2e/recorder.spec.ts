/**
 * 기록원(RECORDER) — 팀장이 팀원을 기록원으로 지정하면, 그 팀원이 팀 배정이 확정된 일정의 경기 기록 입력 화면을 쓴다.
 * 그 길에서 남의 실력 등급은 실려 오지 않고, 매니저 화면은 그대로 막힌다.
 * 저장은 하지 않는다(데모 데이터를 건드리지 않게 — 저장 규칙은 backend/tests/test_recorder_role.py 가 덮는다).
 * 스펙들이 한 DB 를 같이 쓰므로 끝에 역할을 되돌린다.
 */
import { expect, test, type Page } from '@playwright/test'
import { EVENT, login, MANAGER, openEvent } from './helpers'

const RECORDER = { email: 'm03@demo.com', password: 'demo1234', name: '현주엽' }  // 다른 스펙이 쓰지 않는 고정 멤버
const NEXT_WEEK = 1  // 일정 탭의 둘째 카드 — 어떤 스펙도 팀을 배정하지 않는 일정 (순서는 helpers 의 EVENT 참고)

/** 팀 관리에서 그 팀원의 ⋯ 메뉴를 열어 기록원으로 지정하거나 해제한다. 이미 그 상태면 그대로 둔다(앞선 실행이 중간에 끊긴 경우) */
async function setRecorder(page: Page, on: boolean) {
  await page.goto('/teams/1/members')
  await page.getByRole('button', { name: `${RECORDER.name} 관리` }).click()
  const make = page.getByRole('button', { name: '기록원 지정' })
  const undo = page.getByRole('button', { name: '기록원 해제' })
  await expect(make.or(undo)).toBeVisible()
  if (on === await undo.isVisible()) return
  await (on ? make : undo).click()
  await expect(page.getByText(on ? /기록원으로 지정했어요/ : '기록원을 해제했어요.')).toBeVisible()
}

/** 같은 창에서 계정 바꾸기 — 로그인 정보는 localStorage 에만 있다 */
async function switchTo(page: Page, who: { email: string; password: string }) {
  await page.evaluate(() => localStorage.clear())
  await login(page, who)
}

test('기록원: 팀장이 지정하면 경기 기록 입력 화면을 쓰고, 남의 등급은 실려 오지 않는다', async ({ page }) => {
  await login(page)
  await setRecorder(page, true)
  try {
    await switchTo(page, RECORDER)
    const graded: string[] = []
    const watch = async (r: import('@playwright/test').Response) => {
      const u = new URL(r.url()).pathname
      if (!u.startsWith('/api/v1') || !r.ok()) return
      try { if (/"skill_grade":\s*"[A-E]"/.test(await r.text())) graded.push(u) } catch { /* 이미지 등 */ }
    }
    page.on('response', watch)

    // 지난주 일정(팀 배정 확정 · 기록 있음): 아래 버튼이 매니저와 같다
    await openEvent(page, EVENT.LAST_WEEK)
    await expect(page.getByRole('button', { name: '결과 보내기' })).toHaveCount(0)  // 매니저 도구는 없다
    await expect(page.getByRole('button', { name: /참석 현황/ })).toHaveCount(0)
    await page.getByRole('button', { name: '경기 기록 보기 · 수정' }).click()
    await expect(page.getByRole('heading', { name: '경기 기록' })).toBeVisible()
    // 입력 화면: 쿼터 추가 · 명단에 사람 넣기 · 처음 온 게스트 칸
    await expect(page.getByRole('button', { name: '+ 쿼터 추가' })).toBeVisible()
    await page.getByRole('button', { name: '+ 명단에 추가' }).first().click()
    await expect(page.getByLabel('명단에 넣을 사람 찾기')).toBeVisible()
    await expect(page.getByLabel('새 게스트 이름')).toBeVisible()

    // 다음 주 일정(팀 배정 전 — 이번 주 일정은 core-flows 가 먼저 팀을 확정한다): 기록 버튼도 팀 배정 버튼도 없고,
    // 주소로 바로 들어가도 입력 화면이 아니라 안내가 나온다
    await page.goto('/')
    await openEvent(page, NEXT_WEEK)
    await expect(page.getByRole('button', { name: '경기 기록하기' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '팀 배정하기' })).toHaveCount(0)
    await page.goto(`${new URL(page.url()).pathname}/quarters`)
    await expect(page.getByText(/기록원은 팀 배정이 확정된 일정만 기록할 수 있어요/)).toBeVisible()
    await expect(page.getByRole('button', { name: '+ 쿼터 추가' })).toHaveCount(0)

    // 매니저 화면은 기록원에게도 막힌다
    await page.goto('/teams/1/members')
    await expect(page.getByText('매니저만 볼 수 있는 화면이에요.')).toBeVisible()

    page.off('response', watch)
    // 등급이 실려도 되는 곳은 "내 것" 뿐이다 (내 프로필 · 내 통계)
    const leaked = [...new Set(graded)].filter((u) => u !== '/api/v1/me/profile' && !/^\/api\/v1\/players\/\d+\/stats$/.test(u))
    expect(leaked, `기록원에게 남의 등급이 실려 왔다: ${leaked.join(', ')}`).toEqual([])
  } finally {
    await switchTo(page, MANAGER)
    await setRecorder(page, false)
  }
})
