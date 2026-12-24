/**
 * 연말 리캡을 한 장의 이미지로 만든다 — 세로 4:5 (1080×1350). 카카오톡 대화방에서 잘리지 않고 한눈에 보이는 비율이다.
 *   A. 내 리캡 카드 (layoutPersonalImage)  각자 저장하거나 단톡방에 올린다
 *   B. 팀 리캡 카드 (layoutTeamImage)      매니저가 단톡방에 올린다. 이름이 나오는 항목은 참석 · 출전처럼 지금도 모두에게 보이는 것뿐
 *
 * 화면과 같은 장면이다: 눈 내리는 밤 코트, 가는 금색 테, 트리 장식처럼 매단 농구공, 아래 눈밭에 "기록된 N일 · N쿼터 기준".
 * 눈은 멈춰 있고 가장자리에만 둬서 글자를 가리지 않는다. 실력 수치 · 등급은 넣지 않는다 (lib/squad-image 와 같은 공개 범위).
 *
 * 내 카드의 주인공은 참석이다 — 왼쪽에 큰 숫자 하나, 오른쪽에 화면에서 보던 내 트리(나온 날만큼 전구가 켜진). 대화방에 작게
 * 보여도 누구의 어떤 한 해인지 보이게. 트리는 화면의 SVG 를 그대로 떠서 얹고(svgForImage), 못 얹는 기기에서는 농구공 장식을 건다.
 *
 * 레이아웃(layout…)은 순수 함수라 캔버스 없이 테스트하고, 그리기(drawRecapImage · renderRecapImage)만 캔버스를 쓴다.
 * 문구는 모두 lib/recap-text 에서 온다.
 */
import type { RecapMe, RecapTeam } from '../api/types'
import { count, recapText as t, seededRandom } from './recap-text'
import { squadName, squadTone, type SquadTone } from './squads'

export const RECAP_IMAGE_WIDTH = 1080
export const RECAP_IMAGE_HEIGHT = 1350
/** 줄 하나의 높이 — 위쪽 구분선부터 다음 줄의 구분선까지 (팀 카드. 내 카드는 트리에 자리를 내주느라 더 촘촘하다) */
export const RECAP_LINE_HEIGHT = 104

const W = RECAP_IMAGE_WIDTH
const H = RECAP_IMAGE_HEIGHT
const PAD = 84             // 글자가 놓이는 영역의 바깥 여백
const FRAME_INSET = 29     // 금색 테
const GROUND_H = 132       // 눈밭
const GROUND_TOP = H - GROUND_H
const FOOTER_Y = H - 36
const WORDMARK_Y = 124
const TITLE_BASE = 290     // 이름 글자의 밑선
const BLOCK_TOP = 362      // 머리 아래 첫 덩어리가 시작하는 높이
const BLOCK_GAP = 38
const SCORE_TOP = 350
const SCORE_H = 233        // 팀 이름(52) + 큰 숫자(181)
const BAR_H = 83
const SQUAD_ROW_H = 116
const SNOW_COUNT = 46
const SNOW_BAND = 50       // 가장자리에서 이만큼 안쪽까지만 눈을 둔다
const ORNAMENT = { x: W - 95 - 133, top: 0, width: 133 }  // 60×98 그림을 133px 폭으로
// 내 카드 — 머리(이름 위 · 팀 이름 아래), 왼쪽의 큰 참석 숫자, 오른쪽의 트리, 세 칸 한 줄, 촘촘한 줄 셋
const NAME_BASE = 288
const TEAM_BASE = 352
const NAME_OVER_TREE = 110   // 아주 긴 이름 · 팀 이름이 트리 상자 안으로 들어가도 되는 폭 — 그 높이에서 트리는 아직 좁다
/** 화면의 트리 그림(160×178)에서 떠 올 범위 — 꼭대기 별과 그 빛무리가 잘리지 않게 위로 8 을 더 잡는다 */
const TREE_VIEW = [0, -8, 160, 186] as const
const TREE = { x: 516, y: 95, width: 504, height: 586 }  // 160:186
const HERO = { labelY: 447, baseline: 727, size: 288, maxWidth: TREE.x - PAD - 16 }
const STRIP_TOP = 786
const STRIP_H = 160
const STRIP_GUTTER = 42    // 칸 사이 — 왼쪽 끝에 가는 세로선이 선다
const PERSONAL_LINES_TOP = 950
const PERSONAL_LINE_H = 80

export interface ImageCell { label: string; value: string; unit: string; x: number; y: number; width: number; height: number }
/** labelY 는 작은 제목의 가운데 높이, baseline 은 큰 숫자의 밑선. 숫자와 단위가 maxWidth 를 넘으면 숫자를 줄인다 */
export interface ImageHero { label: string; value: string; unit: string; x: number; labelY: number; baseline: number; size: number; maxWidth: number }
export interface ImageBox { x: number; y: number; width: number; height: number }
export interface ImageLine { label: string; value: string; y: number }
export interface ImageScore { y: number; left: { label: string; value: string }; right: { label: string; value: string } }
export interface ImageBarSegment { label: string; weight: number; tone: SquadTone | 'draw' }
export interface ImageBar { y: number; height: number; segments: ImageBarSegment[] }
export interface ImageSquadRow { y: number; name: string; points: string; wins: string; tone: SquadTone }
export interface ImageFlake { x: number; y: number; r: number; opacity: number; soft: boolean }

export interface RecapImageLayout {
  kind: 'personal' | 'team'
  width: number
  height: number
  frameInset: number
  ornament: { x: number; top: number; width: number }
  wordmark: { brand: string; year: string }
  title: string
  subtitle: string
  /** 머리의 이름과 작은 글자 — inline: 한 줄에 나란히(팀 카드), stacked: 두 줄로(내 카드. 오른쪽에 트리가 선다) */
  header: 'inline' | 'stacked'
  /** 내 카드: 참석 — 왼쪽의 큰 숫자 하나 */
  hero: ImageHero | null
  /** 내 카드: 참석 트리가 놓이는 자리. 그림은 화면의 트리를 떠서 얹는다 (renderRecapImage 의 art.tree) */
  tree: ImageBox | null
  /** 내 카드: 출전 · 득점 · 이긴 쿼터 — 한 줄에 세 칸 */
  cells: ImageCell[]
  /** 팀 카드, 두 팀: 큰 점수와 승 · 무 · 승 막대 */
  score: ImageScore | null
  bar: ImageBar | null
  /** 팀 카드, 세 팀: 팀마다 한 줄 */
  squadRows: ImageSquadRow[]
  lines: ImageLine[]
  lineHeight: number
  /** 글자가 놓이는 영역 — 눈은 이 밖(가장자리)에만 둔다 */
  textBox: { x: number; y: number; width: number; height: number }
  groundTop: number
  footer: { left: string; right: string; y: number }
  snow: ImageFlake[]
}

const round = (v: number, digits = 1) => Number(v.toFixed(digits))

/** 멈춘 눈 — 왼쪽 · 오른쪽 · 위쪽 가장자리의 띠 안에만. 순서가 정해진 난수라 그릴 때마다 같은 자리다 */
function stillSnow(seed: number): ImageFlake[] {
  const rnd = seededRandom(seed)
  const sideBottom = GROUND_TOP - 24
  const flakes: ImageFlake[] = []
  for (let i = 0; i < SNOW_COUNT; i++) {
    // 세 겹: 멀리 있는 잔 눈, 가운데 눈, 가까이에서 흐릿하게 보이는 큰 눈
    const depth = rnd()
    const far = depth < 0.5
    const soft = depth >= 0.88
    const r = far ? 1.9 + rnd() * 1.4 : soft ? 8 + rnd() * 4 : 3.3 + rnd() * 1.9
    const opacity = far ? 0.3 + rnd() * 0.2 : soft ? 0.14 + rnd() * 0.1 : 0.5 + rnd() * 0.3
    const where = rnd()
    const along = rnd()
    const across = 10 + rnd() * SNOW_BAND
    const [x, y] = where < 0.38 ? [across, 10 + along * (sideBottom - 10)]
      : where < 0.76 ? [W - across, 10 + along * (sideBottom - 10)]
        : [10 + along * (W - 20), across]
    flakes.push({ x: round(x), y: round(y), r: round(r), opacity: round(opacity, 2), soft })
  }
  return flakes
}

function frame(kind: RecapImageLayout['kind'], year: number, team: RecapTeam): Omit<RecapImageLayout, 'title' | 'subtitle' | 'header' | 'hero' | 'tree' | 'cells' | 'score' | 'bar' | 'squadRows' | 'lines' | 'lineHeight'> {
  return {
    kind,
    width: W,
    height: H,
    frameInset: FRAME_INSET,
    ornament: ORNAMENT,
    wordmark: { brand: t.image.brand, year: String(year) },
    textBox: { x: PAD, y: PAD, width: W - PAD * 2, height: GROUND_TOP - PAD },
    groundTop: GROUND_TOP,
    footer: { left: t.image.footer(team.recorded_days, team.quarters_total), right: t.image.footerBrand, y: FOOTER_Y },
    snow: stillSnow(kind === 'personal' ? 11 : 23),
  }
}

/**
 * 자리에 넘치는 글자의 크기를 자리에 맞게 줄인다 — measured 는 size 로 쟀을 때의 폭.
 * min 아래로는 줄이지 않는다(그래도 넘치면 그리는 쪽이 끝을 "…" 로 줄인다). 숫자와 이름은 잘리기 전에 먼저 작아진다
 */
export function shrinkToFit(size: number, min: number, measured: number, room: number): number {
  if (measured <= room) return size
  return Math.max(min, Math.floor((size * Math.max(room, 0)) / measured))
}

const stack = (rows: [string, string][], top: number, lineHeight: number): ImageLine[] => rows.map(([label, value], i) => ({ label, value, y: top + i * lineHeight }))

/**
 * A. 내 리캡 카드 — 참석이 주인공(왼쪽의 큰 숫자, 오른쪽의 내 트리), 그 아래 세 칸(출전 · 득점 · 이긴 쿼터)과
 * 줄 셋(같이 뛴 사람 · 파트너 · 최고의 쿼터). 없는 기록의 줄은 뺀다
 */
export function layoutPersonalImage({ year, team, me }: { year: number; team: RecapTeam; me: RecapMe }): RecapImageLayout {
  const column = Math.floor((W - PAD * 2 + STRIP_GUTTER) / 3)
  const cells: ImageCell[] = [
    { label: t.image.quarters, value: count(me.quarters), unit: t.image.quartersUnit },
    { label: t.image.points, value: count(me.points_for), unit: t.image.pointsUnit },
    { label: t.image.wins, value: count(me.quarter_wins), unit: t.image.winsUnit },
  ].map((c, i) => ({ ...c, x: PAD + i * column, y: STRIP_TOP, width: column - STRIP_GUTTER, height: STRIP_H }))

  const rows: [string, string][] = []
  if (me.teammates.length > 0) rows.push([t.image.mates, t.image.matesValue(me.teammates.map((m) => m.name))])
  // 파트너는 등급 · 점수가 아니라 같이 뛴 쿼터의 승패로만
  if (me.best_partner) rows.push([t.image.partner, t.image.partnerValue(me.best_partner.name, me.best_partner.together, me.best_partner.wins, me.best_partner.losses)])
  if (me.best_quarter) rows.push([t.image.bestQuarter, t.image.bestQuarterValue(me.best_quarter.date, me.best_quarter.quarter_no, me.best_quarter.our_score, me.best_quarter.their_score)])

  return {
    ...frame('personal', year, team),
    title: me.name,
    subtitle: team.team_name,
    header: 'stacked',
    hero: { label: t.attendance.kicker, value: count(me.attended), unit: t.image.attendedUnit(me.attendance.length), x: PAD, ...HERO },
    tree: TREE,
    cells,
    score: null,
    bar: null,
    squadRows: [],
    lines: stack(rows, PERSONAL_LINES_TOP, PERSONAL_LINE_H),
    lineHeight: PERSONAL_LINE_H,
  }
}

/** B. 팀 리캡 카드 — 두 팀이면 큰 점수와 승 · 무 · 승 막대, 세 팀이면 팀마다 한 줄. 그 아래 모임 수 · 콤비 · 개근 · 최다 출전 */
export function layoutTeamImage({ year, team }: { year: number; team: RecapTeam }): RecapImageLayout {
  const squads = [...team.squads].sort((a, b) => a.squad_no - b.squad_no)
  let score: ImageScore | null = null
  let bar: ImageBar | null = null
  let squadRows: ImageSquadRow[] = []
  let linesTop = BLOCK_TOP
  if (squads.length === 2) {
    const [a, b] = squads
    const side = (s: typeof a) => ({ label: squadName(s.squad_no), value: count(s.points) })
    const wins = (s: typeof a): ImageBarSegment => ({ label: t.team.wins(squadName(s.squad_no), s.quarter_wins), weight: s.quarter_wins, tone: squadTone(s.squad_no) })
    score = { y: SCORE_TOP, left: side(a), right: side(b) }
    const draws: ImageBarSegment[] = team.quarter_draws > 0 ? [{ label: t.team.drawsShort(team.quarter_draws), weight: team.quarter_draws, tone: 'draw' }] : []
    bar = { y: SCORE_TOP + SCORE_H + BLOCK_GAP, height: BAR_H, segments: [wins(a), ...draws, wins(b)] }
    linesTop = bar.y + BAR_H + BLOCK_GAP
  } else if (squads.length > 2) {
    squadRows = squads.slice(0, 3).map((s, i) => ({
      y: SCORE_TOP + i * SQUAD_ROW_H, name: squadName(s.squad_no), points: count(s.points), wins: t.team.winsOnly(s.quarter_wins), tone: squadTone(s.squad_no),
    }))
    linesTop = SCORE_TOP + squadRows.length * SQUAD_ROW_H + BLOCK_GAP + 6
  }

  const rows: [string, string][] = [[t.image.totals, t.image.totalsValue(team.events_total, team.quarters_total, team.players_total)]]
  if (team.best_duo) rows.push([t.image.duo, t.image.duoValue(team.best_duo.names, team.best_duo.together, team.best_duo.wins, team.best_duo.losses)])
  if (team.perfect_attendance.length > 0) rows.push([t.image.perfect, t.image.perfectValue(team.perfect_attendance, team.events_total)])
  if (team.most_quarters.length > 0) rows.push([t.image.most, t.image.mostValue(team.most_quarters)])

  return {
    ...frame('team', year, team),
    title: team.team_name,
    subtitle: t.image.teamSubtitle,
    header: 'inline',
    hero: null,
    tree: null,
    cells: [],
    score,
    bar,
    squadRows,
    lines: stack(rows, linesTop, RECAP_LINE_HEIGHT),
    lineHeight: RECAP_LINE_HEIGHT,
  }
}

// ── 그리기 ──────────────────────────────────────────────────────────────────────────────────────────
// 앱과 같은 글꼴 · 색 (index.css 의 recap-* · team-* 토큰과 같은 값). 숫자는 숫자체로 (docs/11 규칙 2)
const FONT = '"Pretendard Variable", Pretendard, -apple-system, "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif'
const DISPLAY = `"Barlow Condensed", ${FONT}`
const C = {
  nightTop: '#0a1530', night: '#0d1a33', night2: '#14274d',
  ink: '#ffffff', sub: '#c9d3e4', gold: '#ecd08f', gilt: '#f3dfae', snowInk: '#44536e',
  hairline: 'rgba(255,255,255,0.12)',
  black: '#111827', blackLine: '#94a7c5', white: '#fafaf9', red: '#b91c1c', redLine: '#ffe1e1', draw: '#94a7c5', darkInk: '#0f1b2d',
  ball: ['#ffb783', '#ff8340', '#c4521a'], seam: '#8a3510', cap: ['#c9a55a', '#f6e2ad'],
  snowTop: '#f6f9fe', snowBottom: '#d3ddef',
} as const

type Ctx = CanvasRenderingContext2D

/** 모서리마다 반지름을 따로 줄 수 있는 둥근 사각형 (왼쪽 위부터 시계 방향) */
function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number | [number, number, number, number]) {
  const [tl, tr, br, bl] = typeof r === 'number' ? [r, r, r, r] : r
  ctx.beginPath()
  ctx.moveTo(x + tl, y)
  ctx.arcTo(x + w, y, x + w, y + h, tr)
  ctx.arcTo(x + w, y + h, x, y + h, br)
  ctx.arcTo(x, y + h, x, y, bl)
  ctx.arcTo(x, y, x + w, y, tl)
  ctx.closePath()
}

/** 글자가 칸을 넘치면 끝을 … 로 줄인다 */
function ellipsize(ctx: Ctx, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text
  let cut = text
  while (cut.length > 1 && ctx.measureText(cut + '…').width > max) cut = cut.slice(0, -1)
  return cut + '…'
}

/** 큰 숫자의 칠 — 아래쪽에 전구빛이 살짝 비친 것처럼 흰색에서 옅은 금색으로 */
function gilt(ctx: Ctx, baseline: number, size: number): CanvasGradient {
  const g = ctx.createLinearGradient(0, baseline - size * 0.72, 0, baseline)
  g.addColorStop(0, C.ink)
  g.addColorStop(0.38, C.ink)
  g.addColorStop(1, C.gilt)
  return g
}

function drawNight(ctx: Ctx) {
  const sky = ctx.createLinearGradient(0, 0, 0, H)
  sky.addColorStop(0, C.nightTop)
  sky.addColorStop(0.46, C.night)
  sky.addColorStop(1, C.night2)
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, W, H)
  // 위에서 번지는 전구빛 — 가로로 긴 타원이라 원을 늘려서 그린다
  ctx.save()
  ctx.translate(W / 2, -0.06 * H)
  ctx.scale(1.2 * W, 0.46 * H)
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
  glow.addColorStop(0, 'rgba(236,208,143,0.17)')
  glow.addColorStop(0.62, 'rgba(236,208,143,0)')
  ctx.fillStyle = glow
  ctx.fillRect(-1, -1, 2, 2)
  ctx.restore()
}

function drawSnow(ctx: Ctx, flakes: ImageFlake[]) {
  for (const f of flakes) {
    if (f.soft) {
      const blur = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r)
      blur.addColorStop(0, `rgba(255,255,255,${f.opacity})`)
      blur.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = blur
    } else {
      ctx.fillStyle = `rgba(255,255,255,${f.opacity})`
    }
    ctx.beginPath()
    ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2)
    ctx.fill()
  }
}

/** 농구공을 유리 장식처럼 가는 금실에 매단 그림 (components/recap/scene 의 BasketballOrnament 와 같은 모양, 60×98 기준) */
function drawOrnament(ctx: Ctx, o: RecapImageLayout['ornament']) {
  const k = o.width / 60
  ctx.save()
  ctx.translate(o.x, o.top)
  ctx.scale(k, k)
  ctx.strokeStyle = C.gold
  ctx.lineWidth = 1
  ctx.beginPath(); ctx.moveTo(30, 0); ctx.lineTo(30, 24); ctx.stroke()
  ctx.lineWidth = 1.3
  ctx.beginPath(); ctx.arc(30, 27, 3.2, 0, Math.PI * 2); ctx.stroke()
  const cap = ctx.createLinearGradient(24, 0, 36, 0)
  cap.addColorStop(0, C.cap[0]); cap.addColorStop(0.5, C.cap[1]); cap.addColorStop(1, C.cap[0])
  ctx.fillStyle = cap
  roundRect(ctx, 24, 29.5, 12, 7, 1.8); ctx.fill()

  ctx.save()  // 그림자는 변형을 따르지 않으므로 배율을 직접 곱한다
  ctx.shadowColor = 'rgba(255,131,64,0.22)'
  ctx.shadowBlur = 10 * k
  ctx.shadowOffsetY = 5 * k
  const ball = ctx.createRadialGradient(22.4, 53.2, 0, 22.4, 53.2, 43.2)
  ball.addColorStop(0, C.ball[0]); ball.addColorStop(0.45, C.ball[1]); ball.addColorStop(1, C.ball[2])
  ctx.fillStyle = ball
  ctx.beginPath(); ctx.arc(30, 64, 27, 0, Math.PI * 2); ctx.fill()
  ctx.restore()

  ctx.globalAlpha = 0.85
  ctx.strokeStyle = C.seam
  ctx.lineWidth = 1.5
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(30, 37); ctx.lineTo(30, 91)
  ctx.moveTo(3, 64); ctx.lineTo(57, 64)
  ctx.moveTo(11.5, 45); ctx.quadraticCurveTo(29, 64, 11.5, 83)
  ctx.moveTo(48.5, 45); ctx.quadraticCurveTo(31, 64, 48.5, 83)
  ctx.stroke()
  ctx.globalAlpha = 0.34
  ctx.fillStyle = C.ink
  ctx.beginPath(); ctx.ellipse(20, 52, 7, 3.6, (-38 * Math.PI) / 180, 0, Math.PI * 2); ctx.fill()
  ctx.restore()
}

function drawHeader(ctx: Ctx, L: RecapImageLayout) {
  // 워드마크: HOOPLY 는 흰색, 연도는 전구빛 금색
  ctx.textBaseline = 'middle'
  ctx.font = `700 54px ${DISPLAY}`
  ctx.letterSpacing = '4px'
  ctx.fillStyle = C.ink
  ctx.fillText(L.wordmark.brand, PAD, WORDMARK_Y)
  const brandWidth = ctx.measureText(L.wordmark.brand).width
  ctx.fillStyle = C.gold
  ctx.fillText(L.wordmark.year, PAD + brandWidth + 16, WORDMARK_Y)
  ctx.letterSpacing = '0px'

  ctx.textBaseline = 'alphabetic'
  if (L.header === 'stacked') {
    // 내 카드: 이름 아래에 팀 이름. 오른쪽에 트리가 있어 폭이 좁다 — 긴 이름은 글자를 줄이고(64px 까지),
    // 그래도 넘치면 트리의 빈 왼쪽 위(트리는 위가 좁다)까지 쓰고, 그래도 넘칠 때만 끝을 줄인다
    const room = (L.tree ? L.tree.x - 16 : W - PAD) - PAD
    const roomOverTree = (L.tree ? L.tree.x + NAME_OVER_TREE : W - PAD) - PAD
    const fit = (text: string) => ellipsize(ctx, text, ctx.measureText(text).width > room ? roomOverTree : room)
    ctx.font = `800 96px ${FONT}`
    ctx.font = `800 ${shrinkToFit(96, 64, ctx.measureText(L.title).width, room)}px ${FONT}`
    ctx.fillStyle = C.ink
    ctx.fillText(fit(L.title), PAD, NAME_BASE)
    ctx.font = `600 40px ${FONT}`
    ctx.fillStyle = C.sub
    ctx.fillText(fit(L.subtitle), PAD, TEAM_BASE)
    return
  }
  // 팀 카드: 팀 이름과 그 옆의 작은 글자. 길면 큰 글자부터 줄인다
  ctx.font = `600 41px ${FONT}`
  const subtitle = ellipsize(ctx, L.subtitle, (W - PAD * 2) * 0.45)
  const subtitleWidth = ctx.measureText(subtitle).width
  ctx.font = `800 80px ${FONT}`
  const title = ellipsize(ctx, L.title, W - PAD * 2 - subtitleWidth - 20)
  ctx.fillStyle = C.ink
  ctx.fillText(title, PAD, TITLE_BASE)
  const titleWidth = ctx.measureText(title).width
  ctx.font = `600 41px ${FONT}`
  ctx.fillStyle = C.sub
  ctx.fillText(subtitle, PAD + titleWidth + 20, TITLE_BASE)
}

/** 내 카드의 주인공 — 작은 금색 제목 아래 큰 참석 숫자와 "번 / N번". 숫자가 길어 트리 쪽으로 넘치면 숫자를 줄인다 (shrinkToFit) */
function drawHero(ctx: Ctx, h: ImageHero) {
  ctx.textBaseline = 'middle'
  ctx.font = `700 36px ${FONT}`
  ctx.fillStyle = C.gold
  ctx.fillText(ellipsize(ctx, h.label, h.maxWidth), h.x, h.labelY)

  ctx.textBaseline = 'alphabetic'
  const gap = 18
  ctx.font = `600 45px ${FONT}`
  const unitWidth = ctx.measureText(h.unit).width
  ctx.font = `700 ${h.size}px ${DISPLAY}`
  const size = shrinkToFit(h.size, 120, ctx.measureText(h.value).width, h.maxWidth - gap - unitWidth)
  ctx.font = `700 ${size}px ${DISPLAY}`
  ctx.fillStyle = gilt(ctx, h.baseline, size)
  ctx.fillText(h.value, h.x, h.baseline)
  const valueWidth = ctx.measureText(h.value).width
  ctx.font = `600 45px ${FONT}`
  ctx.fillStyle = C.sub
  ctx.fillText(h.unit, h.x + valueWidth + gap, h.baseline)
}

/** 세 칸 한 줄 — 칸(상자) 없이 작은 이름 아래 숫자와 단위, 칸 사이에는 가는 세로선. 주인공 숫자보다 가볍게 읽히게. 긴 숫자는 잘리기 전에 작아진다 */
function drawCells(ctx: Ctx, cells: ImageCell[]) {
  ctx.textBaseline = 'alphabetic'
  cells.forEach((c, i) => {
    if (i > 0) {
      const x = c.x - STRIP_GUTTER + 1.5
      ctx.strokeStyle = 'rgba(255,255,255,0.16)'
      ctx.lineWidth = 3
      ctx.beginPath(); ctx.moveTo(x, c.y); ctx.lineTo(x, c.y + c.height); ctx.stroke()
    }
    ctx.fillStyle = C.sub
    ctx.font = `500 34px ${FONT}`
    ctx.fillText(ellipsize(ctx, c.label, c.width), c.x, c.y + 34)
    const base = c.y + 136
    ctx.font = `600 36px ${FONT}`
    const unitWidth = c.unit ? ctx.measureText(c.unit).width + 10 : 0
    const room = c.width - unitWidth - 14  // 다음 칸의 세로선에 닿지 않게
    ctx.font = `700 96px ${DISPLAY}`
    ctx.font = `700 ${shrinkToFit(96, 56, ctx.measureText(c.value).width, room)}px ${DISPLAY}`
    ctx.fillStyle = C.ink
    const value = ellipsize(ctx, c.value, room)
    ctx.fillText(value, c.x, base)
    const valueWidth = ctx.measureText(value).width
    ctx.font = `600 36px ${FONT}`
    ctx.fillStyle = C.sub
    ctx.fillText(c.unit, c.x + valueWidth + 10, base)
  })
}

/** 큰 점수 "블랙 918 : 화이트 911" — 팀 이름은 숫자 위 가운데. 숫자가 길어 넘치면 통째로 줄인다 */
function drawScore(ctx: Ctx, s: ImageScore) {
  const measure = (size: number) => {
    ctx.font = `700 ${size}px ${DISPLAY}`
    const left = ctx.measureText(s.left.value).width
    const right = ctx.measureText(s.right.value).width
    ctx.font = `700 ${size * 0.9}px ${DISPLAY}`
    return { left, right, colon: ctx.measureText(':').width }
  }
  const gap = 32
  let size = 190
  let m = measure(size)
  const total = m.left + m.right + m.colon + gap * 2
  if (total > W - PAD * 2) {
    size = Math.floor((size * (W - PAD * 2 - gap * 2)) / (total - gap * 2))
    m = measure(size)
  }
  const base = s.y + 52 + size * 0.8
  const side = (v: { label: string; value: string }, x: number, width: number) => {
    ctx.textBaseline = 'middle'
    ctx.font = `700 35px ${FONT}`
    ctx.fillStyle = C.sub
    ctx.fillText(v.label, x + (width - ctx.measureText(v.label).width) / 2, s.y + 26)
    ctx.textBaseline = 'alphabetic'
    ctx.font = `700 ${size}px ${DISPLAY}`
    ctx.fillStyle = gilt(ctx, base, size)
    ctx.fillText(v.value, x, base)
  }
  side(s.left, PAD, m.left)
  ctx.textBaseline = 'alphabetic'
  ctx.font = `700 ${size * 0.9}px ${DISPLAY}`
  ctx.fillStyle = C.sub
  ctx.fillText(':', PAD + m.left + gap, base - size * 0.04)
  side(s.right, PAD + m.left + gap + m.colon + gap, m.right)
}

/** 칸의 바탕 · 글자 · 테두리. 블랙(1.2:1) · 레드(2.3:1)는 밤 바탕과 잘 갈리지 않아 밝은 테두리(5:1 이상)로 칸의 끝을 보인다 */
const BAR_INK: Record<ImageBarSegment['tone'], { face: string; ink: string; line?: string }> = {
  black: { face: C.black, ink: C.ink, line: C.blackLine },
  white: { face: C.white, ink: C.darkInk },
  red: { face: C.red, ink: C.ink, line: C.redLine },
  draw: { face: C.draw, ink: C.darkInk },
}

/**
 * 승 · 무 · 승 막대의 칸 폭 — 값(weights)에 비례해 나눈다. 글자가 안 들어갈 만큼 좁아지는 칸만 글자 폭(mins)까지 넓히고
 * 남은 폭을 나머지 칸이 다시 값대로 나눈다 (화면의 막대가 flex 로 하는 것과 같은 셈).
 * 글자 폭을 먼저 주고 남는 폭만 나누면 안 된다 — 이름이 긴 팀이 덜 이기고도 더 길게 그려진다.
 */
export function barWidths(weights: readonly number[], mins: readonly number[], room: number): number[] {
  const n = weights.length
  const minTotal = mins.reduce((a, b) => a + b, 0)
  if (minTotal >= room) return mins.map((min) => (minTotal > 0 ? (min * room) / minTotal : 0))  // 글자만으로도 넘친다 — 막대 안에 들어오게 줄인다
  const widths = mins.map(() => 0)
  const floored = mins.map(() => false)
  for (;;) {
    let free = room
    let weight = 0
    let open = 0
    for (let i = 0; i < n; i++) {
      if (floored[i]) free -= mins[i]
      else { weight += weights[i]; open++ }
    }
    let changed = false
    for (let i = 0; i < n; i++) {
      if (floored[i]) continue
      const share = weight > 0 ? (free * weights[i]) / weight : free / open
      if (share < mins[i]) { floored[i] = true; widths[i] = mins[i]; changed = true }
      else widths[i] = share
    }
    if (!changed) return widths
  }
}

/** 승 · 무 · 승 막대. 칸마다 값을 글자로 적고, 칸 사이를 띄워서 무승부 칸과 화이트 칸의 경계가 색 차이에만 기대지 않게 한다 */
function drawBar(ctx: Ctx, bar: ImageBar) {
  const gap = 6
  const radius = 22
  const n = bar.segments.length
  ctx.font = `700 38px ${FONT}`
  ctx.textBaseline = 'middle'
  const mins = bar.segments.map((s) => ctx.measureText(s.label).width + 52)
  const widths = barWidths(bar.segments.map((s) => s.weight), mins, W - PAD * 2 - gap * (n - 1))
  let x = PAD
  bar.segments.forEach((s, i) => {
    const w = widths[i]
    const { face, ink, line } = BAR_INK[s.tone]
    roundRect(ctx, x, bar.y, w, bar.height, [i === 0 ? radius : 0, i === n - 1 ? radius : 0, i === n - 1 ? radius : 0, i === 0 ? radius : 0])
    ctx.fillStyle = face
    ctx.fill()
    if (line) {  // 선의 안쪽 절반만 남는다 (3px)
      ctx.save()
      ctx.clip()
      ctx.strokeStyle = line
      ctx.lineWidth = 6
      ctx.stroke()
      ctx.restore()
    }
    ctx.fillStyle = ink
    const label = ellipsize(ctx, s.label, w - 12)
    ctx.fillText(label, x + (w - ctx.measureText(label).width) / 2, bar.y + bar.height / 2 + 2)
    x += w + gap
  })
}

/** 세 팀일 때: 팀 색 점 · 이름 · 점수 · 이긴 쿼터 */
function drawSquadRows(ctx: Ctx, rows: ImageSquadRow[]) {
  for (const r of rows) {
    const mid = r.y + SQUAD_ROW_H / 2
    ctx.strokeStyle = C.hairline
    ctx.lineWidth = 3
    ctx.beginPath(); ctx.moveTo(PAD, r.y + 1.5); ctx.lineTo(W - PAD, r.y + 1.5); ctx.stroke()

    ctx.fillStyle = BAR_INK[r.tone].face
    ctx.beginPath(); ctx.arc(PAD + 16, mid, 14, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,0.45)'
    ctx.lineWidth = 2
    ctx.stroke()

    ctx.textBaseline = 'middle'
    ctx.font = `800 46px ${FONT}`
    ctx.fillStyle = C.ink
    ctx.fillText(r.name, PAD + 50, mid)
    ctx.font = `600 38px ${FONT}`
    ctx.fillStyle = C.sub
    ctx.fillText(r.wins, W - PAD - ctx.measureText(r.wins).width, mid)
    ctx.textBaseline = 'alphabetic'
    ctx.font = `700 100px ${DISPLAY}`
    const base = mid + 35
    ctx.fillStyle = gilt(ctx, base, 100)
    ctx.fillText(r.points, W - PAD - 200 - ctx.measureText(r.points).width, base)
  }
}

function drawLines(ctx: Ctx, lines: ImageLine[], lineHeight: number) {
  ctx.textBaseline = 'middle'
  for (const line of lines) {
    ctx.strokeStyle = C.hairline
    ctx.lineWidth = 3
    ctx.beginPath(); ctx.moveTo(PAD, line.y + 1.5); ctx.lineTo(W - PAD, line.y + 1.5); ctx.stroke()
    const mid = line.y + lineHeight / 2 + 2
    ctx.font = `500 40px ${FONT}`
    ctx.fillStyle = C.sub
    ctx.fillText(line.label, PAD, mid)
    const labelWidth = ctx.measureText(line.label).width
    ctx.font = `700 40px ${FONT}`
    ctx.fillStyle = C.ink
    const value = ellipsize(ctx, line.value, W - PAD * 2 - labelWidth - 32)
    ctx.fillText(value, W - PAD - ctx.measureText(value).width, mid)
  }
}

/** 아래 눈밭 — 뒤쪽 언덕은 옅게, 앞쪽 언덕은 밝게. 금색 테의 아래쪽이 여기에 묻힌다 (268×46 그림을 폭에 맞춰 늘린다) */
function drawGround(ctx: Ctx, L: RecapImageLayout) {
  ctx.save()
  ctx.translate(0, L.groundTop)
  ctx.scale(L.width / 268, (L.height - L.groundTop) / 46)
  ctx.fillStyle = 'rgba(255,255,255,0.1)'
  ctx.beginPath()
  ctx.moveTo(0, 15); ctx.bezierCurveTo(60, 2, 112, 4, 162, 11); ctx.bezierCurveTo(212, 18, 242, 19, 268, 7)
  ctx.lineTo(268, 46); ctx.lineTo(0, 46); ctx.closePath()
  ctx.fill()
  const snow = ctx.createLinearGradient(0, 0, 0, 46)
  snow.addColorStop(0, C.snowTop)
  snow.addColorStop(1, C.snowBottom)
  ctx.fillStyle = snow
  ctx.beginPath()
  ctx.moveTo(0, 23); ctx.bezierCurveTo(52, 10, 122, 12, 172, 19); ctx.bezierCurveTo(222, 26, 246, 25, 268, 17)
  ctx.lineTo(268, 46); ctx.lineTo(0, 46); ctx.closePath()
  ctx.fill()
  ctx.restore()

  ctx.textBaseline = 'middle'
  ctx.font = `600 35px ${FONT}`
  ctx.fillStyle = C.snowInk
  ctx.fillText(L.footer.left, PAD, L.footer.y)
  ctx.fillText(L.footer.right, L.width - PAD - ctx.measureText(L.footer.right).width, L.footer.y)
}

/** 트리 그림이 있으면 제자리에 얹고, 없으면(팀 카드 · 그림을 못 읽은 기기) 오른쪽 위에 농구공 장식을 건다 */
export function drawRecapImage(ctx: Ctx, L: RecapImageLayout, art: { tree?: CanvasImageSource | null } = {}) {
  drawNight(ctx)
  drawSnow(ctx, L.snow)
  ctx.strokeStyle = 'rgba(236,208,143,0.32)'
  ctx.lineWidth = 3
  ctx.strokeRect(L.frameInset + 1.5, L.frameInset + 1.5, L.width - L.frameInset * 2 - 3, L.height - L.frameInset * 2 - 3)
  if (L.tree && art.tree) ctx.drawImage(art.tree, L.tree.x, L.tree.y, L.tree.width, L.tree.height)
  else drawOrnament(ctx, L.ornament)
  drawHeader(ctx, L)
  if (L.hero) drawHero(ctx, L.hero)
  drawCells(ctx, L.cells)
  if (L.score) drawScore(ctx, L.score)
  if (L.bar) drawBar(ctx, L.bar)
  drawSquadRows(ctx, L.squadRows)
  drawLines(ctx, L.lines, L.lineHeight)
  drawGround(ctx, L)
}

/**
 * 화면의 SVG 그림(참석 트리)을 혼자서도 그려지는 SVG 글자로 뜬다 — view 만큼만 보이게, 가로 width 픽셀로.
 * 화면에서만 뜻이 있는 class · style(움직임)은 뗀다. 색 · 그라데이션은 모두 속성에 적혀 있어 그대로 따라온다. 화면의 그림은 건드리지 않는다
 */
export function svgForImage(svg: SVGSVGElement, view: readonly [number, number, number, number], width: number): string {
  const copy = svg.cloneNode(true) as SVGSVGElement
  for (const el of [copy, ...Array.from(copy.querySelectorAll('*'))]) {
    el.removeAttribute('class')
    el.removeAttribute('style')
  }
  copy.setAttribute('viewBox', view.join(' '))
  copy.setAttribute('width', String(width))
  copy.setAttribute('height', String(Math.round((width * view[3]) / view[2])))
  return new XMLSerializer().serializeToString(copy)
}

/** SVG 글자를 캔버스에 그릴 수 있는 이미지로 읽는다. 못 읽거나 3초가 지나면 null — 카드를 붙잡아 두지 않는다 */
function loadSvgImage(markup: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    const timer = setTimeout(() => resolve(null), 3000)
    img.onload = () => { clearTimeout(timer); resolve(img) }
    img.onerror = () => { clearTimeout(timer); resolve(null) }
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`
  })
}

/** 이미지에 들어가는 글자 전부 — 본문 글꼴은 글자 범위별 조각이라, 쓰는 글자를 알려 줘야 그 조각을 미리 받는다 */
function imageText(L: RecapImageLayout): string {
  return [
    L.wordmark.brand, L.wordmark.year, L.title, L.subtitle, L.footer.left, L.footer.right,
    ...(L.hero ? [L.hero.label, L.hero.value, L.hero.unit] : []),
    ...L.cells.flatMap((c) => [c.label, c.value, c.unit]),
    ...(L.score ? [L.score.left.label, L.score.left.value, L.score.right.label, L.score.right.value] : []),
    ...(L.bar?.segments.map((s) => s.label) ?? []),
    ...L.squadRows.flatMap((r) => [r.name, r.points, r.wins]),
    ...L.lines.flatMap((l) => [l.label, l.value]),
  ].join('')
}

export interface RenderedImage { file: File; width: number; height: number }
/** 이미지에 얹을 그림 — tree: 화면에 그려 둔 참석 트리의 SVG (내 카드) */
export interface RecapImageArt { tree?: SVGSVGElement | null }

/** 새 캔버스에 그려 PNG 로 꺼낸다. 못 꺼내면 null */
async function paint(L: RecapImageLayout, tree: HTMLImageElement | null): Promise<Blob | null> {
  const canvas = document.createElement('canvas')
  canvas.width = L.width
  canvas.height = L.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  drawRecapImage(ctx, L, { tree })
  try {
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  } catch {
    return null  // 얹은 그림 때문에 캔버스를 파일로 못 꺼내게 막는 브라우저
  }
}

/** 레이아웃대로 캔버스에 그려 PNG 파일로 만든다. 브라우저 전용 */
export async function renderRecapImage(L: RecapImageLayout, fileName = 'recap.png', art: RecapImageArt = {}): Promise<RenderedImage> {
  // 캔버스는 아직 안 받은 웹 글꼴을 기다리지 않고 기기 글꼴로 그린다 — 쓸 글꼴을 먼저 받아 둔다 (못 받으면 기기 글꼴로)
  try {
    const text = imageText(L)
    await Promise.all([document.fonts?.load(`700 54px "Barlow Condensed"`, text), document.fonts?.load(`700 40px "Pretendard Variable"`, text)])
  } catch { /* 기기 글꼴로 그린다 */ }
  let tree: HTMLImageElement | null = null
  try {
    if (L.tree && art.tree) tree = await loadSvgImage(svgForImage(art.tree, TREE_VIEW, L.tree.width))
  } catch { /* 트리 없이 그린다 */ }
  // 트리를 얹은 판을 못 꺼내면 트리 없는 판(농구공 장식)으로 한 번 더
  const blob = (await paint(L, tree)) ?? (tree ? await paint(L, null) : null)
  if (!blob) throw new Error(t.share.makeFailed)
  return { file: new File([blob], fileName, { type: 'image/png' }), width: L.width, height: L.height }
}

/** 이미지를 기기에 내려받는다. 막힌 환경(일부 인앱 브라우저)이면 false — 화면의 미리보기를 길게 눌러 저장하도록 안내한다 */
export function saveImageFile(file: File): boolean {
  try {
    const url = URL.createObjectURL(file)
    const a = document.createElement('a')
    a.href = url
    a.download = file.name
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
    return true
  } catch {
    return false
  }
}
