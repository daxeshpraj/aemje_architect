"""Attendance report helpers (pure + Excel). No DB schema changes."""

from __future__ import annotations

import io
from datetime import date, datetime, timedelta
from typing import Any, Iterable, List, Optional, Sequence

import pandas as pd
from fastapi import Response
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter

from attendance.service import derive_working_days_and_std, hours_for_date


def working_days_fraction(
    policy: Any,
    start: date,
    end: date,
    holiday_dates: set,
) -> float:
    """Sum of hours_for_date / std_hours over [start, end] (Sat half-day = 0.5 when 4/8)."""
    _, std = derive_working_days_and_std(getattr(policy, "day_hours", None) or {})
    if std <= 0:
        std = 8.0
    total = 0.0
    cursor = start
    while cursor <= end:
        hrs = hours_for_date(policy, cursor, holiday_dates=holiday_dates)
        if hrs > 0:
            total += float(hrs) / float(std)
        cursor += timedelta(days=1)
    return round(total, 4)


def iter_dates(start: date, end: date) -> Iterable[date]:
    cursor = start
    while cursor <= end:
        yield cursor
        cursor += timedelta(days=1)


def excel_response(
    rows: Sequence[dict],
    columns: List[tuple[str, str]],
    *,
    filename: str,
    date_cols: Optional[Sequence[str]] = None,
    datetime_cols: Optional[Sequence[str]] = None,
) -> Response:
    """Build an .xlsx Response with bold header and typed date/time cells.

    columns: list of (field_key, header_label)
    """
    date_cols = set(date_cols or ())
    datetime_cols = set(datetime_cols or ())
    data = []
    for row in rows:
        item = {}
        for key, _label in columns:
            val = row.get(key)
            if key in date_cols and val is not None:
                if isinstance(val, str):
                    val = date.fromisoformat(val[:10])
            elif key in datetime_cols and val is not None:
                if isinstance(val, str):
                    raw = val.replace("Z", "+00:00") if val.endswith("Z") else val
                    try:
                        val = datetime.fromisoformat(raw)
                        if val.tzinfo is not None:
                            val = val.replace(tzinfo=None)
                    except ValueError:
                        pass
            item[key] = val
        data.append(item)

    headers = [label for _k, label in columns]
    keys = [k for k, _l in columns]
    df = pd.DataFrame(data, columns=keys)
    df.columns = headers

    buf = io.BytesIO()
    with pd.ExcelWriter(buf, engine="openpyxl") as writer:
        df.to_excel(writer, index=False, sheet_name="Report")
        ws = writer.sheets["Report"]
        bold = Font(bold=True)
        for col_idx in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col_idx)
            cell.font = bold
            letter = get_column_letter(col_idx)
            key = keys[col_idx - 1]
            if key in date_cols:
                for row_idx in range(2, len(df) + 2):
                    c = ws.cell(row=row_idx, column=col_idx)
                    if isinstance(c.value, (datetime, date)):
                        c.number_format = "YYYY-MM-DD"
            elif key in datetime_cols:
                for row_idx in range(2, len(df) + 2):
                    c = ws.cell(row=row_idx, column=col_idx)
                    if isinstance(c.value, datetime):
                        c.number_format = "YYYY-MM-DD HH:MM"
            ws.column_dimensions[letter].width = max(12, min(28, len(headers[col_idx - 1]) + 4))

    buf.seek(0)
    return Response(
        content=buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
        },
    )


def report_filename(kind: str, start: date, end: date) -> str:
    return f"attendance_{kind}_{start.isoformat()}_{end.isoformat()}.xlsx"
