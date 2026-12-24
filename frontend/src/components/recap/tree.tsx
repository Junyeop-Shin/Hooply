/**
 * 참석 트리 — 층이 진 트리에 전구 줄 세 가닥을 두르고, 모임 한 번에 전구 하나를 단다 (날짜순으로 위 줄부터).
 * 나온 날은 불이 켜져 반짝이고 빠진 날은 꺼진 전구로 남는다. 한 번도 안 빠지면 꼭대기에 별이 붙는다.
 * 유리 장식 · 선물 상자 · 반짝임은 꾸밈이고, 숫자를 나타내는 것은 전구뿐이다 — 그 숫자는 label 로 읽어 준다.
 * 장이 열리면 켜진 전구가 날짜순으로 하나씩 켜지고(lib/recap-text 의 lightingPace), 별은 마지막 전구 다음에 붙는다.
 * 반짝임 · 켜지는 움직임은 recap.css 가 움직임을 줄이지 않는 기기에서만 건다 — 그 밖에서는 처음부터 다 켜져 있다.
 */
import { useId, useMemo, type CSSProperties } from 'react'
import { lightingPace, seededRandom, spreadOverStrings } from '../../lib/recap-text'
import './recap.css'

type Point = [number, number]
/** 전구 줄 세 가닥의 양 끝 (그림 좌표 160×178). 위에서 아래로 갈수록 길다 */
const STRINGS: [Point, Point][] = [[[66, 50], [98, 60]], [[109, 86], [47, 100]], [[39, 128], [129, 144]]]
const LENGTHS = STRINGS.map(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]))
/** 줄마다 전구가 놓이는 가로 폭. 전구는 가로로 고르게 놓이므로, 이 폭을 전구 수로 나눈 것이 이웃한 전구 사이의 가장 좁은 간격이다 */
const SPANS = STRINGS.map(([a, b]) => Math.abs(b[0] - a[0]))
/** 줄은 가운데가 살짝 처진다 — 처진 곡선의 조절점 */
const SAG = STRINGS.map(([a, b], i): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 5 + LENGTHS[i] * 0.08])

interface Bulb { x: number; y: number; r: number; lit: boolean; twinkle: CSSProperties; turnOn: CSSProperties }

/**
 * 모임마다 전구 하나. 줄 길이에 비례해 나눈다(spreadOverStrings).
 * 전구는 모두 같은 크기다 — 크기는 값이 아니라서, 줄마다 다르면 값이 다른 것처럼 읽힌다. 가장 촘촘한 줄의 간격에 맞춰
 * 테두리까지 쳐도 이웃과 겹치지 않게 그린다 (간격의 0.4배. 모임이 100번을 넘으면 더 줄이지 않는다)
 */
function placeBulbs(attendance: boolean[]): Bulb[] {
  const rnd = seededRandom(7)
  const counts = spreadOverStrings(attendance.length, LENGTHS)
  const gap = Math.min(...counts.map((n, i) => SPANS[i] / Math.max(1, n)))
  const r = Number(Math.max(0.7, Math.min(2.8, gap * 0.4)).toFixed(2))
  const pace = lightingPace(attendance.filter(Boolean).length)
  const bulbs: Bulb[] = []
  let day = 0
  let on = 0  // 켜진 전구 가운데 몇 번째인지 — 그 순서대로 켜진다
  STRINGS.forEach(([a, b], si) => {
    const [cx, cy] = SAG[si]
    for (let j = 0; j < counts[si]; j++) {
      const t = (j + 0.5) / counts[si]
      const u = 1 - t
      bulbs.push({
        x: Number((u * u * a[0] + 2 * u * t * cx + t * t * b[0]).toFixed(2)),
        y: Number((u * u * a[1] + 2 * u * t * cy + t * t * b[1] + 2.4).toFixed(2)),
        r,
        lit: attendance[day],
        twinkle: { animationDelay: `-${(rnd() * 3).toFixed(2)}s`, animationDuration: `${(2.2 + rnd() * 1.6).toFixed(2)}s` },
        turnOn: { animationDelay: `${(pace.delay + pace.step * (attendance[day] ? on++ : on)).toFixed(3)}s` },
      })
      day++
    }
  })
  return bulbs
}

const SPARKLE = 'M0 -6C0.4 -1.6 1.6 -0.4 6 0C1.6 0.4 0.4 1.6 0 6C-0.4 1.6 -1.6 0.4 -6 0C-1.6 -0.4 -0.4 -1.6 0 -6Z'
/** 트리 둘레의 반짝임: x · y · 크기 · 반짝임을 늦추는 초 */
const SPARKLES: [number, number, number, number][] = [[24, 46, 0.8, 0.4], [137, 66, 1, 1.7], [17, 104, 0.6, 2.3], [146, 118, 0.7, 0.9]]
/** 유리 장식: 전구 줄 사이의 빈 자리에 건다 (가운데 하나는 농구공) */
const BAUBLES: [number, number, number, 'wine' | 'gold' | 'ivory'][] = [
  [79, 37, 3.4, 'wine'], [70, 78, 3.6, 'gold'], [91, 76, 3.2, 'ivory'], [55, 119, 3.6, 'wine'], [103, 122, 3.4, 'gold'], [118, 133, 3, 'ivory'], [57, 149.5, 2.8, 'ivory'],
]

/** 가는 실에 매단 유리구슬 하나 — 왼쪽 위에 빛이 비친다 */
function Bauble({ x, y, r, fill }: { x: number; y: number; r: number; fill: string }) {
  const hx = x - r * 0.34
  const hy = y - r * 0.38
  return (
    <>
      <line x1={x} y1={y - r - 2.6} x2={x} y2={y - r} stroke="#f6e2ad" strokeWidth="0.9" />
      <circle cx={x} cy={y} r={r} fill={fill} />
      <ellipse cx={hx} cy={hy} rx={r * 0.3} ry={r * 0.18} transform={`rotate(-38 ${hx} ${hy})`} fill="#fff" opacity=".6" />
    </>
  )
}

export function AttendanceTree({ attendance, label, className = 'recap-tree' }: { attendance: boolean[]; label: string; className?: string }) {
  const id = useId()
  const ref = (name: string) => `url(#${id}${name})`
  const bulbs = useMemo(() => placeBulbs(attendance), [attendance])
  const perfect = attendance.length > 0 && attendance.every(Boolean)
  const starDelay = `${lightingPace(attendance.length).total.toFixed(3)}s`  // 별은 마지막 전구 다음에
  const hoop = { x: 80, y: 123, r: 5 }
  return (
    <div className={className}>
      <svg viewBox="0 0 160 178" role="img" aria-label={label} className="block h-auto w-full overflow-visible">
        <defs>
          <radialGradient id={`${id}glow`}>
            <stop offset="0" stopColor="#ffe9b0" stopOpacity=".95" />
            <stop offset=".38" stopColor="#ecd08f" stopOpacity=".36" />
            <stop offset="1" stopColor="#ecd08f" stopOpacity="0" />
          </radialGradient>
          <radialGradient id={`${id}aura`}>
            <stop offset="0" stopColor="#ecd08f" stopOpacity=".24" />
            <stop offset="1" stopColor="#ecd08f" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`${id}low`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2a7a60" /><stop offset="1" stopColor="#113a30" /></linearGradient>
          <linearGradient id={`${id}mid`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#318a6c" /><stop offset="1" stopColor="#154638" /></linearGradient>
          <linearGradient id={`${id}top`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3a9a79" /><stop offset="1" stopColor="#1a5342" /></linearGradient>
          <radialGradient id={`${id}wine`} cx=".36" cy=".3" r=".8"><stop offset="0" stopColor="#f08a92" /><stop offset=".5" stopColor="#c04a55" /><stop offset="1" stopColor="#7c2530" /></radialGradient>
          <radialGradient id={`${id}gold`} cx=".36" cy=".3" r=".8"><stop offset="0" stopColor="#fff0c4" /><stop offset=".5" stopColor="#e3bd62" /><stop offset="1" stopColor="#9c7a2e" /></radialGradient>
          <radialGradient id={`${id}ivory`} cx=".36" cy=".3" r=".8"><stop offset="0" stopColor="#ffffff" /><stop offset=".55" stopColor="#eee6d6" /><stop offset="1" stopColor="#a9a08d" /></radialGradient>
          <radialGradient id={`${id}ball`} cx=".36" cy=".3" r=".8"><stop offset="0" stopColor="#ffb783" /><stop offset=".5" stopColor="#ff8340" /><stop offset="1" stopColor="#c4521a" /></radialGradient>
        </defs>

        {/* 트리 뒤로 번지는 빛과 둘레의 반짝임 */}
        <ellipse cx="80" cy="92" rx="80" ry="86" fill={ref('aura')} />
        {SPARKLES.map(([x, y, k, delay]) => (
          <path key={`${x}-${y}`} className="recap-twinkle" style={{ animationDelay: `-${delay}s`, animationDuration: '3.2s' }} transform={`translate(${x} ${y}) scale(${k})`} d={SPARKLE} fill="#f6e2ad" opacity=".85" />
        ))}

        {/* 밑동과 세 층의 가지, 층마다 얹힌 눈 */}
        <rect x="74" y="150" width="12" height="15" rx="1.5" fill="#5a4330" />
        <path d="M80 78C70 104 46 136 20 152Q50 163 80 155Q110 163 140 152C114 136 90 104 80 78Z" fill={ref('low')} />
        <path d="M80 44C72 66 54 92 34 108Q57 117 80 110Q103 117 126 108C106 92 88 66 80 44Z" fill={ref('mid')} />
        <path d="M80 16C74 34 62 54 48 66Q64 73 80 68Q96 73 112 66C98 54 86 34 80 16Z" fill={ref('top')} />
        <g fill="none" stroke="rgba(255,255,255,.62)" strokeWidth="2.4" strokeLinecap="round">
          <path d="M51 66.5Q64 72 80 67.5Q96 72 109 66.5" />
          <path d="M38 108.5Q57 116 80 109.5Q103 116 122 108.5" />
          <path d="M24 152.5Q50 162 80 154.5Q110 162 136 152.5" />
        </g>

        {/* 유리 장식 (꾸밈) */}
        {BAUBLES.map(([x, y, r, tone]) => <Bauble key={`${x}-${y}`} x={x} y={y} r={r} fill={ref(tone)} />)}
        <Bauble {...hoop} fill={ref('ball')} />
        <path
          d={`M${hoop.x} ${hoop.y - hoop.r}V${hoop.y + hoop.r}M${hoop.x - hoop.r} ${hoop.y}H${hoop.x + hoop.r}M${hoop.x - hoop.r * 0.68} ${hoop.y - hoop.r * 0.7}Q${hoop.x - hoop.r * 0.05} ${hoop.y} ${hoop.x - hoop.r * 0.68} ${hoop.y + hoop.r * 0.7}M${hoop.x + hoop.r * 0.68} ${hoop.y - hoop.r * 0.7}Q${hoop.x + hoop.r * 0.05} ${hoop.y} ${hoop.x + hoop.r * 0.68} ${hoop.y + hoop.r * 0.7}`}
          fill="none" stroke="#8a3510" strokeWidth="0.7" opacity=".85"
        />

        {/* 전구 줄과 전구 — 켜진 전구는 밝은 알에 빛무리가 반짝이고, 꺼진 전구는 어두운 알에 흰 테두리만 (색이 아니라 채움과 밝기로 갈린다).
            테두리는 가지의 가장 밝은 자리에서도 3:1 을 넘는다 */}
        {STRINGS.map(([a, b], i) => (
          <path key={i} d={`M${a[0]} ${a[1]} Q${SAG[i][0]} ${SAG[i][1]} ${b[0]} ${b[1]}`} fill="none" stroke="rgba(246,226,173,.62)" strokeWidth="1.1" />
        ))}
        {bulbs.map((bulb, i) => bulb.lit ? (
          <g key={i} className="recap-bulb-on" style={bulb.turnOn}>
            <circle className="recap-twinkle" style={bulb.twinkle} cx={bulb.x} cy={bulb.y} r={bulb.r * 3.4} fill={ref('glow')} />
            <circle data-bulb="on" cx={bulb.x} cy={bulb.y} r={bulb.r} fill="#fff6dc" />
          </g>
        ) : (
          <circle key={i} data-bulb="off" cx={bulb.x} cy={bulb.y} r={bulb.r * 0.96} fill="#143f35" stroke="rgba(255,255,255,.9)" strokeWidth={Math.min(1.1, bulb.r * 0.4)} />
        ))}

        {/* 발치의 눈과 선물 상자 (꾸밈) */}
        <ellipse cx="80" cy="169" rx="52" ry="6.5" fill="#e9eff9" />
        <g>
          <rect x="45" y="153" width="16" height="13.5" rx="1.4" fill="#b8404a" />
          <rect x="51.6" y="153" width="2.8" height="13.5" fill="#f6e2ad" />
          <path d="M53 153C49 148.5 46.5 151 53 153C59.5 151 57 148.5 53 153Z" fill="#f6e2ad" />
          <rect x="98" y="156.5" width="19" height="10.5" rx="1.4" fill="#e3bd62" />
          <rect x="106" y="156.5" width="2.8" height="10.5" fill="#b8404a" />
          <path d="M107.4 156.5C103.6 152.4 101.2 154.8 107.4 156.5C113.6 154.8 111.2 152.4 107.4 156.5Z" fill="#b8404a" />
          <rect x="63" y="158.5" width="10" height="8.5" rx="1.2" fill="#eee6d6" />
          <rect x="67" y="158.5" width="2" height="8.5" fill="#2f8f6b" />
        </g>

        {/* 한 번도 안 빠졌으면 꼭대기에 별 */}
        {perfect && (
          <g className="recap-star-pop" style={{ animationDelay: starDelay }}>
            <circle className="recap-twinkle" style={{ animationDuration: '3.4s' }} cx="80" cy="13" r="19" fill={ref('glow')} />
            <path data-star="" d="M80 -3C80.9 8.6 84.4 12.1 96 13C84.4 13.9 80.9 17.4 80 29C79.1 17.4 75.6 13.9 64 13C75.6 12.1 79.1 8.6 80 -3Z" fill="#fbe9b7" />
            <path transform="rotate(45 80 13)" d="M80 4C80.5 10.6 82.4 12.5 89 13C82.4 13.5 80.5 15.4 80 22C79.5 15.4 77.6 13.5 71 13C77.6 12.5 79.5 10.6 80 4Z" fill="#f6e2ad" opacity=".9" />
          </g>
        )}
      </svg>
    </div>
  )
}
