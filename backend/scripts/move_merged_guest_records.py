"""이미 회원과 합친 게스트의 지난 기록을 회원에게 옮긴다 (0031 이전에 합친 것 — 그때는 포인터만 남겼다).

사용 (DATABASE_URL 은 환경 변수로):
  DATABASE_URL=postgresql+psycopg://... python -m scripts.move_merged_guest_records          → 미리보기(되돌림)
  DATABASE_URL=postgresql+psycopg://... python -m scripts.move_merged_guest_records --apply  → 적용

합치기와 같은 경로(merge_records.move_to_member)라 옮긴 목록이 남고, 나중에 되돌리기(unmerge)도 된다.
여러 번 돌려도 된다 — 이미 옮긴 게스트에게는 옮길 기록이 없다.
"""

from __future__ import annotations

import sys
from collections import Counter

from sqlalchemy import func, select

from app.db.session import SessionLocal, lock_team_stats
from app.models import Player, PlayerMergeMove
from app.services import merge_records, peer_service, rating_service, survey_service


def main(apply: bool) -> None:
    with SessionLocal() as db:
        guests = db.execute(
            select(Player.id, Player.team_id, Player.merged_into_player_id, Player.display_name)
            .where(Player.merged_into_player_id.is_not(None)).order_by(Player.team_id, Player.id)
        ).all()
        teams = sorted({g.team_id for g in guests})
        for tid in teams:
            lock_team_stats(db, tid)
        before = db.scalar(select(func.max(PlayerMergeMove.id))) or 0
        for g in guests:
            merge_records.move_to_member(db, g.id, g.merged_into_player_id)
        names = {g.id: g.display_name for g in guests}
        rows = db.execute(
            select(PlayerMergeMove.guest_player_id, PlayerMergeMove.table_name, PlayerMergeMove.snapshot.is_(None)).where(PlayerMergeMove.id > before)
        ).all()
        for (gid, table, moved), n in sorted(Counter(rows).items()):
            print(f"{names[gid]:6} {table:26} {'옮김' if moved else '겹쳐 지움'} {n}")
        for tid in teams:
            survey_service.recompute_team_priors(db, tid)
            rating_service.recompute_team(db, tid)
            peer_service.recompute_team_chemistry(db, tid)
        if apply:
            db.commit()
            print(f"적용함 — 게스트 {len(guests)}명, 팀 {len(teams)}개")
        else:
            db.rollback()
            print(f"미리보기 — 되돌림 (게스트 {len(guests)}명, 팀 {len(teams)}개)")


if __name__ == "__main__":
    main("--apply" in sys.argv)
