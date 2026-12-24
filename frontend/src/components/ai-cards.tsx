/**
 * 배정 설명 카드 (docs/07 FR-51, S-13 · S-14). 규칙 설명 카드를 대신한다.
 *
 * 화면에 들어오면 바로 AI 설명을 불러와 한 글자씩 보여 준다(useTypewriter). 판단(누가 활약할지 · 누구와 호흡이 좋을지 ·
 * 어떤 역할이 부족한지 · 왜 그 포지션인지)은 서버가 규칙으로 했고 AI 는 문장만 쓴다.
 * AI 를 쓸 수 없거나 실패하면 같은 자리에 기존 규칙 설명(fallbackText)을 "AI" 표시 없이 보여 준다.
 */
import type { ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { assignmentsApi } from '../api/assignments'
import { L } from '../lib/i18n'
import { useDebounced, useTypewriter } from '../lib/typewriter'
import { Card } from './ui'

const AI_NOTE = L('AI가 쓴 설명이에요 · 팀 배정은 앱이 정했어요', 'Written by AI · the squads were split by the app')

function Frame({ ai, title, children }: { ai: boolean; title: string; children: ReactNode }) {
  return (
    <Card className="space-y-2.5 py-3.5">
      <div className="flex items-center gap-2">
        {ai && <span className="flex h-5 items-center rounded-full bg-brand-soft px-1.5 text-[11px] font-black text-brand-ink" aria-hidden="true">AI</span>}
        <p className="text-sm font-bold text-ink">{title}</p>
      </div>
      {children}
    </Card>
  )
}

export function Thinking({ label }: { label: string }) {
  return (
    <p className="flex items-center gap-2 text-sm text-muted" role="status">
      <span className="flex gap-0.5" aria-hidden="true">
        {[0, 150, 300].map((d) => <span key={d} className="size-1.5 animate-bounce rounded-full motion-reduce:animate-none bg-brand" style={{ animationDelay: `${d}ms` }} />)}
      </span>
      {label}
    </p>
  )
}

function Caret({ on }: { on: boolean }) {
  return on ? <span className="ml-0.5 inline-block h-3.5 w-[2px] animate-pulse bg-brand motion-reduce:animate-none align-middle" aria-hidden="true" /> : null
}

function Fallback({ title, text }: { title: string; text: string | null | undefined }) {
  return (
    <Frame ai={false} title={title}>
      <p className="whitespace-pre-line text-sm text-ink-2">{text || L('설명을 불러오지 못했어요.', "Couldn't load the explanation.")}</p>
    </Frame>
  )
}

/** 항목 목록을 섹션별로 타이핑. 섹션 제목은 그 섹션 첫 글자가 나올 때 함께 뜬다 */
export function TypedSections({ sections, note = true }: { sections: { title?: string; items: string[]; tone?: 'lead' | 'warn' | 'caution' }[]; note?: boolean }) {
  const flat = sections.flatMap((s) => s.items)
  const [typed, done] = useTypewriter(flat)
  const lastIdx = typed.reduce((acc, t, k) => (t ? k : acc), 0)
  const starts = sections.map((_, si) => sections.slice(0, si).reduce((a, x) => a + x.items.length, 0))
  return (
    <div className="space-y-2.5">
      {sections.map((s, si) => {
        const start = starts[si]
        const shown = typed.slice(start, start + s.items.length)
        if (!shown.some(Boolean)) return null
        return (
          <div key={si} className={s.tone === 'warn' ? 'rounded-xl bg-warn-soft px-3 py-2' : ''}>
            {s.title && <p className={`mb-1 text-xs font-bold ${s.tone === 'warn' || s.tone === 'caution' ? 'text-warn-ink' : 'text-muted'}`}>{s.title}</p>}
            {s.tone === 'lead' ? (
              <p className="text-[15px] font-semibold leading-snug text-ink">{shown[0]}<Caret on={!done && lastIdx === start} /></p>
            ) : (
              <ul className="space-y-1">
                {shown.map((t, k) => t && (
                  <li key={k} className={`flex gap-1.5 text-sm ${s.tone === 'warn' || s.tone === 'caution' ? 'text-warn-ink' : 'text-ink-2'}`}>
                    {s.tone !== 'warn' && s.tone !== 'caution' && <span className="text-brand-ink" aria-hidden="true">·</span>}
                    <span>{t}<Caret on={!done && lastIdx === start + k} /></span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )
      })}
      {done && note && <p className="text-[11px] text-faint">{AI_NOTE}</p>}
    </div>
  )
}

/** 매니저용 — 후보안 하나. rosterKey 는 명단이 바뀌면 달라지는 값. 선수를 옮기는 동안은 멈췄다가 1.2초 뒤에 새로 부른다 */
export function AiExplainCard({ candidateId, rosterKey, fallbackText }: { candidateId: number; rosterKey: string; fallbackText: string | null }) {
  const qc = useQueryClient()
  const debounced = useDebounced(rosterKey, 1200)
  // 이미 설명을 받아 둔 구성으로 돌아오면(옮겼다가 되돌림) 기다리지 않고 바로 그 설명을 쓴다
  const settled = qc.getQueryData(['ai', 'explain', candidateId, rosterKey]) !== undefined ? rosterKey : debounced
  const q = useQuery({
    queryKey: ['ai', 'explain', candidateId, settled],
    queryFn: () => assignmentsApi.aiExplanation(candidateId),
    staleTime: Infinity, retry: false,
  })
  const d = q.data
  if (q.isError || (d && d.fallback)) return <Fallback title={L('이렇게 배정한 이유', 'Why the squads were split this way')} text={d?.text ?? fallbackText} />
  if (!d || settled !== rosterKey) {
    return <Frame ai title={L('AI 배정 설명', 'AI squad notes')}><Thinking label={settled !== rosterKey ? L('바뀐 구성으로 다시 살펴보고 있어요…', 'Looking again with the changed squads…') : L('AI가 팀 구성을 살펴보고 있어요…', 'AI is looking over the squads…')} /></Frame>
  }
  return (
    <Frame ai title={L('AI 배정 설명', 'AI squad notes')}>
      <TypedSections sections={[
        { items: [d.summary], tone: 'lead' },
        { title: L('활약이 기대돼요', 'Expected to stand out'), items: d.key_players },
        { title: L('호흡이 좋을 조합', 'Pairs that should click'), items: d.chemistry },
        { title: L('부족한 역할', 'Roles in short supply'), items: d.gaps },
        { title: L('경기 중 확인할 점', 'Watch during the game'), items: d.watch_point ? [d.watch_point] : [], tone: 'warn' },
      ]} />
    </Frame>
  )
}

/** 팀원용 — 나에게 맞춘 안내 (왜 이 포지션 · 기대 역할 · 호흡 맞출 동료) */
export function AiMessageCard({ eventId, fallbackText }: { eventId: number; fallbackText: string | null }) {
  const q = useQuery({
    queryKey: ['ai', 'message', eventId],
    queryFn: () => assignmentsApi.aiMessage(eventId),
    staleTime: 5 * 60_000, retry: false,
  })
  const d = q.data
  if (d && !d.in_assignment) return null
  if (q.isError || (d && d.fallback)) return <Fallback title={L('오늘 배정', "Today's squads")} text={d?.text ?? fallbackText} />
  if (!d) return <Frame ai title={L('AI 한마디', 'A note from AI')}><Thinking label={L('AI가 오늘 내 역할을 정리하고 있어요…', 'AI is working out your role for today…')} /></Frame>
  return (
    <Frame ai title={L('AI 한마디', 'A note from AI')}>
      <TypedSections sections={[
        { title: L('왜 이 포지션일까요', 'Why this position'), items: [d.why_position].filter(Boolean) },
        { title: L('오늘 기대하는 역할', 'Your role today'), items: [d.role].filter(Boolean) },
        { title: L('호흡을 맞출 동료', 'Teammate to work with'), items: [d.partner].filter(Boolean) },
      ]} />
    </Frame>
  )
}
