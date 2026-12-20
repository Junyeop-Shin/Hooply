"""docs/architecture.svg 를 만든다 — 서비스 구조 한 장 (웹 앱 · API 서버 · DB · 바깥 서비스 · GitHub Actions).

  cd backend && python -m scripts.make_architecture_svg            # ../docs/architecture.svg 에 쓴다
  cd backend && python -m scripts.make_architecture_svg out.svg    # 다른 곳에 쓴다

좌표를 손으로 맞추지 않고 상자 · 글자 · 화살표를 표로 적어 한 번에 그린다. 구조가 바뀌면(엔드포인트 수 · 계층 · 바깥 서비스)
여기 글자를 고쳐 다시 만든다. PNG(docs/architecture.png)는 이 SVG 를 브라우저에서 2배 크기로 찍은 것이다.
글자색은 옅은 바탕에서도 4.5:1 을 넘게 골랐다(오렌지 글자는 ORANGE_TXT).
"""

import sys
from pathlib import Path
from xml.sax.saxutils import escape

W, H = 1680, 1170
NAVY, ORANGE, INK, MUTED, LINE, CANVAS, CARD = "#0d1a33", "#c24e0e", "#111827", "#4b5563", "#d1d5db", "#f3f4f6", "#ffffff"
SOFT_O, SOFT_B, BAR_ACC = "#fff1e8", "#eef2f7", "#ff8340"
ORANGE_TXT = "#9a3c0b"  # 글자용 — #c24e0e 는 옅은 오렌지 · 회색 바탕 위에서 4.5:1 에 못 미친다 (선 · 테두리는 #c24e0e 그대로)
FONT = "Pretendard, 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif"
out: list[str] = []


def rect(x, y, w, h, fill=CARD, stroke=LINE, r=12, dash=None, sw=1.5):
    d = f' stroke-dasharray="{dash}"' if dash else ""
    out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{d}/>')


def text(x, y, s, size=13, fill=INK, weight=400, anchor="start", mono=False):
    fam = "Consolas, 'Courier New', monospace" if mono else FONT
    out.append(f'<text x="{x}" y="{y}" font-family="{fam}" font-size="{size}" font-weight="{weight}" fill="{fill}" text-anchor="{anchor}">{escape(s)}</text>')


def title_sub(x, y, t, code, subs, tsize=15):
    """굵은 제목 + 옅은 코드 경로 + 설명 줄들"""
    out.append(
        f'<text x="{x}" y="{y}" font-family="{FONT}" font-size="{tsize}" fill="{INK}"><tspan font-weight="700">{escape(t)}</tspan>'
        + (f'<tspan dx="8" font-family="Consolas, monospace" font-size="12.5" fill="{ORANGE_TXT}">{escape(code)}</tspan>' if code else "")
        + "</text>"
    )
    for i, s in enumerate(subs):
        text(x, y + 20 + i * 18, s, 12.5, MUTED)


def panel(x, y, w, h, head, sub):
    rect(x, y, w, h, CANVAS, LINE, 16)
    out.append(f'<path d="M{x},{y + 50} V{y + 16} a16,16 0 0 1 16,-16 H{x + w - 16} a16,16 0 0 1 16,16 V{y + 50} Z" fill="{NAVY}"/>')
    text(x + 20, y + 32, head, 18, "#ffffff", 700)
    text(x + w - 18, y + 31, sub, 12.5, BAR_ACC, 600, "end")


def arrow(d, label=None, lx=0, ly=0, dashed=False, color=NAVY, anchor="middle", label2=None):
    dash = ' stroke-dasharray="6 5"' if dashed else ""
    mk = "arrD" if dashed else "arr"
    out.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="2"{dash} marker-end="url(#{mk})"/>')
    tcolor = ORANGE_TXT if color == ORANGE else color
    if label:
        text(lx, ly, label, 12, tcolor, 600, anchor)
    if label2:
        text(lx, ly + 16, label2, 12, tcolor, 600, anchor)


out.append(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-labelledby="t d">')
out.append('<title id="t">HOOPLY 서비스 아키텍처</title>')
out.append('<desc id="d">브라우저의 웹 앱(Vercel)이 API 서버(Render, FastAPI)를 부르고, API 서버가 PostgreSQL(Neon) · 카카오 · Gemini · Resend 를 쓴다. GitHub Actions 가 검사 · 배포 · 예약 작업을 맡는다.</desc>')
out.append(
    f'<defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="{NAVY}"/></marker>'
    f'<marker id="arrD" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="{ORANGE}"/></marker></defs>'
)
out.append(f'<rect width="{W}" height="{H}" fill="#ffffff"/>')

# ── 머리 ──
text(60, 52, "HOOPLY", 30, NAVY, 800)
text(196, 52, "서비스 아키텍처", 24, INK, 700)
text(60, 78, "농구 동호회 팀 매칭 서비스 · 운영 구성 (2026-12)", 13.5, MUTED)
out.append(f'<line x1="1150" y1="47" x2="1190" y2="47" stroke="{NAVY}" stroke-width="2" marker-end="url(#arr)"/>')
text(1200, 52, "요청 흐름", 12.5, MUTED)
out.append(f'<line x1="1290" y1="47" x2="1330" y2="47" stroke="{ORANGE}" stroke-width="2" stroke-dasharray="6 5" marker-end="url(#arrD)"/>')
text(1340, 52, "배포 · 예약 작업", 12.5, MUTED)
rect(1462, 36, 22, 22, SOFT_O, ORANGE, 5, None, 1.2)
text(1492, 52, "DB 를 모르는 순수 계산", 12.5, MUTED)

# ── 사람 ──
rect(60, 120, 240, 88, CARD, LINE)
title_sub(78, 150, "관리자", "", ["PC 브라우저", "팀 승인 · 원시 데이터 · 지표 보정"])
rect(60, 250, 240, 150, CARD, NAVY, 12, None, 2)
title_sub(78, 282, "매니저 · 팀원", "", ["휴대폰 브라우저 (모바일 웹)", "단톡방에 올라온 링크로 들어온다", "홈 화면에 추가하면 앱처럼 열림", "로그인: 카카오 또는 이메일"], 16)
rect(60, 440, 240, 118, CARD, MUTED, 12, "5 4")
title_sub(78, 470, "게스트", "", ["계정이 없다 — 로그인하지 않는다", "팀원이 이름만으로 등록하고", "배정 · 기록 · 투표의 대상이 된다"])

# ── 웹 앱 ──
FX, FW = 380, 380
panel(FX, 120, FW, 620, "웹 앱", "Vercel · 정적 파일")
fr = [
    (186, 60, "화면", "pages/", ["31개 화면 · 매니저와 팀원의 홈이 다르다"]),
    (254, 60, "공통 부품", "components/", ["버튼 · 시트 · 토스트 · 전술판"]),
    (322, 60, "서버 상태", "TanStack Query", ["캐시 · 다시 받기 · 지난 화면 먼저 보여 주기"]),
    (390, 60, "API 호출", "api/client", ["401 이면 토큰을 갱신하고 한 번 다시 시도"]),
    (458, 60, "로그인 상태", "Zustand", ["토큰 보관 · 여러 탭 사이 맞추기"]),
]
for y, h, t, c, subs in fr:
    rect(FX + 20, y, FW - 40, h)
    title_sub(FX + 36, y + 25, t, c, subs)
rect(FX + 20, 526, FW - 40, 198, SOFT_O, ORANGE, 12, None, 1.2)
title_sub(FX + 36, 552, "브라우저에서 하는 계산", "lib/", ["전술판 단계 재생 · 수비 시뮬레이션", "팀 구성 공유 이미지 (캔버스)", "입력 초안 임시 저장 (쿼터 · 배정 조건 · 전술)", "카카오톡 공유 (SDK → 공유 시트 → 복사)", "", "React 19 · TypeScript · Vite · Tailwind v4"])

# ── API 서버 ──
BX, BW = 840, 460
panel(BX, 120, BW, 620, "API 서버", "Render · FastAPI · 한 대")
rect(BX + 20, 186, 270, 60)
title_sub(BX + 36, 211, "라우터", "api/v1", ["122개 엔드포인트 · 입력 검증 → OpenAPI"])
rect(BX + 300, 186, 140, 60, SOFT_B, NAVY, 12, None, 1.2)
title_sub(BX + 314, 211, "관리자 콘솔", "", ["/admin (SQLAdmin)"])
rect(BX + 20, 254, BW - 40, 60)
title_sub(BX + 36, 279, "권한 의존성", "api/deps", ["로그인 확인 → 팀 · 일정 · 배정안 · 쿼터마다 매니저 / 팀원"])
rect(BX + 20, 322, BW - 40, 78)
title_sub(BX + 36, 347, "서비스", "services/", ["인증 · 팀 · 일정/참석 · 게스트 · 실력 정렬 · 팀 배정", "쿼터 기록 · 투표/통계 · 전술 · AI 설명 — 여기서 커밋한다"])
rect(BX + 20, 408, BW - 40, 104, SOFT_O, ORANGE, 12, None, 1.2)
title_sub(BX + 36, 432, "순수 계산", "", [])
mini = [("배정 탐색", ["2팀 완전 탐색", "3팀 지역 탐색"]), ("실력 재계산", ["기대 마진 대비", "잔차 (Elo)"]), ("전술 적합도", ["역할 7종 점수", "자리 배치 DP"])]
for i, (t, subs) in enumerate(mini):
    mx = BX + 36 + i * 132
    rect(mx, 442, 124, 60, CARD, ORANGE, 8, None, 1)
    text(mx + 10, 460, t, 12.5, INK, 700)
    for j, s in enumerate(subs):
        text(mx + 10, 476 + j * 15, s, 11.5, MUTED)
rect(BX + 20, 520, BW - 40, 60)
title_sub(BX + 36, 545, "AI 가드", "llm/", ["가명 처리 → Gemini → 검사 → 캐시 · 실패하면 규칙 문장"])
rect(BX + 20, 588, BW - 40, 60)
title_sub(BX + 36, 613, "모델 · 마이그레이션", "models/ · alembic", ["SQLAlchemy 2.0 · 서버가 뜰 때 스키마를 스스로 맞춘다"])
rect(BX + 20, 656, BW - 40, 68, SOFT_B, LINE)
title_sub(BX + 36, 681, "공통 기반", "core/", ["설정 · 오류 코드 · 비밀번호 해시/JWT · 요청 제한 · 권한 판단"])

# ── DB ──
DX, DW = 1380, 240
panel(DX, 120, DW, 620, "PostgreSQL", "Neon")
groups = [
    ("계정 · 인증", "users · auth_identities"),
    ("팀 · 참가자", "teams · players (회원+게스트)"),
    ("설문 · 프로필 · 정렬", "player_profiles · rankings"),
    ("일정 · 참석", "events · event_attendances"),
    ("팀 배정", "runs → candidates → slots"),
    ("경기", "quarters · quarter_lineups"),
    ("투표 · 선호 조합", "votes · chemistry_scores"),
    ("전술 · AI 캐시", "team_plays · llm_results"),
]
for i, (t, c) in enumerate(groups):
    y = 186 + i * 67
    rect(DX + 16, y, DW - 32, 59)
    text(DX + 30, y + 25, t, 14, INK, 700)
    text(DX + 30, y + 44, c, 11, MUTED, 400, "start", True)

# ── 바깥 서비스 ──
rect(380, 810, 500, 130, CARD, LINE)
title_sub(398, 838, "카카오", "", ["로그인 (OAuth) — 서버가 인가 코드를 토큰 · 프로필로 바꾼다", "카카오톡 공유 — 브라우저의 SDK 가 직접 부른다", "  초대 링크 · 일정 알리기 · 투표 독려 · 팀 구성 이미지"], 16)
rect(900, 810, 210, 130, CARD, LINE)
title_sub(916, 838, "Google Gemini", "", ["LangChain 으로 호출", "규칙이 정한 사실을", "문장으로만 바꾼다"], 16)
rect(1130, 810, 170, 130, CARD, LINE)
title_sub(1146, 838, "Resend", "", ["메일 발송", "비밀번호 재설정", "링크"], 16)

# ── GitHub ──
rect(60, 1000, 1560, 130, CANVAS, LINE, 16)
text(84, 1040, "GitHub", 20, NAVY, 800)
text(84, 1062, "Actions", 14, MUTED, 600)
text(84, 1100, "main 푸시 = 운영 배포", 12.5, ORANGE_TXT, 700)
gh = [
    (250, 430, "검사 (푸시마다)", ["서버: ruff · alembic check · pytest (실제 Postgres)", "웹: tsc · oxlint · Vitest · 빌드", "흐름: Playwright (모바일 Chromium)"]),
    (700, 370, "배포", ["main → Vercel (웹) · Render (API) 자동 배포", "스키마는 서버가 뜨면서 스스로 올린다", "API 명세는 코드에서 뽑는다 (export_openapi)"]),
    (1090, 510, "예약 작업", ["서버 깨워 두기 — 모임 시간대 10분마다 /health (무료 서버가 잠들지 않게)", "데모 데이터 매주 새로 만들기", "DB 백업 매일 — pg_dump 를 암호화해 30일 보관"]),
]
for x, w, t, subs in gh:
    rect(x, 1016, w, 98)
    title_sub(x + 16, 1042, t, "", subs)

# ── 화살표 ──
arrow("M300,325 H378", "HTTPS", 339, 316)
arrow("M760,216 H838", "REST · JSON", 800, 205, label2=None)
text(800, 236, "Bearer JWT", 12, NAVY, 600, "middle")
arrow("M1300,618 H1378", "SQL", 1339, 609)
arrow("M180,120 V100 H1210 V118", "관리자 콘솔 — 세션 쿠키로 로그인 (ADMIN 계정만)", 700, 93)
arrow("M500,740 V808", "공유 SDK", 510, 780, anchor="start")
arrow("M862,740 V808", "OAuth", 852, 780, anchor="end")
arrow("M1005,740 V808", "가명으로 요청", 1015, 780, anchor="start")
arrow("M1215,740 V808", "메일", 1225, 780, anchor="start")
arrow("M340,1000 V700 H378", "배포", 330, 880, dashed=True, color=ORANGE, anchor="end")
arrow("M1340,1000 V700 H1302", "배포 · 깨우기", 1348, 965, dashed=True, color=ORANGE, anchor="start")
arrow("M1500,1000 V742", "백업 · 데모 갱신", 1510, 880, dashed=True, color=ORANGE, anchor="start")

out.append("</svg>")
target = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[2] / "docs" / "architecture.svg"
target.write_text("\n".join(out) + "\n", encoding="utf-8", newline="\n")
print("written", target, len(out), "elements")
