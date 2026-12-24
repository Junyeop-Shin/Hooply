"""서버 코드에 한국어로만 남은 문구를 센다 — 화면 쪽 `frontend/scripts/check-i18n.mjs` 의 짝.

    python -m scripts.check_i18n            파일별 개수
    python -m scripts.check_i18n --list     줄마다 보기
    python -m scripts.check_i18n app/services/event_service.py   고른 파일만

사람에게 보이는 문구는 `L("한국어", "English")` (요청을 처리하는 중에 고른다) 또는 `T("한국어", "English")`
(모듈을 불러올 때 만들어 두는 값 — 내보낼 때 `pick()` 이 고른다)로 적는다 (app/core/i18n.py).
이 스크립트는 그 밖의 자리에 있는 한글 문자열을 "남은 것"으로 센다.

세지 않는 것 — 사람에게 응답으로 나가지 않는 글:
  - 독스트링, 주석
  - API 문서용 설명: `description=` · `summary=` · `title=` · `tags=` · `comment=` · `doc=` · `examples=` · `openapi_examples=` 인자
  - 로그 · 출력: `logger.*(…)` · `log.*(…)` · `logging.*(…)` · `print(…)`
  - 줄 끝에 `# i18n-ok` 를 적은 줄 (한국어 입력을 알아보는 정규식, 한국어로만 저장하는 데이터 등 — 이유를 같이 적는다)
  - `# i18n-off` 주석부터 `# i18n-on` 주석까지의 구간 (API 문서용 표처럼 긴 구간을 통째로 뺄 때)
  - 관리자 콘솔(app/admin) · 스크립트 · 테스트 · 마이그레이션

끝날 때 남은 것이 있으면 종료 코드 1.
"""

from __future__ import annotations

import ast
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HANGUL = re.compile(r"[\u3131-\u318e\uac00-\ud7a3]")
DOC_KWARGS = {"description", "summary", "title", "tags", "comment", "doc", "examples", "openapi_examples", "response_description", "name"}
LOG_NAMES = {"logger", "log", "logging", "_log", "_logger"}
SKIP_DIRS = ("app/admin",)


def _has_hangul(node: ast.AST) -> bool:
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return bool(HANGUL.search(node.value))
    if isinstance(node, ast.JoinedStr):
        return any(_has_hangul(v) for v in node.values)
    return False


def _call_name(call: ast.Call) -> str:
    f = call.func
    if isinstance(f, ast.Name):
        return f.id
    if isinstance(f, ast.Attribute):
        return f.attr
    return ""


def _is_log_call(call: ast.Call) -> bool:
    f = call.func
    if isinstance(f, ast.Name):
        return f.id == "print"
    return isinstance(f, ast.Attribute) and isinstance(f.value, ast.Name) and f.value.id in LOG_NAMES


class Scan(ast.NodeVisitor):
    def __init__(self, lines: list[str]) -> None:
        self.lines = lines
        self.left: list[tuple[int, str]] = []  # 한국어로만 남은 문구
        self.wrong: list[tuple[int, str]] = []  # 영어 자리에 한글
        self._skip: set[int] = set()  # 세지 않을 노드 (id)
        # `# i18n-off` 부터 `# i18n-on` 까지는 통째로 세지 않는다 (API 문서용 표, 한국어 조사 처리 같은 긴 구간)
        self._off: set[int] = set()
        off = False
        for n, line in enumerate(lines, start=1):
            if "i18n-off" in line:
                off = True
            if off:
                self._off.add(n)
            if "i18n-on" in line:
                off = False

    def _mark(self, node: ast.AST) -> None:
        for n in ast.walk(node):
            self._skip.add(id(n))

    def _docstring(self, node: ast.AST) -> None:
        body = getattr(node, "body", None)
        if body and isinstance(body[0], ast.Expr) and isinstance(body[0].value, ast.Constant) and isinstance(body[0].value.value, str):
            self._mark(body[0])

    def visit_Module(self, node: ast.Module) -> None:
        self._docstring(node)
        self.generic_visit(node)

    def visit_ClassDef(self, node: ast.ClassDef) -> None:
        self._docstring(node)
        self.generic_visit(node)

    def visit_FunctionDef(self, node: ast.FunctionDef) -> None:
        self._docstring(node)
        self.generic_visit(node)

    visit_AsyncFunctionDef = visit_FunctionDef

    def visit_Expr(self, node: ast.Expr) -> None:
        # 값으로 쓰이지 않고 혼자 놓인 문자열 = 설명용 글 (속성 독스트링)
        if isinstance(node.value, ast.Constant) and isinstance(node.value.value, str):
            self._mark(node)
        self.generic_visit(node)

    def visit_Call(self, node: ast.Call) -> None:
        name = _call_name(node)
        if name in ("L", "T") and len(node.args) >= 2:
            self._mark(node.args[0])  # 한국어 자리
            if _has_hangul(node.args[1]) and not self._ok(node.args[1].lineno):
                self.wrong.append((node.args[1].lineno, self.lines[node.args[1].lineno - 1].strip()))
            self._mark(node.args[1])
        elif _is_log_call(node):
            self._mark(node)
        for kw in node.keywords:
            if kw.arg in DOC_KWARGS:
                self._mark(kw.value)
        self.generic_visit(node)

    def _ok(self, lineno: int) -> bool:
        return lineno in self._off or "i18n-ok" in self.lines[lineno - 1]

    def visit_Constant(self, node: ast.Constant) -> None:
        if id(node) in self._skip or not isinstance(node.value, str) or not HANGUL.search(node.value):
            return
        end = getattr(node, "end_lineno", node.lineno) or node.lineno
        if any(self._ok(n) for n in range(node.lineno, end + 1)):
            return
        self.left.append((node.lineno, self.lines[node.lineno - 1].strip()))

    def visit_JoinedStr(self, node: ast.JoinedStr) -> None:
        if id(node) in self._skip:
            return
        if _has_hangul(node):
            end = getattr(node, "end_lineno", node.lineno) or node.lineno
            if not any(self._ok(n) for n in range(node.lineno, end + 1)):
                self.left.append((node.lineno, self.lines[node.lineno - 1].strip()))
        # f-문자열 안의 식에 든 문자열은 따로 본다 (조각 자체는 위에서 한 번에 셌다)
        for v in node.values:
            if isinstance(v, ast.FormattedValue):
                self.visit(v.value)


def scan(path: Path) -> Scan:
    text = path.read_text(encoding="utf-8")
    s = Scan(text.splitlines())
    s.visit(ast.parse(text))
    return s


def main(argv: list[str]) -> int:
    show = "--list" in argv
    picked = [a for a in argv if not a.startswith("--")]
    files = [ROOT / p for p in picked] if picked else sorted((ROOT / "app").rglob("*.py"))
    total_left = total_wrong = 0
    rows: list[tuple[int, str]] = []
    for f in files:
        rel = f.relative_to(ROOT).as_posix()
        if any(rel.startswith(d) for d in SKIP_DIRS):
            continue
        s = scan(f)
        if not s.left and not s.wrong:
            continue
        total_left += len(s.left)
        total_wrong += len(s.wrong)
        rows.append((len(s.left), rel))
        if show:
            for n, line in s.left:
                print(f"{rel}:{n}: {line[:140]}")
            for n, line in s.wrong:
                print(f"{rel}:{n}: [영어 자리에 한글] {line[:140]}")
    if not show:
        for n, rel in sorted(rows, reverse=True):
            print(f"{n:5d} {rel}")
    print(f"\n한국어로만 남은 문구 {total_left}곳 (파일 {len(rows)}개) · 영어 자리에 한글 {total_wrong}곳")
    return 1 if total_left or total_wrong else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    raise SystemExit(main(sys.argv[1:]))
