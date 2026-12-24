/**
 * 연말 리캡의 장면 조각 — 눈 내리는 밤, 전구를 걸어 둔 코트.
 *   Garland             위쪽 전구 줄. 장 수만큼 전구를 달고 본 장까지 불을 켠다 (진행 표시). 앞으로 넘기면 새 전구가 켜진다
 *   Snowfall            세 겹의 눈. 움직임을 줄이도록 설정한 기기 · still 에서는 가장자리에 멈춰 있다
 *   SnowGround          아래 눈밭
 *   Scenery             눈밭 뒤의 풍경 — 눈 쌓인 작은 나무 세 그루와 농구 골대, 눈에 반쯤 묻힌 공
 *   BasketballOrnament  농구공을 유리 장식처럼 가는 금실에 매단 그림 (홈 배너. 내보내는 이미지는 lib/recap-image 가 같은 모양으로 그린다)
 * 모두 꾸밈이라 스크린리더에는 숨기고 누르는 것도 막지 않는다. 색은 index.css 의 recap-* 토큰과 같은 값이다.
 */
import { useId, useMemo, useSyncExternalStore, type CSSProperties } from 'react'
import { seededRandom } from '../../lib/recap-text'
import './recap.css'

const REDUCED = '(prefers-reduced-motion: reduce)'
function watchReduced(onChange: () => void) {
  const mq = window.matchMedia?.(REDUCED)
  mq?.addEventListener?.('change', onChange)
  return () => mq?.removeEventListener?.('change', onChange)
}

/** 기기가 움직임을 줄이도록 설정됐는지 — 설정을 바꾸면 바로 따라간다 */
function useReducedMotion(): boolean {
  return useSyncExternalStore(watchReduced, () => !!window.matchMedia?.(REDUCED).matches, () => false)
}

/**
 * 전구 줄: 줄은 전구 사이마다 살짝 처지고, 켜진 전구에는 따뜻한 빛무리가 번진다.
 * pop 이면 방금 켜진 전구(마지막으로 켜진 것)가 켜지는 움직임을 한다 — 뒤로 넘길 때는 주지 않는다
 */
export function Garland({ total, lit, pop = false }: { total: number; lit: number; pop?: boolean }) {
  const halo = `${useId()}halo`
  const width = 268
  const count = Math.max(1, total)
  const step = width / count
  let wire = 'M -2 4'
  for (let i = 0; i < count; i++) wire += ` Q ${step * (i + 0.5)} 18 ${step * (i + 1) + (i === count - 1 ? 2 : 0)} 4`
  return (
    <svg aria-hidden="true" viewBox={`0 0 ${width} 30`} className="pointer-events-none relative block h-auto w-full">
      <defs>
        <radialGradient id={halo}>
          <stop offset="0" stopColor="#ffe9b0" stopOpacity=".95" />
          <stop offset=".35" stopColor="#ecd08f" stopOpacity=".38" />
          <stop offset="1" stopColor="#ecd08f" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path d={wire} fill="none" stroke="rgba(201,211,228,.34)" strokeWidth="1" />
      {Array.from({ length: count }, (_, i) => {
        const x = step * (i + 0.5)
        return i < lit ? (
          <g key={i} className={pop && i === lit - 1 ? 'recap-garland-pop' : undefined}>
            <circle cx={x} cy="15" r="11" fill={`url(#${halo})`} />
            <circle cx={x} cy="15" r="3.1" fill="#fff4d6" />
          </g>
        ) : (
          <circle key={i} cx={x} cy="15" r="2.4" fill="rgba(255,255,255,.42)" />
        )
      })}
    </svg>
  )
}

interface Flake { fall: CSSProperties; rest: CSSProperties }

/**
 * 눈송이를 만든다. 눈은 세 겹 — 멀리 있는 잔 눈, 가운데 눈, 가까이에서 흐릿하게 지나가는 큰 눈.
 * 한 송이에 두 가지 놓임을 준다: 내릴 때(fall)는 위에서 살짝 옆으로 흘러내리고, 멈췄을 때(rest)는 글자 자리를 피해
 * 가장자리에 있다 — 가운데에 남는 것은 작고 옅게.
 */
function makeFlakes(count: number, seed: number): Flake[] {
  const rnd = seededRandom(seed)
  const px = (v: number) => `${v.toFixed(1)}px`
  return Array.from({ length: count }, () => {
    const depth = rnd()
    const far = depth < 0.5
    const near = depth >= 0.88
    const size = far ? 1.6 + rnd() * 1.1 : near ? 6.5 + rnd() * 3.3 : 2.7 + rnd() * 1.6
    const opacity = far ? 0.3 + rnd() * 0.2 : near ? 0.14 + rnd() * 0.1 : 0.5 + rnd() * 0.3
    const seconds = far ? 17 + rnd() * 8 : near ? 7.5 + rnd() * 2.5 : 11 + rnd() * 5
    const left = rnd() * 100
    const fall = {
      left: `${left.toFixed(1)}%`, width: px(size), height: px(size), opacity: Number(opacity.toFixed(2)),
      ...(near && { filter: 'blur(1.4px)' }),
      '--recap-dx': px(rnd() * 44 - 22),
      animationDuration: `${seconds.toFixed(1)}s`,
      animationDelay: `-${(rnd() * seconds).toFixed(1)}s`,  // 처음부터 화면 곳곳에 떠 있게
    } as CSSProperties

    const where = rnd()
    const top = rnd() * 86
    const edge = rnd() * 5
    const middle = where >= 0.75
    const restSize = middle ? Math.min(size, 2.3) : size
    const rest: CSSProperties = {
      left: where < 0.3 ? `${edge.toFixed(1)}%` : where < 0.6 ? `${(95 + edge).toFixed(1)}%` : `${left.toFixed(1)}%`,
      top: where >= 0.6 && !middle ? `${(edge * 0.5).toFixed(1)}%` : `${top.toFixed(1)}%`,
      width: px(restSize), height: px(restSize),
      opacity: middle ? Math.min(Number(opacity.toFixed(2)), 0.2) : Number(opacity.toFixed(2)),
      ...(near && !middle && { filter: 'blur(1.4px)' }),
    }
    return { fall, rest }
  })
}

/**
 * 눈. 부모는 `relative overflow-hidden` 이어야 한다. still 이면 늘 멈춘 눈(홈 배너처럼 작은 면).
 * 내리는 움직임은 recap.css 가 `prefers-reduced-motion: no-preference` 일 때만 건다
 */
export function Snowfall({ count, still = false, seed = 11 }: { count: number; still?: boolean; seed?: number }) {
  const reduced = useReducedMotion()
  const flakes = useMemo(() => makeFlakes(count, seed), [count, seed])
  const frozen = still || reduced
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      {flakes.map((f, i) => <i key={i} className={frozen ? 'recap-flake' : 'recap-flake recap-flake-fall'} style={frozen ? f.rest : f.fall} />)}
    </div>
  )
}

/** 아래 눈밭 — 뒤쪽 언덕은 옅게, 앞쪽 언덕은 밝게. 그 위에 "화면을 누르면 다음 장" 안내가 놓인다 (recap.css 의 recap-ground · recap-hint) */
export function SnowGround() {
  const snow = `${useId()}snow`
  return (
    <svg aria-hidden="true" viewBox="0 0 268 46" preserveAspectRatio="none" className="recap-ground z-2">
      <defs>
        <linearGradient id={snow} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f6f9fe" />
          <stop offset="1" stopColor="#d3ddef" />
        </linearGradient>
      </defs>
      <path d="M0 15 C60 2 112 4 162 11 S242 19 268 7 V46 H0Z" fill="rgba(255,255,255,.1)" />
      <path d="M0 23 C52 10 122 12 172 19 S246 25 268 17 V46 H0Z" fill={`url(#${snow})`} />
    </svg>
  )
}

const SCENERY_H = 110
/** 작은 나무: 가운데 x · 키 · 밑변의 반 폭 · 색. 밑동은 그림의 아래 끝에 닿고 눈밭에 묻힌다 */
const PINES: [number, number, number, string][] = [[14, 40, 14, '#1b443f'], [40, 68, 23, '#1f4f48'], [72, 46, 16, '#1b443f']]
const n1 = (v: number) => Number(v.toFixed(1))

/** 세 층으로 된 나무 하나 — 층마다 꼭대기에 눈이 얹혀 있다 */
function Pine({ x, height, half, fill }: { x: number; height: number; half: number; fill: string }) {
  // 층: 꼭짓점 높이 · 밑변 높이 · 밑변의 반 폭 (위층부터)
  const tiers: [number, number, number][] = [
    [SCENERY_H - height, SCENERY_H - height * 0.55, half * 0.46],
    [SCENERY_H - height * 0.78, SCENERY_H - height * 0.26, half * 0.74],
    [SCENERY_H - height * 0.52, SCENERY_H, half],
  ]
  return (
    <>
      {tiers.map(([top, bottom, w], i) => {
        const cap = w * 0.36
        const capY = top + (bottom - top) * 0.36
        return (
          <g key={i}>
            <path d={`M${x} ${n1(top)}L${n1(x + w)} ${n1(bottom)}H${n1(x - w)}Z`} fill={fill} />
            <path d={`M${x} ${n1(top)}L${n1(x + cap)} ${n1(capY)}Q${n1(x + cap / 2)} ${n1(capY - 3)} ${x} ${n1(capY - 0.5)}Q${n1(x - cap / 2)} ${n1(capY - 3)} ${n1(x - cap)} ${n1(capY)}Z`} fill="#eef3fb" opacity=".9" />
          </g>
        )
      })}
    </>
  )
}

/**
 * 눈밭 뒤의 풍경 — 내용이 적은 장의 빈 아래쪽을 "눈 오는 코트"로 채운다. 왼쪽에 나무 세 그루, 오른쪽에 눈 쌓인 농구 골대와 공.
 * 눈밭(z-2)보다 뒤에 놓여 밑동이 눈에 묻힌다. 장의 내용이 여기까지 내려오면 pages/recap 이 data-hidden 을 붙여 숨긴다 (recap.css 의 recap-scenery)
 */
export function Scenery() {
  return (
    <svg aria-hidden="true" viewBox={`0 0 390 ${SCENERY_H}`} className="recap-scenery pointer-events-none z-1">
      {PINES.map(([x, height, half, fill]) => <Pine key={x} x={x} height={height} half={half} fill={fill} />)}
      {/* 골대: 기둥 · 백보드 · 백보드에 쌓인 눈 · 그물 · 림 */}
      <rect x="316.5" y="56" width="5" height="54" fill="#3a4d78" />
      <rect x="291" y="14" width="56" height="40" rx="3" fill="#1c2b4e" stroke="#93a5c9" strokeWidth="1.5" />
      <rect x="309" y="29" width="20" height="15" fill="none" stroke="#93a5c9" strokeWidth="1.2" />
      <path d="M289 15Q291 9 299 10Q306 6 316 9Q326 5 336 9Q345 8 349 15Q349.5 17.5 346 17L292 17Q288.5 17.5 289 15Z" fill="#f1f5fc" />
      <path d="M307 50L311 66M313 52L315 67M319 52.6L319 67.5M325 52L323 67M331 50L327 66M308.5 56Q319 60 329.5 56M310 61Q319 64.5 328 61" fill="none" stroke="#dbe3f1" strokeWidth="1" opacity=".75" />
      <ellipse cx="319" cy="49.5" rx="13" ry="3.6" fill="none" stroke="#e8873c" strokeWidth="2.4" />
      {/* 눈에 반쯤 묻힌 공 */}
      <circle cx="360" cy="100" r="9" fill="#df7a34" />
      <path d="M351 100H369M360 91V109M353.5 93.5Q360 100 353.5 106.5M366.5 93.5Q360 100 366.5 106.5" fill="none" stroke="#8a3f12" strokeWidth="1" />
    </svg>
  )
}

/** 농구공 장식. 위치 · 크기는 className 으로 (그림 비율 60:98, 위쪽 끝이 실을 매단 자리) */
export function BasketballOrnament({ className = '' }: { className?: string }) {
  const id = useId()
  const ball = `${id}ball`
  const cap = `${id}cap`
  return (
    <svg aria-hidden="true" viewBox="0 0 60 98" className={`pointer-events-none ${className}`}>
      <defs>
        <radialGradient id={ball} cx=".36" cy=".3" r=".8">
          <stop offset="0" stopColor="#ffb783" />
          <stop offset=".45" stopColor="#ff8340" />
          <stop offset="1" stopColor="#c4521a" />
        </radialGradient>
        <linearGradient id={cap} x1="0" x2="1">
          <stop offset="0" stopColor="#c9a55a" />
          <stop offset=".5" stopColor="#f6e2ad" />
          <stop offset="1" stopColor="#c9a55a" />
        </linearGradient>
      </defs>
      <line x1="30" y1="0" x2="30" y2="24" stroke="#ecd08f" strokeWidth="1" />
      <circle cx="30" cy="27" r="3.2" fill="none" stroke="#ecd08f" strokeWidth="1.3" />
      <rect x="24" y="29.5" width="12" height="7" rx="1.8" fill={`url(#${cap})`} />
      <circle cx="30" cy="64" r="27" fill={`url(#${ball})`} />
      <path d="M30 37V91M3 64H57M11.5 45Q29 64 11.5 83M48.5 45Q31 64 48.5 83" fill="none" stroke="#8a3510" strokeWidth="1.5" strokeLinecap="round" opacity=".85" />
      <ellipse cx="20" cy="52" rx="7" ry="3.6" transform="rotate(-38 20 52)" fill="#fff" opacity=".34" />
    </svg>
  )
}
