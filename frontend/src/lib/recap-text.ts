/**
 * 연말 리캡 — 화면 · 홈 배너 · 내보내는 이미지에 보이는 문구 전부와, 캔버스 · DOM 을 모르는 작은 계산.
 *
 * 문구는 `recapText` 하나에 모은다 — 리캡의 다른 파일에는 글자를 직접 적지 않는다. 영어는 다른 화면처럼 쓴 자리에
 * 나란히 적는다(`L('한국어', 'English')`, docs/12). 날짜 · 시각 · 조사 · 단수 복수처럼 말마다 다른 것도 그래서 여기에 있다.
 * 팀 색 이름(블랙 · 화이트 · 레드)만 lib/squads 에서 가져온다.
 */
import type { RecapMe, RecapTeam, RecapView } from '../api/types'
import { MONTH_SHORT } from './format'
import { L } from './i18n'
import { squadName } from './squads'

// ── 계산 ────────────────────────────────────────────────────────────────────────────────────────────

/** 리캡의 한 장. cover = 표지, honors = 팀의 둘째 장(콤비 · 최다 출전 · 개근), quiet = 올해 뛴 쿼터가 없는 팀원에게 보여 주는 내 장 하나 */
export type RecapCardKind = 'cover' | 'team' | 'honors' | 'attendance' | 'court' | 'mates' | 'best' | 'quiet' | 'share'

/** 올해의 주인공 장에 적을 것이 하나라도 있는지 */
const hasHonors = (team: RecapTeam) => !!team.best_duo || team.perfect_attendance.length > 0 || team.most_quarters.length > 0

/**
 * 기록에서 보여 줄 장을 고른다. 맨 앞은 표지. 팀의 장은 늘(내용이 있으면) — 한 해의 점수, 그리고 적을 이름이 있으면 올해의 주인공.
 * 내 장은 뛴 쿼터가 있을 때만 — 같이 뛴 사람이 없거나 최고의 쿼터가 없으면 그 장은 뺀다. 공유 장이 마지막.
 * 위쪽 전구 수가 이 길이와 같다
 */
export function recapCardKinds(view: RecapView): RecapCardKind[] {
  const kinds: RecapCardKind[] = []
  if (view.team) kinds.push('cover', 'team')
  if (view.team && hasHonors(view.team)) kinds.push('honors')
  const me = view.me
  if (me && me.quarters > 0) {
    kinds.push('attendance', 'court')
    if (me.teammates.length > 0) kinds.push('mates')
    if (me.best_quarter) kinds.push('best')
  } else if (me) {
    kinds.push('quiet')
  }
  if (kinds.length > 0) kinds.push('share')
  return kinds
}

/**
 * 트리의 전구 줄(세 가닥)에 모임 수만큼의 전구를 나눈다 — 줄 길이에 비례해서 나누고, 남는 것은 몫이 많이 남은 줄부터.
 * 합은 늘 bulbs 와 같다 (전구 하나가 모임 한 번이라 하나라도 빠지면 안 된다)
 */
export function spreadOverStrings(bulbs: number, lengths: readonly number[]): number[] {
  const total = lengths.reduce((a, b) => a + b, 0)
  if (total <= 0) return lengths.map(() => 0)
  const exact = lengths.map((len) => (bulbs * len) / total)
  const counts = exact.map((v) => Math.floor(v))
  const left = bulbs - counts.reduce((a, b) => a + b, 0)
  exact
    .map((value, i) => ({ rest: value - counts[i], i }))
    .sort((a, b) => b.rest - a.rest || b.i - a.i)
    .slice(0, left)
    .forEach(({ i }) => { counts[i] += 1 })
  return counts
}

/**
 * 같이 뛴 사람에 순위 숫자를 붙이는 기준 — 올해 이만큼은 뛰어야 한다. 그보다 적게 뛴 사람은 같이 뛴 쿼터가
 * 한두 번씩이라("2쿼터 · 2쿼터 · 2쿼터") 순위가 뜻이 없다. 파트너를 고르는 기준(같이 8쿼터)과 같은 수
 */
export const RANK_MIN_QUARTERS = 8

/** 큰 값부터 놓인 수에 순위를 매긴다 — 값이 같으면 같은 순위 (1 · 1 · 3) */
export function rankNumbers(values: readonly number[]): number[] {
  return values.map((v) => values.indexOf(v) + 1)
}

/**
 * 낮은 화면(주소창 · 도구 막대가 보이는 인앱 브라우저의 작은 폰)에서 장이 눈밭에 가리지 않게 줄이는 배율.
 * 들어가면 1, 넘치면 들어갈 만큼만 — 글자를 못 읽을 만큼은 줄이지 않는다(0.7 까지). 높이를 알 수 없으면 줄이지 않는다.
 *
 * heightAt(k) 는 폭을 1/k 배로 넓혔을 때의 장 높이다. 줄일 때 좌우 여백을 지키려고 폭을 넓히는데, 그러면 줄바꿈이 줄어
 * 장이 낮아진다 — 높이가 그대로라고 보고 나누면 필요 이상으로 줄이게 되므로, 줄인 뒤의 높이가 들어가는 가장 큰 배율을 좁혀 찾는다
 */
export function fitScale(available: number, heightAt: (k: number) => number): number {
  const needed = heightAt(1)
  if (available <= 0 || needed <= available) return 1
  let fits = Math.max(0.7, Math.floor((available / needed) * 1000) / 1000)  // 높이가 그대로여도 들어가는 배율에서 시작
  let over = 1
  for (let i = 0; i < 5; i++) {
    const mid = (fits + over) / 2
    if (heightAt(mid) * mid <= available) fits = mid
    else over = mid
  }
  return Math.floor(fits * 1000) / 1000
}

/**
 * 참석 장에서 켜진 전구가 날짜순으로 하나씩 켜지는 박자(초): 장이 들어온 뒤 delay 를 기다렸다가 step 마다 하나씩.
 * 전구가 많아도 다 켜지는 데 1.5초를 넘지 않는다. 숫자도 같은 박자로 올라간다 — 전구 하나에 1씩
 */
export function lightingPace(lit: number): { delay: number; step: number; total: number } {
  const delay = 0.45
  const step = lit > 0 ? Math.min(0.11, 1.5 / lit) : 0
  return { delay, step, total: Number((delay + step * lit).toFixed(3)) }
}

/** 정해진 순서의 난수(0~1) — 눈과 반짝임이 그릴 때마다 같은 자리에 놓이게 */
export function seededRandom(seed: number): () => number {
  let s = seed % 2147483647
  if (s <= 0) s += 2147483646
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}

/** 1024 → "1,024". 기기마다 표기가 달라지지 않게 직접 만든다 */
export const count = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

export function splitMinutes(total: number): { hours: number; minutes: number } {
  const m = Math.max(0, Math.round(total))
  return { hours: Math.floor(m / 60), minutes: m % 60 }
}

// ── 문구 ────────────────────────────────────────────────────────────────────────────────────────────

/** 영어의 "1,024 quarters" · "1 quarter" — 천 단위 쉼표와 단수 · 복수를 같이 */
const many = (n: number, one: string, more: string = `${one}s`) => `${count(n)} ${n === 1 ? one : more}`

/** 'YYYY-MM-DD' → "11월 15일" · "Nov 15" */
const day = (date: string) => {
  const month = Number(date.slice(5, 7))
  const date_ = Number(date.slice(8, 10))
  return L(`${month}월 ${date_}일`, `${MONTH_SHORT[month - 1]} ${date_}`)
}

// i18n-off — 한국어에만 쓰는 구간: 하루 중 언제인지 붙인 시, 연도 뒤의 조사
/** 하루 중 언제인지 붙인 시 — "저녁 7시" · "오전 9시" · "낮 12시" */
function hourText(h: number): string {
  const part = h === 0 ? '밤' : h < 6 ? '새벽' : h < 12 ? '오전' : h === 12 ? '낮' : h < 18 ? '오후' : h < 22 ? '저녁' : '밤'
  return `${part} ${h % 12 || 12}시`
}

/** 연도 뒤의 "을/를" — 숫자를 읽는 소리의 받침을 따른다 (2026 "육"을 · 2029 "구"를 · 2030 "십"을) */
const yearObject = (year: number) => `${year}${[2, 4, 5, 9].includes(Math.abs(year) % 10) ? '를' : '을'}`
// i18n-on

/** 여는 시각(ISO)을 "12월 27일 저녁 7시" · "Dec 27 at 7 PM" 으로 (기기 시각 기준 — 다른 화면의 마감 시각 표기와 같다) */
function when(iso: string): string {
  const d = new Date(iso)
  const hour = d.getHours()
  const minute = d.getMinutes()
  return L(
    `${d.getMonth() + 1}월 ${d.getDate()}일 ${hourText(hour)}${minute ? ` ${minute}분` : ''}`,
    `${MONTH_SHORT[d.getMonth()]} ${d.getDate()} at ${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, '0')}` : ''} ${hour < 12 ? 'AM' : 'PM'}`,
  )
}

/** 이름을 세 명까지만 적고 나머지는 수로 */
const names = (list: string[]) => `${list.slice(0, 3).join(' · ')}${list.length > 3 ? L(` 외 ${list.length - 3}명`, ` +${list.length - 3} more`) : ''}`

/** 같이 뛴 쿼터의 승패 — 영어는 "6W 5L in 11 quarters" */
const record = (together: number, wins: number, losses: number) =>
  L(`${together}쿼터 ${wins}승 ${losses}패`, `${wins}W ${losses}L in ${many(together, 'quarter')}`)

/** 쿼터당 1점이 안 되는 점수 차 앞에 붙이는 말 */
const ONLY = L('단 ', 'Just ')

// 화면(올해의 주인공 장)과 내보내는 팀 카드가 같이 쓰는 이름
const DUO = L('올해의 콤비', 'Duo of the year')
const PERFECT = L('개근', 'Perfect attendance')
const MOST = L('최다 출전', 'Most quarters')

export const recapText = {
  day,
  when,

  // 화면 공통
  title: (year: number) => L(`${year} 리캡`, `${year} Recap`),
  documentTitle: (year: number) => L(`${year} 리캡 · HOOPLY`, `${year} Recap · HOOPLY`),
  pageTitle: L('리캡', 'Recap'),
  close: L('리캡 그만 보기', 'Close recap'),
  next: L('다음 장', 'Next card'),
  prev: L('이전 장', 'Previous card'),
  hint: L('화면을 누르면 다음 장', 'Tap the screen for the next card'),
  position: (total: number, current: number) => L(`${total}장 중 ${current}장째`, `Card ${current} of ${total}`),
  versus: L('대', 'vs'),
  loadError: L('리캡을 불러오지 못했어요.', "Couldn't load the recap."),
  previewNotice: (opensAt: string) => L(`미리 보기예요. 팀원에게는 ${when(opensAt)}에 열려요.`, `This is a preview. It opens to members on ${when(opensAt)}.`),
  notOpen: {
    title: L('아직 열리지 않았어요', 'Not open yet'),
    body: (opensAt: string) => L(`${when(opensAt)}에 열려요. 그때 다시 와 주세요.`, `It opens on ${when(opensAt)}. Come back then.`),
    back: L('팀 화면으로', 'Go to team'),
  },
  empty: {
    title: L('아직 보여 줄 기록이 없어요', 'No records to show yet'),
    body: L('경기 기록이 쌓이면 리캡이 만들어져요.', 'The recap is made once game records build up.'),
  },

  // 표지 — 누구의 한 해인지와 기록의 크기만. 첫 장이라 아래 안내도 "시작해요" 로 바꾼다
  cover: {
    sayMine: (name: string) => L(`${name}의 한 해`, `${name}'s year`),
    sayTeam: L('우리 팀의 한 해', "Our team's year"),
    detail: (events: number, quarters: number) => L(`모임 ${count(events)}번, ${count(quarters)}쿼터의 기록이에요`, `From ${many(events, 'event')} and ${many(quarters, 'quarter')}`),
    hint: L('화면을 누르면 시작해요', 'Tap the screen to start'),
  },

  // ① 팀의 한 해
  team: {
    kicker: (teamName: string, year: number) => L(`${teamName}의 ${year}`, `${teamName} in ${year}`),
    /** diff = 두 팀의 점수 차. 세 팀이면 null. 쿼터당 1점이 안 되는 차이일 때만 "단" 을 붙인다 */
    say: (quarters: number, diff: number | null) =>
      diff === null ? L(`올해 ${count(quarters)}쿼터를 뛰었어요`, `${many(quarters, 'quarter')} played this year`)
        : diff === 0 ? L(`${count(quarters)}쿼터를 뛰고 동점`, `Tied after ${many(quarters, 'quarter')}`)
          : L(`${count(quarters)}쿼터를 뛰고 ${diff <= quarters ? ONLY : ''}${count(diff)}점 차`, `${diff <= quarters ? ONLY : ''}${many(diff, 'point')} apart after ${many(quarters, 'quarter')}`),
    noQuarters: L('아직 기록된 쿼터가 없어요', 'No quarters recorded yet'),
    /** 영어는 승 · 무 · 패를 W · D · L 로 줄여 적는다 (막대의 좁은 칸) */
    wins: (name: string, wins: number) => L(`${name} ${wins}승`, `${name} ${wins}W`),
    winsOnly: (wins: number) => L(`${wins}승`, `${wins}W`),
    /** 승 · 무 · 승 막대의 가운데 칸 — 숫자만 두면 무엇의 수인지 알 수 없다 */
    drawsShort: (draws: number) => L(`${draws}무`, `${draws}D`),
    points: L('점', 'pts'),
    barLabel: (a: { name: string; wins: number }, draws: number, b: { name: string; wins: number }) =>
      L(`${a.name} ${a.wins}승, 무승부 ${draws}, ${b.name} ${b.wins}승`, `${a.name} ${many(a.wins, 'win')}, ${many(draws, 'draw')}, ${b.name} ${many(b.wins, 'win')}`),
    events: (n: number) => L(`모임 ${count(n)}번`, many(n, 'event')),
    players: (n: number) => L(`함께 뛴 사람 ${count(n)}명`, many(n, 'player')),
    guests: (n: number) => L(`게스트 ${count(n)}명`, many(n, 'guest')),
    draws: (n: number) => L(`비긴 쿼터 ${count(n)}번`, many(n, 'tied quarter')),
  },

  // 팀의 둘째 장 — 올해의 주인공 (모두 같은 내용. 이름이 실리는 것은 참석 · 출전처럼 팀원이 지금도 볼 수 있는 것뿐)
  honors: {
    kicker: L('올해의 주인공', "This year's standouts"),
    duo: DUO,
    most: MOST,
    perfect: PERFECT,
    perfectNames: (list: string[]) => names(list),
    perfectDetail: (total: number) => L(`모임 ${count(total)}번에 모두 나왔어요`, `Came to all ${many(total, 'event')}`),
  },

  // ② 참석
  attendance: {
    kicker: L('올해 나온 날', 'Days you showed up'),
    unit: (total: number) => L(`번 / ${total}번`, `of ${total}`),
    say: (attended: number, total: number) => {
      if (total <= 0) return ''
      if (attended >= total) return L('한 번도 안 빠졌어요', "You didn't miss a single one")
      if (attended <= 0) return L('내년에는 코트에서 만나요', 'See you on the court next year')
      if (total - attended === 1) return L('딱 한 번 빠졌어요', 'You missed just one')
      return attended * 2 >= total ? L('절반 넘게 함께했어요', 'You were there for more than half') : L('나온 날마다 반가웠어요', 'Good to see you every time you came')
    },
    treeLabel: (total: number, attended: number) => L(`${total}번 중 ${attended}번 참석`, `Attended ${attended} of ${total}`),
    note: L('켜진 전구 하나가 나온 날 하루예요', 'Each lit bulb is one day you came'),
  },

  // ③ 출전과 득점
  court: {
    kicker: L('코트 위에서', 'On the court'),
    unit: L('쿼터', 'quarters'),
    time: L('코트 위에 있던 시간', 'Time on the court'),
    hours: L('시간', 'h'),
    minutes: L('분', 'm'),
    points: L('같이 만든 득점', 'Points we scored'),
    pointsUnit: L('점', 'pts'),
    wins: L('이긴 쿼터', 'Quarters won'),
    winsUnit: L('번', ''),  // 영어는 라벨("Quarters won")만으로 뜻이 통해 단위를 붙이지 않는다
  },

  // ④ 같이 뛴 사람
  mates: {
    kicker: L('가장 많이 같이 뛴 사람', 'Played with the most'),
    /** 올해 뛴 쿼터가 적어 순위를 매기지 않을 때 (RANK_MIN_QUARTERS) */
    kickerFew: L('같이 뛴 사람', 'Played with'),
    quarters: (n: number) => L(`${count(n)}쿼터`, many(n, 'quarter')),
    partner: L('가장 잘 맞았던 파트너', 'Best partner'),
    partnerRecord: (together: number, wins: number, losses: number) => L(`같이 뛴 ${together}쿼터에서 ${wins}승 ${losses}패`, `${record(together, wins, losses)} together`),
    faced: L('가장 많이 맞붙은 사람', 'Faced the most'),
    facedRecord: (quarters: number) => L(`${quarters}쿼터를 상대로 만났어요`, `Faced each other in ${many(quarters, 'quarter')}`),
  },

  // ⑤ 최고의 순간
  best: {
    kicker: L('올해 최고의 쿼터', 'Best quarter of the year'),
    us: L('우리', 'Us'),
    them: L('상대', 'Them'),
    when: (date: string, quarterNo: number) => L(`${day(date)} ${quarterNo}쿼터`, `${day(date)}, quarter ${quarterNo}`),
    day: L('최고의 날', 'Best day'),
    dayRecord: (date: string, quarters: number, wins: number) => L(`${day(date)} · ${quarters}쿼터 중 ${wins}승`, `${day(date)} · won ${wins} of ${many(quarters, 'quarter')}`),
    colors: L('올해 입은 색', 'Colors you wore this year'),
    colorsRecord: (colors: RecapMe['colors']) =>
      [...colors].sort((a, b) => b.quarters - a.quarters || a.squad_no - b.squad_no).map((c) => L(`${squadName(c.squad_no)} ${c.quarters}쿼터`, `${squadName(c.squad_no)} ${many(c.quarters, 'quarter')}`)).join(' · '),
  },

  // 올해 뛴 쿼터가 없는 팀원
  quiet: {
    kicker: L('올해의 나', 'Your year'),
    say: L('올해는 기록된 쿼터가 없어요', 'No quarters recorded this year'),
    note: L('쿼터 기록에 이름이 오르면 내년 리캡에 담겨요', "Once your name is in a quarter record, you'll be in next year's recap"),
  },

  // ⑥ 공유
  share: {
    kicker: L('한 해 수고했어요', 'Well played this year'),
    sayMine: (year: number) => L(`내 ${yearObject(year)} 한 장으로`, `Your ${year} in one card`),
    sayTeam: (year: number) => L(`팀의 ${yearObject(year)} 한 장으로`, `The team's ${year} in one card`),
    kakao: L('카카오톡으로 보내기', 'Send via KakaoTalk'),
    save: L('이미지 저장', 'Save image'),
    teamCard: L('팀 카드 보내기', 'Send the team card'),
    previewMine: L('내 리캡 카드 미리보기', 'Preview of your recap card'),
    previewTeam: L('팀 리캡 카드 미리보기', 'Preview of the team recap card'),
    previewWait: L('카드를 만드는 중이에요', 'Making the card…'),
    saved: L('이미지를 저장했어요.', 'Saved the image.'),
    saveFailed: L('이미지를 저장하지 못했어요. 위의 카드를 길게 눌러 저장해 주세요.', "Couldn't save the image. Press and hold the card above to save it."),
    failed: L('공유하지 못했어요.', "Couldn't share."),
    stale: L('새 버전이 나왔어요. 새로고침한 뒤 다시 눌러 주세요.', 'A new version is available. Refresh, then try again.'),
    makeFailed: L('이미지를 만들지 못했어요.', "Couldn't make the image."),
    messageTitleMine: (name: string, year: number) => L(`${name}의 ${year} 리캡`, `${name}'s ${year} Recap`),
    messageTitleTeam: (teamName: string, year: number) => L(`${teamName} ${year} 리캡`, `${teamName} ${year} Recap`),
    messageMine: (me: RecapMe) =>
      L(`참석 ${me.attended}번 · 출전 ${count(me.quarters)}쿼터 · 이긴 쿼터 ${me.quarter_wins}번`, `Attended ${me.attended} · ${many(me.quarters, 'quarter')} played · ${me.quarter_wins} won`),
    messageTeam: (team: RecapTeam) =>
      L(`모임 ${count(team.events_total)}번 · ${count(team.quarters_total)}쿼터 · 함께 뛴 사람 ${count(team.players_total)}명`, `${many(team.events_total, 'event')} · ${many(team.quarters_total, 'quarter')} · ${many(team.players_total, 'player')}`),
    fileMine: (year: number) => `hooply-recap-${year}.png`,
    fileTeam: (year: number) => `hooply-team-recap-${year}.png`,
  },

  // 내보내는 이미지 (lib/recap-image)
  image: {
    brand: 'HOOPLY',
    footerBrand: 'hooply',
    footer: (days: number, quarters: number) => L(`기록된 ${count(days)}일 · ${count(quarters)}쿼터 기준`, `Based on ${many(days, 'recorded day')} · ${many(quarters, 'quarter')}`),
    teamSubtitle: L('올해의 기록', "This year's record"),
    attendedUnit: (total: number) => L(`번 / ${total}번`, `of ${total}`),
    quarters: L('출전', 'Played'),
    quartersUnit: L('쿼터', 'quarters'),
    points: L('같이 만든 득점', 'Points we scored'),
    pointsUnit: L('점', 'pts'),
    wins: L('이긴 쿼터', 'Quarters won'),
    winsUnit: L('번', ''),
    mates: L('같이 뛴 사람', 'Played with'),
    matesValue: (list: string[]) => list.slice(0, 3).join(' · '),
    partner: L('잘 맞았던 파트너', 'Best partner'),
    partnerValue: (name: string, together: number, wins: number, losses: number) => `${name} · ${record(together, wins, losses)}`,
    bestQuarter: L('최고의 쿼터', 'Best quarter'),
    bestQuarterValue: (date: string, quarterNo: number, ours: number, theirs: number) =>
      L(`${day(date)} ${quarterNo}쿼터 ${ours} : ${theirs}`, `${day(date)} Q${quarterNo} · ${ours} : ${theirs}`),
    totals: L('모임 · 쿼터 · 함께 뛴 사람', 'Events · Quarters · Players'),
    totalsValue: (events: number, quarters: number, players: number) => L(`${count(events)}번 · ${count(quarters)}쿼터 · ${count(players)}명`, `${count(events)} · ${count(quarters)} · ${count(players)}`),
    duo: DUO,
    duoValue: (pair: [string, string], together: number, wins: number, losses: number) => `${pair[0]} + ${pair[1]} · ${record(together, wins, losses)}`,
    perfect: PERFECT,
    perfectValue: (list: string[], total: number) => L(`${names(list)} (${total}번 모두)`, `${names(list)} (all ${total})`),
    most: MOST,
    mostValue: (list: { name: string; quarters: number }[]) => list.slice(0, 3).map((p) => `${p.name} ${p.quarters}`).join(' · '),
  },

  // 홈 배너
  banner: {
    title: (year: number) => L(`${year} 리캡이 왔어요`, `Your ${year} Recap is here`),
    sub: (teamName: string) => L(`${teamName}의 한 해와 내 기록`, `${teamName}'s year and your own`),
    subNoTeam: L('우리 팀의 한 해와 내 기록', "Your team's year and your own"),
    go: L('리캡 열기', 'Open recap'),
    preview: (opensAt: string) => L(`리캡 미리 보기 (${when(opensAt)}에 팀원에게 열려요)`, `Preview recap (opens to members on ${when(opensAt)})`),
  },
}

export type RecapText = typeof recapText
