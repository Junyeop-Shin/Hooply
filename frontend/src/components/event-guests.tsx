/**
 * 게스트 등록 · 수정 바텀시트 (F13, guest-feature-spec 6절) — 일정 상세(pages/events)에서 플레이어(S-10)와 매니저(S-11)가 같은 시트를 쓴다.
 */
import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { errorMessage as errMsg } from '../api/client'
import { eventsApi } from '../api/events'
import { POSITIONS, type AttendanceView, type EventGuestInput, type EventGuestUpdate, type GuestSuggestion, type PlayerCard, type Position } from '../api/types'
import { toast } from '../store/feedback'
import { fmtDay } from '../lib/format'
import { useDebounced } from '../lib/typewriter'
import { L, count } from '../lib/i18n'
import { Alert, Avatar, Button, Card, Field, GradeDot, Sheet } from './ui'

/* ---------- 게스트 등록/수정 바텀시트 (S-10 · S-11 공용) ---------- */

/** 이름 비교용 — 공백 · 대소문자 무시 */
const normName = (n: string) => n.replace(/\s+/g, '').toLowerCase()

export function GuestSheet({ eventId, editing, onClose, onDone, showGrade, memberNames }: {
  eventId: number; editing: AttendanceView | null; onClose: () => void; onDone: () => void; showGrade: boolean; memberNames: string[]
}) {
  const [name, setName] = useState(editing?.player.display_name ?? '')
  // 팀원과 이름이 같으면 명단 · 팀 카드 · 쿼터 칸에서 둘이 헷갈린다 — 구분할 이름을 권한다 (docs/09 2-14)
  const clash = name.trim() ? memberNames.find((m) => normName(m) === normName(name)) : undefined
  const [gradeValue, setGradeState] = useState<number | null>(null)
  const [gradeTouched, setGradeTouched] = useState(false)  // 고칠 때 · 다시 초대할 때는 등급을 건드렸을 때만 보낸다 (null = 미지정으로 되돌리기)
  const setGrade = (g: number | null) => { setGradeState(g); setGradeTouched(true) }
  const [height, setHeight] = useState<string>(editing?.player.height_cm ? String(editing.player.height_cm) : '')
  const [pref, setPref] = useState<Position | null>(editing?.player.primary_position ?? null)
  const [playable, setPlayable] = useState<Position[]>(editing?.player.playable_positions ?? [])
  // 팀원이 친구를 부르면 같은 팀 희망이 기본. 매니저가 등록할 때는 기본으로 끈다 — 매니저가 데려온 사람이 아니라 대신 넣어 주는 경우가
  // 대부분이라, 켜 두면 배정 화면 '모두 승인' 에서 매니저 + 게스트 여럿이 한 묶음이 된다 (게스트를 한 팀에 몰지 않는 배정 원칙과 반대, docs/09 2-6)
  const [lock, setLock] = useState<boolean>(editing ? editing.team_lock_request_player_id !== null : !showGrade)
  const [similar, setSimilar] = useState<PlayerCard[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // 자동완성에서 고른 지난 게스트 — 그 기록에 이어 붙인다. "다른 사람이에요" 를 누르면 같은 이름이어도 새 게스트로
  const [reuse, setReuse] = useState<GuestSuggestion | null>(null)
  const [forceNew, setForceNew] = useState(false)
  // 고칠 때: 등급(1~5)은 게스트 행에서 온다 (can_edit 이라 실려 있다). 건드리지 않으면 보내지 않는다
  const grade = gradeTouched ? gradeValue : editing ? (editing.guest_grade ?? null) : gradeValue
  // 남이 초대한 게스트를 다시 부를 때는 정보를 바꿀 수 없다 — 기록만 이어 붙는다 (서버도 무시한다)
  const readOnly = reuse !== null && !reuse.can_edit

  // 이름 자동완성: 팀에 게스트로 왔던 사람 중 이름이 이 글자로 시작하는 사람 (받침 치기 전 "시" 도 "신준엽" 에 걸린다)
  const typed = useDebounced(name.trim(), 200)
  const suggest = useQuery({
    queryKey: ['events', eventId, 'guest-suggest', typed],
    queryFn: () => eventsApi.suggestGuests(eventId, typed),
    enabled: !editing && !reuse && !forceNew && !similar && typed.length > 0,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  })
  const options = !editing && !reuse && !forceNew && name.trim() ? (suggest.data?.items ?? []) : []
  // 이름을 치기 전: 최근에 온 게스트를 체크해 여러 명을 한 번에 — 한 명씩 넣으면 시트가 매번 닫혀 8명에 24번 넘게 눌렀다
  const recent = useQuery({
    queryKey: ['events', eventId, 'guest-suggest', ''],
    queryFn: () => eventsApi.suggestGuests(eventId, '', 20),
    enabled: !editing,
    staleTime: 30_000,
  })
  const [chosen, setChosen] = useState<GuestSuggestion[]>([])
  const toggleChosen = (sg: GuestSuggestion) => setChosen((c) => (c.some((x) => x.player.id === sg.player.id) ? c.filter((x) => x.player.id !== sg.player.id) : [...c, sg]))
  const showRecent = !editing && !name.trim() && (recent.data?.items.length ?? 0) > 0
  const addMany = useMutation({
    // 차례로 보낸다 — 정원 · 대기 순번이 고른 순서대로 정해지게. 하나가 실패하면 거기서 멈추고 넣은 만큼은 남긴다
    mutationFn: async (list: GuestSuggestion[]) => {
      let done = 0
      try {
        for (const sg of list) {
          await eventsApi.registerGuest(eventId, { display_name: sg.player.display_name, existing_player_id: sg.player.id, team_lock_request: lock })
          done += 1
        }
      } catch (e) { throw Object.assign(e as object, { done }) }
      return done
    },
    onSuccess: (n) => { toast(L(`게스트 ${n}명을 추가했어요.`, `Added ${count(n, 'guest')}.`)); onDone() },
    onError: (e) => {
      const done = (e as { done?: number }).done ?? 0
      toast(L(`${done ? `${done}명은 추가했지만 ` : ''}${errMsg(e, '게스트를 추가하지 못했어요.')}`, `${done ? `Added ${count(done, 'guest')}, then stopped. ` : ''}${errMsg(e, "Couldn't add the guest.")}`), 'error')
      if (done) onDone()
    },
  })

  const pick = (sg: GuestSuggestion) => {
    const p = sg.player
    setReuse(sg); setName(p.display_name); setHeight(p.height_cm ? String(p.height_cm) : ''); setPref(p.primary_position); setPlayable(p.playable_positions)
    setGradeState(sg.guest_grade); setGradeTouched(false); setError(null)
  }
  const unpick = () => { setReuse(null); setForceNew(true); setGradeState(null); setGradeTouched(false) }  // 같은 이름의 다른 사람 — 입력은 비우지 않는다
  const onName = (v: string) => { setName(v); setReuse(null); setForceNew(false); setChosen([]) }

  const create = useMutation({
    mutationFn: (extra: Partial<EventGuestInput>) => {
      const reuseId = extra.existing_player_id ?? reuse?.player.id
      const input: EventGuestInput = { display_name: name.trim(), team_lock_request: lock }
      if (!readOnly) {
        // 새 게스트는 전부, 지난 게스트는 바꾼 것만 (등급은 건드렸을 때만 — 비워 보내면 지금 등급이 그대로 남는다)
        Object.assign(input, { height_cm: height ? Number(height) : null, preferred_position: pref, playable_positions: playable })
        if (!reuseId || gradeTouched) input.skill_grade = grade
      }
      if (reuseId) input.existing_player_id = reuseId
      else if (forceNew) input.force_new = true
      return eventsApi.registerGuest(eventId, { ...input, ...extra })
    },
    onSuccess: (r) => (r.kind === 'similar' ? setSimilar(r.similar) : onDone()),
    onError: (e) => setError(errMsg(e, L('등록하지 못했어요.', "Couldn't add the guest."))),
  })
  const update = useMutation({
    mutationFn: () => {
      const patch: EventGuestUpdate = { display_name: name.trim(), preferred_position: pref, playable_positions: playable, team_lock_request: lock }
      if (gradeTouched) patch.skill_grade = grade
      const h = height ? Number(height) : null
      if (h !== (editing!.player.height_cm ?? null)) patch.height_cm = h  // 칸을 비우면 null 로 보내 키를 지운다
      return eventsApi.updateGuest(eventId, editing!.player.id, patch)
    },
    onSuccess: onDone,
    onError: (e) => setError(errMsg(e, L('수정하지 못했어요.', "Couldn't save the changes."))),
  })
  const busy = create.isPending || update.isPending || addMany.isPending
  const many = chosen.length > 0  // 최근 게스트를 골랐다 — 아래 새 게스트 칸은 감춘다

  return (
    <Sheet label={editing ? L('게스트 수정', 'Edit guest') : L('게스트 추가', 'Add guest')} title={editing ? L('게스트 수정', 'Edit guest') : L('게스트 추가', 'Add guest')} onClose={onClose}>
        <p className="mb-4 text-xs text-muted">{editing ? L('이름만 있으면 돼요. 실력을 알면 등급까지 입력해 주세요.', 'A name is enough. If you know their skill, add a grade too.') : L('이름을 치면 전에 왔던 게스트가 아래에 떠요. 처음 온 사람이면 끝까지 입력해 주세요.', 'Type a name and past guests show up below. For someone new, fill in the rest.')}</p>

        {similar ? (
          <div className="space-y-2">
            <Alert kind="info">{L('같은 이름의 게스트가 이미 있어요. 지난번에 온 분이면 골라 주세요.', 'A guest with this name already exists. If this is the same person, pick them.')}</Alert>
            {/* 보내는 동안은 다시 눌러도 무시 — 같은 게스트가 두 번 등록되지 않게 */}
            {similar.map((p) => (
              <Card key={p.id} onClick={() => { if (!busy) create.mutate({ existing_player_id: p.id }) }} className={`flex items-center gap-3 py-3 ${busy ? 'opacity-50' : ''}`}>
                <Avatar name={p.display_name} src={p.profile_image_url} />
                <div className="flex-1"><p className="font-semibold text-ink">{p.display_name}</p><p className="text-xs text-muted">{p.playable_positions.join(' · ') || L('포지션 미입력', 'No position set')}</p></div>
                {showGrade && <GradeDot grade={p.skill_grade} />}
              </Card>
            ))}
            <Button variant="link" full onClick={() => create.mutate({ force_new: true })} loading={busy}>{L('다른 사람이에요 — 새 게스트로 추가', "It's someone else — add as a new guest")}</Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <Field
                label={L('이름', 'Name')} value={name} onChange={(e) => onName(e.target.value)} placeholder={L('게스트 이름을 입력해 주세요', "Enter the guest's name")} maxLength={50} autoFocus
                autoComplete="off" role="combobox" aria-autocomplete="list" aria-expanded={options.length > 0} aria-controls="guest-suggest"
              />
              {clash && !readOnly && (
                <div className="mt-1.5 flex items-center gap-2 rounded-xl bg-warn-soft px-3 py-1.5 text-xs text-warn-ink">
                  <span className="min-w-0 flex-1">{L(`팀원 ${clash}님과 이름이 같아 명단에서 헷갈려요.`, `Same name as member ${clash}, which gets confusing in lists.`)}</span>
                  <button type="button" className="-my-1 min-h-11 shrink-0 font-semibold underline underline-offset-2" onClick={() => onName(`${name.trim()}(G)`)}>{L(`${name.trim()}(G)로 바꾸기`, `Change to ${name.trim()}(G)`)}</button>
                </div>
              )}
              {options.length > 0 && (
                <ul id="guest-suggest" role="listbox" aria-label={L('전에 왔던 게스트', 'Past guests')} className="mt-1 overflow-hidden rounded-xl border border-line bg-surface">
                  {options.map((sg) => (
                    <li key={sg.player.id} role="option" aria-selected={false} className="border-b border-line last:border-b-0">
                      <button type="button" onClick={() => pick(sg)} className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-ink">{sg.player.display_name}</span>
                          <span className="block truncate text-[11px] text-muted">
                            {sg.last_attended ? L(`지난번 ${fmtDay(sg.last_attended)} · ${sg.attended_count}번 왔어요`, `Last came ${fmtDay(sg.last_attended)} · attended ${count(sg.attended_count, 'time')}`) : L('참석 기록 없음', 'No attendance yet')}
                            {sg.player.primary_position ? ` · ${sg.player.primary_position}` : ''}
                            {sg.player.height_cm ? ` · ${sg.player.height_cm}cm` : ''}
                          </span>
                        </span>
                        {showGrade && <GradeDot grade={sg.player.skill_grade} />}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {reuse && (
                <div className="mt-2 flex items-center gap-2 rounded-xl bg-brand-soft px-3 py-2 text-xs text-brand-ink">
                  <span className="min-w-0 flex-1">{reuse.last_attended ? L(`지난번(${fmtDay(reuse.last_attended)})에 온 분의 기록에 이어서 쌓여요.`, `Adds to the record of the guest who came last time (${fmtDay(reuse.last_attended)}).`) : L('전에 등록한 게스트의 기록에 이어서 쌓여요.', "Adds to this past guest's record.")}</span>
                  <button type="button" onClick={unpick} className="-my-2 min-h-11 shrink-0 px-1 font-semibold underline underline-offset-2">{L('다른 사람이에요', "It's someone else")}</button>
                </div>
              )}
              {forceNew && <p className="mt-1 text-[11px] text-muted">{L('같은 이름이어도 새 게스트로 추가해요.', 'Added as a new guest even though the name matches.')}</p>}
              {showRecent && (
                <fieldset className="mt-3">
                  <legend className="mb-1 text-xs font-semibold text-ink">{L('최근에 온 게스트', 'Recent guests')} <span className="font-normal text-muted">{L('· 여러 명 골라 한 번에 추가', '· pick several to add at once')}</span></legend>
                  <div className="max-h-64 overflow-y-auto rounded-xl border border-line">
                    {recent.data!.items.map((sg) => {
                      const on = chosen.some((x) => x.player.id === sg.player.id)
                      return (
                        <label key={sg.player.id} className={`flex min-h-11 items-center gap-2 border-b border-line px-3 py-1.5 last:border-b-0 ${on ? 'bg-brand-soft' : ''}`}>
                          <input type="checkbox" checked={on} onChange={() => toggleChosen(sg)} className="size-5 shrink-0 accent-brand" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-ink">{sg.player.display_name}</span>
                            <span className="block truncate text-[11px] text-muted">{sg.last_attended ? L(`지난번 ${fmtDay(sg.last_attended)} · ${sg.attended_count}번 왔어요`, `Last came ${fmtDay(sg.last_attended)} · attended ${count(sg.attended_count, 'time')}`) : ''}{sg.player.primary_position ? ` · ${sg.player.primary_position}` : ''}</span>
                          </span>
                          {showGrade && <GradeDot grade={sg.player.skill_grade} />}
                        </label>
                      )
                    })}
                  </div>
                </fieldset>
              )}
            </div>
            {readOnly && <Alert kind="info">{L('다른 팀원이 추가했던 게스트라 정보는 그대로 두고 참석만 추가해요. 고칠 게 있으면 매니저에게 알려 주세요.', 'Another member added this guest, so their details stay as they are and only attendance is added. If something needs fixing, tell a manager.')}</Alert>}
            {!many && <>
            <Field label={L('키 (cm, 선택)', 'Height (cm, optional)')} type="text" inputMode="numeric" value={height} onChange={(e) => setHeight(e.target.value.replace(/\D/g, '').slice(0, 3))} placeholder={L('키를 입력해 주세요', 'Enter height')} hint={L('팀 평균 키를 계산할 때만 써요.', 'Only used for the average height of a squad.')} disabled={readOnly} />
            {!readOnly && (
              <div>
                <p className="mb-1.5 text-sm font-medium text-ink">{L('대략적인 실력', 'Rough skill level')} <span className="text-faint">{L('(선택)', '(optional)')}</span></p>
                <div className="grid grid-cols-5 gap-1.5">
                  {[1, 2, 3, 4, 5].map((g) => (
                    <button key={g} type="button" onClick={() => setGrade(grade === g ? null : g)} aria-pressed={grade === g} className={`min-h-11 rounded-xl border text-sm font-bold ${grade === g ? 'border-inverse bg-inverse text-on-inverse' : 'border-line bg-surface text-ink'}`}>{g}</button>
                  ))}
                </div>
                <p className="mt-1 text-[11px] text-muted">
                  {grade === null
                    ? L('비워 두면 팀 평균으로 계산해요. 대략이라도 고르면 팀을 더 고르게 나눌 수 있어요 (1 초보 … 5 최상위).', 'If empty, we use the team average. Even a rough pick makes for more even squads (1 beginner … 5 top).')
                    : L('1 초보 … 5 우리 팀 최상위. 나중에 바꿀 수 있어요.', '1 beginner … 5 top of our team. You can change it later.')}
                </p>
              </div>
            )}
            <fieldset disabled={readOnly} className="space-y-4 disabled:opacity-60">
              <div>
                <p className="mb-1.5 text-sm font-medium text-ink">{L('선호 포지션', 'Preferred position')} <span className="text-faint">{L('(선택)', '(optional)')}</span></p>
                <PosChips value={pref ? [pref] : []} onChange={(v) => { const np = v[v.length - 1] ?? null; setPref(np); if (np && !playable.includes(np)) setPlayable([...playable, np]) }} single />
              </div>
              <div>
                <p className="mb-1.5 text-sm font-medium text-ink">{L('가능 포지션', 'Playable positions')} <span className="text-faint">{L('(선택)', '(optional)')}</span></p>
                <PosChips value={playable} onChange={setPlayable} />
              </div>
            </fieldset>
            </>}
            <label className="flex items-center justify-between rounded-xl bg-surface-2 px-4 py-3">
              <span className="text-sm font-medium text-ink">{L('나와 같은 팀으로 묶어 주세요', 'Keep us on the same squad')}<br /><span className="text-[11px] font-normal text-muted">{L('매니저에게 제안으로 알려요', 'Sent to the manager as a request')}</span></span>
              <input type="checkbox" checked={lock} onChange={(e) => setLock(e.target.checked)} className="size-5 accent-brand" />
            </label>
            {error && <Alert>{error}</Alert>}
            <Button full loading={busy} disabled={!name.trim() && !many} onClick={() => (editing ? update.mutate() : many ? addMany.mutate(chosen) : create.mutate({}))}>
              {editing ? L('저장', 'Save') : many ? L(`게스트 ${chosen.length}명 추가`, `Add ${count(chosen.length, 'guest')}`) : L('게스트 추가', 'Add guest')}
            </Button>
          </div>
        )}
    </Sheet>
  )
}

export function PosChips({ value, onChange, single }: { value: Position[]; onChange: (v: Position[]) => void; single?: boolean }) {
  return (
    <div className="flex gap-1.5">
      {POSITIONS.map((p) => {
        const on = value.includes(p)
        return (
          <button
            key={p}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== p) : single ? [p] : [...value, p])}
            className={`min-h-11 flex-1 rounded-lg border text-sm font-bold ${on ? 'border-inverse bg-inverse text-on-inverse' : 'border-line bg-surface text-ink'}`}
          >
            {p}
          </button>
        )
      })}
    </div>
  )
}
