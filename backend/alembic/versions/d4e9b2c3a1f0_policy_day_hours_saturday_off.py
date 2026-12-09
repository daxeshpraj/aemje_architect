"""policy day_hours and saturday_off_weeks

Revision ID: d4e9b2c3a1f0
Revises: c3f8a1b2d4e5
Create Date: 2026-12-09 17:55:00.000000

- attendancepolicy.day_hours JSON
  default {"MON":8,"TUE":8,"WED":8,"THU":8,"FRI":8,"SAT":4,"SUN":0}
  Existing rows: days in working_days get std_hours, then SAT forced to 4;
  then working_days / std_hours re-derived from day_hours.
- attendancepolicy.saturday_off_weeks JSON array, default []
  (1–5 = nth Saturday of the month is off; future use)
"""

from __future__ import annotations

import json
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "d4e9b2c3a1f0"
down_revision: Union[str, Sequence[str], None] = "c3f8a1b2d4e5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_ALL_DAYS = ("MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN")
_DEFAULT_DAY_HOURS = {
    "MON": 8,
    "TUE": 8,
    "WED": 8,
    "THU": 8,
    "FRI": 8,
    "SAT": 4,
    "SUN": 0,
}


def upgrade() -> None:
    default_hours = json.dumps(_DEFAULT_DAY_HOURS)
    op.add_column(
        "attendancepolicy",
        sa.Column(
            "day_hours",
            sa.JSON(),
            nullable=False,
            server_default=sa.text(f"'{default_hours}'::json"),
        ),
    )
    op.add_column(
        "attendancepolicy",
        sa.Column(
            "saturday_off_weeks",
            sa.JSON(),
            nullable=False,
            server_default=sa.text("'[]'::json"),
        ),
    )

    conn = op.get_bind()
    rows = conn.execute(
        sa.text("SELECT id, working_days, std_hours FROM attendancepolicy")
    ).mappings().all()
    for row in rows:
        wd_raw = row["working_days"]
        if isinstance(wd_raw, str):
            working = json.loads(wd_raw)
        else:
            working = list(wd_raw or [])
        working = [str(d).upper() for d in working]
        std = float(row["std_hours"] or 8)

        day_hours = {d: 0.0 for d in _ALL_DAYS}
        for d in working:
            if d in day_hours:
                day_hours[d] = std
        day_hours["SAT"] = 4.0

        derived_working = [d for d in _ALL_DAYS if float(day_hours[d]) > 0]
        derived_std = max(float(day_hours[d]) for d in _ALL_DAYS) or 8.0

        conn.execute(
            sa.text(
                """
                UPDATE attendancepolicy
                SET day_hours = CAST(:dh AS json),
                    saturday_off_weeks = CAST('[]' AS json),
                    working_days = CAST(:wd AS json),
                    std_hours = :std
                WHERE id = :id
                """
            ),
            {
                "id": row["id"],
                "dh": json.dumps(day_hours),
                "wd": json.dumps(derived_working),
                "std": derived_std,
            },
        )


def downgrade() -> None:
    op.drop_column("attendancepolicy", "saturday_off_weeks")
    op.drop_column("attendancepolicy", "day_hours")
