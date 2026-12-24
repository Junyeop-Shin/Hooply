/**
 * ⑥ 공유 장 — 내 리캡을 한 장의 이미지로. 미리보기는 실제로 나가는 이미지 그대로다(캔버스로 만든 PNG).
 *   카카오톡으로 보내기  카카오 SDK → OS 공유 시트 → 파일 내려받기 순 (lib/kakao 의 shareImage, 배정 결과 공유와 같다)
 *   이미지 저장          기기에 내려받는다. 막힌 환경이면 미리보기를 길게 눌러 저장하도록 안내한다
 *   팀 카드 보내기        매니저만 — 팀의 한 해를 담은 한 장
 * 팀에 속하지 않은 관리자처럼 내 기록이 없으면 미리보기와 두 버튼이 팀 카드를 다룬다.
 * 내 카드에는 화면에서 보던 내 참석 트리가 들어간다 — 보이지 않는 곳에 트리를 그려 두고 이미지를 만들 때 그 SVG 를 넘긴다.
 *
 * 화면을 누르면 장이 넘어가는 영역 위에 놓이므로, 누를 수 있는 것(버튼 · 미리보기)에만 pointer-events 를 켠다.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { useMutation } from '@tanstack/react-query'
import type { RecapMe, RecapTeam } from '../../api/types'
import { announceShare, shareImage } from '../../lib/kakao'
import { layoutPersonalImage, layoutTeamImage, renderRecapImage, saveImageFile, type RecapImageArt, type RecapImageLayout, type RenderedImage } from '../../lib/recap-image'
import { recapText as t } from '../../lib/recap-text'
import { isChunkLoadError } from '../../lib/stale-chunk'
import { toast } from '../../store/feedback'
import { Kicker, Say } from './cards'
import { AttendanceTree } from './tree'
import './recap.css'

interface Preview { image: RenderedImage; url: string | null }

/** 이미지에 얹을 그림 — 내 카드에만 트리를 넘긴다 */
const artFor = (layout: RecapImageLayout, tree: RefObject<HTMLElement | null>): RecapImageArt =>
  ({ tree: layout.kind === 'personal' ? tree.current?.querySelector('svg') ?? null : null })

/**
 * 미리보기용으로 한 번 만들어 둔다 — 버튼을 누르면 같은 파일을 보낸다. 레이아웃이 바뀌면(기록이 고쳐지면) 다시 만든다.
 * url 은 그 파일을 <img> 로 보여 줄 주소이고, 레이아웃이 바뀌거나 화면을 떠나면 돌려준다
 */
function useRecapImage(layout: RecapImageLayout, fileName: string, tree: RefObject<HTMLElement | null>): Preview | null {
  const [made, setMade] = useState<(Preview & { layout: RecapImageLayout }) | null>(null)
  useEffect(() => {
    let live = true
    let url: string | null = null
    renderRecapImage(layout, fileName, artFor(layout, tree)).then(
      (image) => {
        if (!live) return
        url = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(image.file) : null
        setMade({ layout, image, url })
      },
      () => { /* 미리보기는 빈 칸으로 남는다. 버튼을 누르면 다시 만들고, 그때도 안 되면 알린다 */ },
    )
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [layout, fileName, tree])
  return made?.layout === layout ? made : null
}

const BUTTON = 'pointer-events-auto flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-base font-bold disabled:opacity-60'
const PRIMARY = `${BUTTON} bg-bar-accent text-on-bar-accent`
const SECONDARY = `${BUTTON} border border-white/45 bg-recap-night/55 text-recap-ink`

export function ShareCard({ teamId, year, team, me, isManager }: { teamId: number; year: number; team: RecapTeam; me: RecapMe | null; isManager: boolean }) {
  const teamLayout = useMemo(() => layoutTeamImage({ year, team }), [year, team])
  const myLayout = useMemo(() => (me ? layoutPersonalImage({ year, team, me }) : null), [year, team, me])
  // 내 기록이 있으면 내 카드가 주인공, 없으면 팀 카드
  const mainLayout = myLayout ?? teamLayout
  const fileName = (layout: RecapImageLayout) => (layout.kind === 'team' ? t.share.fileTeam(year) : t.share.fileMine(year))
  const treeRef = useRef<HTMLDivElement>(null)
  const preview = useRecapImage(mainLayout, fileName(mainLayout), treeRef)
  const previewUrl = preview?.url ?? null
  const extraTeamCard = isManager && myLayout !== null

  const make = async (layout: RecapImageLayout) => (layout === mainLayout && preview ? preview.image : renderRecapImage(layout, fileName(layout), artFor(layout, treeRef)))
  const onError = (err: unknown) => toast(isChunkLoadError(err) ? t.share.stale : err instanceof Error ? err.message : t.share.failed, 'error')

  const send = useMutation({
    mutationFn: async (layout: RecapImageLayout) => {
      const image = await make(layout)
      const mine = layout.kind === 'personal' && me
      return shareImage(image.file, {
        title: mine ? t.share.messageTitleMine(mine.name, year) : t.share.messageTitleTeam(team.team_name, year),
        description: mine ? t.share.messageMine(mine) : t.share.messageTeam(team),
        url: `${location.origin}/teams/${teamId}/recap`,
        width: image.width,
        height: image.height,
      })
    },
    onSuccess: announceShare,  // 다른 공유와 같이 토스트로
    onError,
  })
  const save = useMutation({
    mutationFn: async () => saveImageFile((await make(mainLayout)).file),
    onSuccess: (ok) => toast(ok ? t.share.saved : t.share.saveFailed, ok ? 'info' : 'error'),
    onError,
  })
  const busy = send.isPending || save.isPending
  const sending = (layout: RecapImageLayout) => send.isPending && send.variables === layout
  const spinner = <span aria-hidden="true" className="size-4 animate-spin rounded-full border-2 border-transparent border-t-current motion-reduce:animate-none" />

  return (
    <>
      <Kicker>{t.share.kicker}</Kicker>
      <Say className="mt-2">{me ? t.share.sayMine(year) : t.share.sayTeam(year)}</Say>
      <div
        className="recap-preview recap-panel mt-3.5 overflow-hidden rounded-lg"
        style={{ '--recap-preview-rest': extraTeamCard ? '26.5rem' : '22.5rem' } as CSSProperties}
      >
        {previewUrl
          // 길게 눌러 저장할 수 있게 그림만은 누를 수 있다 (내려받기가 막힌 인앱 브라우저)
          ? <img src={previewUrl} alt={mainLayout.kind === 'team' ? t.share.previewTeam : t.share.previewMine} width={mainLayout.width} height={mainLayout.height} className="recap-develop pointer-events-auto block size-full" />
          : <p className="flex size-full items-center justify-center px-4 text-center text-sm text-recap-sub">{t.share.previewWait}</p>}
      </div>
      {/* 이미지에 얹을 내 트리 — 화면의 참석 장과 같은 그림. 보이지 않고 읽히지도 않는다 */}
      {me && <div ref={treeRef} hidden aria-hidden="true"><AttendanceTree attendance={me.attendance} label="" className="" /></div>}
      <div className="mt-3.5 space-y-2.5">
        <button type="button" className={PRIMARY} disabled={busy} aria-busy={sending(mainLayout) || undefined} onClick={() => send.mutate(mainLayout)}>
          {sending(mainLayout) && spinner}{t.share.kakao}
        </button>
        <button type="button" className={SECONDARY} disabled={busy} aria-busy={save.isPending || undefined} onClick={() => save.mutate()}>
          {save.isPending && spinner}{t.share.save}
        </button>
        {extraTeamCard && (
          <button type="button" className={SECONDARY} disabled={busy} aria-busy={sending(teamLayout) || undefined} onClick={() => send.mutate(teamLayout)}>
            {sending(teamLayout) && spinner}{t.share.teamCard}
          </button>
        )}
      </div>
    </>
  )
}
