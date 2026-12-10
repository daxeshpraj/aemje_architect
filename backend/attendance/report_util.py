"""Attendance report helpers (pure + Excel). No DB schema changes."""

from __future__ import annotations

import io
from datetime import date, datetime, timedelta
from typing import Any, Dict, Iterable, List, Optional, Sequence, Set

import pandas as pd
from fastapi import Response
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter

from attendance.service import derive_working_days_and_std, hours_for_date


def iter_dates(start: date, end: date) -> Iterable[date]:
    cursor = start
    while cursor <= end:
        yield cursor
        cursor += timedelta(days=1)


def day_weight(
    policy: Any,
    day: date,
    holiday_dates: Optional[Set[date]] = None,
) -> float:
    """hours_for_date / std_hours (0 on holidays / off-Saturdays / zero day_hours)."""
    _, std = derive_working_days_and_std(getattr(policy, "day_hours", None) or {})
    if std <= 0:
        std = 8.0
    hrs = hours_for_date(policy, day, holiday_dates=holiday_dates)
    if hrs <= 0:
        return 0.0
    return float(hrs) / float(std)


def effective_floor(
    start: date,
    *,
    tracking_start: Optional[date] = None,
    join_date: Optional[date] = None,
) -> date:
    """Earliest date included in attendance metrics for a staff member."""
    floor = start
    if tracking_start is not None:
        floor = max(floor, tracking_start)
    if join_date is not None:
        floor = max(floor, join_date)
    return floor


def working_days_fraction(
    policy: Any,
    start: date,
    end: date,
    holiday_dates: Optional[Set[date]] = None,
    *,
    tracking_start: Optional[date] = None,
    join_date: Optional[date] = None,
) -> float:
    """Sum of day weights over [start, end], respecting tracking/join floors."""
    if end < start:
        return 0.0
    floor = effective_floor(start, tracking_start=tracking_start, join_date=join_date)
    if floor > end:
        return 0.0
    total = 0.0
    for day in iter_dates(floor, end):
        total += day_weight(policy, day, holiday_dates)
    return round(total, 4)


def attendance_presence_stats(
    policy: Any,
    start: date,
    end: date,
    *,
    holiday_dates: Optional[Set[date]] = None,
    tracking_start: Optional[date] = None,
    join_date: Optional[date] = None,
    today: date,
    present_dates: Optional[Set[date]] = None,
    leave_dates: Optional[Set[date]] = None,
    wfh_dates: Optional[Set[date]] = None,
) -> Dict[str, float]:
    """Weighted working / present / leave / wfh / absent for one staff in range.

    - Weights use hours_for_date / std_hours (Sat half-day = 0.5 when 4/8).
    - Days before tracking_start or join_date are excluded.
    - Today (IST caller-supplied) is never counted as absent ("Not yet").
    - absent = max(0, past_working − past_present − past_leave − past_wfh).
    """
    present_dates = present_dates or set()
    leave_dates = leave_dates or set()
    wfh_dates = wfh_dates or set()
    holidays = holiday_dates or set()

    if end < start:
        return {
            "working_days": 0.0,
            "present_days": 0.0,
            "leave_days": 0.0,
            "wfh_days": 0.0,
            "absent_days": 0.0,
        }

    floor = effective_floor(start, tracking_start=tracking_start, join_date=join_date)
    if floor > end:
        return {
            "working_days": 0.0,
            "present_days": 0.0,
            "leave_days": 0.0,
            "wfh_days": 0.0,
            "absent_days": 0.0,
        }

    working = present = leave_w = wfh_w = 0.0
    past_working = past_present = past_leave = past_wfh = 0.0

    for day in iter_dates(floor, end):
        w = day_weight(policy, day, holidays)
        if w <= 0:
            continue
        working += w
        is_present = day in present_dates
        is_leave = (not is_present) and day in leave_dates
        is_wfh = (not is_present) and (not is_leave) and day in wfh_dates

        if is_present:
            present += w
        elif is_leave:
            leave_w += w
        elif is_wfh:
            wfh_w += w

        if day < today:
            past_working += w
            if is_present:
                past_present += w
            elif is_leave:
                past_leave += w
            elif is_wfh:
                past_wfh += w

    absent = max(0.0, past_working - past_present - past_leave - past_wfh)
    return {
        "working_days": round(working, 4),
        "present_days": round(present, 4),
        "leave_days": round(leave_w, 4),
        "wfh_days": round(wfh_w, 4),
        "absent_days": round(absent, 4),
    }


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
            ws.column_dimensions[letter].width = max(
                12, min(28, len(headers[col_idx - 1]) + 4)
            )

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
