/**
 * 연말 리캡 — 팀의 한 해와 내 기록을 한 장씩 넘겨 본다 (/teams/:teamId/recap). 눈 내리는 밤, 전구를 걸어 둔 코트.
 *
 * - 장은 기록에서 고른다(lib/recap-text 의 recapCardKinds): 표지와 팀의 두 장(한 해의 점수 · 올해의 주인공)은 늘,
 *   내 장은 뛴 쿼터가 있을 때만, 공유 장이 마지막. 위쪽 전구 줄이 진행 표시다 — 장 수만큼 전구가 달리고 본 장까지 불이 켜진다.
 * - 장을 넘기면 줄들이 차례로 들어온다 — 앞으로는 오른쪽에서, 뒤로는 왼쪽에서(recap.css 의 recap-card). 큰 숫자는 0 에서 오르고
 *   참석 트리의 전구는 하나씩 켜진다. 움직임을 줄이도록 설정한 기기에서는 모두 처음부터 끝 모습이다. 움직이는 중에 눌러도 바로 넘어간다.
 * - 낮은 화면(인앱 브라우저의 작은 폰)에서 장이 눈밭에 가리면, 가리지 않을 만큼 장을 통째로 줄인다(lib/recap-text 의 fitScale).
 *   눈밭 위의 풍경(나무 · 농구 골대)은 장 아래가 비어 있을 때만 보인다 — 내용이 거기까지 내려오면 숨긴다.
 * - 화면의 오른쪽 2/3 를 누르면 다음 장, 왼쪽 1/3 을 누르면 이전 장. 화살표 키와 Esc(닫기)도 된다.
 *   지금 몇 장째인지는 스크린리더에 따로 읽어 준다.
 * - 여는 시각 전: 매니저는 장을 미리 보고(안내 한 줄), 팀원은 "아직 열리지 않았어요" 화면을 본다.
 *   기록한 쿼터가 없는 팀은 장 대신 "아직 보여 줄 기록이 없어요" 화면.
 *   열렸는지는 서버가 준 값(is_open · team 이 왔는지)으로만 판단한다 — 기기의 시계와 견주지 않는다.
 * - 상단 바 · 하단 메뉴 없이 기둥(Screen)을 가득 채운다. 닫으면 들어온 곳으로, 들어온 곳이 없으면 팀 화면으로.
 *
 * 문구는 모두 lib/recap-text, 장면 조각과 장은 components/recap 에 있다.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { errorMessage } from '../api/client'
import { recapApi, recapKey } from '../api/recap'
import { teamsApi } from '../api/teams'
import type { RecapTeam, RecapView } from '../api/types'
import { Content, Screen, TopBar, useGoBack } from '../components/layout'
import { AttendanceCard, BestCard, CourtCard, CoverCard, HonorsCard, MatesCard, QuietCard, TeamCard } from '../components/recap/cards'
import { Garland, Scenery, SnowGround, Snowfall } from '../components/recap/scene'
import { ShareCard } from '../components/recap/share-card'
import { LoadError, Spinner } from '../components/ui'
import { fitScale, recapCardKinds, recapText as t, type RecapCardKind } from '../lib/recap-text'
import '../components/recap/recap.css'

const SCENE = 'recap-night relative flex flex-1 flex-col overflow-hidden text-recap-ink'
const SNOW = 46

export function RecapPage() {
  const { teamId } = useParams()
  const id = Number(teamId)
  const recap = useQuery({ queryKey: recapKey(id), queryFn: () => recapApi.get(id) })
  const nav = useNavigate()
  const goBack = useGoBack()
  const home = `/teams/${id}`

  if (recap.isLoading) return <Screen><Spinner page /></Screen>
  if (!recap.data) {
    return (
      <Screen>
        <TopBar title={t.pageTitle} back={home} />
        <Content><LoadError message={errorMessage(recap.error, t.loadError)} onRetry={() => recap.refetch()} retrying={recap.isFetching} /></Content>
      </Screen>
    )
  }
  const view = recap.data
  // 내용이 안 왔다 = 아직 볼 수 없는 사람(여는 시각 전의 팀원) 이거나 닫은 뒤(이듬해 1월 3일이 지났다 — 매니저도).
  // 내용은 왔는데 기록한 쿼터가 없으면 보여 줄 장이 없다
  if (!view.team || view.team.quarters_total === 0) return <NotYet view={view} empty={view.team !== null || view.is_open} onBack={() => nav(home, { replace: true })} />
  return <Deck teamId={id} view={view} team={view.team} onClose={() => goBack(home)} />
}

/** 장을 넘겨 보는 화면. 열리기 전에 여기까지 왔다면 미리 보는 매니저다 */
function Deck({ teamId, view, team, onClose }: { teamId: number; view: RecapView; team: RecapTeam; onClose: () => void }) {
  const kinds = useMemo(() => recapCardKinds(view), [view])
  const last = kinds.length - 1
  const [index, setIndex] = useState(0)
  const [dir, setDir] = useState<'next' | 'prev'>('next')  // 마지막으로 넘긴 방향 — 장이 들어오는 쪽을 정한다
  const at = Math.min(index, last)  // 기록이 바뀌어 장이 줄어도 범위를 벗어나지 않게
  const forward = () => { setDir('next'); setIndex((i) => Math.min(i + 1, last)) }
  const back = () => { setDir('prev'); setIndex((i) => Math.max(Math.min(i, last) - 1, 0)) }
  const kind = kinds[at]
  const me = view.me
  // 팀 카드는 매니저만 보낸다 — 팀 화면들과 같은 캐시로 내 역할을 본다
  const detail = useQuery({ queryKey: ['team', teamId], queryFn: () => teamsApi.get(teamId) })
  const isManager = detail.data?.my_role === 'MANAGER'

  useEffect(() => { document.title = t.documentTitle(view.year) }, [view.year])

  // 장이 눈밭 위 끝을 넘으면 그만큼 줄인다. 폭을 배율만큼 넓힌 뒤 줄여서 좌우 여백은 그대로 두고, 차지하는 높이도 줄인 만큼만
  // 잡아서 화면이 아래로 밀리지 않게 한다. 그리기 전에 재고(useLayoutEffect) 화면 크기가 바뀌면 다시 잰다 —
  // React 가 다루지 않는 style 이라 다시 그려도 남는다
  const cardRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const fit = () => {
      const card = cardRef.current
      const main = card?.parentElement
      if (!card || !main) return
      card.style.transform = ''
      card.style.width = ''
      card.style.height = ''
      const pad = getComputedStyle(main)
      const scene = main.parentElement
      const ground = scene?.querySelector('.recap-ground')?.getBoundingClientRect().height ?? 0
      const cardTop = main.getBoundingClientRect().top + parseFloat(pad.paddingTop)  // 지금 보이는 화면 기준
      const top = cardTop + window.scrollY
      const bottom = Math.max(parseFloat(pad.paddingBottom), ground + 8)  // 눈밭(과 홈 화면 앱의 아래 여백) 위까지
      const heightAt = (k: number) => { card.style.width = k < 1 ? `${100 / k}%` : ''; return card.offsetHeight }
      const k = fitScale(document.documentElement.clientHeight - bottom - top, heightAt)
      const needed = heightAt(k)  // 폭도 이 배율에 맞춰 둔다
      if (k < 1) {
        card.style.transformOrigin = 'top left'
        card.style.height = `${Math.floor(needed * k)}px`
        card.style.transform = `scale(${k})`
      }
      // 풍경은 장 아래가 비어 있을 때만 — 그림의 맨 위(골대에 쌓인 눈)는 그림 높이의 5% 쯤에서 시작한다
      const scenery = scene?.querySelector('.recap-scenery')
      if (scenery) {
        const box = scenery.getBoundingClientRect()
        scenery.toggleAttribute('data-hidden', cardTop + needed * k + 12 > box.top + box.height * 0.05)
      }
    }
    fit()
    window.addEventListener('resize', fit)
    // 글꼴이 늦게 도착하면 줄이 넘어가는 자리와 장의 높이가 달라진다 — 그때 다시 잰다
    const fonts: FontFaceSet | undefined = document.fonts
    fonts?.addEventListener?.('loadingdone', fit)
    return () => {
      window.removeEventListener('resize', fit)
      fonts?.removeEventListener?.('loadingdone', fit)
    }
  }, [at, kind, isManager, view])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return
      if (e.key === 'ArrowRight') { setDir('next'); setIndex((i) => Math.min(i + 1, last)) }
      else if (e.key === 'ArrowLeft') { setDir('prev'); setIndex((i) => Math.max(Math.min(i, last) - 1, 0)) }
      else if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [last, onClose])

  const cards: Record<RecapCardKind, () => ReactNode> = {
    cover: () => <CoverCard team={team} year={view.year} me={me} />,
    team: () => <TeamCard team={team} year={view.year} />,
    honors: () => <HonorsCard team={team} />,
    attendance: () => me && <AttendanceCard me={me} />,
    court: () => me && <CourtCard me={me} />,
    mates: () => me && <MatesCard me={me} />,
    best: () => me && <BestCard me={me} />,
    quiet: () => me && <QuietCard me={me} />,
    share: () => <ShareCard teamId={teamId} year={view.year} team={team} me={me} isManager={isManager} />,
  }
  // 머리의 이름: 표지와 팀의 장에서는 팀 이름, 내 장에서는 내 이름
  const whose = kind === 'cover' || kind === 'team' || kind === 'honors' || !me ? team.team_name : me.name
  const zone = 'absolute inset-y-0 z-1 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-recap-gold'

  return (
    <Screen>
      <div className={SCENE}>
        <Snowfall count={SNOW} />
        <Garland total={kinds.length} lit={at + 1} pop={dir === 'next'} />
        <header className="pointer-events-none relative z-3 flex items-center justify-between gap-2 pl-7 pr-2 text-sm text-recap-sub">
          <h1 className="min-w-0 truncate font-normal"><b className="font-bold text-recap-ink">{t.title(view.year)}</b> · {whose}</h1>
          <button type="button" aria-label={t.close} onClick={onClose} className="pointer-events-auto flex size-11 shrink-0 items-center justify-center rounded-full text-lg text-recap-sub active:bg-white/10">
            <span aria-hidden="true">✕</span>
          </button>
        </header>
        <p role="status" className="sr-only">{t.position(kinds.length, at + 1)}</p>
        {!view.is_open && (
          <p className="pointer-events-none relative z-2 mx-7 mt-1 rounded-lg border border-recap-gold/40 bg-recap-night/60 px-3 py-1.5 text-[13px] text-recap-gold">{t.previewNotice(view.opens_at)}</p>
        )}

        {/* 장의 내용은 누르는 영역 위에 놓인다 — 내용 자체는 눌림을 그대로 통과시키고(pointer-events-none), 공유 장의 버튼만 받는다 */}
        <main className="pointer-events-none relative z-2 flex-1 px-7 pb-24 pt-4">
          {/* 장마다 새로 그려서(key) 들어오는 움직임이 다시 걸린다 */}
          <div key={at} ref={cardRef} className="recap-card" data-dir={dir}>{cards[kind]()}</div>
        </main>

        {at > 0 && <button type="button" aria-label={t.prev} onClick={back} className={`${zone} left-0 w-1/3`} />}
        {at < last && <button type="button" aria-label={t.next} onClick={forward} className={`${zone} right-0 w-2/3`} />}

        <Scenery />
        <SnowGround />
        {at < last && <p aria-hidden="true" className="recap-hint z-3 text-center text-[13px] font-semibold text-recap-snow-ink">{kind === 'cover' ? t.cover.hint : t.hint}</p>}
      </div>
    </Screen>
  )
}

/** 아직 볼 수 없을 때 — 여는 시각(열리기 전) 또는 기록이 없다는 안내(empty)와 돌아갈 길. 전구는 달려 있지만 아직 켜지지 않았다 */
function NotYet({ view, empty, onBack }: { view: RecapView; empty: boolean; onBack: () => void }) {
  useEffect(() => { document.title = t.documentTitle(view.year) }, [view.year])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onBack() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onBack])
  return (
    <Screen>
      <div className={SCENE}>
        <Snowfall count={SNOW} />
        <Garland total={6} lit={0} />
        <main className="relative z-2 flex flex-1 flex-col items-center justify-center px-7 pb-28 text-center">
          <p className="text-base font-semibold text-recap-gold">{t.title(view.year)}</p>
          <h1 className="mt-2 text-2xl font-bold text-recap-ink">{view.is_closed ? t.closed.title(view.year) : empty ? t.empty.title : t.notOpen.title}</h1>
          <p className="mt-2 text-[17px] text-recap-sub">{view.is_closed ? t.closed.body : empty ? t.empty.body : t.notOpen.body(view.opens_at)}</p>
          <button type="button" onClick={onBack} className="mt-7 min-h-12 rounded-xl border border-white/45 bg-recap-night/55 px-6 text-base font-bold text-recap-ink">{t.notOpen.back}</button>
        </main>
        <SnowGround />
      </div>
    </Screen>
  )
}
