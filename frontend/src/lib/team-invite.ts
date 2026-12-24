/** 팀 코드 공유 — 팀 상세 · 팀 만들기 · 팀원 관리가 같이 쓴다 */
import { announceShare, shareText } from './kakao'
import { L } from './i18n'

/** 팀 코드 공유 문구 + 가입 링크 (S-06 이 ?code= 로 코드를 미리 채운다) */
const teamInviteText = (name: string, code: string) => ({
  text: L(
    `[HOOPLY] ${name} 팀에 초대해요.\n팀 코드: ${code}\n이 코드를 입력하고 가입해 주세요.`,
    `[HOOPLY] You're invited to join ${name}.\nTeam code: ${code}\nEnter this code to join.`,
  ),
  url: `${window.location.origin}/teams/join?code=${code}`,
})

/** 팀 코드 공유 — 코드 복사 · 카카오톡 공유 결과는 어디서나 토스트로 (lib/kakao) */
export const shareInvite = async (teamName: string, code: string) => { const { text, url } = teamInviteText(teamName, code); announceShare(await shareText(text, url)) }
