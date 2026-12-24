/**
 * 시작 안내 문장 — 기능별 첫 안내(TIPS)와 체크리스트를 마친 뒤 보여 주는 흐름표(FLOW). 화면은 components/tutorial.tsx.
 * TIPS 의 키는 서버 tutorial_service.TIP_IDS 와 같아야 한다. help 는 도움말 주제 id (/help#id).
 */
import { L } from './i18n'

export type TipId = 'assign' | 'quarters' | 'vote' | 'adopted' | 'records' | 'tactics'

export const TIPS: Record<TipId, { title: string; lines: string[]; help: string }> = {
  assign: {
    title: L('팀 배정은 이렇게 해요', 'How to split squads'),
    lines: [
      L('아래 "3가지 배정안 만들기"를 누르면 실력 우선 · 친화도 우선 · 종합 세 배정안이 나와요. 하나를 골라 주세요.', 'Tap "Split squads (3 options)" below to get three options: Skill first · Chemistry first · Balanced. Pick one.'),
      L('꼭 같은 팀이어야 하는 사람은 여러 명 골라 "같은 팀으로 묶기"를 눌러 주세요. 이번 일정에만 묶여요.', 'For people who must be on the same squad, select them and tap "Keep together". It applies to this event only.'),
      L('결과 화면에서 사람을 눌러 옮기거나 맞바꾼 뒤 "확정"하면 참석자에게 보여요.', 'On the results screen, tap people to move or swap them, then tap "Confirm" to show the squads to everyone going.'),
    ],
    help: 'assign',
  },
  quarters: {
    title: L('경기 기록은 점수와 뛴 사람만 적어요', 'Record just scores and who played'),
    lines: [
      L('쿼터마다 두 팀 점수와 각 팀에서 뛴 5명만 체크해요. 개인 득점은 적지 않아요.', 'For each quarter, enter both squads\' scores and check the 5 who played on each side. Individual points are not recorded.'),
      L('경기가 끝난 뒤 여러 쿼터를 이어서 적고 한 번에 저장하면 돼요. 저장 전 입력은 이 기기에 남아요.', 'After the game you can enter several quarters in a row and save them at once. Unsaved entries stay on this device.'),
    ],
    help: 'record',
  },
  vote: {
    title: L('다음에 같이 뛰고 싶은 사람을 뽑아요', 'Pick who you\'d play with again'),
    lines: [
      L('우리 팀 · 상대 팀에서 최대 2명씩 골라요. 아무도 안 골라도 돼요. 한 번 제출하면 수정할 수 없어요.', 'Pick up to 2 people each from your squad and the opponents. Picking no one is fine. Once submitted, it can\'t be changed.'),
      L('서로 뽑은 사이는 다음에 팀을 나눌 때 반영하고, 누가 누구를 뽑았는지는 보이지 않아요.', 'People who picked each other are taken into account in the next squad split. Who picked whom is never shown.'),
    ],
    help: 'vote',
  },
  adopted: {
    title: L('이번 배정 결과예요', 'Here are the squads for this event'),
    lines: [
      L('내 팀과 맡을 포지션을 확인해 주세요. 팀원에게는 실력 수치가 보이지 않아요.', 'Check your squad and position. Members never see skill numbers.'),
      L('아래에 팀 명단과, 이 팀에 맞는 추천 전술이 이어져요. 전술마다 막혔을 때의 대안도 있어요.', 'Below are the squad rosters and plays recommended for your squad. Each play also has a fallback for when it\'s stopped.'),
    ],
    help: 'privacy',
  },
  records: {
    title: L('기록 탭에서 볼 수 있는 것', 'What you can see in Records'),
    lines: [
      L('내 추세: 경기마다 뛴 쿼터의 평균 점수 차예요.', 'My trend: your average point difference per quarter played, game by game.'),
      L('이달의 점수 차 순위: 그 달 많이 뛴 사람들의 평균 점수 차 순위예요. 실력이 아니라 그 달의 결과예요.', 'Monthly point difference ranking: average point difference among those who played a lot that month. It shows that month\'s results, not skill.'),
      L('배지: 활동하면 얻어요. 배지를 누르면 다음 단계까지 남은 횟수가 보여요.', 'Badges: earned by being active. Tap a badge to see how many more it takes to reach the next level.'),
    ],
    help: 'records-tab',
  },
  tactics: {
    title: L('전술 탭에서 할 수 있는 것', 'What you can do in Plays'),
    lines: [
      L('전술을 누르면 전술판에서 단계별로 재생돼요. 점선 동그라미는 그 전술이 가정한 상대 수비예요.', 'Tap a play to watch it step by step on the play board. Dashed circles are the defense the play assumes.'),
      L('"새 전술 만들기"로 우리 팀 전술을 직접 그릴 수 있어요. 역할은 움직임을 보고 앱이 정해요.', 'Use "Create a play" to draw your team\'s own plays. The app works out the roles from the movements.'),
      L('매니저가 별표한 전술은 맨 위에 모여요. 팀 배정을 확정하면 일정 화면에서 그날 팀에 맞는 전술을 추천해요.', 'Plays starred by a manager are grouped at the top. Once the squads are confirmed, the event screen recommends plays that fit that day\'s squads.'),
    ],
    help: 'tactics',
  },
}

/** 체크리스트 단계를 눌러 들어간 화면에서 밝게 보여 줄 칸의 말풍선. 칸은 data-tutorial="<단계 키>" 로 표시한다 */
export const SPOTLIGHT: Record<string, { title: string; text: string }> = {
  JOIN_TEAM: { title: L('팀 코드 입력', 'Enter the team code'), text: L("매니저에게 받은 8자리 코드를 입력하고 '가입하기'를 눌러요.", 'Enter the 8-character code from your manager and tap "Join".') },
  CREATE_TEAM: { title: L('팀 이름만 있으면 돼요', 'A team name is all you need'), text: L("팀 이름을 입력하고 '팀 코드 발급받기'를 눌러요. 소개와 홈 코트는 나중에 입력해도 돼요.", 'Enter a team name and tap "Get a team code". You can add a description and home court later.') },
  INVITE: { title: L('이 코드로 팀원을 모아요', 'Gather members with this code'), text: L("'카카오톡 공유'를 누르면 초대 메시지를 만들어요. 5명이 모이고 관리자가 승인하면 일정을 만들 수 있어요.", 'Tap "Share via KakaoTalk" to make an invite message. Once 5 people have joined and an admin approves the team, you can create events.') },
  FIRST_EVENT: { title: L('날짜만 있으면 돼요', 'A date is all you need'), text: L("날짜를 고르고 '등록하고 응답 받기'를 누르면 팀원들에게 참석 응답을 받아요.", 'Pick a date and tap "Create and open responses" to start collecting replies from members.') },
  FIRST_RSVP: { title: L('참석하시나요?', 'Are you going?'), text: L('참석 또는 불참을 눌러 주세요. 마감 전까지는 바꿀 수 있어요.', 'Tap Going or Not going. You can change it until the deadline.') },
}

/** 체크리스트를 다 마친 뒤 "이제 이런 순서로 써요" — 누르는 곳 없이 설명만 */
export const FLOW: Record<'PLAYER' | 'MANAGER', string[]> = {
  PLAYER: [
    L('매니저가 팀을 배정하면 일정 화면에서 내 팀과 포지션을 확인해요.', 'When the manager splits the squads, check your squad and position on the event screen.'),
    L('경기가 끝나면 홈과 팀 화면에 투표 안내가 떠요. 다음에 같이 뛰고 싶은 사람을 골라요.', 'After the game, a vote prompt appears on Home and the Team screen. Pick who you\'d like to play with next time.'),
    L('매니저가 경기 기록을 올리면 기록 탭에서 내 추세와 배지를 볼 수 있어요.', 'Once the manager records the scores, you can see your trend and badges in Records.'),
  ],
  MANAGER: [
    L('참석이 10명 이상이면 일정 화면 아래의 "팀 배정하기"로 팀을 배정해요.', 'With 10 or more going, use "Split squads" at the bottom of the event screen.'),
    L('경기가 끝나면 일정 화면 아래의 "경기 기록하기"로 쿼터마다 점수와 뛴 사람을 적어요.', 'After the game, use "Record scores" at the bottom of the event screen to enter each quarter\'s scores and who played.'),
    L('투표 현황 카드에서 독려 메시지를 카카오톡으로 보낼 수 있어요.', 'From the vote progress card you can send a reminder via KakaoTalk.'),
  ],
}
