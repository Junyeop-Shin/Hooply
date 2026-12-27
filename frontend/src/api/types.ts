/**
 * 백엔드 응답 타입 (설계서 7.2절 공통 스키마 + 7.3절 응답).
 * 나중에 openapi-typescript 로 자동 생성할 예정이며, 지금은 필요한 것만 손으로 옮겼다.
 */
import { L } from '../lib/i18n'

export type Position = 'PG' | 'SG' | 'SF' | 'PF' | 'C'
export const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C']
/** 기록원(RECORDER)은 팀 배정이 확정된 일정의 경기 기록만 넣는 팀원 — 남의 실력 지표는 일반 팀원처럼 못 본다 */
export type TeamRole = 'MANAGER' | 'RECORDER' | 'PLAYER'
export const ROLE_LABEL: Record<TeamRole, string> = { MANAGER: L('매니저', 'Manager'), RECORDER: L('기록원', 'Scorekeeper'), PLAYER: L('팀원', 'Member') }
export type TeamStatus = 'PENDING' | 'ACTIVE' | 'ARCHIVED'
export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED'
export type SkillGrade = 'A' | 'B' | 'C' | 'D' | 'E'
/** WAITLIST — 정원이 찬 뒤 참석을 누른 사람 (서버가 정한다, 보낼 수는 없다) */
export type AttendanceStatus = 'ATTEND' | 'ABSENT' | 'PENDING' | 'WAITLIST'
export type EventStatus = 'OPEN' | 'CLOSED' | 'DONE' | 'CANCELED'
/** 팀 가입 후 묻는 "이 동호회에서 내 실력 위치" (구 설문 E3) */
export type SelfRankLevel = 'TOP10' | 'TOP30' | 'MID' | 'BOT30' | 'BOT10'
export const SELF_RANK_LABEL: Record<SelfRankLevel, string> = { TOP10: L('상위 10%', 'Top 10%'), TOP30: L('상위 30%', 'Top 30%'), MID: L('중간', 'Middle'), BOT30: L('하위 30%', 'Bottom 30%'), BOT10: L('하위 10%', 'Bottom 10%') }
/** 매니저 실력 정렬의 다섯 칸 — tier 1(A, 가장 잘함) ~ 5(E) (S-19) */
export const TIER_LABELS = ['A', 'B', 'C', 'D', 'E'] as const

/** 7.4절 공통 오류 본문 */
export interface ErrorResponse {
  code: string
  message: string
  details: { field?: string | null; reason: string }[]
}

export interface TokenPair {
  access_token: string
  refresh_token: string
  token_type: string
}

export interface UserDetail {
  id: number
  email: string | null
  name: string
  nickname: string | null
  profile_image_url: string | null
  height_cm: number | null
  global_role: 'ADMIN' | 'USER'
  onboarding_completed: boolean
  primary_team_id: number | null
  identities: { provider: 'LOCAL' | 'KAKAO' }[]
  /** 시작 안내: PENDING(팝업) · ACTIVE(체크리스트) · CLOSED · DONE · DECLINED(아무 안내 없음) */
  tutorial_state: TutorialState
  tutorial_path: TutorialPath | null
  tutorial_tips_seen: string[]
  /** 이 계정이 고른 언어 (lib/i18n). 예전 서버 응답에는 없을 수 있다 */
  locale?: 'ko' | 'en'
}

// --- 시작 안내 (튜토리얼) ---
export type TutorialState = 'PENDING' | 'ACTIVE' | 'CLOSED' | 'DONE' | 'DECLINED'
export type TutorialPath = 'PLAYER' | 'MANAGER'
export interface TutorialStep {
  key: string
  title: string
  /** WAITING = 다른 사람의 행동이 먼저 필요해 아직 할 수 없음 */
  status: 'DONE' | 'TODO' | 'WAITING'
  hint: string
  link: string | null
  action: string | null
}
export interface TutorialView { state: TutorialState; path: TutorialPath | null; tips_seen: string[]; steps: TutorialStep[]; all_done: boolean }
export interface TutorialUpdate { state?: 'ACTIVE' | 'CLOSED' | 'DONE' | 'DECLINED'; path?: TutorialPath; tip_seen?: string }

export interface UserSummary {
  id: number
  name: string
  nickname: string | null
  profile_image_url: string | null
}

export interface TeamMembershipView {
  team_id: number
  team_name: string
  team_code: string
  team_status: TeamStatus
  approval_status: ApprovalStatus
  player_id: number
  role: TeamRole
  member_count: number
}

export interface TeamDetail {
  id: number
  name: string
  description: string | null
  team_code: string
  status: TeamStatus
  approval_status: ApprovalStatus
  min_members: number
  home_court: string | null
  owner: UserSummary
  member_count: number
  my_role: TeamRole | null
  my_player_id: number | null
  created_at: string
}

/** 플레이어에게 내려가는 카드 — 실력은 등급만 (FR-28) */
export interface PlayerCard {
  id: number
  user_id: number | null
  kind: 'MEMBER' | 'GUEST'
  display_name: string
  role: TeamRole
  profile_image_url: string | null
  height_cm: number | null
  skill_grade: SkillGrade | null
  primary_position: Position | null
  playable_positions: Position[]
  attendance_rate: number | null
  skill_confidence: string | null
}

/** MANAGER / ADMIN 에게만 내려가는 카드 — 수치 포함 */
export interface PlayerCardDetailed extends PlayerCard {
  skill_overall: string | null
  prior_overall: string | null
  skill_axes: Record<string, string | null>
  avg_margin: string | null
  quarters_played: number
  attended_events: number
  /** 회원의 마지막 접속 (10분 단위). 게스트 · 기록 전이면 null */
  last_seen_at: string | null
}

// --- 온보딩 설문 (survey-feature-spec) ---

export type AnswerType = 'STEPPER' | 'ANCHOR_4' | 'MULTI_CHIP' | 'ORDINAL_5' | 'SINGLE_CHOICE' | 'TRIO'

export interface SurveyOption {
  id: number
  code: string
  option_order: number
  label: string
}

export interface SurveyQuestion {
  id: number
  section: string
  code: string
  question_text: string
  answer_type: AnswerType
  display_order: number
  help_text: string | null
  group_label: string | null
  options: SurveyOption[]
}

export interface SurveyTemplate {
  template_id: number
  version: number
  name: string
  questions: SurveyQuestion[]
}

export interface SurveyAnswerIn {
  question_id: number
  selected_option_ids?: number[]
  numeric_value?: number
}

/** 내가 마지막으로 낸 설문 응답 — GET /surveys/onboarding/responses/me (다시 할 때 채워 넣기) */
export interface SurveyMyResponse {
  template_id: number
  submitted_at: string
  retake_at: string
  answers: { question_id: number; selected_option_ids: number[]; numeric_value: string | number | null }[]
}

export interface TeamProfileSummary {
  team_id: number
  team_name: string
  player_id: number
  skill_grade: SkillGrade | null
  prior_source: string | null
  skill_confidence: string | null
  self_rank_level: SelfRankLevel | null
  survey_sample_size: number
  quarters_played: number
}

export interface MyProfile {
  onboarding_completed: boolean
  survey_submitted_at: string | null
  /** 설문을 다시 할 수 있게 되는 시각 (마지막 응답 + 30일). 설문 전이면 null */
  survey_retake_at: string | null
  height_cm: number | null
  primary_position: Position | null
  playable_positions: Position[]
  teams: TeamProfileSummary[]
}

// --- 일정 · 참석 · 게스트 ---

export interface EventView {
  id: number
  team_id: number
  title: string | null
  event_date: string
  start_time: string | null
  end_time: string | null
  venue: string | null
  rsvp_deadline: string | null
  status: EventStatus
  memo: string | null
  attend_count: number
  /** 정원. null 이면 제한 없음 */
  capacity: number | null
  waitlist_count: number
  /** 내가 대기 중이면 몇 번인지 (1부터) */
  my_waitlist_no: number | null
  my_attendance: AttendanceStatus | null
  rsvp_open: boolean
  my_role: TeamRole | null
  adopted_candidate_id: number | null
  run_count: number
  my_squad_name: string | null
  my_assigned_position: string | null
  quarter_count: number
  /** 피어 투표 (peer-vote-spec) — 종료 시각이 지나면 열림. 응답 현황은 매니저 카드용 */
  survey_open: boolean
  my_survey_submitted: boolean
  survey_responded: number
  survey_total: number
}

export interface EventCreateInput {
  title?: string
  event_date: string
  start_time?: string
  end_time?: string
  venue?: string
  rsvp_deadline?: string
  memo?: string
  capacity?: number
}

/** 일정 수정 — 보낸 칸만 바뀐다. null 은 그 칸을 지운다(날짜는 지울 수 없다) */
export type EventUpdateInput = { [K in keyof EventCreateInput]?: EventCreateInput[K] | null }

export interface AttendanceView {
  player: PlayerCard
  status: AttendanceStatus
  note: string | null
  /** 누른 시각 — 서버가 매니저에게만 준다 (팀원에게는, 그리고 미응답이면 null). 매니저의 "누른 순" 정렬에 쓴다 */
  responded_at: string | null
  registered_by: number | null
  registered_by_name: string | null
  team_lock_request_player_id: number | null
  team_lock_request_player_name: string | null
  can_edit: boolean
  /** 게스트에게 고른 실력 등급 1~5 — can_edit 일 때만 */
  guest_grade?: number | null
}

export interface AttendanceSummary {
  attend: number
  absent: number
  pending: number
  waitlist: number
  guest_count: number
  position_counts: Record<Position, number>
  handler_count: number
  bigman_count: number
  warnings: string[]
}

export interface AttendanceList {
  items: AttendanceView[]
  summary: AttendanceSummary
  my_player_id: number | null
}

export interface EventGuestInput {
  display_name: string
  skill_grade?: number | null
  height_cm?: number | null
  preferred_position?: Position | null
  playable_positions?: Position[]
  team_lock_request?: boolean
  existing_player_id?: number
  force_new?: boolean
}

export interface EventGuestUpdate {
  display_name?: string
  skill_grade?: number | null
  height_cm?: number | null
  preferred_position?: Position | null
  playable_positions?: Position[]
  team_lock_request?: boolean
  status?: AttendanceStatus
}

export interface GuestPreset {
  id: number
  display_name: string
  skill_grade: number | null
  height_cm: number | null
  preferred_position: Position | null
  playable_positions: Position[]
  team_lock_request: boolean
  existing_player_id: number | null
  use_count: number
  last_used_at: string
}

/** 게스트 이름 자동완성 — GET /events/{id}/guests/suggest?q= (게스트 행이 정본) */
export interface GuestSuggestion {
  player: PlayerCard
  last_attended: string | null
  attended_count: number
  /** 고른 등급 1~5 — can_edit 일 때만 */
  guest_grade: number | null
  /** 초대한 사람 · 매니저만 true. 아니면 다시 초대할 때 기록만 이어 붙는다 */
  can_edit: boolean
}

export interface GuestSimilar {
  similar: PlayerCard[]
}

export interface LockSuggestion {
  guest: PlayerCard
  target: PlayerCard
  requested_by_user_id: number | null
}

export interface MergeCandidate {
  guest: PlayerCard
  member: PlayerCard
  /** 회원이 본인 확인에서 "내 기록이 맞아요" 라고 했다 — 합치는 것은 매니저 */
  requested?: boolean
}

export interface Page<T> {
  items: T[]
  meta: { page: number; size: number; total: number; has_next: boolean }
}

// --- 매니저 실력 정렬 (F14) ---

export interface RankingView {
  id: number
  ranked_at: string
  ranked_by: number
  is_active: boolean
  entries: { rank_no: number; tier: number; player: PlayerCard }[]  // tier 1(상) ~ 5(하)
}

// --- 팀 배정 (F5 · F15) ---

export type Strategy = 'SKILL' | 'CHEMISTRY' | 'BALANCED'

export interface ConstraintSet {
  lock_groups: number[][]
  separate_groups: number[][]
  pins: { player_id: number; squad_no: number }[]
}

export interface AssignmentRunRequest {
  team_count: number
  strategies: Strategy[]
  constraints: ConstraintSet
}

export interface ValidateResult {
  feasible: boolean
  violations: { code: string; message: string; player_ids: number[]; group_no: number | null }[]
  warnings: string[]
}

export interface SquadView {
  squad_no: number
  squad_name: string
  avg_skill: string | null
  members: PlayerCard[]
  assigned_positions: Record<number, Position | null>
  manual_override_ids: number[]
  avg_height_cm: number | null
}

export interface CandidateView {
  id: number
  strategy: Strategy
  total_score: string | null
  metrics: Record<string, any>
  explanation: string | null
  is_adopted: boolean
  squads: SquadView[]
}

export interface AssignmentRunView {
  id: number
  event_id: number
  team_count: number
  created_at: string
  constraints: ConstraintSet
  candidates: CandidateView[]
  warnings: string[]
}

export interface AdoptedAssignment {
  run_id: number
  candidate_id: number
  strategy: Strategy
  squads: SquadView[]
  explanation: string | null
  my_squad_no: number | null
  my_player_id: number | null
  my_assigned_position: string | null
  adopted_at: string | null
  skill_spread: number | null
  total_score: number | null
  /** 매니저가 고칠 수 있는지 (쿼터 기록 전까지). 팀원은 늘 false */
  editable?: boolean
  /** 확정 뒤 참석으로 바뀌어 아직 팀이 없는 사람 (매니저에게만) */
  unassigned?: UnassignedAttendee[]
}

export interface UnassignedAttendee {
  player: PlayerCard
  recommended_squad_no: number | null
  allowed_squad_nos: number[]
  note: string | null
}

// --- 경기 기록 (F8) ---

export type Side = 'BLACK' | 'WHITE'

export interface LineupIn {
  player_id: number
  side: Side
  position?: Position | null
}

/** 쿼터 한 건. black/white 는 두 칸(첫째 · 둘째)이고, 그 칸에 선 팀은 home/away_squad_no — 2팀이면 늘 1 · 2 */
export interface QuarterIn {
  quarter_no: number
  black_score: number
  white_score: number
  home_squad_no: number
  away_squad_no: number
  duration_min: number
  lineups: LineupIn[]
}

export interface LineupView {
  player_id: number
  display_name: string
  side: Side
  position: Position | null
  raw_margin: number
  normalized_margin: string
}

export interface QuarterView {
  id: number
  quarter_no: number
  black_score: number
  white_score: number
  home_squad_no: number
  away_squad_no: number
  duration_min: number
  lineups: LineupView[]
}

/** 팀별 기록 — 3팀이면 칸 합계 대신 이것을 본다 */
export interface SquadTally { squad_no: number; squad_name: string; quarters: number; points_for: number; points_against: number; wins: number; losses: number }

export interface QuarterSummary {
  quarter_count: number
  black_total: number
  white_total: number
  black_wins: number
  white_wins: number
  per_player: { player_id: number; display_name: string; side: Side; squad_no: number; quarters: number }[]
  team_count: number
  squads: SquadTally[]
}

export interface QuarterListView {
  items: QuarterView[]
  summary: QuarterSummary
}

export interface QuarterBulkResult {
  created: number
  updated: number
  deleted: number
}

// --- 피어 투표 (F9 · F10 · F11, peer-vote-spec) ---

export type VoteType = 'PLAY_AGAIN' | 'BEST_PERFORMER'
export type ReasonTag = 'PASS' | 'DEFENSE_HELP' | 'TEMPO' | 'OTHER'
export const REASON_TAGS: { tag: ReasonTag; label: string; opponent: string }[] = [
  { tag: 'PASS', label: L('패스가 좋았어요', 'Great passing'), opponent: L('패스가 인상적이었어요', 'Impressive passing') },
  { tag: 'DEFENSE_HELP', label: L('수비를 잘 도와줬어요', 'Helped on defense'), opponent: L('수비가 끈질겨요', 'Tenacious defense') },
  { tag: 'TEMPO', label: L('템포가 잘 맞았어요', 'Good tempo together'), opponent: L('같이 하고 싶어요', 'Want to play together') },
  { tag: 'OTHER', label: L('기타', 'Other'), opponent: L('기타', 'Other') },
]
/** 이유 칩 문구 — 상대 팀이었던 사람에게는 "같이 뛰어 보고 싶다"는 맥락으로 바꿔 쓴다 */
export const reasonLabel = (tag: ReasonTag, isSameTeam: boolean | null) => {
  const r = REASON_TAGS.find((x) => x.tag === tag)
  return r ? (isSameTeam === false ? r.opponent : r.label) : tag
}

export interface VoteCandidate {
  player: PlayerCard
  squad_no: number | null
  squad_name: string | null
  is_same_team: boolean | null
}
export interface VoteView {
  target_player_id: number
  vote_type: VoteType
  reason_tag: ReasonTag | null
}
export interface VoteTargets {
  open: boolean
  opens_at: string
  already_submitted: boolean
  my_votes: VoteView[]
  candidates: VoteCandidate[]
}
export interface VoteIn {
  target_player_id: number
  vote_type: VoteType
  reason_tag?: ReasonTag | null
}
export interface ShareMessage {
  text: string
  link: string
  responded: number
  total: number
  open: boolean
  opens_at: string
}

// --- 선수 통계 (GET /players/{id}/stats) ---
export interface MarginPoint {
  event_id: number
  event_date: string
  title: string | null
  quarters: number
  avg_normalized_margin: string
  wins: number
  losses: number
}
export interface QuarterRecord {
  event_id: number
  event_date: string
  quarter_no: number
  side: 'BLACK' | 'WHITE'
  /** 내가 뛴 팀 1 블랙 · 2 화이트 · 3 레드. 3팀인 날은 칸(side)과 팀이 다르다. 예전 응답이면 null → side 로 */
  squad_no: number | null
  my_score: number
  their_score: number
  black_score: number
  white_score: number
  raw_margin: number
  normalized_margin: string
  position: string | null
}
export interface RatingChange {
  source: string
  before_value: string | null
  after_value: string | null
  delta: string | null
  reason: string | null
  created_at: string
}
export interface PlayerStats {
  player: PlayerCard
  events_attended: number
  quarters_played: number
  position_distribution: Record<string, number>
  margin_trend: MarginPoint[]
  recent_quarters: QuarterRecord[]
  // 매니저/ADMIN 에게만
  skill_grade: SkillGrade | null
  skill_overall: string | null
  prior_overall: string | null
  prior_source: string | null
  skill_confidence: string | null
  cumulative_residual: string | null
  skill_axes: Record<string, string | null>
  /** 축별 팀 내 상대 위치. level 이 null 이면 비교 인원 부족 */
  skill_axes_rank: Record<string, { level: 'HIGH' | 'MID' | 'LOW' | null; percentile: number | null; sample: number }>
  manager_rank: { rank_no: number; tier: number; total: number; ranked_at: string } | null
  play_again_received: number | null
  play_again_mutual: number | null
  history: RatingChange[]
}

// --- 팀 리더보드 ---
// --- 기록 탭: 월간 코트 마진 · 배지 ---
export interface MonthlyMarginEntry {
  rank: number | null
  player: PlayerCard
  avg_margin: string
  total_margin: string
  quarters: number
  wins: number
  eligible: boolean
}
export interface MonthlyMarginView {
  period: string
  total_quarters: number
  threshold_quarters: number
  min_share: number
  items: MonthlyMarginEntry[]
}
export type BadgeGroup = 'START' | 'ACTIVITY' | 'RELATION'
export type BadgeTier = 'BRONZE' | 'SILVER' | 'GOLD'
export interface BadgeView {
  code: string
  group: BadgeGroup
  title: string
  description: string
  threshold: number
  /** 묶음 키 (QUARTERS / ATTEND / VOTES / PLAY_AGAIN). 단일 배지는 null */
  series: string | null
  tier: BadgeTier | null
  progress: number
  earned_at: string | null
}

export type LeaderboardMetric = 'attendance' | 'quarters' | 'residual'
export interface LeaderboardEntry {
  rank: number
  player: PlayerCard
  value: string
  detail: string
}

/** 오늘 날짜 YYYY-MM-DD (기기 로컬 기준). toISOString 은 UTC 라 새벽에는 하루 전 날짜가 나오므로 쓰지 않는다 */
export const localISODate = (d: Date = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

// --- 게스트 기록 본인 확인 (GET /me/guest-claims, POST /players/{id}:claim) ---
export interface GuestClaimView {
  guest: PlayerCard
  team_id: number
  team_name: string
  member_player_id: number
  events_attended: number
  quarters_played: number
  last_event_date: string | null
}

// --- 전술 (docs/07 F20 · F21) ---

export type Defense = 'man' | 'zone' | 'any'
export type OppDefense = 'man' | 'zone'
export type ScreenCall = 'switch' | 'stay'
/** 인바운드는 골밑에서 공을 넣을 때만 쓰는 전술 — 오늘 추천에 들어가지 않는다 */
export type Situation = 'half_court' | 'inbound'
export type TacticRole = 'ball_handler' | 'screener_roll' | 'screener_pop' | 'shooter' | 'cutter' | 'post' | 'spacer'
export type PlayActionType = 'move' | 'dribble' | 'pass' | 'screen' | 'cut' | 'handoff' | 'shot'

/** 코트 좌표 0~1. x 왼쪽→오른쪽, y 베이스라인→하프라인. 음수 y 는 베이스라인 뒤(인바운드) */
export interface CourtPoint { x: number; y: number }

export interface PlayAction {
  type: PlayActionType
  slot: number
  to: CourtPoint | null
  target: number | null
}

export interface PlayStep { caption: string; actions: PlayAction[] }

export interface Play {
  key: string
  name: string
  summary: string
  defense: Defense
  situation: Situation
  counter: string // 막혔을 때의 대안. 자리는 {1}~{5}
  opp_defense: OppDefense // 이 전술이 가정한 상대 수비 — 전술판 수비가 이대로 움직인다
  screen_call: ScreenCall // 스크린을 만났을 때 상대 수비: 스위치 · 스테이
  start: CourtPoint[]
  ball: number
  roles: TacticRole[]
  steps: PlayStep[]
}

export interface PresetList { presets_version: number; items: Play[] }

export interface SlotPlayer { player_id: number; display_name: string }

/** 자리 하나. score·속성·교체 후보는 매니저에게만 채워진다 */
export interface SlotLineup {
  slot: number
  role: TacticRole
  player_id: number
  display_name: string
  backups: SlotPlayer[] // 예비: 같은 전술판 5명 중 이 역할도 맞는 사람
  score: number | null
  matched_attrs: string[]
  missing_attrs: string[]
  alt_player_id: number | null
  alt_display_name: string | null
}

export interface PlayLineup {
  play_key: string
  name: string
  summary: string
  defense: Defense
  fit: number
  manual: boolean // 매니저가 자리를 바꿔 저장한 배치
  counter: string // 막혔을 때의 대안 (그날 선수 이름으로)
  slots: SlotLineup[]
}

export interface SquadRecommendation { squad_no: number; squad_name: string; member_count: number; items: PlayLineup[] }
export interface TacticRecommendation {
  event_id: number
  zone: boolean
  fit_min: number
  presets_version: number
  can_edit: boolean
  my_squad_no: number | null
  squads: SquadRecommendation[]
}

export interface SquadMember { player_id: number; display_name: string; is_guest: boolean }
export interface SquadBoard { squad_no: number; squad_name: string; members: SquadMember[]; lineup: PlayLineup | null }

export interface EventPlayView {
  play_key: string
  play: Play
  can_edit: boolean
  team_id: number // 전술 댓글용
  my_squad_no: number | null
  squads: SquadBoard[]
}

// --- 팀이 직접 만든 전술 · 역할 설명 · 댓글 (docs/07 FR-57 ~ FR-60) ---

export type RoleSource = 'RULE' | 'AI' | 'MANAGER'

/** 편집기가 보내는 전술. roles 를 비우면 서버가 규칙으로 채운다 */
export interface TeamPlayIn {
  name: string
  summary: string
  defense: Defense | null // 비우면 opp_defense 와 같다
  opp_defense: OppDefense
  screen_call: ScreenCall
  situation: Situation
  counter: string
  start: CourtPoint[]
  ball: number
  steps: PlayStep[]
  roles: TacticRole[] | null
  role_source: RoleSource
}

export interface PlayCheck { playable: boolean; errors: string[]; roles: TacticRole[]; reasons: string[] }

export interface RoleSuggestion {
  roles: TacticRole[]
  reasons: string[]
  source: 'AI' | 'RULE'
  fallback: boolean
  cached: boolean
  fail_reason: string | null
}

export interface TeamPlayView {
  id: number
  play_key: string // "team:<id>"
  play: Play // key "team_<id>"
  role_source: RoleSource
  updated_at: string
  updated_by_name: string | null
  created_by_name: string | null
  mine: boolean // 내가 만든 전술
  can_edit: boolean // 고치기 · 지우기 — 만든 사람 · 매니저
}

/** 매니저가 별표한 전술 (docs/07 FR-61) */
export interface TacticStars { play_keys: string[]; can_edit: boolean }

export interface TacticComment {
  id: number
  body: string
  author_player_id: number
  author_name: string
  created_at: string
  mine: boolean
  can_delete: boolean
}

// --- AI 배정 설명 (docs/07 F19) ---

/** 체인 A (매니저용). fallback 이면 AI 문장 대신 text(기존 규칙 설명) */
export interface AiExplanation {
  summary: string
  key_players: string[] // 활약이 기대되는 선수
  chemistry: string[] // 호흡이 좋을 조합
  gaps: string[] // 부족한 역할
  watch_point: string
  fallback: boolean
  text: string | null
  cached: boolean
}

/** 체인 B (팀원용) — 내 것만 */
export interface AiMessage {
  in_assignment: boolean
  why_position: string
  role: string
  partner: string
  fallback: boolean
  text: string | null
}

/** 체인 C — 한 팀의 추천 전술 설명. fallback 이면 reason 이 규칙 문장 */
export interface AiTacticItem { play_key: string; reason: string; key_roles: string[]; caution: string }
export interface AiTactics { squad_no: number; one_liner: string; items: AiTacticItem[]; fallback: boolean; cached: boolean }

// --- 연말 리캡 (GET /teams/{teamId}/recap) ---

/** 팀의 한 해 — 모두 같은 내용을 본다. 이름이 실리는 항목은 참석 · 출전처럼 팀원이 지금도 볼 수 있는 것뿐 */
export interface RecapTeam {
  team_name: string
  first_date: string | null // 'YYYY-MM-DD'
  last_date: string | null
  events_total: number
  recorded_days: number
  quarters_total: number
  squads: { squad_no: number; points: number; quarter_wins: number }[]
  quarter_draws: number
  players_total: number
  guests_total: number
  most_quarters: { name: string; quarters: number }[]
  /** 올해의 콤비 세 짝까지, 순위순. 비율과 함께 뛴 쿼터가 같으면 같은 rank (1 · 1 · 3) */
  best_duos: { rank: number; names: [string, string]; together: number; wins: number; losses: number }[]
}

/** 내 한 해. 파트너 · 콤비는 등급이나 점수가 아니라 같이 뛴 쿼터의 승패로만 보여 준다 */
export interface RecapMe {
  name: string
  attended: number
  attendance: boolean[] // 팀 일정마다 하나, 날짜순 (true = 참석)
  quarters: number
  minutes: number
  points_for: number
  quarter_wins: number
  quarter_draws: number
  quarter_losses: number
  teammates: { name: string; quarters: number }[]
  best_partner: { name: string; together: number; wins: number; losses: number } | null
  most_faced: { name: string; quarters: number } | null
  /** our_names 는 나를 포함한 내 편, their_names 는 상대편 — 그 쿼터에 뛴 사람(게스트 포함), 이름순 */
  best_quarter: { date: string; quarter_no: number; our_score: number; their_score: number; our_names: string[]; their_names: string[] } | null
  best_day: { date: string; quarters: number; wins: number } | null
}

/** team · me 는 여는 시각 전의 팀원, 그리고 닫은 뒤(is_closed)에는 모두에게 null. me 는 팀에 속하지 않은 전역 관리자에게도 null */
export interface RecapView {
  year: number
  opens_at: string
  is_open: boolean
  /** 닫는 시각 — 이듬해 1월 3일 23:59:59 (Asia/Seoul). 홈 띠도 이때까지 */
  closes_at: string
  is_closed: boolean
  show_banner: boolean
  team: RecapTeam | null
  me: RecapMe | null
}
