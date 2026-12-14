"""게스트 → 회원 병합 때 옮긴 기록 목록 — 합치면 지난 기록까지 회원에게 옮기고, 되돌리면 이 목록대로 돌려준다.

Revision ID: 0031
Revises: 0030
Create Date: 2026-12-14

- player_merge_moves: (guest_player_id, table_name, column_name, row_id) 옮긴 행. snapshot 이 있으면 지운 행의 원래 모습.
- 이미 합친 게스트의 기록은 scripts/move_merged_guest_records.py 로 한 번 옮긴다.
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = '0031'
down_revision: str | None = '0030'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table('player_merge_moves',
    sa.Column('id', sa.BigInteger(), autoincrement=True, nullable=False),
    sa.Column('guest_player_id', sa.BigInteger(), nullable=False),
    sa.Column('table_name', sa.String(length=40), nullable=False),
    sa.Column('column_name', sa.String(length=40), nullable=False),
    sa.Column('row_id', sa.BigInteger(), nullable=False),
    sa.Column('snapshot', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['guest_player_id'], ['players.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_player_merge_moves_guest_player_id'), 'player_merge_moves', ['guest_player_id'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_player_merge_moves_guest_player_id'), table_name='player_merge_moves')
    op.drop_table('player_merge_moves')
