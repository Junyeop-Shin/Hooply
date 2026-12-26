import { describe, expect, it } from 'vitest'
import type { RecapMe, RecapTeam } from '../api/types'
import { RECAP_IMAGE_HEIGHT, RECAP_IMAGE_WIDTH, RECAP_LINE_HEIGHT, barWidths, layoutPersonalImage, layoutTeamImage, shrinkToFit, svgForImage, type RecapImageLayout } from './recap-image'

const team: RecapTeam = {
  team_name: '한강 농구회', first_date: '2026-03-07', last_date: '2026-12-19', events_total: 12, recorded_days: 9, quarters_total: 78,
  squads: [{ squad_no: 2, points: 911, quarter_wins: 32 }, { squad_no: 1, points: 918, quarter_wins: 38 }], quarter_draws: 8,
  players_total: 51, guests_total: 24,
  most_quarters: [{ name: '김하늘', quarters: 55 }, { name: '박도윤', quarters: 48 }, { name: '이서준', quarters: 47 }, { name: '최민재', quarters: 40 }],
  best_duos: [
    { rank: 1, names: ['박도윤', '이서준'], together: 14, wins: 10, losses: 4 },
    { rank: 2, names: ['김하늘', '최민재'], together: 12, wins: 8, losses: 4 },
    { rank: 3, names: ['강태오', '정우진'], together: 20, wins: 12, losses: 8 },
  ],
}
const me: RecapMe = {
  name: '김하늘', attended: 12, attendance: Array.from({ length: 12 }, () => true), quarters: 55, minutes: 464, points_for: 1605,
  quarter_wins: 20, quarter_draws: 5, quarter_losses: 30,
  teammates: [{ name: '박도윤', quarters: 20 }, { name: '이서준', quarters: 15 }, { name: '최민재', quarters: 14 }, { name: '정우진', quarters: 9 }],
  best_partner: { name: '정우진', together: 11, wins: 6, losses: 5 }, most_faced: { name: '강태오', quarters: 29 },
  best_quarter: { date: '2026-11-15', quarter_no: 4, our_score: 20, their_score: 6, our_names: ['김하늘', '박도윤', '이서준', '정우진', '최민재'], their_names: ['강태오', '오세훈', '윤서진', '임도현', '한지호'] }, best_day: { date: '2026-11-08', quarters: 7, wins: 5 },
}

/** 눈이 글자 영역 밖(가장자리)에만, 눈밭 위에만 있는지 */
function snowKeepsToEdges(L: RecapImageLayout) {
  const box = L.textBox
  return L.snow.every((f) => (f.x + f.r <= box.x || f.x - f.r >= box.x + box.width || f.y + f.r <= box.y) && f.y + f.r <= L.groundTop)
}

describe('layoutPersonalImage — 내 리캡 카드', () => {
  const L = layoutPersonalImage({ year: 2026, team, me })

  it('세로 4:5 한 장(1080×1350)이고, 머리에 워드마크 · 이름 · 팀 이름을 둔다', () => {
    expect([L.width, L.height]).toEqual([RECAP_IMAGE_WIDTH, RECAP_IMAGE_HEIGHT])
    expect([L.width, L.height]).toEqual([1080, 1350])
    expect(L.kind).toBe('personal')
    expect(L.wordmark).toEqual({ brand: 'HOOPLY', year: '2026' })
    expect(L.title).toBe('김하늘')
    expect(L.subtitle).toBe('한강 농구회')
  })

  it('참석이 주인공이다 — 왼쪽에 큰 숫자 하나와 "번 / 12번"', () => {
    expect(L.hero).toMatchObject({ label: '올해 나온 날', value: '12', unit: '번 / 12번' })
    expect(L.hero!.x).toBe(L.textBox.x)
    expect(L.hero!.maxWidth).toBeGreaterThan(300)
  })

  it('오른쪽에 내 트리를 둔다 — 주인공 숫자와 겹치지 않고, 금색 테 안에서 세 칸 위에 끝난다', () => {
    const tree = L.tree!
    expect(tree.x).toBeGreaterThanOrEqual(L.hero!.x + L.hero!.maxWidth)
    expect(tree.x + tree.width).toBeLessThanOrEqual(L.width - L.frameInset)
    expect(tree.y).toBeGreaterThan(L.frameInset)
    expect(tree.y + tree.height).toBeLessThanOrEqual(L.cells[0].y)
    expect(tree.width / tree.height).toBeCloseTo(160 / 186, 2)  // 그림 비율 — 꼭대기 별이 잘리지 않게 위로 8 을 더 잡는다
  })

  it('그 아래 한 줄에 출전 · 득점 · 이긴 쿼터 세 칸을 둔다', () => {
    expect(L.cells.map((c) => [c.label, c.value, c.unit])).toEqual([['출전', '55', '쿼터'], ['같이 만든 득점', '1,605', '점'], ['이긴 쿼터', '20', '번']])
    const [a, b, c] = L.cells
    expect(new Set(L.cells.map((cell) => cell.y)).size).toBe(1)  // 한 줄
    expect(b.x).toBeGreaterThan(a.x + a.width)
    expect(c.x).toBeGreaterThan(b.x + b.width)
    expect(a.y).toBeGreaterThanOrEqual(L.hero!.baseline)
    for (const cell of L.cells) expect(cell.x + cell.width).toBeLessThanOrEqual(L.textBox.x + L.textBox.width)
  })

  it('같이 뛴 사람(세 명까지) · 파트너의 승패 · 최고의 쿼터를 줄로 적는다', () => {
    expect(L.lines.map((l) => [l.label, l.value])).toEqual([
      ['같이 뛴 사람', '박도윤 · 이서준 · 최민재'],
      ['잘 맞았던 파트너', '정우진 · 11쿼터 6승 5패'],
      ['최고의 쿼터', '11월 15일 4쿼터 20 : 6'],
    ])
    expect(L.lines[0].y).toBeGreaterThanOrEqual(L.cells[0].y + L.cells[0].height)
    expect(L.lines[2].y + L.lineHeight).toBeLessThanOrEqual(L.groundTop)  // 눈밭에 묻히지 않는다
  })

  it('없는 기록의 줄은 뺀다 — 파트너가 없으면 파트너 줄이 없다', () => {
    const bare = layoutPersonalImage({ year: 2026, team, me: { ...me, teammates: [], best_partner: null, best_quarter: null } })
    expect(bare.lines).toEqual([])
    const noPartner = layoutPersonalImage({ year: 2026, team, me: { ...me, best_partner: null } })
    expect(noPartner.lines.map((l) => l.label)).toEqual(['같이 뛴 사람', '최고의 쿼터'])
  })

  it('눈밭에 기록 기준과 hooply 를 적는다', () => {
    expect(L.footer.left).toBe('기록된 9일 · 78쿼터 기준')
    expect(L.footer.right).toBe('hooply')
    expect(L.footer.y).toBeGreaterThan(L.groundTop)
    expect(L.footer.y).toBeLessThan(L.height)
  })

  it('눈은 멈춰 있고 가장자리에만 있어 글자를 가리지 않는다', () => {
    expect(L.snow.length).toBeGreaterThan(20)
    expect(snowKeepsToEdges(L)).toBe(true)
    expect(layoutPersonalImage({ year: 2026, team, me }).snow).toEqual(L.snow)  // 그릴 때마다 같은 자리
  })

  it('금색 테는 가장자리 안쪽에 두고, 트리를 못 그리는 기기에서는 그 자리(오른쪽 위)에 농구공 장식을 건다', () => {
    expect(L.frameInset).toBeGreaterThan(0)
    expect(L.frameInset).toBeLessThan(L.textBox.x)
    expect(L.ornament.x).toBeGreaterThan(L.width / 2)
    expect(L.ornament.x + L.ornament.width).toBeLessThanOrEqual(L.textBox.x + L.textBox.width)
  })
})

describe('layoutTeamImage — 팀 리캡 카드', () => {
  it('두 팀이면 큰 점수와 승 · 무 · 승 막대를 둔다 (팀 번호 순)', () => {
    const L = layoutTeamImage({ year: 2026, team })
    expect(L.kind).toBe('team')
    expect(L.title).toBe('한강 농구회')
    expect(L.subtitle).toBe('올해의 기록')
    expect(L.score).toMatchObject({ left: { label: '블랙', value: '918' }, right: { label: '화이트', value: '911' } })
    expect(L.bar!.segments).toEqual([
      { label: '블랙 38승', weight: 38, tone: 'black' },
      { label: '8무', weight: 8, tone: 'draw' },
      { label: '화이트 32승', weight: 32, tone: 'white' },
    ])
    expect(L.squadRows).toEqual([])
    expect([L.hero, L.tree]).toEqual([null, null])  // 주인공 숫자와 트리는 내 카드에만
    expect(L.lineHeight).toBe(RECAP_LINE_HEIGHT)
    expect(L.bar!.y).toBeGreaterThan(L.score!.y)
    expect(L.lines[0].y).toBeGreaterThanOrEqual(L.bar!.y + L.bar!.height)
  })

  it('무승부가 없으면 가운데 칸을 그리지 않는다', () => {
    const L = layoutTeamImage({ year: 2026, team: { ...team, quarter_draws: 0 } })
    expect(L.bar!.segments.map((s) => s.tone)).toEqual(['black', 'white'])
  })

  it('세 팀이면 큰 점수 대신 팀마다 한 줄씩', () => {
    const three = { ...team, squads: [...team.squads, { squad_no: 3, points: 402, quarter_wins: 11 }] }
    const L = layoutTeamImage({ year: 2026, team: three })
    expect(L.score).toBeNull()
    expect(L.bar).toBeNull()
    expect(L.squadRows.map((r) => [r.name, r.points, r.wins, r.tone])).toEqual([
      ['블랙', '918', '38승', 'black'], ['화이트', '911', '32승', 'white'], ['레드', '402', '11승', 'red'],
    ])
    expect(L.lines[0].y).toBeGreaterThan(L.squadRows[2].y)
  })

  it('모임 수 · 1위 콤비 · 최다 출전(세 명)을 줄로 적고 눈밭 위에서 끝난다 (개근 줄은 없다)', () => {
    const L = layoutTeamImage({ year: 2026, team })
    expect(L.lines.map((l) => [l.label, l.value])).toEqual([
      ['모임 · 쿼터 · 함께 뛴 사람', '12번 · 78쿼터 · 51명'],
      ['올해의 콤비', '박도윤 + 이서준 · 14쿼터 10승 4패'],
      ['최다 출전', '김하늘 55 · 박도윤 48 · 이서준 47'],
    ])
    expect(L.lines[2].y + RECAP_LINE_HEIGHT).toBeLessThanOrEqual(L.groundTop)
    expect(L.footer.left).toBe('기록된 9일 · 78쿼터 기준')
    expect(snowKeepsToEdges(L)).toBe(true)
  })

  it('콤비 · 최다 출전이 없으면 그 줄을 뺀다', () => {
    const L = layoutTeamImage({ year: 2026, team: { ...team, best_duos: [], most_quarters: [] } })
    expect(L.lines.map((l) => l.label)).toEqual(['모임 · 쿼터 · 함께 뛴 사람'])
  })

  it('기록된 쿼터가 없는 팀은 점수 자리를 비우지 않고 줄을 위로 올린다', () => {
    const withScore = layoutTeamImage({ year: 2026, team })
    const empty = layoutTeamImage({ year: 2026, team: { ...team, squads: [], quarter_draws: 0, quarters_total: 0 } })
    expect(empty.score).toBeNull()
    expect(empty.lines[0].y).toBeLessThan(withScore.lines[0].y)
  })
})

describe('shrinkToFit — 자리에 넘치는 글자는 끝을 자르기 전에 먼저 줄인다', () => {
  // 숫자가 "12,4…" 로 잘리면 다른 수로 읽힌다. 이름도 그 사람의 카드에서 잘리면 안 된다
  it('자리에 들어가면 그대로 둔다', () => {
    expect(shrinkToFit(96, 56, 200, 276)).toBe(96)
    expect(shrinkToFit(96, 56, 276, 276)).toBe(96)
  })

  it('넘치면 자리에 꼭 맞는 크기로 줄인다 (소수는 내린다)', () => {
    expect(shrinkToFit(96, 56, 300, 200)).toBe(64)
    expect(shrinkToFit(96, 56, 301, 200)).toBe(63)
  })

  it('가장 작은 크기 아래로는 줄이지 않는다 — 그때는 그리는 쪽이 끝을 줄인다', () => {
    expect(shrinkToFit(96, 56, 600, 200)).toBe(56)
    expect(shrinkToFit(96, 56, 300, 0)).toBe(56)
    expect(shrinkToFit(96, 56, 300, -40)).toBe(56)
  })
})

describe('svgForImage — 화면의 SVG 그림(참석 트리)을 이미지로 읽을 글자로', () => {
  const NS = 'http://www.w3.org/2000/svg'
  const make = () => {
    const svg = document.createElementNS(NS, 'svg') as SVGSVGElement
    svg.setAttribute('viewBox', '0 0 160 178')
    svg.setAttribute('class', 'block h-auto w-full')
    const group = document.createElementNS(NS, 'g')
    group.setAttribute('class', 'recap-bulb-on')
    group.setAttribute('style', 'animation-delay: 0.45s')
    const bulb = document.createElementNS(NS, 'circle')
    bulb.setAttribute('fill', '#fff6dc')
    group.appendChild(bulb)
    svg.appendChild(group)
    return svg
  }

  it('혼자서도 그려지게 이름공간 · 크기 · 보이는 범위를 적는다', () => {
    const out = svgForImage(make(), [0, -8, 160, 186], 504)
    expect(out.startsWith('<svg')).toBe(true)
    expect(out).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(out).toContain('viewBox="0 -8 160 186"')
    expect(out).toContain('width="504"')
    expect(out).toContain('height="586"')
    expect(out).toContain('fill="#fff6dc"')
  })

  it('화면에서만 뜻이 있는 class · style(움직임)은 떼고, 화면의 그림은 건드리지 않는다', () => {
    const svg = make()
    const out = svgForImage(svg, [0, -8, 160, 186], 504)
    expect(out).not.toMatch(/class=|style=/)
    expect(svg.getAttribute('class')).toBe('block h-auto w-full')
    expect(svg.querySelector('g')!.getAttribute('style')).toBe('animation-delay: 0.45s')
  })
})

describe('barWidths — 승 · 무 · 승 막대의 칸 폭', () => {
  const sum = (ws: number[]) => ws.reduce((a, b) => a + b, 0)

  it('글자가 다 들어가면 폭은 값에 그대로 비례한다 (이름이 긴 팀이 더 길어 보이지 않게)', () => {
    const ws = barWidths([38, 8, 32], [150, 60, 190], 780)
    expect(ws[0]).toBeCloseTo(380)
    expect(ws[1]).toBeCloseTo(80)
    expect(ws[2]).toBeCloseTo(320)
  })

  it('글자가 안 들어가는 칸만 글자 폭까지 넓히고, 나머지는 서로의 비율을 지킨다', () => {
    const ws = barWidths([31, 2, 29], [150, 60, 190], 780)
    expect(ws[1]).toBe(60)
    expect(ws[0] / ws[2]).toBeCloseTo(31 / 29)
    expect(sum(ws)).toBeCloseTo(780)
    expect(ws[0]).toBeGreaterThan(ws[2])
  })

  it('한 칸을 넓힌 탓에 다른 칸이 모자라지면 그 칸도 글자 폭을 지킨다', () => {
    const ws = barWidths([60, 5, 3], [150, 60, 190], 780)
    expect(ws).toEqual([530, 60, 190])
  })

  it('값이 모두 0 이면 똑같이 나눈다', () => {
    expect(barWidths([0, 0], [100, 100], 600)).toEqual([300, 300])
  })

  it('글자만으로도 자리가 모자라면 글자 폭의 비율로 줄여 막대 안에 넣는다', () => {
    const ws = barWidths([10, 10], [300, 100], 200)
    expect(ws).toEqual([150, 50])
  })
})
