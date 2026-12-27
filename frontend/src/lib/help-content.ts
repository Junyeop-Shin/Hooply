/**
 * 도움말 문장 — 기능이 바뀌면 여기만 고친다 (화면은 pages/help.tsx).
 * 규칙은 실제 동작 기준이다. 숫자(10명·5명·30%·8분 등)를 바꾸면 서버·화면 코드와 같이 맞춘다.
 */
import { L } from './i18n'

export const CONTACT_EMAIL = 'sjt015@naver.com'

export interface HelpItem { q: string; a: string[] }
export interface HelpSection { id: string; title: string; manager?: boolean; items: HelpItem[] }

export const HELP_SECTIONS: HelpSection[] = [
  {
    id: 'privacy', title: L('실력과 공개 범위', 'Skill and who can see it'),
    items: [
      { q: L('내 실력은 누가 볼 수 있나요?', 'Who can see my skill?'), a: [
        L('실력은 A~E 다섯 등급으로 나와요. 이 팀 팀원들 사이에서 내 위치예요. 상위 10% A, 다음 20% B, 가운데 40% C, 다음 20% D, 하위 10% E. 내 등급은 내 프로필에서 나만 볼 수 있어요.', 'Skill is shown as five grades, A–E. It is where you stand among this team\'s members: top 10% A, next 20% B, middle 40% C, next 20% D, bottom 10% E. Only you can see your grade, in My profile.'),
        L('다른 팀원의 등급은 보이지 않아요. 매니저만 팀원의 등급과 점수를 볼 수 있어요. 팀을 고르게 나누려면 근거가 필요하기 때문이에요.', 'You can\'t see other members\' grades. Only managers can see members\' grades and scores, because splitting squads evenly needs something to go on.'),
        L('카카오톡으로 보내는 팀 구성 이미지에는 실력 정보가 들어가지 않아요.', 'The squad image sent via KakaoTalk has no skill information in it.'),
      ] },
      { q: L('실력 점수는 어떻게 정해지나요?', 'How is the skill score set?'), a: [
        L('처음에는 가입 설문과 "이 팀에서 내 실력 위치" 답으로 정해요. 매니저가 팀원을 칸에 나눴다면 그것도 반반 섞여요.', 'At first it comes from the sign-up survey and your answer to "My skill level in this team". If a manager has sorted members into tiers, that is mixed in half and half.'),
        L('실력이 달라졌다고 느끼면 내 프로필에서 설문을 다시 할 수 있어요(마지막 설문에서 30일 뒤부터). 꼭 하지 않아도 돼요.', 'If you feel your skill has changed, you can retake the survey from My profile (from 30 days after the last one). You don\'t have to.'),
        L('경기 기록이 쌓이면 조금씩 바뀌어요. 이긴 점수 차를 그대로 쌓지 않고, 같이 뛴 사람과 상대의 실력으로 예상한 점수 차보다 더 내거나 덜 낸 만큼(예상 대비 점수)을 쌓아요. 그래서 강한 팀에 있었다고 점수가 저절로 오르지 않아요.', 'It moves a little as game records build up. It doesn\'t add up the raw winning margin. It adds how far above or below the expected point difference you finished (points vs expected), where the expectation comes from the skill of your teammates and opponents. So being on a strong squad doesn\'t raise your score by itself.'),
        L('팀의 처음 두 일정 기록은 점수에 반영하지 않아요. 모두 처음이라 기록이 들쭉날쭉하기 때문이에요.', 'Records from a team\'s first two events don\'t count toward scores. Everyone is new, so those records are uneven.'),
      ] },
      { q: L('내가 언제 들어왔는지 기록되나요?', 'Is it recorded when I use the app?'), a: [
        L('네. 로그인한 상태로 앱을 쓰면 마지막으로 접속한 시각을 남겨요(10분 단위). 언제 어떤 화면을 봤는지는 남기지 않아요.', 'Yes. While you are logged in, the app keeps the time you were last active (to the nearest 10 minutes). It doesn\'t keep which screens you looked at or when.'),
        L('매니저만 팀원 관리 화면에서 "접속 3일 전"처럼 볼 수 있어요. 안 들어오는 팀원에게 따로 연락할 때 쓰라고 둔 거예요.', 'Only managers see it, on the Manage members screen, as something like "Last seen 3 days ago". It is there so they can reach out to members who haven\'t been around.'),
      ] },
      { q: L('앱을 열면 아래에 "최신 내용 확인 중"이 떠요.', 'When I open the app it says "Checking for updates" at the bottom.'), a: [
        L('서버가 잠에서 깨는 동안(처음 열면 최대 1분) 빈 화면 대신 지난번에 받은 홈 · 일정을 먼저 보여 주고, 그사이 새 내용을 받아 와요. 새 내용이 오면 저절로 바뀌고 알림도 사라져요.', 'While the server wakes up (up to a minute when you first open the app), you see the Home and events from last time instead of a blank screen while fresh data loads. When it arrives, the screen updates by itself and the notice goes away.'),
        L('끝내 받지 못하면 "최신 내용을 불러오지 못했어요 · 지난번 내용이에요"로 바뀌어요. 잠시 뒤 화면을 새로고침해 주세요.', 'If it can\'t load, the notice changes to "Couldn\'t load the latest · showing what you saw last time". Refresh the screen in a moment.'),
        L('지난번 내용은 이 기기에만 남고 일주일이 지나면 쓰지 않아요. 로그아웃하면 지워져요.', 'That saved copy stays only on this device and isn\'t used after a week. Logging out deletes it.'),
      ] },
      { q: L('"이달의 점수 차 순위"(코트 마진)는 실력인가요?', 'Is the "Monthly point difference ranking" (court margin) my skill?'), a: [
        L('아니에요. 그 달에 내가 뛴 쿼터의 평균 점수 차, 즉 그 달의 결과예요. 그래서 팀원 모두가 볼 수 있어요.', 'No. It is the average point difference of the quarters you played that month, which means that month\'s results. That\'s why every member can see it.'),
      ] },
      { q: L('AI 설명은 어떻게 만들어지나요?', 'How are the AI notes made?'), a: [
        L('팀 배정 설명, "AI 한마디", 전술의 "AI 코치", 전술 편집기의 "AI로 이유 설명 받기"는 Google Gemini가 문장을 써요. 누가 활약할지, 누구와 호흡이 좋을지, 어떤 전술이 맞는지, 자리마다 어떤 역할인지는 AI가 아니라 앱(과 매니저)이 먼저 정하고, AI는 그걸 읽기 쉬운 문장으로만 바꿔요.', 'The squad notes, "A note from AI", the "AI coach" for plays and "Explain roles with AI" in the play editor are worded by Google Gemini. Who should stand out, who works well together, which plays fit and what role each spot has are decided first by the app (and the manager), not by AI. AI only turns that into readable sentences.'),
        L('AI에게는 이름 대신 P1, P2 같은 가명만 보내요. 이메일, 연락처, 카카오 정보는 보내지 않아요. 팀원용 안내에는 실력 점수 · 등급도 보내지 않고, 포지션 · 키 · 설문에서 고른 강점만 보내요.', 'AI only receives aliases such as P1 and P2 instead of names. Email, contact details and Kakao information are never sent. For member notes, skill scores and grades are not sent either. Only position, height and the strengths chosen in the survey are.'),
        L('무료 등급 Gemini API를 쓰기 때문에, Google이 보낸 내용과 답을 서비스 개선에 쓸 수 있고 검토자가 읽을 수도 있어요(Gemini API 약관, 2026년 4월 기준). 그래서 가명만 보내요.', 'Because the free tier of the Gemini API is used, Google may use what is sent and the answers to improve its services, and reviewers may read them (Gemini API terms, as of April 2026). That\'s why only aliases are sent.'),
        L('AI가 입력에 없는 사람이나 숫자를 말하거나, 실력 등급 · 순위를 말하면 그 답은 버리고 기본 설명을 보여 줘요. AI가 쓴 글에는 "AI가 쓴 설명이에요"가 붙어요.', 'If AI mentions a person or number that wasn\'t in the input, or talks about skill grades or rankings, that answer is thrown away and the standard explanation is shown. Text written by AI is marked "Written by AI".'),
      ] },
    ],
  },
  {
    id: 'start', title: L('시작하기', 'First steps'),
    items: [
      { q: L('처음에 무엇을 하면 되나요?', 'What do I do first?'), a: [
        L('1. 카카오 또는 이메일로 가입해요.', '1. Sign up with Kakao or email.'),
        L('2. 초대 링크를 받았다면 링크를 열고 "가입하기"를 누르면 팀에 들어가요. 바로 다음 일정에 참석 · 불참을 고를 수 있어요.', '2. If you got an invite link, open it and tap "Join" to join the team. You can reply Going or Not going to the next event right away.'),
        L('3. 실력 · 포지션 설문에 답해요. 2분 정도 걸리고, 팀을 나눌 때 가장 먼저 쓰이는 정보예요. 설문 전에는 팀 평균 실력으로 계산돼요.', '3. Answer the skill and position survey. It takes about 2 minutes and is the first thing used when splitting squads. Until then you are counted at the team\'s average skill.'),
        L('4. 설문을 마치면 "이 팀에서 내 실력 위치"를 한 번 물어봐요. 팀을 고르게 나누는 데 가장 중요한 질문이에요.', '4. After the survey you are asked once for "My skill level in this team". It is the most important question for even squads.'),
        L('5. 초대 링크가 없다면 홈의 "팀 코드로 가입"에 코드를 입력하거나, "팀 만들기"로 직접 만들어요.', '5. Without an invite link, enter a code under "Join with a team code" on Home, or make your own with "Create a team".'),
      ] },
      { q: L('앱처럼 홈 화면에 두고 싶어요.', 'I want it on my home screen like an app.'), a: [
        L('아이폰: Safari로 열고 아래 공유 버튼(네모에 화살표) → "홈 화면에 추가".', 'iPhone: open it in Safari, then the Share button at the bottom (a square with an arrow) → "Add to Home Screen".'),
        L('안드로이드: Chrome으로 열고 오른쪽 위 ⋮ → "홈 화면에 추가"(또는 "앱 설치").', 'Android: open it in Chrome, then ⋮ at the top right → "Add to Home screen" (or "Install app").'),
        L('추가한 아이콘으로 열면 주소창 없이 앱처럼 보여요. 카카오톡 안에서 연 화면에서는 이 메뉴가 없으니, 먼저 "다른 브라우저로 열기"를 눌러 주세요.', 'Opened from that icon, it looks like an app with no address bar. The menu isn\'t available inside KakaoTalk, so tap "Open in another browser" first.'),
      ] },
      { q: L('팀을 만들었는데 일정을 못 만들어요.', 'I created a team but can\'t create events.'), a: [
        L('새 팀은 관리자 승인을 받고, 팀원이 5명 이상 모여야 일정을 만들 수 있어요. 보통 하루 안에 승인하고, 그동안에도 팀원을 모을 수 있어요.', 'A new team needs admin approval and at least 5 members before it can create events. Approval usually takes less than a day, and you can gather members in the meantime.'),
        L('팀 화면의 팀 코드를 복사하거나 카카오톡으로 공유해서 팀원을 초대해 주세요.', 'Invite members by copying the team code on the Team screen or sharing it via KakaoTalk.'),
      ] },
      { q: L('팀 코드를 바꾸고 싶어요.', 'I want to change the team code.'), a: [L('매니저가 팀 관리에서 "코드 재발급"을 누르면 돼요. 재발급하면 예전 코드와 이미 보낸 초대 링크로는 가입할 수 없어요. 제외했던 사람도 새 코드로는 다시 들어올 수 있어요. 한 사람만 돌아오게 하려면 코드를 바꾸지 말고 팀 관리의 "제외한 사람"에서 제외를 해제해 주세요.', 'A manager can tap "Reissue code" in Manage team. After that, the old code and invite links already sent no longer work. People who were removed can also join again with the new code. To let just one person back, leave the code as it is and undo the removal under "Removed people" in Manage team.')] },
      { q: L('시작 안내를 다시 보고 싶어요.', 'I want to see Getting started again.'), a: [
        L('처음 가입하면 "안내를 받을까요?"를 한 번 물어봐요. 받으면 홈 맨 위에 할 일 목록이 생기고, 팀 배정 · 경기 기록처럼 나중에 열리는 기능은 처음 열 때 짧은 안내가 떠요.', 'When you first sign up, you are asked once whether you want to be shown around. If you say yes, a to-do list appears at the top of Home, and features you reach later, such as squad splits and game records, show a short tip the first time you open them.'),
        L('거절했거나 닫았다면 이 도움말 맨 위의 "시작 안내 다시 보기"로 다시 켤 수 있어요.', 'If you declined or closed it, turn it back on with "Restart Getting started" at the top of this Help page.'),
      ] },
    ],
  },
  {
    id: 'events', title: L('일정과 참석', 'Events and replies'),
    items: [
      { q: L('참석 응답은 어떻게 하나요?', 'How do I reply to an event?'), a: [
        L('홈의 "다음 일정" 카드에서 바로 참석 또는 불참을 누르거나, 홈 · 팀 화면의 일정을 열어 골라요. 응답 마감 전까지는 몇 번이든 바꿀 수 있어요.', 'Tap Going or Not going right on the "Next game" card on Home, or open the event from Home or the Team screen. You can change your reply as often as you like until the deadline.'),
        L('매니저가 마감 전에 응답을 먼저 닫을 수도 있어요. 닫힌 뒤에는 매니저에게 말하면 대신 바꿔 줄 수 있어요.', 'A manager may close responses before the deadline. After that, ask a manager and they can change it for you.'),
      ] },
      { q: L('정원이 찼다고 나와요.', 'It says the event is full.'), a: [
        L('매니저가 일정에 정원을 정해 두면, 정원이 찬 뒤에 참석을 누른 사람은 대기가 돼요. 버튼에 "대기 2번"처럼 순번이 보여요.', 'If a manager sets a capacity, anyone who taps Going after it fills up goes on the waitlist. The button shows your place, like "Waitlist #2".'),
        L('참석한 사람이 불참으로 바꾸면 먼저 대기한 사람부터 자동으로 참석이 돼요. 대기 중에 참석을 다시 눌러도 순번은 그대로예요.', 'When someone going switches to Not going, the first person on the waitlist moves to Going automatically. Tapping Going again while you wait doesn\'t change your place.'),
        L('팀원이 데려오는 게스트도 정원에 포함돼요. 매니저는 정원을 넘겨서 참석으로 추가할 수 있어요.', 'Guests brought by members count toward the capacity. Managers can add people as Going beyond the capacity.'),
      ] },
      { q: L('게스트를 데려가고 싶어요.', 'I want to bring a guest.'), a: [
        L('일정 화면의 "게스트 추가"로 팀원 누구나 추가할 수 있어요. 이름만 있으면 되고, 키 · 포지션 · 대략적인 실력을 알면 입력해 주세요.', 'Any member can add one with "Add guest" on the event screen. A name is enough; add height, position and a rough skill level if you know them.'),
        L('"나와 같은 팀으로 묶어 주세요"를 켜면 매니저에게 제안으로 가요. 매니저가 승인해야 묶여요.', 'Turn on "Keep us on the same squad" to send the manager a request. You are kept together only once the manager approves.'),
        L('지난번에 왔던 게스트는 이름을 치면 아래에 떠요. 고르면 기록이 이어져요.', 'Guests who came before show up below as you type the name. Pick one and their record continues.'),
      ] },
    ],
  },
  {
    id: 'assign', title: L('팀 배정', 'Squad split'), manager: true,
    items: [
      { q: L('팀 배정은 어떻게 하나요?', 'How do I split squads?'), a: [
        L('참석이 10명 이상이면 일정 화면에서 "팀 배정하기"를 눌러요. 실력 우선, 친화도 우선, 종합 세 가지 배정안이 나오고 그중 하나를 고르면 돼요.', 'With 10 or more going, tap "Split squads" on the event screen. You get three options (Skill first, Chemistry first and Balanced) and pick one.'),
        L('어느 배정안이든 1번(볼 운반)과 5번(골밑)을 맡을 사람을 각 팀에 먼저 나눠요.', 'In every option, people who can bring the ball up (the 1) and play inside (the 5) are spread across the squads first.'),
        L('친화도 우선은 경기 후 투표에서 서로 "또 같이 뛰고 싶다"고 뽑은 사람을 같은 팀에 두려고 해요.', 'Chemistry first tries to put people who picked each other in the post-game vote on the same squad.'),
      ] },
      { q: L('특정 사람끼리 같은 팀으로 두고 싶어요.', 'I want certain people on the same squad.'), a: [
        L('팀 배정 화면에서 여러 명을 골라 "같은 팀으로 묶기"를 누르면 어떤 배정안을 골라도 같은 팀이 돼요. 묶기는 그 일정에만 적용되고 다음 일정에는 풀려요.', 'On the squad split screen, select several people and tap "Keep together"; they stay on the same squad whichever option you pick. It applies to that event only and is cleared for the next one.'),
        L('게스트를 추가한 사람이 요청한 묶기 제안은 팀 배정 화면 위쪽에 나오고, 하나씩 또는 "모두 승인"으로 받아들일 수 있어요.', 'Keep together requests from members who added a guest appear at the top of the squad split screen. Approve them one by one or with "Approve all".'),
        L('두 팀 사람 수는 먼저 고르게(8:8) 나눠요. 묶음 때문에 그게 안 되면 사람 수가 달라지더라도 묶음을 지키고, 그렇게 나눴다고 알려 드려요. 양 팀이 5명 이상이기만 하면 9:7이든 11:5든 비율은 상관없어요.', 'The two squads are made even in size first (8:8). If Keep together groups make that impossible, the groups are kept even if the sizes differ, and you are told so. As long as both squads have at least 5, any ratio such as 9:7 or 11:5 is fine.'),
      ] },
      { q: L('나온 배정안을 조금 수정하고 싶어요.', 'I want to adjust an option a little.'), a: [
        L('한 사람을 누르면 다른 팀으로 옮기고, 두 팀에서 한 명씩 고르면 맞바꿔요. 3팀이면 한 명을 누른 뒤 옮길 팀을 골라요. 각 팀에는 최소 5명이 남아야 해요.', 'Tap one person to move them to the other squad, or pick one from each squad to swap them. With 3 squads, tap a person and then choose the squad to move them to. Each squad must keep at least 5.'),
        L('"확정"을 누르면 참석자에게 결과가 공개돼요. 그 일정 화면이 곧 배정 결과가 돼서, 팀원은 나뉜 팀과 이 팀에 맞는 추천 전술만 봐요. 팀 명단을 이미지 한 장으로 카카오톡에 보내는 건 매니저가 해요.', 'Tap "Confirm" to show the result to everyone going. The event screen then becomes the split result: members see the squads and the plays recommended for their squad. Sending the rosters to KakaoTalk as a single image is up to the manager.'),
      ] },
      { q: L('참석이 많으면 3팀으로 배정할 수 있나요?', 'Can I make 3 squads when many people come?'), a: [
        L('참석이 16명 이상이면 팀 배정 화면에 "3팀으로 배정"이 보여요. 체크하면 블랙 · 화이트 · 레드 세 팀으로 고르게 나눠요 (21명이면 7명씩).', 'With 16 or more going, "Make 3 squads" appears on the squad split screen. Check it to split evenly into Black, White and Red (7 each for 21 people).'),
        L('세 팀은 조합이 너무 많아 전부 비교할 수는 없어서, 앱이 괜찮은 배정에서 출발해 사람을 맞바꿔 보며 더 고른 배정을 찾아요. 묶기 · 갈라놓기 · 미리 배치는 2팀과 똑같이 지켜요.', 'Three squads have too many combinations to compare them all, so the app starts from a decent split and swaps people to find a more even one. Keep together, Keep apart and Pre-assign are respected just as with 2 squads.'),
        L('경기 기록에서는 쿼터마다 위의 "대진"에서 그 쿼터에 뛴 두 팀을 골라요. 기록 결과는 팀별 쿼터 수 · 득실 · 승패로 보여요.', 'When recording scores, choose the two squads that played each quarter under "Matchup" at the top. Results are shown per squad as quarters played, points for and against, and wins and losses.'),
      ] },
      { q: L('배정 결과의 AI 설명은 무엇인가요?', 'What are the AI notes on the split result?'), a: [
        L('매니저에게는 팀별 특징, 활약이 기대되는 사람, 호흡이 좋을 조합, 부족한 역할을 보여 줘요. 팀원에게는 "AI 한마디"로 왜 이 포지션인지, 오늘 기대하는 역할, 누구와 호흡을 맞추면 좋을지를 알려 줘요.', 'Managers see what each squad is about, who is expected to stand out, pairs that should click and roles in short supply. Members get "A note from AI": why this position, their role today and who to work with.'),
        L('판단은 앱이 하고 AI는 문장만 써요. AI가 답하지 못하면 기본 설명이 대신 나와요. 자세한 내용은 "실력과 공개 범위"의 AI 설명 항목을 봐 주세요.', 'The app makes the judgments and AI only writes the sentences. If AI can\'t answer, the standard explanation is shown instead. For details, see the AI question under "Skill and who can see it".'),
      ] },
    ],
  },
  {
    id: 'tactics', title: L('전술', 'Plays'),
    items: [
      { q: L('전술 탭에는 무엇이 있나요?', 'What is in the Plays tab?'), a: [
        L('앱에 들어 있는 전술 22개를 전술판에서 단계별로 재생해 볼 수 있어요. 픽앤롤 계열(하이 픽앤롤, 혼즈, 스페인 픽앤롤, 피스톨), 슈터를 풀어 주는 전술(플로피, 스태거, 혼즈 플레어, 해머), 컷 · 핸드오프(UCLA 컷, 아이버슨 컷, 핸드오프 위브), 포스트(포스트 엔트리 + 스플릿), 지역 수비 공략 8개(1-3-1 지역 공격, 오버로드, 베이스라인 러너, 스킵 패스 전환, 갭 돌파 킥아웃, 하이-로우, 존 스크린 플레어, 3-2 지역 수비용 2-1-2 코너 엔트리)가 있어요.', 'You can play the app\'s 22 built-in plays step by step on the play board: pick-and-roll plays (High pick and roll, Horns, Spain pick and roll, Pistol), plays that free a shooter (Floppy, Stagger, Horns flare, Hammer), cuts and handoffs (UCLA cut, Iverson cut, Handoff weave), post play (Post entry + split) and 8 zone attacks (1-3-1 zone offense, Overload, Baseline runner, Skip pass reversal, Gap drive and kick, High-low, Zone screen flare, and 2-1-2 corner entry against a 3-2 zone).'),
        L('인바운드 2개(박스 인바운드, 스택 슬립)는 골밑 베이스라인에서 공을 넣을 때 쓰는 전술이라 목록 아래에 따로 있고, 오늘 추천에는 들어가지 않아요. 전술판 위쪽 회색 띠가 코트 밖(베이스라인 뒤)이에요.', 'The 2 inbound plays (Box inbound, Stack slip) are for inbounding from the baseline under the basket, so they sit separately below the list and are not part of the day\'s recommendations. The grey band at the top of the play board is out of bounds (behind the baseline).'),
        L('전술판은 처음 · 이전 · 재생 · 다음 버튼과 속도(1× · 2× · 0.5×)로 봐요. 멈춰 있을 때는 다음에 할 움직임이 화살표로 미리 보여요. 굵은 화살표는 컷, 지그재그는 드리블, 점선은 패스, T자는 스크린이에요.', 'On the play board, use the start, previous, play and next buttons and the speed (1× · 2× · 0.5×). While paused, arrows preview the next movement. A bold arrow is a cut, a zigzag is a dribble, a dashed line is a pass and a T shape is a screen.'),
      ] },
      { q: L('추천 전술은 어떻게 정해지나요?', 'How are plays recommended?'), a: [
        L('팀 배정이 확정되면 그 일정 화면에 팀별 추천이 자동으로 떠요(전술 탭에는 추천 없이 전술 목록만 있어요). 설문 · 키 · 포지션으로 사람마다 역할(볼 핸들러, 슈터, 스크린을 건 뒤 골밑으로 들어가는 사람 등)이 얼마나 맞는지 보고, 전술 자리 5개에 가장 잘 맞게 배치해요.', 'Once the squads are confirmed, recommendations for each squad appear on the event screen automatically (the Plays tab only lists plays, without recommendations). Using the survey, height and position, the app checks how well each person fits each role (ball handler, shooter, a screener who rolls to the rim and so on) and places them on the play\'s 5 spots for the best fit.'),
        L('다섯 자리가 평균적으로 얼마나 잘 맞는지를 100점 만점으로 매겨요. 잘 맞는 정도가 75점 이상인 전술 중 상위 3개만 추천하고, 넘는 전술이 없으면 추천하지 않아요.', 'How well the five spots fit on average is scored out of 100. Only the top 3 plays with a fit of 75 or more are recommended; if none reach that, nothing is recommended.'),
        L('이름 아래 "예비"에 적힌 사람은 같은 팀 5명 중 그 역할도 할 수 있는 사람이에요. 제목 옆 토글을 누르면 "맨투맨 수비"와 "지역 수비"가 번갈아 바뀌고, 상대 수비에 맞는 전술로 추천이 바뀌어요.', 'People listed under "Backup" below a name are others among the 5 who can also play that role. The toggle next to the title switches between "Man-to-man" and "Zone", and the recommendations change to plays that suit that defense.'),
        L('"AI 코치"는 추천 전술이 왜 오늘 팀에 맞는지와 핵심 자리를 문장으로 풀어 줘요. 추천 순서와 자리는 바꾸지 않아요.', '"AI coach" explains in sentences why the recommended plays suit the squad today and which spots are key. It doesn\'t change the order or the spots.'),
        L('전술마다 "막히면" 대안이 있어요. 첫 선택지가 막혔을 때 누구에게 빼면 되는지를 그날 팀원 이름으로 알려 줘요.', 'Each play has an "If covered" fallback. It tells you, using that day\'s players\' names, who to pass to when the first option is taken away.'),
        L('팀 배정이 확정된 일정 화면에도 이 팀에 맞는 추천 전술이 바로 나와요. 팀원은 내 팀 전술만, 매니저는 모든 팀을 봐요. 경기가 끝난 일정에서는 "경기 전 안내"를 펼치면 나와요.', 'On an event with confirmed squads, the plays recommended for the squad are shown right there. Members see their own squad\'s plays; managers see every squad. Once the game has ended, open "Pre-game notes" to see them.'),
      ] },
      { q: L('자리를 바꾸고 싶어요.', 'I want to change who is at which spot.'), a: [
        L('매니저는 전술판에서 동그라미나 자리 목록을 눌러 사람을 바꾸고 저장할 수 있어요. 저장한 배치는 "매니저 배치"로 표시되고, "추천 배치로 되돌리기"로 언제든 돌아갈 수 있어요.', 'On the play board, managers can tap a circle or the list of spots to change the player and save. A saved lineup is marked "Manager lineup", and "Restore recommended lineup" restores the original anytime.'),
      ] },
      { q: L('상대 수비는 어떻게 움직이나요?', 'How does the defense move?'), a: [
        L('전술판의 점선 동그라미(1~5)가 상대 수비예요. 전술마다 어떤 수비를 상대로 짠 것인지 정해져 있고(예: 스페인 픽앤롤은 맨투맨 · 스위치), 전술판 아래에 적혀 있어요. 수비는 그 방식대로 움직여요.', 'The dashed circles (1–5) on the play board are the defense. Each play is drawn against a set defense (for example, Spain pick and roll is against man-to-man with switches), noted below the play board. The defense moves accordingly.'),
        L('맨투맨은 자기 사람과 림 사이에 서고, 공에서 멀수록 안쪽으로 처져서 도와요. 지역 수비(2-3)는 공 쪽으로 쏠리고 공에 가장 가까운 수비가 달려 나가요.', 'In man-to-man, each defender stays between their player and the rim, and sags inside to help the farther they are from the ball. In a zone (2-3), the defense shifts toward the ball and the nearest defender closes out.'),
        L('스위치는 스크린(핸드오프)을 만난 두 수비가 막을 사람을 바꾸는 것이고, 스테이는 스크린에 걸린 수비가 돌아서 자기 사람을 끝까지 따라가는 거예요. 단계 설명 아래 "수비:" 줄에 누가 어떻게 움직였는지 나와요. 슛하는 순간부터 수비는 멈춰요.', 'Switch means the two defenders at a screen (or handoff) trade the players they guard. Stay means the screened defender fights around it and stays with their own player. The "Defense:" line under each step says who moved and how. The defense stops the moment the shot goes up.'),
        L('직접 만드는 전술은 편집기에서 상대 수비와 스크린 대응을 골라요.', 'For plays you create, choose the defense and how it handles screens in the editor.'),
      ] },
      { q: L('우리 팀 전술을 직접 만들 수 있나요?', 'Can we create our own plays?'), a: [
        L('팀원 누구나 전술 탭의 "새 전술 만들기"에서 만들 수 있어요. 수정하거나 삭제하는 건 만든 사람과 매니저만 할 수 있어요. 시작 위치에서 동그라미를 끌어 자리를 잡고 처음 공을 가질 사람을 고른 뒤, 단계를 추가해 "누가 → 무엇을 → 누구에게/어디로" 순서로 누르면 동작이 들어가요.', 'Any member can, with "Create a play" in the Plays tab. Only the creator and managers can edit or delete it. Drag the circles to their starting positions, choose who starts with the ball, then add steps and tap in the order "who → what → to whom/where" to add an action.'),
        L('그리는 동안 앱이 재생할 수 있는지 검사해서, 안 되는 단계와 이유를 알려 줘요(예: 공이 없는 사람은 패스할 수 없어요). 움직임에서 자리마다 역할(볼 핸들러, 슈터 등)도 자동으로 뽑아요.', 'As you draw, the app checks that the play can run and tells you which step doesn\'t work and why (for example, a player without the ball can\'t pass). It also works out each spot\'s role (ball handler, shooter and so on) from the movements.'),
        L('역할은 그린 움직임에 따라 자동으로 정해지고, 자리마다 직접 바꿀 수 있어요. "AI로 이유 설명 받기"를 누르면 역할은 그대로 두고 자리마다 무엇을 하면 되는지 AI가 풀어 줘요. AI에게는 팀원 정보 없이 자리 이름과 동작만 보내요.', 'Roles are set automatically from the movements you draw, and you can change them per spot. Tap "Explain roles with AI" and AI describes what each spot should do, leaving the roles as they are. AI receives only the spots and actions, with no member information.'),
        L('마지막 단계는 슛이나 패스뿐 아니라 이동으로 끝내도 돼요.', 'The last step can end with a move, not just a shot or a pass.'),
        L('저장한 전술은 앱의 전술처럼 추천 후보가 되고, 전술판 · 자리 배치 · AI 코치를 똑같이 쓸 수 있어요.', 'A saved play becomes a candidate for recommendations just like the built-in ones, with the same play board, lineup and AI coach.'),
      ] },
      { q: L('별표는 무엇인가요?', 'What are stars for?'), a: [
        L('매니저가 전술 카드 오른쪽 ☆를 누르면 별표가 달려, 그 전술이 전술 탭 맨 위 "별표 전술"에 모여요. 앱의 전술과 우리 팀 전술 모두 별표를 달 수 있어요. 팀원에게는 별표한 전술에 ★가 보여요.', 'When a manager taps ☆ on the right of a play card, the play is starred and grouped under "Starred plays" at the top of the Plays tab. Both built-in plays and your team\'s plays can be starred. Members see ★ on starred plays.'),
      ] },
      { q: L('전술에 댓글을 남길 수 있나요?', 'Can I comment on a play?'), a: [
        L('전술판 맨 아래에서 팀원 누구나 댓글을 남기고 읽을 수 있어요. 같은 팀 사람에게만 보여요. 내가 쓴 댓글은 내가, 모든 댓글은 매니저가 삭제할 수 있어요.', 'Any member can write and read comments at the bottom of the play board. Only people on the same team see them. You can delete your own comments; managers can delete any.'),
      ] },
    ],
  },
  {
    id: 'record', title: L('경기 기록', 'Game record'), manager: true,
    items: [
      { q: L('경기 기록은 무엇을 적나요?', 'What goes into a game record?'), a: [
        L('끝난 일정 화면의 "경기 기록"에서 쿼터마다 두 팀 점수와 각 팀에서 뛴 5명을 체크해요. 3팀으로 나눈 날은 쿼터마다 뛴 두 팀도 골라요. 쿼터 길이는 기본 8분이고 바꿀 수 있어요.', 'Under "Record scores" on a finished event, enter both squads\' scores for each quarter and check the 5 who played on each side. On days with 3 squads, also choose the two squads that played each quarter. A quarter is 8 minutes by default and can be changed.'),
        L('경기가 끝난 뒤 여러 쿼터를 한 화면에서 이어서 적고 한 번에 저장하면 돼요. 저장 전 입력은 폰에 임시로 남아서 창을 닫아도 잃어버리지 않아요.', 'After the game you can enter several quarters on one screen and save them at once. Unsaved entries are kept on your phone, so closing the window doesn\'t lose them.'),
        L('개인 득점 같은 세부 기록은 적지 않아요. 누가 뛰었는지와 점수만으로 충분해요.', 'Details such as individual points are not recorded. Who played and the scores are enough.'),
      ] },
      { q: L('매니저가 아닌 사람도 기록할 수 있나요?', "Can someone who isn't a manager record games?"), a: [
        L('팀장이 팀 관리에서 팀원 옆 ⋯ → "기록원 지정"을 누르면 그 팀원이 기록원이 돼요. 기록원은 팀 배정이 확정된 일정의 경기 기록을 넣고 고칠 수 있어요. 명단에 없는 사람을 넣거나, 한 쿼터도 안 뛴 참석자를 불참으로 바꾸는 것도요.', 'When the owner taps ⋯ next to a member in Manage team → "Make scorekeeper", that member becomes a scorekeeper. A scorekeeper can enter and edit game records for events whose squads are confirmed, including adding people who aren\'t on the roster and marking people who didn\'t play a quarter as not going.'),
        L('기록원은 팀원들의 실력을 볼 수 없어요. 일정 만들기, 팀 배정, 기록 전체 삭제, 지난 기록 추가는 매니저만 해요.', "A scorekeeper can't see members' skill. Creating events, splitting squads, deleting a whole game record and adding past records are for managers only."),
      ] },
      { q: L('앱을 쓰기 전 모임 기록도 남길 수 있나요?', 'Can I add games from before we used the app?'), a: [L('팀 관리의 "지난 기록 추가"에서 날짜와 참석자를 고르면 경기 기록 화면으로 이어져요. 그날 온 게스트도 이름으로 추가할 수 있어요.', 'Use "Add past record" in Manage team: choose the date and who attended, and you continue to the score entry screen. Guests who came that day can be added by name.')] },
    ],
  },
  {
    id: 'vote', title: L('경기 후 투표', 'Post-game vote'),
    items: [
      { q: L('투표는 언제, 무엇을 하나요?', 'When is the vote, and what do I vote on?'), a: [
        L('일정이 끝나는 시각이 지나면 홈과 팀 화면에 투표 안내가 떠요.', 'Once the event\'s end time has passed, a vote prompt appears on Home and the Team screen.'),
        L('"다음에 같이 뛰고 싶은 사람"을 우리 팀과 상대 팀에서 최대 2명씩 골라요. 아무도 안 골라도 되고, 이유를 함께 고를 수도 있어요.', 'Pick "Who you\'d like to play with next time": up to 2 each from your squad and the opponents. You can pick no one, and you can also choose reasons.'),
        L('서로 뽑은 사이는 다음 팀 배정의 친화도 우선 배정안에 반영해요. 누가 누구를 뽑았는지는 화면에 보이지 않아요.', 'People who picked each other are reflected in the Chemistry first option of the next squad split. Who picked whom is never shown.'),
      ] },
    ],
  },
  {
    id: 'records-tab', title: L('기록 탭', 'Records tab'),
    items: [
      { q: L('기록 탭에는 무엇이 있나요?', 'What is in the Records tab?'), a: [
        L('내 추세: 경기마다 뛴 쿼터의 평균 점수 차를 꺾은선으로 보여 줘요. 점을 누르면 그날 요약이 나와요.', 'My trend: a line chart of your average point difference per quarter played, game by game. Tap a point for that day\'s summary.'),
        L('이달의 점수 차 순위(코트 마진): 그 달에 뛴 쿼터의 평균 점수 차 순위예요. 그 달 팀 전체 쿼터의 30% 이상 뛴 사람만 순위에 오르고, 접어 둘 수 있어요. 새 달이 시작된 뒤 처음 팀 화면을 열면 지난달 최종 순위를 먼저 보여 줘요.', 'Monthly point difference ranking (court margin): ranks the average point difference of the quarters played that month. Only people who played at least 30% of the team\'s quarters that month are ranked, and you can collapse it. The first time you open the Team screen in a new month, last month\'s final ranking is shown first.'),
        L('배지: 팀 가입, 설문, 참석, 출전, 투표 같은 활동으로 얻어요. 출전 · 참석 · 투표 · 동료 지목은 동 → 은 → 금으로 올라가고, 배지를 누르면 단계별로 남은 횟수가 보여요. 실력 배지는 없어요.', 'Badges: earned through activity such as joining a team, the survey, attending, playing and voting. Playing, attending, voting and being picked by teammates go Bronze → Silver → Gold; tap a badge to see what is left for each level. There are no skill badges.'),
        L('"리더보드 더 보기"에서는 참석률과 출전 쿼터 순위를 달별로 볼 수 있어요.', '"See more on the Leaderboard" shows attendance rate and quarters played rankings by month.'),
      ] },
    ],
  },
  {
    id: 'guest', title: L('게스트 기록 합치기', 'Merge guest records'),
    items: [
      { q: L('게스트로 뛰다가 가입했어요. 예전 기록은요?', 'I played as a guest and then signed up. What about my old records?'), a: [
        L('같은 이름의 게스트 기록이 있으면 홈과 팀 화면에 "본인이 맞나요?" 카드가 떠요. "내 기록이 맞아요"를 누르면 매니저에게 알림이 가고, 매니저가 확인하면 게스트 때 기록이 내 계정으로 합쳐져요.', 'If there are guest records under the same name, an "Is this you?" card appears on Home and the Team screen. Tap "Yes, these are mine" and the manager is notified; once they confirm, your guest records are merged into your account.'),
        L('매니저도 팀원 관리의 "게스트 기록 합치기"에서 기록을 합칠 수 있어요. 게스트 때와 가입한 이름이 달라도 "다른 이름으로 합치기"로 합쳐요. 잘못 합쳤으면 같은 곳의 "합친 기록"에서 되돌려요.', 'Managers can also merge records with "Merge guest records" in Manage members. If the guest name differs from the account name, use "Merge under a different name". If a merge was wrong, undo it under "Merged records" in the same place.'),
      ] },
    ],
  },
  {
    id: 'manage', title: L('팀 관리', 'Manage team'), manager: true,
    items: [
      { q: L('매니저는 무엇을 할 수 있나요?', 'What can managers do?'), a: [
        L('팀 화면 오른쪽 위 "팀 관리"에서 팀 정보 수정, 팀 코드 재발급, 팀원 제외를 할 수 있어요. 다른 팀원을 매니저 · 기록원으로 지정하거나 해제하고 팀장을 넘기는 것은 팀장만 할 수 있어요. 매니저는 자기 메뉴에서 스스로 그만둘 수 있어요. 팀원 메뉴의 "포지션 수정"은 이 팀에만 적용돼요.', 'Under "Manage team" at the top right of the Team screen, managers can edit team details, reissue the team code and remove members. Only the owner can make or remove managers and scorekeepers, and transfer ownership. Managers can step down from their own menu. "Edit positions" in a member\'s menu applies to this team only.'),
        L('"실력 정렬"에서 팀원을 A(가장 잘함)~E 다섯 칸에 나누면 설문 결과와 반반 섞여 처음 실력에 반영돼요. 같은 칸은 같은 실력으로 봐요. 저장한 정렬은 "지난 정렬"에서 불러와 다시 저장할 수 있어요. 지난 정렬 뒤에 들어온 사람은 "아직 칸 없음"에 따로 있고, 칸에 넣은 사람만 저장돼요.', 'In "Skill ranking", sort members into five tiers from A (strongest) to E; it is mixed half and half with the survey to set starting skill. People in the same tier count as the same skill. A saved ranking can be loaded from "Past rankings" and saved again. People who joined after the last ranking sit apart under "No tier yet", and only people placed in a tier are saved.'),
        L('팀원 옆 ⋯ → "실력 보기"에서 그 사람 점수가 왜 그렇게 나왔는지 근거를 볼 수 있어요.', 'Tap ⋯ next to a member → "View skill" to see what their score is based on.'),
        L('응답을 받는 일정 화면의 "카카오톡으로 일정 알리기"로 날짜 · 장소 · 응답 현황과 일정 주소를 단톡방에 보낼 수 있어요. 아직 응답 안 한 팀원이 10명 이하면 이름도 함께 적혀요.', 'On an event that is open for replies, "Send event via KakaoTalk" sends the date, venue, reply count and event link to your group chat. If 10 or fewer members haven\'t replied, their names are included.'),
      ] },
    ],
  },
  {
    id: 'account', title: L('계정', 'Account'),
    items: [
      { q: L('프로필과 로그인 설정은 어디서 바꾸나요?', 'Where do I change my profile and login settings?'), a: [
        L('내 프로필에서 사진, 이름 · 닉네임 · 키, 포지션을 바꿀 수 있어요. 카카오로 가입했다면 키를 여기서 입력해 주세요. 이메일로 가입했다면 비밀번호를 바꾸고 카카오 로그인을 연결할 수도 있어요.', 'In My profile you can change your photo, name, nickname, height and positions. If you signed up with Kakao, enter your height here. If you signed up with email, you can also change your password and connect Kakao login.'),
        L('팀이 둘 이상이면 홈의 내 팀 목록에서 "기본 팀으로"를 눌러 먼저 보여 줄 팀을 정해요.', 'With two or more teams, tap "Make default" in My teams on Home to choose which team shows first.'),
        L('비밀번호를 잊었다면 로그인 화면의 "비밀번호 찾기"로 재설정 메일을 받아요.', 'If you forgot your password, use "Forgot password" on the login screen to get a reset email.'),
        L('한 번 로그인하면 60일 동안 유지돼요. 그 안에 앱을 열면 그때부터 다시 60일이에요.', 'A login lasts 60 days. Opening the app within that time starts another 60 days.'),
      ] },
      { q: L('팀을 나가거나 계정을 삭제하고 싶어요.', 'I want to leave a team or delete my account.'), a: [
        L('팀 나가기: 팀 화면 팀원 탭 맨 아래에 있어요. 기록은 남고, 팀 코드로 다시 들어올 수 있어요.', 'Leave team: at the bottom of the Members tab on the Team screen. Your records stay, and you can rejoin with the team code.'),
        L('계정 삭제: 내 프로필 맨 아래에 있어요. 본인 확인을 위해 비밀번호를 한 번 더 입력해요(카카오로만 로그인하는 계정은 "삭제"라고 입력해요). 이메일 · 이름 · 사진이 삭제되고, 경기 기록은 "탈퇴한 회원"으로 남아요. 팀에 다른 사람이 있는데 내가 유일한 매니저라면 먼저 다른 사람에게 매니저를 넘겨야 해요.', 'Delete account: at the bottom of My profile. To confirm it\'s you, you enter your password once more (accounts that only sign in with Kakao type "delete" instead). Your email, name and photo are deleted, and your game records remain under a deleted member\'s name. If the team has other people and you are its only manager, make someone else a manager first.'),
      ] },
    ],
  },
]
