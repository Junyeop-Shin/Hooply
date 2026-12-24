import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RecapMe, RecapTeam, RecapView } from '../api/types'
import { count, fitScale, lightingPace, RANK_MIN_QUARTERS, rankNumbers, recapCardKinds, recapText as t, seededRandom, splitMinutes, spreadOverStrings } from './recap-text'

const team: RecapTeam = {
  team_name: '한강 농구회', first_date: '2026-03-07', last_date: '2026-12-19', events_total: 10, recorded_days: 8, quarters_total: 60,
  squads: [{ squad_no: 1, points: 700, quarter_wins: 28 }, { squad_no: 2, points: 690, quarter_wins: 26 }], quarter_draws: 6,
  players_total: 30, guests_total: 9, perfect_attendance: ['김하늘'], most_quarters: [{ name: '김하늘', quarters: 40 }], best_duo: null,
}
const me: RecapMe = {
  name: '김하늘', attended: 9, attendance: [true, true, false, true, true, true, true, true, true, true], quarters: 40, minutes: 330, points_for: 410,
  quarter_wins: 18, quarter_draws: 4, quarter_losses: 18,
  teammates: [{ name: '박도윤', quarters: 22 }], best_partner: null, most_faced: null,
  best_quarter: { date: '2026-11-14', quarter_no: 3, our_score: 18, their_score: 7 }, best_day: null, colors: [],
}
const view = (over: Partial<RecapView> = {}): RecapView => ({ year: 2026, opens_at: '2026-12-27T19:00:00', is_open: true, show_banner: true, team, me, ...over })

describe('recapCardKinds — 기록에 따라 보여 줄 장을 고른다', () => {
  it('기록이 다 있으면 표지 · 팀 · 올해의 주인공 · 참석 · 출전 · 같이 뛴 사람 · 최고의 쿼터 · 공유 순서다', () => {
    expect(recapCardKinds(view())).toEqual(['cover', 'team', 'honors', 'attendance', 'court', 'mates', 'best', 'share'])
  })

  it('같이 뛴 사람이 없으면 그 장을, 최고의 쿼터가 없으면 그 장을 뺀다', () => {
    expect(recapCardKinds(view({ me: { ...me, teammates: [] } }))).toEqual(['cover', 'team', 'honors', 'attendance', 'court', 'best', 'share'])
    expect(recapCardKinds(view({ me: { ...me, best_quarter: null } }))).toEqual(['cover', 'team', 'honors', 'attendance', 'court', 'mates', 'share'])
  })

  it('뛴 쿼터가 없는 팀원에게는 내 장을 하나만 보여 준다', () => {
    expect(recapCardKinds(view({ me: { ...me, quarters: 0 } }))).toEqual(['cover', 'team', 'honors', 'quiet', 'share'])
  })

  it('팀에 속하지 않은 관리자(me 없음)에게는 표지 · 팀의 두 장 · 공유 장만', () => {
    expect(recapCardKinds(view({ me: null }))).toEqual(['cover', 'team', 'honors', 'share'])
  })

  it('콤비 · 개근 · 최다 출전 가운데 하나라도 있으면 올해의 주인공 장을 넣고, 하나도 없으면 뺀다', () => {
    const bare = { ...team, perfect_attendance: [], most_quarters: [], best_duo: null }
    expect(recapCardKinds(view({ team: bare }))).toEqual(['cover', 'team', 'attendance', 'court', 'mates', 'best', 'share'])
    expect(recapCardKinds(view({ team: { ...bare, best_duo: { names: ['박도윤', '이서준'], together: 14, wins: 10, losses: 4 } } }))).toContain('honors')
    expect(recapCardKinds(view({ team: { ...bare, perfect_attendance: ['김하늘'] } }))).toContain('honors')
    expect(recapCardKinds(view({ team: { ...bare, most_quarters: [{ name: '김하늘', quarters: 40 }] } }))).toContain('honors')
  })

  it('아직 열리지 않아 내용이 없으면 장이 없다', () => {
    expect(recapCardKinds(view({ is_open: false, team: null, me: null }))).toEqual([])
  })
})

describe('rankNumbers — 순위 숫자', () => {
  it('값이 같으면 같은 순위를 준다 (1 · 1 · 3)', () => {
    expect(rankNumbers([20, 15, 14])).toEqual([1, 2, 3])
    expect(rankNumbers([15, 15, 14])).toEqual([1, 1, 3])
    expect(rankNumbers([20, 14, 14])).toEqual([1, 2, 2])
    expect(rankNumbers([2, 2, 2])).toEqual([1, 1, 1])
    expect(rankNumbers([])).toEqual([])
  })

  it('같이 뛴 사람에 순위를 붙이는 기준은 8쿼터다', () => {
    expect(RANK_MIN_QUARTERS).toBe(8)
  })
})

describe('표지 장의 문구', () => {
  it('누구의 한 해인지와 기록의 크기를 적는다', () => {
    expect(t.cover.sayMine('김하늘')).toBe('김하늘의 한 해')
    expect(t.cover.sayTeam).toBe('우리 팀의 한 해')
    expect(t.cover.detail(12, 1078)).toBe('모임 12번, 1,078쿼터의 기록이에요')
    expect(t.cover.hint).toBe('화면을 누르면 시작해요')
  })
})

describe('fitScale — 낮은 화면에서 장을 줄이는 배율', () => {
  // heightAt(k): 폭을 1/k 배로 넓혔을 때의 장 높이
  it('들어가면 그대로(1), 넘치면 들어갈 만큼만 줄인다', () => {
    expect(fitScale(500, () => 400)).toBe(1)
    expect(fitScale(500, () => 500)).toBe(1)
    expect(fitScale(400, () => 500)).toBe(0.8)
    expect(fitScale(381, () => 465)).toBeLessThan(381 / 465 + 0.0001)  // 올림으로 넘치지 않게
    expect(fitScale(381, () => 465)).toBeGreaterThan(0.81)
  })

  it('폭이 넓어져 줄바꿈이 줄면 그만큼 덜 줄인다 — 줄인 뒤의 높이가 딱 들어가는 가장 큰 배율', () => {
    const heightAt = (k: number) => 300 + 200 * k   // k=1 → 500, 넓어질수록(k 가 작을수록) 낮아진다
    const k = fitScale(400, heightAt)
    expect(k).toBeGreaterThan(0.84)                 // 높이가 그대로라고 보면 0.8 — 그보다 덜 줄인다
    expect(heightAt(k) * k).toBeLessThanOrEqual(400)
  })

  it('글자를 못 읽을 만큼은 줄이지 않는다 (0.7 까지)', () => {
    expect(fitScale(200, () => 500)).toBe(0.7)
  })

  it('높이를 알 수 없으면(0) 줄이지 않는다', () => {
    expect(fitScale(0, () => 500)).toBe(1)
    expect(fitScale(500, () => 0)).toBe(1)
  })
})

describe('lightingPace — 참석 장에서 전구가 하나씩 켜지는 박자', () => {
  it('전구가 적으면 하나에 0.11초씩, 많으면 다 켜지는 데 1.5초를 넘지 않게 촘촘히', () => {
    expect(lightingPace(5)).toEqual({ delay: 0.45, step: 0.11, total: 1 })
    const many = lightingPace(60)
    expect(many.step).toBeCloseTo(0.025, 5)
    expect(many.total).toBeCloseTo(1.95, 5)
  })

  it('켜진 전구가 없으면 기다릴 것도 없다', () => {
    expect(lightingPace(0)).toEqual({ delay: 0.45, step: 0, total: 0.45 })
  })
})

describe('spreadOverStrings — 트리의 전구 줄 세 가닥에 모임 수를 나눈다', () => {
  const lengths = [33.5, 63.6, 91.4]

  it('줄 길이에 비례해 나누고, 남는 것은 몫이 많이 남은 줄부터 준다', () => {
    expect(spreadOverStrings(12, lengths)).toEqual([2, 4, 6])
    expect(spreadOverStrings(1, lengths)).toEqual([0, 0, 1])
    expect(spreadOverStrings(0, lengths)).toEqual([0, 0, 0])
  })

  it('몇 번이든 합이 모임 수와 같다 — 전구 하나가 모임 한 번', () => {
    for (let n = 0; n <= 60; n++) expect(spreadOverStrings(n, lengths).reduce((a, b) => a + b, 0)).toBe(n)
  })
})

describe('seededRandom — 그릴 때마다 같은 눈 · 같은 반짝임', () => {
  it('같은 씨앗이면 같은 순서의 값을 내고, 값은 0 과 1 사이다', () => {
    const a = seededRandom(11), b = seededRandom(11)
    const first = [a(), a(), a()]
    expect([b(), b(), b()]).toEqual(first)
    for (const v of first) { expect(v).toBeGreaterThan(0); expect(v).toBeLessThan(1) }
  })
})

describe('숫자 · 시간 표기', () => {
  it('천 단위에 쉼표를 넣는다', () => {
    expect(count(918)).toBe('918')
    expect(count(1024)).toBe('1,024')
  })

  it('분을 시간과 분으로 나눈다', () => {
    expect(splitMinutes(464)).toEqual({ hours: 7, minutes: 44 })
    expect(splitMinutes(44)).toEqual({ hours: 0, minutes: 44 })
    expect(splitMinutes(120)).toEqual({ hours: 2, minutes: 0 })
  })

  // 시간대 표기가 없는 시각은 기기 시각으로 읽힌다 — 어느 시간대에서 돌려도 같은 결과
  it('여는 시각을 "12월 27일 저녁 7시"처럼 읽는다', () => {
    expect(t.when('2026-12-27T19:00:00')).toBe('12월 27일 저녁 7시')
    expect(t.when('2026-12-27T19:30:00')).toBe('12월 27일 저녁 7시 30분')
    expect(t.when('2026-12-25T09:00:00')).toBe('12월 25일 오전 9시')
    expect(t.when('2026-12-25T12:00:00')).toBe('12월 25일 낮 12시')
    expect(t.when('2026-12-25T15:00:00')).toBe('12월 25일 오후 3시')
    expect(t.when('2026-12-25T23:00:00')).toBe('12월 25일 밤 11시')
    expect(t.when('2026-12-25T00:00:00')).toBe('12월 25일 밤 12시')
    expect(t.when('2026-12-25T05:00:00')).toBe('12월 25일 새벽 5시')
  })

  it('날짜는 "11월 15일"로', () => {
    expect(t.day('2026-11-15')).toBe('11월 15일')
    expect(t.day('2026-03-07')).toBe('3월 7일')
  })
})

describe('recapText — 장마다의 문장', () => {
  it('두 팀의 점수 차가 작으면 "단 N점 차", 같으면 동점, 크면 그대로 적는다', () => {
    expect(t.team.say(78, 7)).toBe('78쿼터를 뛰고 단 7점 차')
    expect(t.team.say(78, 0)).toBe('78쿼터를 뛰고 동점')
    expect(t.team.say(78, 120)).toBe('78쿼터를 뛰고 120점 차')
  })

  it('세 팀이면 점수 차 대신 뛴 쿼터만 말한다', () => {
    expect(t.team.say(78, null)).toBe('올해 78쿼터를 뛰었어요')
  })

  it('승 · 무 · 승 막대의 설명에 세 값을 모두 담는다', () => {
    expect(t.team.barLabel({ name: '블랙', wins: 38 }, 8, { name: '화이트', wins: 32 })).toBe('블랙 38승, 무승부 8, 화이트 32승')
  })

  it('가운데 칸은 숫자만 두지 않고 무엇의 수인지 붙여 적는다', () => {
    expect(t.team.drawsShort(8)).toBe('8무')
  })

  it('한 번도 안 빠졌을 때만 그렇게 말한다', () => {
    expect(t.attendance.say(12, 12)).toBe('한 번도 안 빠졌어요')
    for (const [attended, total] of [[11, 12], [7, 12], [2, 12], [0, 12]]) expect(t.attendance.say(attended, total)).not.toBe('한 번도 안 빠졌어요')
    expect(t.attendance.treeLabel(12, 9)).toBe('12번 중 9번 참석')
  })

  it('파트너는 등급이 아니라 같이 뛴 쿼터의 승패로 적는다', () => {
    expect(t.mates.partnerRecord(11, 6, 5)).toBe('같이 뛴 11쿼터에서 6승 5패')
    expect(t.mates.facedRecord(29)).toBe('29쿼터를 상대로 만났어요')
  })

  it('최고의 쿼터 · 최고의 날 · 입은 색', () => {
    expect(t.best.when('2026-11-15', 4)).toBe('11월 15일 4쿼터')
    expect(t.best.dayRecord('2026-11-08', 7, 5)).toBe('11월 8일 · 7쿼터 중 5승')
    expect(t.best.colorsRecord([{ squad_no: 1, quarters: 12 }, { squad_no: 2, quarters: 43 }])).toBe('화이트 43쿼터 · 블랙 12쿼터')
  })

  it('연도 뒤의 조사를 읽는 소리에 맞춘다', () => {
    expect(t.share.sayMine(2026)).toBe('내 2026을 한 장으로')
    expect(t.share.sayMine(2029)).toBe('내 2029를 한 장으로')
    expect(t.share.sayMine(2030)).toBe('내 2030을 한 장으로')
  })

  it('미리 보기 · 열리기 전 안내에 여는 시각을 넣는다', () => {
    expect(t.previewNotice('2026-12-27T19:00:00')).toBe('미리 보기예요. 팀원에게는 12월 27일 저녁 7시에 열려요.')
    expect(t.notOpen.body('2026-12-27T19:00:00')).toBe('12월 27일 저녁 7시에 열려요. 그때 다시 와 주세요.')
    expect(t.banner.preview('2026-12-27T19:00:00')).toBe('리캡 미리 보기 (12월 27일 저녁 7시에 팀원에게 열려요)')
  })

  it('올해의 주인공 — 개근은 이름을 세 명까지만 적고, 몇 번의 모임인지 함께 말한다', () => {
    expect(t.honors.perfectNames(['김하늘'])).toBe('김하늘')
    expect(t.honors.perfectNames(['김하늘', '박도윤', '이서준', '최민재'])).toBe('김하늘 · 박도윤 · 이서준 외 1명')
    expect(t.honors.perfectDetail(12)).toBe('모임 12번에 모두 나왔어요')
  })

  it('이미지의 줄 — 이름이 많으면 세 명까지만 적고 나머지는 수로', () => {
    expect(t.image.perfectValue(['김하늘'], 12)).toBe('김하늘 (12번 모두)')
    expect(t.image.perfectValue(['김하늘', '박도윤', '이서준', '최민재', '정우진'], 12)).toBe('김하늘 · 박도윤 · 이서준 외 2명 (12번 모두)')
    expect(t.image.duoValue(['박도윤', '이서준'], 14, 10, 4)).toBe('박도윤 + 이서준 · 14쿼터 10승 4패')
    expect(t.image.footer(9, 78)).toBe('기록된 9일 · 78쿼터 기준')
  })
})

describe('recapText — 영어 화면 (docs/12)', () => {
  const loadEnglish = async () => {
    vi.resetModules()
    localStorage.setItem('hooply-lang', 'en')
    return (await import('./recap-text')).recapText
  }
  afterEach(() => { localStorage.clear(); vi.resetModules() })

  it('여는 시각을 "Dec 27 at 7 PM" 으로 적는다 (분이 있으면 7:30 PM)', async () => {
    const en = await loadEnglish()
    expect(en.when('2026-12-27T19:00:00')).toBe('Dec 27 at 7 PM')
    expect(en.when('2026-12-27T19:30:00')).toBe('Dec 27 at 7:30 PM')
    expect(en.when('2026-12-27T00:00:00')).toBe('Dec 27 at 12 AM')
    expect(en.when('2026-12-27T12:05:00')).toBe('Dec 27 at 12:05 PM')
    expect(en.previewNotice('2026-12-27T19:00:00')).toBe('This is a preview. It opens to members on Dec 27 at 7 PM.')
    expect(en.banner.preview('2026-12-27T19:00:00')).toBe('Preview recap (opens to members on Dec 27 at 7 PM)')
  })

  it('단수 · 복수를 가른다', async () => {
    const en = await loadEnglish()
    expect(en.team.say(1, null)).toBe('1 quarter played this year')
    expect(en.team.say(1024, null)).toBe('1,024 quarters played this year')
    expect(en.team.say(60, 0)).toBe('Tied after 60 quarters')
    expect(en.team.say(60, 10)).toBe('Just 10 points apart after 60 quarters')
    expect(en.team.say(60, 1)).toBe('Just 1 point apart after 60 quarters')
    expect(en.team.say(60, 75)).toBe('75 points apart after 60 quarters')
    expect(en.mates.quarters(1)).toBe('1 quarter')
    expect(en.team.guests(1)).toBe('1 guest')
    expect(en.image.footer(1, 9)).toBe('Based on 1 recorded day · 9 quarters')
  })

  it('승패는 W · L 로, 쿼터 번호는 문장에서 quarter N · 좁은 줄에서 QN', async () => {
    const en = await loadEnglish()
    expect(en.team.wins('Black', 28)).toBe('Black 28W')
    expect(en.team.barLabel({ name: 'Black', wins: 28 }, 1, { name: 'White', wins: 26 })).toBe('Black 28 wins, 1 draw, White 26 wins')
    expect(en.mates.partnerRecord(11, 6, 5)).toBe('6W 5L in 11 quarters together')
    expect(en.best.when('2026-11-15', 4)).toBe('Nov 15, quarter 4')
    expect(en.best.dayRecord('2026-11-08', 7, 5)).toBe('Nov 8 · won 5 of 7 quarters')
    expect(en.best.colorsRecord([{ squad_no: 1, quarters: 12 }, { squad_no: 2, quarters: 43 }])).toBe('White 43 quarters · Black 12 quarters')
    expect(en.image.bestQuarterValue('2026-11-15', 4, 18, 7)).toBe('Nov 15 Q4 · 18 : 7')
    expect(en.image.perfectValue(['A', 'B', 'C', 'D', 'E'], 12)).toBe('A · B · C +2 more (all 12)')
    expect(en.share.sayMine(2026)).toBe('Your 2026 in one card')
    expect(en.honors.perfectNames(['A', 'B', 'C', 'D', 'E'])).toBe('A · B · C +2 more')
    expect(en.honors.perfectDetail(12)).toBe('Came to all 12 events')
    expect(en.cover.sayMine('Sky')).toBe("Sky's year")
    expect(en.cover.sayTeam).toBe("Our team's year")
    expect(en.cover.detail(12, 78)).toBe('From 12 events and 78 quarters')
    expect(en.cover.detail(1, 1)).toBe('From 1 event and 1 quarter')
    expect(en.cover.hint).toBe('Tap the screen to start')
  })

  it('한글이 남은 문구가 없다 — 고정 문구 전부와, 값을 넣어 만든 문구', async () => {
    const en = await loadEnglish()
    const texts: string[] = []
    const walk = (node: unknown) => {
      if (typeof node === 'string') texts.push(node)
      else if (node && typeof node === 'object') Object.values(node).forEach(walk)
    }
    walk(en)
    texts.push(
      en.title(2026), en.documentTitle(2026), en.position(6, 2), en.notOpen.body('2026-12-27T19:00:00'),
      en.team.kicker('Hangang', 2026), en.team.winsOnly(3), en.team.drawsShort(2), en.team.events(10), en.team.players(30), en.team.draws(6),
      en.attendance.unit(10), en.attendance.treeLabel(10, 9), ...[[10, 10], [0, 10], [9, 10], [6, 10], [2, 10]].map(([a, n]) => en.attendance.say(a, n)),
      en.mates.facedRecord(29), en.share.sayTeam(2026), en.share.messageTitleMine('Sky', 2026), en.share.messageTitleTeam('Hangang', 2026),
      en.share.messageMine(me), en.share.messageTeam({ ...team, team_name: 'Hangang' }),
      en.image.attendedUnit(10), en.image.partnerValue('Sky', 11, 6, 5), en.image.totalsValue(10, 60, 30), en.image.duoValue(['A', 'B'], 14, 10, 4),
      en.banner.title(2026), en.banner.sub('Hangang'), en.honors.perfectNames(['A', 'B', 'C', 'D']), en.honors.perfectDetail(12),
      en.cover.sayMine('Sky'), en.cover.detail(12, 78),
    )
    expect(texts.length).toBeGreaterThan(80)
    expect(texts.filter((s) => /[가-힣]/.test(s))).toEqual([])
  })
})
