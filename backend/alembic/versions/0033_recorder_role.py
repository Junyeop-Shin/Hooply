"""기록원 역할 — team_role_enum 에 RECORDER 를 더한다.

Revision ID: 0033
Revises: 0032
Create Date: 2026-12-24

- 기록원은 팀 배정이 확정된 일정의 경기 기록만 넣는 팀원이다. 남의 실력 지표는 일반 팀원처럼 못 본다
  (서버가 실력을 내려 줄지는 언제나 `role == MANAGER` 로 가르므로, 값이 하나 늘어도 새는 곳이 없다).
- 이미 있는 행은 건드리지 않는다 — 값 하나가 늘 뿐이다.
- 되돌리기: PostgreSQL 은 ENUM 값을 지울 수 없다. 기록원을 일반 팀원으로 돌려놓기만 한다(값은 남는다).
  코드를 0032 때로 되돌려야 하면 **먼저** 이 downgrade(또는 같은 UPDATE)를 돌린다 — 옛 코드는 RECORDER 행을 읽지 못한다.
"""
from collections.abc import Sequence

from alembic import op

revision: str = '0033'
down_revision: str | None = '0032'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # 새 ENUM 값은 추가한 트랜잭션 안에서 쓸 수 없다 — 따로 커밋한다
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE team_role_enum ADD VALUE IF NOT EXISTS 'RECORDER'")


def downgrade() -> None:
    op.execute("UPDATE players SET role = 'PLAYER', role_granted_by = NULL WHERE role = 'RECORDER'")
