"""매니저 정렬을 5칸(상 · 중상 · 중 · 중하 · 하)으로 — 같은 칸에 여러 명이 들어가도록 순위 유니크를 푼다.

Revision ID: 0030
Revises: 0029
Create Date: 2026-12-14

- manager_ranking_entries 의 uq_ranking_entries_rank_no 삭제. 새 버전은 rank_no 에 칸 번호(1~5)를 넣는다.
  지난 버전(한 줄 순위)은 그대로 두고, 화면에는 5칸으로 환산해 보여 준다 (ranking_service.tiers_of).
"""
from collections.abc import Sequence

from alembic import op

revision: str = '0030'
down_revision: str | None = '0029'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.drop_constraint('uq_ranking_entries_rank_no', 'manager_ranking_entries', type_='unique')


def downgrade() -> None:
    # 5칸 버전(같은 칸 여러 명)이 저장돼 있으면 실패한다 — 그 버전을 지운 뒤에 되돌린다
    op.create_unique_constraint('uq_ranking_entries_rank_no', 'manager_ranking_entries', ['ranking_id', 'rank_no'])
