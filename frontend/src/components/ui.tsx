/**
 * 공통 UI 조각. 색 사용 규칙:
 *   primary(court 오렌지) = 화면당 하나뿐인 주요 액션
 *   secondary(navy)      = 보조 액션, 제목
 *   ghost                = 취소·뒤로·거절처럼 눈에 띄지 않아야 하는 액션 (중립 글자)
 *   link                 = 면 없이 글자만 있는 동작 — 무언가를 열거나 바꾼다 ("수정하기" · "코드 재발급"). 오렌지 글자라 버튼인 줄 안다 (docs/11 규칙 9)
 * 터치 영역은 최소 44px (설계서 5.1절).
 */
import { useId, useRef, useState } from 'react'
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react'
import { useModal } from './use-modal'
import { API_ORIGIN } from '../api/client'
import { ROLE_LABEL, type ApprovalStatus, type SkillGrade, type TeamRole, type TeamStatus } from '../api/types'
import { useLoadingMark, useOverlayActive } from '../store/loading'
import { L } from '../lib/i18n'

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'link'
const variants: Record<Variant, string> = {
  primary: 'bg-brand text-on-brand hover:brightness-95 active:brightness-90 shadow-sm',
  // 색은 전용 토큰으로 — 어두운 화면에서 상단 바 색을 그대로 쓰면 바탕과 거의 같아 버튼으로 안 보였다 (docs/10 U-2)
  secondary: 'border border-btn2-line bg-btn2 text-btn2-ink hover:opacity-90 active:opacity-80',
  ghost: 'bg-transparent text-ink-2 hover:bg-sunken',
  danger: 'bg-surface text-danger-ink border border-danger-line hover:bg-danger-soft',
  // 글자 버튼 — 굵은 검정 글자(ghost)는 버튼인지 알기 어려웠다. 줄 안에서 무언가를 열거나 바꾸는 동작은 오렌지 글자로 (docs/11 규칙 9)
  link: 'bg-transparent text-brand-ink hover:bg-brand-soft active:bg-brand-soft',
}

export function Button({
  variant = 'primary',
  full,
  loading,
  className,
  children,
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; full?: boolean; loading?: boolean }) {
  // 꺼진 주 버튼은 반투명 대신 흐린 회색 — 연한 바탕 위 50% 투명 글자는 읽히지 않았다. 처리 중(loading)은 색을 그대로 둔다
  const off = rest.disabled && !loading
  // type 기본값이 'submit' 이면 form 안의 보조 버튼(불러오기 등)이 눌릴 때 폼이 제출된다. 제출 버튼만 type="submit" 을 명시한다
  return (
    <button
      type={type}
      {...rest}
      disabled={rest.disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-xl px-4 font-semibold transition',
        'min-h-11 text-[15px]',
        off ? (variant === 'primary' ? 'cursor-not-allowed bg-sunken text-muted' : 'cursor-not-allowed opacity-50') : variants[variant],
        full && 'w-full',
        className,
      )}
    >
      {loading && <span className="size-4 animate-spin motion-reduce:animate-none rounded-full border-2 border-transparent border-t-current" />}
      {children}
    </button>
  )
}

export function Field({
  label,
  hint,
  error,
  id,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string }) {
  // 라벨은 htmlFor 로, 힌트·오류는 aria-describedby 로 연결한다. 라벨로 감싸면 힌트까지 이름에 섞여
  // 스크린리더가 "제목 (선택) 비워 두면 날짜로 보여요" 를 한 덩어리로 읽는다
  const auto = useId()
  const inputId = id ?? auto
  const descId = `${inputId}-desc`
  const desc = error ?? hint
  return (
    <div className="block">
      <label htmlFor={inputId} className="mb-1.5 block text-sm font-medium text-ink">{label}</label>
      <input
        {...input}
        id={inputId}
        aria-describedby={desc ? descId : undefined}
        aria-invalid={error ? true : undefined}
        className={cx(
          'block w-full rounded-xl border bg-surface px-3.5 py-3 text-base outline-none transition',
          'placeholder:text-faint focus:ring-2 disabled:bg-surface-2 disabled:text-faint',
          error
            ? 'border-danger-line focus:border-danger-ink focus:ring-danger-ink/25'
            : 'border-line-field focus:border-brand focus:ring-brand/25',
          input.className,
        )}
      />
      {desc && <p id={descId} className={cx('mt-1 text-xs', error ? 'text-danger-ink' : 'text-muted')}>{desc}</p>}
    </div>
  )
}

export function Card({ className, children, onClick, label }: { className?: string; children: ReactNode; onClick?: () => void; label?: string }) {
  // 누를 수 있는 카드는 role·tabIndex·Enter/Space 를 붙여 키보드와 스크린리더로도 쓸 수 있게 한다
  return (
    <div
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      aria-label={onClick ? label : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick() } } : undefined}
      className={cx(
        'rounded-2xl border border-line bg-surface p-4',  // B안: 흰 면 · 14px 모서리 · 옅은 선, 그림자 없음 (docs/11 규칙 4)
        onClick && 'cursor-pointer active:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
        className,
      )}
    >
      {children}
    </div>
  )
}

export function Alert({ kind = 'error', children }: { kind?: 'error' | 'info' | 'warn'; children: ReactNode }) {
  const styles = {
    error: 'bg-danger-soft text-danger-ink border-danger-line',
    info: 'bg-info-soft text-info-ink border-info-line',
    warn: 'bg-warn-soft text-warn-ink border-warn-line',
  }[kind]
  return <div role={kind === 'error' ? 'alert' : undefined} className={cx('rounded-xl border px-3.5 py-3 text-sm', styles)}>{children}</div>
}

/** 상태 칩 — 각진 6px (docs/11 규칙 5). `strong` 은 "내가 할 일"(미응답)처럼 눈에 띄어야 하는 것에만 쓴다 */
export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'court' | 'navy' | 'success' | 'warn' | 'strong'; children: ReactNode }) {
  const styles = {
    neutral: 'bg-sunken text-muted',
    court: 'bg-brand-soft text-brand-ink',
    navy: 'bg-info-soft text-info-ink',
    success: 'bg-ok-soft text-ok-ink',
    warn: 'bg-warn-soft text-warn-ink',
    strong: 'bg-inverse text-on-inverse',
  }[tone]
  return <span className={cx('inline-flex shrink-0 items-center rounded-md px-2 py-0.5 text-xs font-bold', styles)}>{children}</span>
}

export function TeamStatusBadge({ status, approval }: { status: TeamStatus; approval?: ApprovalStatus }) {
  if (approval === 'REJECTED') return <Badge>{L('승인 거절', 'Rejected')}</Badge>
  if (approval === 'PENDING') return <Badge tone="warn">{L('승인 대기', 'Pending approval')}</Badge>
  if (status === 'ACTIVE') return <Badge tone="success">{L('운영 중', 'Active')}</Badge>
  if (status === 'PENDING') return <Badge tone="warn">{L('팀원 모으는 중', 'Gathering members')}</Badge>
  return <Badge>{L('보관된 팀', 'Archived team')}</Badge>
}

/**
 * 역할 배지 — 글자 수가 달라도 폭을 같게 해서 옆의 실력 배지가 세로로 정렬되게 한다 (영어 Scorekeeper 만 길어서 늘어난다).
 * 색은 둘뿐: 매니저는 주황, 기록원 · 팀원은 남색 — 기록원은 실력을 못 보는 팀원 쪽 역할이고, 초록은 바로 옆 "운영 중" 배지와 겹친다
 */
export function RoleBadge({ role }: { role: TeamRole }) {
  const styles = role === 'MANAGER' ? 'bg-brand-soft text-brand-ink' : 'bg-info-soft text-info-ink'
  return <span className={cx('inline-flex items-center justify-center rounded-md py-0.5 text-xs font-bold', role === 'RECORDER' ? 'min-w-14 px-1.5' : 'w-14', styles)}>{ROLE_LABEL[role]}</span>
}

/** 실력 등급 원형 배지. 등급 없음 = 데이터 부족 (5.4절 예외 시나리오) */
export function GradeDot({ grade, small }: { grade: SkillGrade | null; small?: boolean }) {
  const tone: Record<SkillGrade, string> = {
    A: 'bg-brand text-on-brand',
    B: 'bg-court-300 text-navy-900',  // 밝은 주황 칩 — 두 모드 모두 글자가 진하다
    C: 'bg-navy-200 text-navy-900',
    D: 'bg-line text-ink-2',
    E: 'bg-sunken text-muted',
  }
  return (
    <span
      role="img" aria-label={grade ? L(`실력 등급 ${grade}`, `Skill grade ${grade}`) : L('실력 정보 없음', 'No skill data')}
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-full font-bold',
        small ? 'size-5 text-[11px]' : 'size-8 text-sm',
        grade ? tone[grade] : 'border border-dashed border-line-strong text-faint',
      )}
    >
      {grade ?? '?'}
    </span>
  )
}

/** 프로필 사진이 있으면 보여 주고, 없거나 불러오지 못하면 이름 첫 글자로 돌아간다 (카카오 CDN 주소는 만료될 수 있다) */
export function Avatar({ name, src, size = 'md' }: { name: string; src?: string | null; size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  const s = { sm: 'size-8 text-xs', md: 'size-10 text-sm', lg: 'size-14 text-lg', xl: 'size-20 text-2xl' }[size]
  // 못 불러온 주소를 기억한다 — 주소가 바뀌면(사진을 새로 올림) 자연히 다시 시도한다
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const failed = failedSrc !== null && failedSrc === src
  // 서버가 주는 주소는 `/api/v1/users/…` 상대경로다. 프론트와 API 도메인이 다르면 API 쪽으로 붙여 준다
  const url = src && !failed ? (src.startsWith('/') ? `${API_ORIGIN}${src}` : src) : null
  return (
    <span className={cx('inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-info-soft font-bold text-info-ink', s)}>
      {url
        ? <img src={url} alt="" className="size-full object-cover" loading="lazy" onError={() => setFailedSrc(src ?? null)} />
        : name.slice(0, 1)}
    </span>
  )
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between px-1">
      <h2 className="text-[15px] font-extrabold text-ink">{children}</h2>
      {action}
    </div>
  )
}

export function EmptyState({ title, desc, action }: { title: string; desc?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-line-strong bg-surface/60 px-6 py-8 text-center">
      <span className="mb-1 h-1 w-8 rounded-full bg-court-300" />
      <p className="font-semibold text-ink">{title}</p>
      {desc && <p className="text-sm text-muted">{desc}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

/** 아래에서 올라오는 시트. 바깥을 누르거나 Esc 로 닫고, 안쪽 스크롤이 끝에 닿아도 뒤 화면이 따라 밀리지 않는다 */
export function Sheet({ label, title, onClose, tall = true, children }: {
  label: string; title: ReactNode; onClose: () => void; tall?: boolean; children: ReactNode
}) {
  const panel = useRef<HTMLDivElement>(null)
  useModal(panel, onClose)
  return (
    <div className="sheet-backdrop fixed inset-0 z-40 flex items-end justify-center bg-black/40" onClick={onClose}>
      <div
        ref={panel} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
        className={cx('sheet-panel safe-bottom w-full max-w-md overflow-y-auto overscroll-contain rounded-t-3xl bg-surface p-5 outline-none', tall ? 'max-h-[90vh]' : 'max-h-[80vh]')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line-strong" />
        <div className="flex items-start justify-between">
          <h3 className="text-lg font-bold text-ink">{title}</h3>
          {/* 보이는 ×는 작게, 누르는 칸은 44px */}
          <button type="button" onClick={onClose} aria-label={L('닫기', 'Close')} className="-mr-2.5 -mt-2.5 flex size-11 shrink-0 items-center justify-center rounded-full text-xl text-faint active:bg-sunken">×</button>
        </div>
        {children}
      </div>
    </div>
  )
}

/**
 * 불러오는 중 — 두 층 (store/loading · components/loading).
 *   <Spinner page />  화면이 통째로 비어 있을 때. 자리만 잡고, 빙글빙글은 LoadingHost 가 화면을 덮고 가운데에 하나 그린다
 *   <Spinner />       섹션 하나만 불러올 때. 그 자리에 작은 링을 그린다 — 이미 보이는 내용은 흐려지지 않는다.
 *                     전체 덮개가 떠 있는 동안(화면 로딩 · 5초 넘긴 느린 로딩)은 숨어서 로딩 표시가 하나만 보인다
 */
export function Spinner({ page = false }: { page?: boolean }) {
  useLoadingMark(page ? 'page' : 'section')
  const covered = useOverlayActive()
  if (page) return <div className="h-24" aria-hidden="true" />
  return (
    <div className="flex justify-center py-6" aria-hidden="true">
      <span className={cx('size-6 animate-spin motion-reduce:animate-none rounded-full border-[3px] border-brand-line border-t-brand', covered && 'invisible')} />
    </div>
  )
}

/** 불러오지 못했을 때 — 빈 화면("일정이 없어요")으로 오해하지 않게 오류와 다시 시도 버튼을 보여 준다 */
export function LoadError({ message = L('불러오지 못했어요.', "Couldn't load."), onRetry, retrying }: { message?: string; onRetry: () => void; retrying?: boolean }) {
  return (
    <Alert>
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 flex-1">{message}</span>
        <button
          type="button" onClick={onRetry} disabled={retrying}
          className="-my-2 -mr-1.5 min-h-11 shrink-0 rounded-lg px-3 text-sm font-semibold underline underline-offset-2 disabled:opacity-50"
        >
          {retrying ? L('다시 불러오는 중…', 'Loading again…') : L('다시 시도', 'Try again')}
        </button>
      </div>
    </Alert>
  )
}
