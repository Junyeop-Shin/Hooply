/** 3팀 배정 (참석이 15명을 넘으면 "3팀으로 배정") — 데모의 이번 주 일정은 16명 참석. 배정은 실행하지 않아 다른 테스트에 영향이 없다. */
import { test, expect } from '@playwright/test'
import { EVENT, login, openEvent } from './helpers'

test('참석 16명이면 「3팀으로 나누기」를 체크하면 블랙 · 화이트 · 레드 세 칸이 된다', async ({ page }) => {
  await login(page)
  await openEvent(page, EVENT.THIS_WEEK)
  // 앞선 테스트가 배정을 확정했을 수 있어(버튼이 "팀 다시 나누기") 주소로 바로 간다
  await page.goto(`${new URL(page.url()).pathname}/assign`)
  await expect(page.getByText('3팀으로 배정')).toBeVisible()
  await expect(page.getByText(/레드 팀 \(0명\)/)).toHaveCount(0)
  await page.getByText('3팀으로 배정').click()
  await expect(page.getByText(/레드 팀 \(0명\)/)).toBeVisible()
  await expect(page.getByText(/\d · \d · \d명씩/)).toBeVisible()
  await expect(page.getByRole('button', { name: '3팀 배정안 만들기 (3가지)' })).toBeEnabled()
  // 다시 끄면 두 칸
  await page.getByText('3팀으로 배정').click()
  await expect(page.getByText(/레드 팀 \(0명\)/)).toHaveCount(0)
})
