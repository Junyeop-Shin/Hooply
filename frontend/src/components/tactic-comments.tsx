/**
 * 전술 댓글 (docs/07 FR-60, S-29 아래). 팀 안에서 전술 하나에 다는 의견 — "2번 코너가 좁아요" 같은 것.
 * 팀원이면 누구나 읽고 쓴다. 지우기는 쓴 사람과 매니저만.
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, errorMessage } from '../api/client'
import { confirm, toast } from '../store/feedback'
import { tacticCommentsApi } from '../api/tactics'
import { Alert, Button, SectionTitle, Spinner } from './ui'
import { fmtDeadline } from '../lib/format'
import { L, isEn } from '../lib/i18n'

const when = (iso: string) => {
  if (isEn) return fmtDeadline(iso)  // 영어는 "Sep 20, 22:00" (docs/12 §3 날짜)
  const d = new Date(iso)
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function TacticComments({ teamId, playKey }: { teamId: number; playKey: string }) {
  const qc = useQueryClient()
  const key = ['tactics', 'comments', teamId, playKey]
  const list = useQuery({ queryKey: key, queryFn: () => tacticCommentsApi.list(teamId, playKey), retry: false })
  const [text, setText] = useState('')
  const add = useMutation({
    mutationFn: () => tacticCommentsApi.add(teamId, playKey, text),
    onSuccess: () => { setText(''); qc.invalidateQueries({ queryKey: key }) },
    meta: { inlineError: true },  // 입력칸 아래 Alert
  })
  const remove = useMutation({
    mutationFn: (id: number) => tacticCommentsApi.remove(teamId, id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: key }); toast(L('댓글을 삭제했어요.', 'Deleted the comment.')) },
    onError: (e) => toast(errorMessage(e, L('댓글을 삭제하지 못했어요.', "Couldn't delete the comment.")), 'error'),
  })
  if (list.error instanceof ApiError && list.error.status === 403) return null // 팀원이 아니면 숨긴다
  const items = list.data?.items ?? []
  return (
    <section aria-label={L('전술 댓글', 'Play comments')}>
      <SectionTitle>{L('댓글', 'Comments')} {items.length > 0 && <span className="font-normal text-muted">{items.length}</span>}</SectionTitle>
      {list.isLoading ? <Spinner /> : (
        <div className="space-y-2">
          {items.length === 0 && <p className="px-1 text-sm text-muted">{L('아직 댓글이 없어요. 이 전술을 써 보고 느낀 점을 남겨 주세요.', 'No comments yet. Try this play and share what you noticed.')}</p>}
          {items.map((c) => (
            <div key={c.id} className="rounded-2xl border border-line bg-surface px-4 py-3">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-bold text-ink">{c.author_name}{c.mine && <span className="ml-1 font-normal text-muted">{L('(나)', '(you)')}</span>}</span>
                <span className="text-faint">{when(c.created_at)}</span>
                {c.can_delete && (
                  <button
                    type="button" disabled={remove.isPending}
                    onClick={async () => { if (await confirm({ title: L('댓글을 삭제할까요?', 'Delete this comment?'), body: c.body.length > 60 ? `${c.body.slice(0, 60)}…` : c.body, confirmLabel: L('삭제', 'Delete'), danger: true })) remove.mutate(c.id) }}
                    className="-my-2 ml-auto min-h-11 px-2 text-xs text-muted active:text-danger-ink" aria-label={L(`${c.author_name}의 댓글 삭제`, `Delete comment by ${c.author_name}`)}
                  >
                    {L('삭제', 'Delete')}
                  </button>
                )}
              </div>
              <p className="mt-1 whitespace-pre-line break-words text-sm text-ink-2">{c.body}</p>
            </div>
          ))}
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => { e.preventDefault(); if (text.trim()) add.mutate() }}
          >
            <label className="sr-only" htmlFor="tactic-comment">{L('댓글', 'Comment')}</label>
            <textarea
              id="tactic-comment" value={text} onChange={(e) => setText(e.target.value.slice(0, 500))} rows={2}
              placeholder={L('이 전술을 써 본 느낌을 남겨 주세요', 'Share how this play worked for you')} className="placeholder:text-muted min-h-11 flex-1 resize-none rounded-xl border border-line-field bg-surface px-3 py-2.5 text-base outline-none focus:border-brand focus:ring-2 focus:ring-brand/25"
            />
            <Button type="submit" loading={add.isPending} disabled={!text.trim()} className="shrink-0">{L('등록', 'Post comment')}</Button>
          </form>
          {add.isError && <Alert>{errorMessage(add.error, L('댓글을 남기지 못했어요.', "Couldn't post the comment."))}</Alert>}
        </div>
      )}
    </section>
  )
}
