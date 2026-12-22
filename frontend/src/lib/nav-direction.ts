/** 화면 전환의 방향 (components/motion 의 MotionRoot 가 <html data-nav> 에 적는다 · docs/11 규칙 11) */
export type NavDirection = 'same' | 'forward' | 'back'

/** 아래 메뉴가 데려가는 화면 — 홈 · 팀(팀 가입) · 프로필. 이 사이를 오갈 때는 깊이가 같아 옆으로 밀지 않는다 */
const isTabRoot = (path: string) => path === '/' || path === '/me' || /^\/teams\/(\d+|join)$/.test(path)

/**
 * 새 화면이 들어오는 방향. 앞으로 갔는지 뒤로 갔는지는 라우터가 히스토리에 적어 두는 순번(idx)으로 가른다.
 * 처음 열었을 때 · 같은 자리에서 주소만 바뀔 때 · 아래 메뉴끼리 오갈 때는 방향 없이 떠오르기만 한다.
 */
export function navDirection(prevIdx: number | null, prevPath: string | null, idx: number, path: string): NavDirection {
  if (prevIdx === null || prevPath === null || idx === prevIdx) return 'same'
  if (isTabRoot(prevPath) && isTabRoot(path)) return 'same'
  return idx > prevIdx ? 'forward' : 'back'
}
