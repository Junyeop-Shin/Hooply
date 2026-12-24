"""계정의 언어 — users.locale (ko / en). 설정에서 영어를 고르면 화면 · 서버 문구가 영어로 나온다.

Revision ID: 0032
Revises: 0031
Create Date: 2026-12-21

- 이미 있는 계정은 모두 'ko' 로 채운다(server_default). 값은 CHECK 로 ko · en 만 받는다.
- 되돌리기: 칸 하나를 지우면 끝이다 — 다른 테이블이 이 값을 가리키지 않는다.
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '0032'
down_revision: str | None = '0031'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column('users', sa.Column('locale', sa.String(length=5), server_default='ko', nullable=False))
    op.create_check_constraint('ck_users_locale', 'users', "locale IN ('ko', 'en')")


def downgrade() -> None:
    op.drop_constraint('ck_users_locale', 'users', type_='check')
    op.drop_column('users', 'locale')
