/**
 * 전술 편집기(S-30, pages/play-editor)의 편집용 코트 — 시작 위치는 끌어서(키보드는 화살표 키로) 옮기고,
 * 단계에서는 동그라미 · 코트를 눌러 동작을 넣는다. 키보드용 목적지 커서(Aim)와 자리 이름(화면 읽기 안내)도 여기에 있다.
 */
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { CourtPoint, PlayAction } from '../api/types'
import { CORNER_Y, COURT_H, rimDistance, zoneOf } from '../lib/court'
import { josa } from '../lib/josa'
import { L } from '../lib/i18n'
import { ActionMark, Court, H, OOB_H, R, TONE, W, sx, sy } from './tactic-board'

/** 좌표 → 사람이 부르는 자리 이름 (화면 읽기 · 키보드 안내용). 3점 · 미들 · 페인트 판정은 lib/court. 왼쪽 · 오른쪽은 화면 기준 */
function spotName({ x, y }: CourtPoint): string {
  if (y < 0) return L('코트 밖', 'out of bounds')
  const side = x < 0.35 ? L('왼쪽 ', 'left ') : x > 0.65 ? L('오른쪽 ', 'right ') : ''
  const zone = zoneOf(x, y)
  if (zone === 'paint') return rimDistance(x, y) < 2.5 ? L('골밑', 'under the basket') : L('페인트존', 'paint')
  if (zone === 'three') return side ? `${side}${y * COURT_H <= CORNER_Y ? L('코너', 'corner') : L('윙', 'wing')}` : L('탑', 'top of the key')
  return side ? L(`${side}미들`, `${side}mid-range`) : L('자유투 라인 뒤', 'behind the free throw line')
}
/** 영어 문장에서 옮겨 간 자리 — "to the left wing" · "under the basket" (전치사로 시작하는 이름은 그대로 쓴다) */
const toSpotEn = (name: string) => (/^(under|out|behind) /.test(name) ? name : `to the ${name}`)
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

type Nudge = (e: ReactKeyboardEvent, p: CourtPoint) => CourtPoint | null

/** 키보드용 목적지 커서 — 화살표 키로 옮기고 Enter 로 정한다. 키보드로 포커스가 왔을 때만 보이고 터치는 통과시킨다 */
function Aim({ from, nudge, onSay, onPick, onCancel }: { from: CourtPoint; nudge: Nudge; onSay: (msg: string) => void; onPick: (p: CourtPoint) => void; onCancel: () => void }) {
  const ref = useRef<SVGGElement>(null)
  const [p, setP] = useState(from)
  useEffect(() => { ref.current?.focus({ preventScroll: true }) }, [])
  return (
    <g
      ref={ref} role="button" tabIndex={0} aria-label={L('목적지 커서, 화살표 키로 옮기고 Enter 로 정해요', 'Destination cursor. Move it with the arrow keys and press Enter to set it')} pointerEvents="none" className="opacity-0 outline-none focus-visible:opacity-100"
      onKeyDown={(e) => {
        if (e.key === 'Escape') { onCancel(); return }
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(p); return }
        const next = nudge(e, p)
        if (next) { setP(next); onSay(L(`목적지 ${spotName(next)}`, `Destination: ${spotName(next)}`)) }
      }}
    >
      <circle cx={sx(p)} cy={sy(p)} r={R + 1.8} style={{ fill: 'var(--color-surface)', fillOpacity: 0.6, stroke: 'var(--color-ink)' }} strokeWidth={1.2} strokeDasharray="2 1.4" />
      <path d={`M${sx(p) - 3},${sy(p)} h6 M${sx(p)},${sy(p) - 3} v6`} style={{ stroke: 'var(--color-ink)' }} strokeWidth={0.9} />
    </g>
  )
}

/** 편집용 코트 — 시작 위치에서는 끌어서(키보드는 화살표 키로) 옮기고, 단계에서는 동그라미·코트를 눌러 동작을 넣는다 */
export function EditorCourt({ positions, to, holder, inbound, actions, selected, targeting, aimFrom, stage, onDrag, onDragStart, onTapSlot, onTapCourt, onSay, onCancel }: {
  positions: CourtPoint[]; to: CourtPoint[]; holder: number | null; inbound: boolean; actions: PlayAction[]
  selected: number | null; targeting: number | null
  /** 코트에서 목적지를 골라야 할 때 키보드 커서가 출발할 자리 */
  aimFrom: CourtPoint | null
  /** 지금 고르는 중인 것(누가 · 무엇을 · 누구에게) — 바뀌면 커서를 새로 놓고 포커스를 챙긴다 */
  stage: string
  onDrag?: (slot: number, p: CourtPoint) => void; onDragStart?: () => void; onTapSlot: (slot: number) => void; onTapCourt: (p: CourtPoint) => void
  onSay: (msg: string) => void; onCancel: () => void
}) {
  const svg = useRef<SVGSVGElement>(null)
  const slots = useRef<(SVGGElement | null)[]>([])
  const lastSelected = useRef<number | null>(null)
  const [drag, setDrag] = useState<number | null>(null)
  const top = inbound ? OOB_H : 0
  const colors = TONE.neutral
  const r3 = (v: number) => Math.round(v * 1000) / 1000
  // 코트 밖으로 못 나가게 — 끌기 · 누르기 · 화살표 키가 같이 쓴다
  const clamp = (x: number, y: number): CourtPoint => ({ x: r3(Math.min(0.97, Math.max(0.03, x))), y: r3(Math.min(0.97, Math.max(inbound ? -0.07 : 0.02, y))) })
  const nudge: Nudge = (e, p) => {
    const d = ARROWS[e.key]
    if (!d) return null
    e.preventDefault()  // 화면이 같이 스크롤되지 않게
    const s = e.shiftKey ? 0.1 : 0.02
    return clamp(p.x + d[0] * s, p.y + d[1] * s)
  }
  // 동작 칩 · 목적지 커서가 사라지면 포커스가 갈 곳을 잃는다 — 키보드로 이어 갈 수 있게 방금 고른 자리로 돌려놓는다
  useEffect(() => {
    const s = selected ?? lastSelected.current
    if (s && (!document.activeElement || document.activeElement === document.body)) slots.current[s - 1]?.focus({ preventScroll: true })
    lastSelected.current = selected
  }, [stage, selected])

  const toCourt = (e: { clientX: number; clientY: number }): CourtPoint | null => {
    const el = svg.current
    const ctm = el?.getScreenCTM()
    if (!el || !ctm) return null
    const pt = el.createSVGPoint()
    pt.x = e.clientX; pt.y = e.clientY
    const p = pt.matrixTransform(ctm.inverse())
    return clamp(p.x / W, p.y / H)
  }
  const move = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (drag === null || !onDrag) return
    const p = toCourt(e)
    if (p) onDrag(drag, p)
  }
  return (
    <svg
      ref={svg} viewBox={`0 ${-top} ${W} ${H + top}`} className="w-full touch-none select-none rounded-2xl" role="group" aria-label={L('전술 편집 코트', 'Play editor court')}
      onPointerMove={move} onPointerUp={() => setDrag(null)} onPointerLeave={() => setDrag(null)}
    >
      <defs>
        <marker id="ed-ah" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="4" markerHeight="4" orient="auto-start-reverse">
          <path d="M0,0 L6,3 L0,6 z" style={{ fill: 'var(--color-ink)' }} />
        </marker>
      </defs>
      {inbound && <rect x={0} y={-top} width={W} height={top} style={{ fill: 'var(--color-sunken)' }} />}
      <g onClick={(e) => { const p = toCourt(e); if (p) onTapCourt(p) }}>
        {inbound && <rect x={0} y={-top} width={W} height={top} fill="transparent" />}
        <Court />
      </g>
      <g pointerEvents="none">
        {actions.map((a, i) => <ActionMark key={i} a={a} from={positions} to={to} arrow="url(#ed-ah)" brandArrow="url(#ed-ah)" />)}
        {actions.filter((a) => a.to).map((a, i) => (
          <circle key={`g${i}`} cx={sx(a.to!)} cy={sy(a.to!)} r={R} style={{ fill: 'none', stroke: 'var(--color-ink)' }} strokeWidth={0.5} strokeDasharray="1.4 1.2" />
        ))}
      </g>
      {positions.map((p, i) => {
        const slot = i + 1
        const ring = selected === slot ? 'var(--color-court-500)' : targeting === slot ? 'var(--color-info-ink)' : null
        const spot = spotName(p)
        return (
          <g
            key={i} ref={(el) => { slots.current[i] = el }} role="button" tabIndex={0} className="group cursor-pointer outline-none"
            aria-label={L(`${slot}번`, `Player ${slot}`)} aria-describedby={`ed-spot-${slot}`} aria-pressed={onDrag ? undefined : selected === slot}
            onPointerDown={(e) => { if (onDrag) { e.preventDefault(); svg.current?.setPointerCapture(e.pointerId); onDragStart?.(); setDrag(slot) } }}
            onClick={(e) => { e.stopPropagation(); if (!onDrag) onTapSlot(slot) }}
            onKeyDown={(e) => {
              if (!onDrag) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onTapSlot(slot) } return }
              const next = nudge(e, p)
              if (!next) return
              if (!e.repeat) onDragStart?.()  // 키를 누르고 있는 동안은 되돌리기 한 번으로 묶는다
              onDrag(slot, next)
              onSay(L(`${slot}번 자리를 ${spotName(next)}${josa(spotName(next), '로')} 옮겼어요.`, `Moved player ${slot} ${toSpotEn(spotName(next))}.`))
            }}
          >
            <desc id={`ed-spot-${slot}`}>{L(`${spot}${holder === slot ? ', 공을 가지고 있어요' : ''}${onDrag ? ', 화살표 키로 옮겨요' : ''}`, `${spot}${holder === slot ? ', has the ball' : ''}${onDrag ? ', move with the arrow keys' : ''}`)}</desc>
            <circle cx={sx(p)} cy={sy(p)} r={R + 4} fill="transparent" />
            <circle cx={sx(p)} cy={sy(p)} r={R + 3.2} className="opacity-0 group-focus-visible:opacity-100" style={{ fill: 'none', stroke: 'var(--color-ink)' }} strokeWidth={1} />
            {ring && <circle cx={sx(p)} cy={sy(p)} r={R + 1.8} style={{ fill: 'none', stroke: ring }} strokeWidth={1.2} />}
            <circle cx={sx(p)} cy={sy(p)} r={R} style={{ fill: colors.fill, stroke: colors.stroke }} strokeWidth={0.6} />
            <text x={sx(p)} y={sy(p) + 1.9} textAnchor="middle" fontSize={5.4} fontWeight={800} style={{ fill: colors.ink }}>{slot}</text>
            {holder === slot && <circle cx={sx(p) + 4} cy={sy(p) + 3.4} r={2.3} style={{ fill: 'var(--color-court-500)' }} stroke="#7c2d12" strokeWidth={0.5} />}
          </g>
        )
      })}
      {aimFrom && <Aim key={stage} from={aimFrom} nudge={nudge} onSay={onSay} onPick={onTapCourt} onCancel={onCancel} />}
    </svg>
  )
}
