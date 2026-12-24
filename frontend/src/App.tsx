/** 라우팅. 설계서 5.3절 흐름 A(온보딩) · B(일정 운영) · C(참여) 를 화면 ID 기준으로 연결한다.
 *
 * 화면은 라우트 단위로 나눠 받는다(lazy). 로그인 화면 하나를 보려고 배정·쿼터 기록 화면까지
 * 내려받을 이유가 없다. 전환 중에는 Spinner 를 보여 준다.
 */
import { Suspense, lazy, useEffect, useRef } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { useIsLoggedIn } from './store/auth'
import { Spinner } from './components/ui'
import { Screen } from './components/layout'
// 첫 화면(로그인·홈)은 어차피 바로 필요하므로 함께 받는다
import { KakaoCallbackPage, LoginPage, SignupPage } from './pages/auth'
import { HomePage } from './pages/home'
import { TutorialSpotlight } from './components/tutorial'
import { ManagerOnly } from './components/manager-only'
import { isChunkLoadError, reloadForNewVersion } from './lib/stale-chunk'
import { saveReturnTo, takeReturnTo } from './lib/return-to'
import { L } from './lib/i18n'

// 배포 전에 열어 둔 탭이 예전 조각 파일을 부르면 실패한다 → 한 번 새로고침해 새 버전을 받는다(새로고침하는 동안은 Spinner)
const page = <T extends Record<string, unknown>, K extends keyof T>(load: () => Promise<T>, name: K) =>
  lazy(() => load().then(
    (m) => ({ default: m[name] as React.ComponentType }),
    (e: unknown) => {
      if (isChunkLoadError(e) && reloadForNewVersion()) return new Promise<never>(() => {})
      throw e
    },
  ))

const ForgotPasswordPage = page(() => import('./pages/password'), 'ForgotPasswordPage')
const ResetPasswordPage = page(() => import('./pages/password'), 'ResetPasswordPage')
const MembersPage = page(() => import('./pages/team-members'), 'MembersPage')
const TeamCreatePage = page(() => import('./pages/team-join'), 'TeamCreatePage')
const TeamDetailPage = page(() => import('./pages/team'), 'TeamDetailPage')
const TeamJoinPage = page(() => import('./pages/team-join'), 'TeamJoinPage')
const QuartersPage = page(() => import('./pages/quarters'), 'QuartersPage')
const VotePage = page(() => import('./pages/vote'), 'VotePage')
const PlayerDetailPage = page(() => import('./pages/player-detail'), 'PlayerDetailPage')
const PastRecordPage = page(() => import('./pages/records'), 'PastRecordPage')
const LeaderboardPage = page(() => import('./pages/leaderboard'), 'LeaderboardPage')
const RankingPage = page(() => import('./pages/ranking'), 'RankingPage')
const AdoptedPage = page(() => import('./pages/assignment'), 'AdoptedPage')
const AssignPage = page(() => import('./pages/assignment'), 'AssignPage')
const RunResultPage = page(() => import('./pages/assignment'), 'RunResultPage')
const SelfRankPage = page(() => import('./pages/survey'), 'SelfRankPage')
const SurveyPage = page(() => import('./pages/survey'), 'SurveyPage')
const EventCreatePage = page(() => import('./pages/event-form'), 'EventCreatePage')
const EventDetailPage = page(() => import('./pages/events'), 'EventDetailPage')
const HelpPage = page(() => import('./pages/help'), 'HelpPage')
const ProfilePage = page(() => import('./pages/profile'), 'ProfilePage')
const TacticBoardPage = page(() => import('./pages/tactics'), 'TacticBoardPage')
const PlayEditorPage = page(() => import('./pages/play-editor'), 'PlayEditorPage')
const RecapPage = page(() => import('./pages/recap'), 'RecapPage')

function RequireAuth() {
  const loggedIn = useIsLoggedIn()
  const loc = useLocation()
  // 시작 안내 중이면 체크리스트에서 들어온 화면의 해야 할 칸을 밝혀 준다
  if (loggedIn) return <><Outlet /><TutorialSpotlight /></>
  // 로그인 전에 연 주소(초대 · 투표 링크)를 맡겨 두고 로그인 뒤 그리로 — 카카오를 다녀와도 남게 localStorage (docs/09 3-1)
  saveReturnTo(loc.pathname + loc.search)
  return <Navigate to="/login" replace />
}
/**
 * 로그인 · 가입 화면의 가드. 로그인이 끝나면(또는 이미 로그인한 채 이 화면을 열면) 여기서 **한 번만** 보낸다 —
 * 로그인 전에 맡겨 둔 주소(초대 · 투표 링크)가 있으면 그리로, 없으면 홈.
 * 화면(LoginPage · SignupPage)이 따로 이동하면 안 된다. React 는 토큰이 바뀐 것을 먼저 그리고 라우터 이동은 전환으로 미루기 때문에
 * 가드의 이동이 뒤늦게 실행돼 화면의 이동을 덮어쓴다 — 전에는 가드가 늘 홈으로 보내서, 이메일로 로그인하면 초대 링크가 사라졌다 (FR-01)
 */
export function GuestOnly() {
  const loggedIn = useIsLoggedIn()
  const nav = useNavigate()
  const dest = useRef<string | null>(null)  // 주소는 한 번 꺼내면 지워진다 — effect 가 다시 돌아도 같은 곳으로 보내게 적어 둔다
  useEffect(() => {
    if (!loggedIn) return
    dest.current ??= takeReturnTo() ?? '/'
    nav(dest.current, { replace: true })
  }, [loggedIn, nav])
  return loggedIn ? null : <Outlet />
}

export default function App() {
  return (
    // 화면 조각을 받는 동안에도 기둥(Screen)은 그려 둔다 — 넓은 화면에서 기둥 바깥이 어두워서, 없으면 화면 전체가 잠깐 어두운 바탕으로 깜빡인다
    <Suspense fallback={<Screen><Spinner page /></Screen>}>
    <Routes>
      <Route path="/auth/kakao/callback" element={<KakaoCallbackPage />} /> {/* 카카오 리다이렉트 (로그인 여부 무관) */}
      <Route path="/password/forgot" element={<ForgotPasswordPage />} />
      <Route path="/password/reset" element={<ResetPasswordPage />} />   {/* 메일 링크 */}
      <Route path="/help" element={<HelpPage />} />                      {/* 도움말 · 문의 (로그인 없이도) */}
      <Route element={<GuestOnly />}>
        <Route path="/login" element={<LoginPage />} />   {/* S-01 */}
        <Route path="/signup" element={<SignupPage />} /> {/* S-02 */}
      </Route>

      <Route element={<RequireAuth />}>
        <Route path="/" element={<HomePage />} />                        {/* S-04 */}
        <Route path="/survey" element={<SurveyPage />} />                {/* S-03 */}
        <Route path="/teams/new" element={<TeamCreatePage />} />         {/* S-05 */}
        <Route path="/teams/join" element={<TeamJoinPage />} />          {/* S-06 */}
        <Route path="/teams/:teamId" element={<TeamDetailPage />} />     {/* S-07 */}
        <Route path="/teams/:teamId/members" element={<MembersPage />} /> {/* S-08 */}
        <Route path="/teams/:teamId/players/:playerId" element={<ManagerOnly title={L('실력 자세히 보기', 'Skill details')}><PlayerDetailPage /></ManagerOnly>} /> {/* S-08 → 실력 지표 */}
        <Route path="/teams/:teamId/records/new" element={<ManagerOnly title={L('지난 기록 추가', 'Add past record')}><PastRecordPage /></ManagerOnly>} />       {/* 지난 기록 추가 */}
        <Route path="/teams/:teamId/leaderboard" element={<LeaderboardPage />} />     {/* 팀 리더보드 */}
        <Route path="/teams/:teamId/recap" element={<RecapPage />} />                 {/* 연말 리캡 */}
        <Route path="/teams/:teamId/self-rank" element={<SelfRankPage />} /> {/* 구 E3 — 팀 가입 직후 */}
        <Route path="/teams/:teamId/events/new" element={<ManagerOnly title={L('일정 만들기', 'Create event')}><EventCreatePage /></ManagerOnly>} /> {/* S-09 */}
        <Route path="/events/:eventId" element={<EventDetailPage />} />       {/* S-10 · S-11 */}
        <Route path="/events/:eventId/edit" element={<ManagerOnly title={L('일정 수정', 'Edit event')}><EventCreatePage /></ManagerOnly>} />  {/* S-09 수정 모드 */}
        <Route path="/teams/:teamId/ranking" element={<ManagerOnly title={L('실력 정렬', 'Skill ranking')}><RankingPage /></ManagerOnly>} />  {/* S-19 */}
        <Route path="/events/:eventId/assign" element={<ManagerOnly title={L('팀 배정', 'Squad split')}><AssignPage /></ManagerOnly>} />  {/* S-12 */}
        <Route path="/assignments/runs/:runId" element={<RunResultPage />} /> {/* S-13 */}
        <Route path="/events/:eventId/assignment" element={<AdoptedPage />} /> {/* S-14 */}
        <Route path="/events/:eventId/quarters" element={<QuartersPage />} /> {/* S-15 */}
        <Route path="/events/:eventId/vote" element={<VotePage />} />         {/* S-16 */}
        <Route path="/tactics/:key" element={<TacticBoardPage />} />         {/* S-29 전술판 */}
        <Route path="/teams/:teamId/plays/new" element={<PlayEditorPage />} />         {/* S-30 전술 편집기 */}
        <Route path="/teams/:teamId/plays/:playId/edit" element={<PlayEditorPage />} /> {/* S-30 고치기 */}
        <Route path="/me" element={<ProfilePage />} />                   {/* S-17 */}
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  )
}
