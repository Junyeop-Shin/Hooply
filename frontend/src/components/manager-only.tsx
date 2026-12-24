/**
 * 매니저 화면 주소를 팀원이 직접 열었을 때 — 폼 대신 안내 하나 (저장은 어차피 서버가 403 으로 막는다).
 * 팀 화면(:teamId)은 팀의 내 역할로, 일정 화면(:eventId)은 일정의 내 역할로 판단한다. 역할을 아직 모르면 화면을 그대로 그린다
 * (화면이 자기 로딩을 보여 준다 — 스피너가 두 번 돌지 않게).
 */
import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { eventsApi } from '../api/events'
import { teamsApi } from '../api/teams'
import { Alert, Button } from './ui'
import { Content, Screen, TopBar } from './layout'
import { L } from '../lib/i18n'

export function ManagerOnly({ title, children }: { title: string; children: ReactNode }) {
  const { teamId, eventId } = useParams()
  const nav = useNavigate()
  const team = useQuery({ queryKey: ['team', Number(teamId)], queryFn: () => teamsApi.get(Number(teamId)), enabled: !!teamId })
  const ev = useQuery({ queryKey: ['events', Number(eventId)], queryFn: () => eventsApi.get(Number(eventId)), enabled: !teamId && !!eventId })
  const role = teamId ? team.data?.my_role : ev.data?.my_role
  if (!role || role === 'MANAGER') return children
  const back = teamId ? `/teams/${teamId}` : `/events/${eventId}`
  return (
    <Screen>
      <TopBar title={title} back={back} />
      <Content>
        <Alert>{L('매니저만 볼 수 있는 화면이에요.', 'Only managers can see this screen.')}</Alert>
        <Button variant="secondary" full onClick={() => nav(back, { replace: true })}>{teamId ? L('팀 화면으로', 'Go to team') : L('일정으로', 'Go to event')}</Button>
      </Content>
    </Screen>
  )
}
