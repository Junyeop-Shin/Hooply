"""일정 정원 · 대기 순번, 사용자 마지막 접속 시각.

Revision ID: 0029
Revises: 0028
Create Date: 2026-12-04

- events.capacity — 정원(선택). 차면 본인 "참석" 은 WAITLIST(대기)가 되고, 참석자가 빠지면 먼저 대기한 사람부터 참석으로 올라간다 (docs/10 F-10)
- attendance_status_enum 에 WAITLIST
- users.last_seen_at — 로그인한 요청이 들어온 마지막 시각(10분 단위로만 갱신). 매니저가 팀원 목록에서 본다 (docs/10 F-9)
"""
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = '0029'
down_revision: str | None = '0028'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # 새 ENUM 값은 추가한 트랜잭션 안에서 쓸 수 없다 — 따로 커밋한다
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE attendance_status_enum ADD VALUE IF NOT EXISTS 'WAITLIST'")
    op.add_column('events', sa.Column('capacity', sa.SmallInteger(), nullable=True))
    op.create_check_constraint('ck_events_capacity', 'events', 'capacity IS NULL OR capacity BETWEEN 1 AND 100')
    op.add_column('users', sa.Column('last_seen_at', sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column('users', 'last_seen_at')
    op.drop_constraint('ck_events_capacity', 'events', type_='check')
    op.drop_column('events', 'capacity')
    # 대기는 참석으로 되돌린다. ENUM 값 자체는 PostgreSQL 이 지울 수 없어 남긴다
    op.execute("UPDATE event_attendances SET status = 'ATTEND' WHERE status = 'WAITLIST'")
