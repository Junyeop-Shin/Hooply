/** 경기 기록(S-15, pages/quarters)의 "명단에 추가" 패널 — 쿼터 카드(components/quarter-card) 맨 아래에 열린다. */
import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { errorMessageWithDetails as errMsg } from '../api/client'
import { eventsApi } from '../api/events'
import type { PlayerCard } from '../api/types'
import { squadStyle } from '../lib/squads'
import { L } from '../lib/i18n'
import { Badge } from './ui'

/** 명단에 사람 넣기 — 팀 회원·게스트를 어느 팀 명단에 넣을지 고르고, 당일 처음 온 게스트는 여기서 바로 등록한다. 두 팀 공통 */
export function RosterEditor({
  eventId, people, pool, attendIds, squadNos, nameOf, onAdd, removable, onRemove, onError, onGuestAdded,
}: {
  eventId: number
  people: Map<number, PlayerCard>
  pool: Record<number, PlayerCard[]>
  attendIds: number[]
  squadNos: number[]
  nameOf: (sq: number) => string
  onAdd: (sq: number, pid: number) => void
  /** 매니저가 넣었고 아직 어느 쿼터에도 체크되지 않은 사람만 뺄 수 있다 */
  removable: (sq: number, pid: number) => boolean
  onRemove: (sq: number, pid: number) => void
  onError: (m: string) => void
  onGuestAdded: () => void
}) {
  const [q, setQ] = useState('')
  const [guestName, setGuestNameRaw] = useState('')
  // 같은 이름의 지난 게스트가 있으면 새로 만들기 전에 묻는다 — 예전에는 늘 새로 만들어 같은 사람 기록이 둘로 갈라졌다 (docs/09 2-7)
  const [similar, setSimilar] = useState<{ sq: number; people: PlayerCard[] } | null>(null)
  const setGuestName = (v: string) => { setGuestNameRaw(v); setSimilar(null) }
  const inSquad = Object.fromEntries(squadNos.map((sq) => [sq, new Set((pool[sq] ?? []).map((p) => p.id))])) as Record<number, Set<number>>
  const inAny = (pid: number) => squadNos.some((sq) => inSquad[sq].has(pid))
  const attend = new Set(attendIds)
  const rows = [...people.values()]
    .filter((p) => squadNos.some((sq) => !inSquad[sq].has(p.id) || removable(sq, p.id)))
    .filter((p) => !q.trim() || p.display_name.includes(q.trim()))
    // 아직 어느 명단에도 없는 사람(늦게 온 회원·게스트)이 먼저, 그다음 참석 응답자, 그다음 이름순 — 40명에서 자르므로 순서가 중요하다
    .sort((a, b) => Number(inAny(a.id)) - Number(inAny(b.id)) || Number(attend.has(b.id)) - Number(attend.has(a.id)) || a.display_name.localeCompare(b.display_name, 'ko'))
    .slice(0, 40)

  // existing: 고른 지난 게스트(기록을 이어 붙인다) · forceNew: "다른 사람이에요" — 둘 다 없으면 서버가 같은 이름을 찾아 similar 로 돌려준다
  const addGuest = useMutation({
    mutationFn: async ({ sq, existing, forceNew }: { sq: number; existing?: number; forceNew?: boolean }) => {
      const res = await eventsApi.registerGuest(eventId, {
        display_name: guestName.trim(), ...(existing ? { existing_player_id: existing } : {}), ...(forceNew ? { force_new: true } : {}),
      })
      return res.kind === 'registered' ? { sq, player: res.view.player, similar: null } : { sq, player: null, similar: res.similar }
    },
    onSuccess: ({ sq, player, similar: same }) => {
      if (!player) { setSimilar({ sq, people: same ?? [] }); return }
      onAdd(sq, player.id); setGuestName(''); onGuestAdded()
    },
    onError: (e) => onError(errMsg(e, L('게스트를 등록하지 못했어요.', "Couldn't add the guest."))),
  })

  return (
    <div className="space-y-3 rounded-xl bg-surface-2 p-3">
      <p className="text-xs text-muted">{L('넣으면 그 팀 명단에 올라와요. 출전은 위에서 체크해 주세요.', "Adding someone puts them on that squad's roster. Check who played above.")}</p>
      <div>
        <input
          value={q} onChange={(e) => setQ(e.target.value)} placeholder={L('이름으로 찾기', 'Search by name')} aria-label={L('명단에 넣을 사람 찾기', 'Find someone to add to the roster')}
          className="min-h-11 w-full rounded-xl border border-line-field px-3 py-2 text-base"
        />
        <div className="mt-2 max-h-64 space-y-1 overflow-y-auto">
          {rows.map((p) => (
            <div key={p.id} className="flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate text-ink">
                {p.display_name}
                {p.kind === 'GUEST' && <Badge>{L('게스트', 'Guest')}</Badge>}
                {!attend.has(p.id) && <span className="ml-1 text-[11px] text-faint">{L('참석 응답 없음', 'Not marked as going')}</span>}
              </span>
              {squadNos.map((sq) => {
                const already = inSquad[sq].has(p.id)
                const canRemove = already && removable(sq, p.id)
                return (
                  <button
                    key={sq} disabled={already && !canRemove} onClick={() => (canRemove ? onRemove(sq, p.id) : onAdd(sq, p.id))}
                    aria-label={canRemove ? L(`${p.display_name} ${nameOf(sq)} 명단에서 빼기`, `Remove ${p.display_name} from the ${nameOf(sq)} roster`) : undefined}
                    className={`min-h-11 shrink-0 rounded-lg border px-3 text-xs font-semibold ${canRemove ? 'border-danger-line text-danger-ink' : already ? 'border-transparent bg-sunken text-faint' : squadStyle(sq).card}`}
                  >
                    {canRemove ? L(`${nameOf(sq)} 빼기`, `Remove from ${nameOf(sq)}`) : already ? L('있음', 'Added') : `+${nameOf(sq)}`}
                  </button>
                )
              })}
            </div>
          ))}
          {rows.length === 0 && <p className="text-xs text-faint">{L('찾는 사람이 없어요. 아래에서 게스트로 추가해 주세요.', 'No one matches. Add them as a guest below.')}</p>}
        </div>
      </div>
      <div className="border-t border-line pt-3">
        <p className="mb-1 text-xs font-semibold text-ink">{L('처음 온 게스트 추가', 'Add a first-time guest')}</p>
        <div className="flex items-center gap-2">
          <input
            value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder={L('이름', 'Name')} aria-label={L('새 게스트 이름', 'New guest name')}
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-line-field px-3 py-2 text-base"
          />
          {squadNos.map((sq) => (
            <button
              key={sq} disabled={!guestName.trim() || addGuest.isPending} onClick={() => addGuest.mutate({ sq })}
              className={`min-h-11 shrink-0 rounded-lg border px-3 text-xs font-semibold disabled:opacity-40 ${squadStyle(sq).card}`}
            >
              +{nameOf(sq)}
            </button>
          ))}
        </div>
        {similar && (
          <div className="mt-2 space-y-1.5 rounded-xl border border-brand-line bg-surface p-2.5">
            <p className="text-xs font-semibold text-ink">{L('전에 온 같은 이름 게스트가 있어요. 같은 사람인가요?', 'A past guest has the same name. Is this the same person?')}</p>
            {similar.people.map((p) => (
              <button
                key={p.id} type="button" disabled={addGuest.isPending} onClick={() => addGuest.mutate({ sq: similar.sq, existing: p.id })}
                className="flex min-h-11 w-full items-center justify-between rounded-lg border border-line px-3 text-left text-sm"
              >
                <span className="text-ink">{p.display_name} <span className="text-xs text-muted">{[p.primary_position, p.height_cm ? `${p.height_cm}cm` : null].filter(Boolean).join(' · ')}</span></span>
                <span className="text-xs font-semibold text-brand-ink">{L(`이 사람이에요 → ${nameOf(similar.sq)}`, `Same person → ${nameOf(similar.sq)}`)}</span>
              </button>
            ))}
            <button
              type="button" disabled={addGuest.isPending} onClick={() => addGuest.mutate({ sq: similar.sq, forceNew: true })}
              className="min-h-11 w-full rounded-lg text-xs font-semibold text-muted underline"
            >
              {L(`다른 사람이에요 · 새 게스트로 ${nameOf(similar.sq)}에 넣기`, `It's someone else · add to ${nameOf(similar.sq)} as a new guest`)}
            </button>
          </div>
        )}
        <p className="mt-1 text-[11px] text-faint">{L("이 일정 참석자로도 함께 등록돼요. 전에 왔던 게스트는 위 '이름으로 찾기'에서도 찾을 수 있어요.", "They're also added to this event as going. You can find past guests with 'Search by name' above too.")}</p>
      </div>
    </div>
  )
}
