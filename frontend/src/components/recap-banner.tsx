/**
 * 홈의 리캡 배너 — 리캡이 열려 있는 동안 홈 맨 위에 카드 하나가 생긴다. 농구공을 트리 장식처럼 걸었다.
 *   show_banner 가 true            → 배너 ("2026 리캡이 왔어요") — 서버가 기록한 쿼터가 있는 팀에만 true 를 준다
 *   열리기 전인데 내용이 온다(매니저) → 기록한 쿼터가 있으면 조용한 한 줄 ("리캡 미리 보기 (… 에 팀원에게 열려요)")
 *   그 밖(받는 중 · 못 받음 · 보여 줄 때가 아님) → 아무것도 그리지 않는다. 홈의 다른 내용을 밀거나 오류로 가리지 않는다
 * 열렸는지는 서버가 정한다(is_open · show_banner) — 기기의 시계와 견주지 않는다.
 * 리캡 화면(pages/recap)과 같은 캐시를 써서, 배너를 누르면 다시 받지 않고 바로 열린다.
 */
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { recapApi, recapKey } from '../api/recap'
import { recapText as t } from '../lib/recap-text'
import { BasketballOrnament, Snowfall } from './recap/scene'
import './recap/recap.css'

export function RecapBanner({ teamId }: { teamId: number }) {
  // 홈을 열 때마다 묻지 않게 10분은 그대로 쓴다. 못 받아도 다시 조르지 않는다 — 배너는 없어도 되는 것이다
  const recap = useQuery({ queryKey: recapKey(teamId), queryFn: () => recapApi.get(teamId), staleTime: 10 * 60_000, retry: false })
  const view = recap.data
  if (!view || recap.isError) return null
  const to = `/teams/${teamId}/recap`

  if (view.show_banner) {
    return (
      <Link to={to} state={{ from: '/' }} className="recap-banner relative block overflow-hidden rounded-2xl px-4 pb-4 pt-4 text-recap-ink">
        <Snowfall count={12} still seed={5} />
        <BasketballOrnament className="recap-banner-ornament absolute right-7 top-0 w-[50px]" />
        <span className="relative block pr-20">
          <span className="block text-lg font-bold">{t.banner.title(view.year)}</span>
          <span className="block text-[13px] text-recap-sub">{view.team ? t.banner.sub(view.team.team_name) : t.banner.subNoTeam}</span>
        </span>
        <span className="relative mt-3 inline-flex min-h-9 items-center rounded-[10px] bg-bar-accent px-3.5 text-sm font-bold text-on-bar-accent">{t.banner.go}</span>
      </Link>
    )
  }

  // 여는 시각 전인데 내용이 왔다 = 미리 볼 수 있는 매니저. 기록한 쿼터가 없으면 미리 볼 것도 없다.
  // 덜 중요한 보조 링크라 회색 글자에 밑줄 (docs/11 규칙 9)
  if (!view.is_open && view.team && view.team.quarters_total > 0) {
    return (
      <Link to={to} state={{ from: '/' }} className="flex min-h-11 items-center px-1 text-sm text-muted underline underline-offset-2">
        {t.banner.preview(view.opens_at)}
      </Link>
    )
  }
  return null
}
