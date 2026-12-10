from __future__ import annotations

from datetime import date as DateOnly
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Dict, List, Optional, Set, Tuple

from fastapi import APIRouter, Body, Depends, HTTPException, Query
from sqlalchemy import extract, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from attendance.models import (
    AttendanceDay,
    AttendanceDayStatus,
    AttendancePolicy,
    AttendanceSession,
    Holiday,
    LeaveBalance,
    LeaveRequest,
    LeaveType,
    OfficeLocation,
    RequestStatus,
    WfhRequest,
    _utcnow_naive,
)
from attendance.report_util import (
    attendance_presence_stats,
    excel_response,
    report_filename,
)
from attendance.service import (
    apply_leave_days_to_balance,
    compute_leave_left,
    compute_punctuality,
    count_leave_days,
    count_leave_days_by_year,
    derive_working_days_and_std,
    effective_geofence_m,
    hours_for_date,
    haversine_m,
    live_worked_minutes,
    sum_away_minutes,
    sum_closed_session_minutes,
)
from attendance.schemas import (
    ApprovalDecision,
    AttendanceDayOut,
    AttendancePolicyOut,
    AttendancePolicyUpdate,
    AttendanceSessionOut,
    CheckInRequest,
    CheckOutRequest,
    CheckoutApprovalOut,
    EmployeePolicyOut,
    HolidayCreate,
    HolidayOut,
    HolidayUpdate,
    LeaveBalanceOut,
    LeaveOnBehalfCreate,
    LeaveRequestCreate,
    LeaveRequestOut,
    LeaveTypeCreate,
    LeaveTypeOut,
    LeaveTypeUpdate,
    LiveStaffRowOut,
    LiveTotalsOut,
    LiveTrackerOut,
    OfficeLocationCreate,
    OfficeLocationOut,
    OfficeLocationPublicOut,
    OfficeLocationUpdate,
    TodaySummaryOut,
    WfhRequestCreate,
    WfhRequestOut,
)
from core.deps import (
    get_current_user,
    get_session,
    require_any_module,
    require_module,
    user_has_module,
)
from core.timeutil import today_ist, to_ist

router = APIRouter(prefix="/attendance", tags=["attendance"])

_admin = Depends(require_module("attendance-admin"))
_attendance_user = Depends(require_any_module("attendance", "attendance-admin"))
_employee = Depends(require_module("attendance"))


def _touch(row) -> None:
    row.updated_at = _utcnow_naive()


def _location_out(row: OfficeLocation) -> OfficeLocationOut:
    return OfficeLocationOut.model_validate(row)


def _leave_out(row: LeaveRequest) -> LeaveRequestOut:
    data = LeaveRequestOut.model_validate(row)
    if row.days is not None:
        data.days = float(row.days)
    return data


def _wfh_out(row: WfhRequest) -> WfhRequestOut:
    return WfhRequestOut.model_validate(row)


async def _get_policy(session: AsyncSession) -> AttendancePolicy:
    result = await session.execute(select(AttendancePolicy).limit(1))
    policy = result.scalar_one_or_none()
    if policy is None:
        raise HTTPException(status_code=404, detail="Attendance policy not configured")
    return policy


def _require_linked_staff(user) -> str:
    staff_id = getattr(user, "linked_staff_id", None)
    if not staff_id:
        raise HTTPException(
            status_code=400,
            detail="User has no linked_staff_id; cannot record attendance",
        )
    return staff_id


async def _is_attendance_admin(session: AsyncSession, user) -> bool:
    return await user_has_module(session, user, "attendance-admin")


async def _direct_report_ids(session: AsyncSession, manager_staff_id: str) -> List[str]:
    from server import Staff

    result = await session.execute(
        select(Staff.id).where(Staff.reports_to_staff_id == manager_staff_id)
    )
    return [row[0] for row in result.all()]


async def _assert_can_decide(
    session: AsyncSession,
    policy: AttendancePolicy,
    current_user,
    staff_id: str,
) -> None:
    """Admin or reporting manager may decide; own requests blocked unless
    allow_self_approval and the actor is attendance-admin."""
    from server import Staff

    linked = getattr(current_user, "linked_staff_id", None)
    is_admin = await _is_attendance_admin(session, current_user)

    if linked and linked == staff_id:
        if is_admin and getattr(policy, "allow_self_approval", False):
            return
        raise HTTPException(
            status_code=403,
            detail="You can't approve your own request",
        )

    if is_admin:
        return

    if not linked:
        raise HTTPException(status_code=403, detail="Not enough permissions")

    staff = await session.get(Staff, staff_id)
    if staff is None or staff.reports_to_staff_id != linked:
        raise HTTPException(status_code=403, detail="Not enough permissions")


async def _pending_with_label(session: AsyncSession, staff_id: str) -> str:
    """Who should approve this staff member's pending request."""
    from server import Staff

    staff = await session.get(Staff, staff_id)
    if staff and staff.reports_to_staff_id:
        mgr = await session.get(Staff, staff.reports_to_staff_id)
        if mgr:
            return mgr.name
    return "admin"


async def _staff_name_map(session: AsyncSession, staff_ids: Set[str]) -> dict:
    if not staff_ids:
        return {}
    from server import Staff

    result = await session.execute(select(Staff).where(Staff.id.in_(list(staff_ids))))
    return {s.id: s.name for s in result.scalars().all()}


async def _requester_user_ids(session: AsyncSession, staff_ids: Set[str]) -> dict:
    """Map staff_id -> user.id for users linked to those staff rows."""
    if not staff_ids:
        return {}
    from server import User

    result = await session.execute(
        select(User).where(User.linked_staff_id.in_(list(staff_ids)))
    )
    out: dict = {}
    for u in result.scalars().all():
        if u.linked_staff_id and u.linked_staff_id not in out:
            out[u.linked_staff_id] = u.id
    return out


def _decision_meta(
    decided_by: Optional[str],
    requester_user_id: Optional[str],
    user_names: dict,
):
    """Return (is_self_approved, decided_by_name, decided_by_label)."""
    if not decided_by:
        return None, None, None
    is_self = bool(requester_user_id and decided_by == requester_user_id)
    name = user_names.get(decided_by)
    label = "Self-approved" if is_self else name
    return is_self, name, label


async def _user_display_names(session: AsyncSession, user_ids: Set[str]) -> dict:
    if not user_ids:
        return {}
    from server import User

    result = await session.execute(select(User).where(User.id.in_(list(user_ids))))
    out: dict = {}
    for u in result.scalars().all():
        out[u.id] = (u.full_name or u.username or u.id).strip()
    return out


async def _load_sessions(
    session: AsyncSession, day_id: str
) -> List[AttendanceSession]:
    result = await session.execute(
        select(AttendanceSession)
        .where(AttendanceSession.attendance_day_id == day_id)
        .order_by(AttendanceSession.check_in_at.asc())
    )
    return list(result.scalars().all())


def _open_session(sessions: List[AttendanceSession]) -> Optional[AttendanceSession]:
    for s in sessions:
        if s.check_out_at is None:
            return s
    return None


def _apply_day_summary_from_sessions(
    row: AttendanceDay, sessions: List[AttendanceSession]
) -> None:
    """Update summary fields from session list (closed-session worked/away)."""
    if not sessions:
        row.first_check_in_at = None
        row.last_check_out_at = None
        row.worked_minutes = None
        row.away_minutes = None
        return
    row.first_check_in_at = min(s.check_in_at for s in sessions)
    closed_outs = [s.check_out_at for s in sessions if s.check_out_at is not None]
    row.last_check_out_at = max(closed_outs) if closed_outs else None
    row.worked_minutes = sum_closed_session_minutes(sessions)
    row.away_minutes = sum_away_minutes(sessions)
    # Prefer first session's office as the day label; keep latest if unset.
    if row.office_location_id is None:
        for s in sessions:
            if s.office_location_id:
                row.office_location_id = s.office_location_id
                break


async def _finalize_day_if_past(
    session: AsyncSession,
    row: AttendanceDay,
    sessions: List[AttendanceSession],
    policy: AttendancePolicy,
) -> bool:
    """For past IST dates, set final punctuality (+ checkout approval if needed).

    Returns True if the row was mutated.
    """
    day = row.work_date
    if day >= today_ist():
        return False
    if not sessions:
        return False
    # Already finalized to a terminal punctuality and approval settled or N/A.
    punct_val = (
        row.punctuality.value
        if row.punctuality is not None and hasattr(row.punctuality, "value")
        else None
    )
    if punct_val in ("ON_TIME", "UNDERTIME", "OVERTIME"):
        # Still may need to open checkout approval once.
        mutated = False
        if (
            policy.checkout_approval
            and row.checkout_approval_status is None
            and row.last_check_out_at is not None
            and _open_session(sessions) is None
        ):
            row.checkout_approval_status = RequestStatus.PENDING
            mutated = True
            await _notify_checkout_pending(session, staff_id=row.staff_id, day_id=row.id)
        return mutated

    _apply_day_summary_from_sessions(row, sessions)
    day_holidays = await _holiday_dates_in_range(session, day, day)
    expected_hours = hours_for_date(policy, day, holiday_dates=day_holidays)
    worked = float(row.worked_minutes or 0.0)
    row.punctuality = compute_punctuality(worked, expected_hours, policy.grace_min)
    opened_checkout = False
    if (
        policy.checkout_approval
        and row.checkout_approval_status is None
        and row.last_check_out_at is not None
        and _open_session(sessions) is None
    ):
        row.checkout_approval_status = RequestStatus.PENDING
        opened_checkout = True
    _touch(row)
    session.add(row)
    if opened_checkout:
        await _notify_checkout_pending(session, staff_id=row.staff_id, day_id=row.id)
    return True


def _session_out(s: AttendanceSession) -> AttendanceSessionOut:
    item = AttendanceSessionOut.model_validate(s)
    item.location_id = s.office_location_id
    return item


async def _day_out(
    session: AsyncSession,
    row: AttendanceDay,
    *,
    policy: Optional[AttendancePolicy] = None,
    commit_finalize: bool = True,
    live_worked: bool = True,
) -> AttendanceDayOut:
    """Serialize a day.

    live_worked=True (today / widget): worked_minutes includes open session to now.
    live_worked=False (My Attendance): closed sessions only; open shown as \"Open\".
    """
    sessions = await _load_sessions(session, row.id)
    if policy is None:
        policy = await _get_policy(session)
    mutated = await _finalize_day_if_past(session, row, sessions, policy)
    if mutated and commit_finalize:
        await session.commit()
        await session.refresh(row)
        sessions = await _load_sessions(session, row.id)

    now = _utcnow_naive()
    open_sess = _open_session(sessions)
    is_today = row.work_date == today_ist()

    data = AttendanceDayOut.model_validate(row)
    data.first_check_in_at = row.first_check_in_at
    data.last_check_out_at = row.last_check_out_at
    data.check_in_at = row.first_check_in_at
    # While checked in (open session), hide last out so clients treat as "in".
    data.check_out_at = None if open_sess else row.last_check_out_at
    data.session_count = len(sessions)
    data.has_open_session = open_sess is not None
    data.open_check_in_at = open_sess.check_in_at if open_sess else None
    data.sessions = [_session_out(s) for s in sessions]
    data.away_minutes = (
        float(row.away_minutes)
        if row.away_minutes is not None
        else sum_away_minutes(sessions)
    )
    closed_wm = (
        sum_closed_session_minutes(sessions)
        if sessions
        else (float(row.worked_minutes) if row.worked_minutes is not None else None)
    )
    if live_worked and is_today and sessions:
        wm = live_worked_minutes(sessions, now=now)
    else:
        wm = closed_wm
    data.worked_minutes = wm
    data.worked_hours = round(float(wm) / 60.0, 4) if wm is not None else None

    if is_today and sessions:
        data.punctuality = "IN_PROGRESS"
    elif row.punctuality is not None:
        data.punctuality = (
            row.punctuality.value
            if hasattr(row.punctuality, "value")
            else str(row.punctuality)
        )
    return data


async def _holiday_dates_in_range(
    session: AsyncSession, start: DateOnly, end: DateOnly
) -> Set[DateOnly]:
    result = await session.execute(
        select(Holiday.holiday_date).where(
            Holiday.holiday_date >= start,
            Holiday.holiday_date <= end,
        )
    )
    return set(result.scalars().all())


async def _compute_leave_days(
    session: AsyncSession,
    policy: AttendancePolicy,
    start: DateOnly,
    end: DateOnly,
    half_day: bool,
) -> Decimal:
    if end < start:
        raise HTTPException(status_code=400, detail="end_date must be on or after start_date")
    if half_day and start != end:
        raise HTTPException(status_code=400, detail="half_day requires start_date == end_date")
    holidays = await _holiday_dates_in_range(session, start, end)
    try:
        days = count_leave_days(start, end, policy, holidays, half_day=half_day)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    if days <= 0:
        raise HTTPException(
            status_code=400,
            detail="Leave range has no working days (weekly offs / holidays excluded)",
        )
    return days


async def _leave_overlaps(
    session: AsyncSession,
    staff_id: str,
    start: DateOnly,
    end: DateOnly,
    exclude_id: Optional[str] = None,
) -> bool:
    stmt = select(LeaveRequest.id).where(
        LeaveRequest.staff_id == staff_id,
        LeaveRequest.status.in_([RequestStatus.PENDING, RequestStatus.APPROVED]),
        LeaveRequest.start_date <= end,
        LeaveRequest.end_date >= start,
    )
    if exclude_id:
        stmt = stmt.where(LeaveRequest.id != exclude_id)
    result = await session.execute(stmt.limit(1))
    return result.scalar_one_or_none() is not None


async def _create_leave_request(
    session: AsyncSession,
    *,
    staff_id: str,
    body: LeaveRequestCreate,
    filed_by: Optional[str],
) -> LeaveRequest:
    policy = await _get_policy(session)
    leave_type = await session.get(LeaveType, body.leave_type_id)
    if leave_type is None or not leave_type.is_active:
        raise HTTPException(status_code=404, detail="Leave type not found or inactive")
    days = await _compute_leave_days(
        session, policy, body.start_date, body.end_date, body.half_day
    )
    if await _leave_overlaps(session, staff_id, body.start_date, body.end_date):
        raise HTTPException(
            status_code=400,
            detail="Overlaps an existing PENDING or APPROVED leave request",
        )
    row = LeaveRequest(
        staff_id=staff_id,
        leave_type_id=body.leave_type_id,
        start_date=body.start_date,
        end_date=body.end_date,
        half_day=body.half_day,
        days=days,
        reason=body.reason,
        status=RequestStatus.PENDING,
        filed_by=filed_by,
    )
    session.add(row)
    await session.flush()
    try:
        from notifications.service import leave_approver_user_ids, notify_many, user_ids_for_staff

        actor_ids = await user_ids_for_staff(session, staff_id)
        actor_id = actor_ids[0] if actor_ids else None
        approvers = await leave_approver_user_ids(session, staff_id)
        names = await _staff_name_map(session, {staff_id})
        who = names.get(staff_id) or "Someone"
        await notify_many(
            session,
            approvers,
            "Leave request waiting",
            f"{who} asked for leave ({body.start_date} → {body.end_date})",
            link_type="leave",
            link_id=row.id,
            actor_id=actor_id,
        )
    except Exception:
        pass
    await session.commit()
    await session.refresh(row)
    return row


async def _get_or_create_balance(
    session: AsyncSession, staff_id: str, year: int, policy: AttendancePolicy
) -> LeaveBalance:
    result = await session.execute(
        select(LeaveBalance)
        .where(LeaveBalance.staff_id == staff_id, LeaveBalance.year == year)
        .limit(1)
    )
    bal = result.scalar_one_or_none()
    if bal is not None:
        return bal
    bal = LeaveBalance(
        staff_id=staff_id,
        year=year,
        entitled=float(policy.annual_leave_quota),
        used=0.0,
        unpaid=0.0,
    )
    session.add(bal)
    await session.flush()
    return bal


async def _apply_leave_approval_to_balance(
    session: AsyncSession, leave: LeaveRequest, policy: AttendancePolicy
) -> None:
    leave_type = await session.get(LeaveType, leave.leave_type_id)
    if leave_type is None:
        return
    holidays = await _holiday_dates_in_range(session, leave.start_date, leave.end_date)
    try:
        by_year = count_leave_days_by_year(
            leave.start_date,
            leave.end_date,
            policy,
            holidays,
            half_day=bool(leave.half_day),
        )
    except ValueError:
        # Fall back to stored total on start year if range is invalid.
        days = float(leave.days or 0)
        if days <= 0:
            return
        by_year = {leave.start_date.year: days}

    earned = 0.0  # no separate earned column yet
    for year, year_days in sorted(by_year.items()):
        days = float(year_days)
        if days <= 0:
            continue
        bal = await _get_or_create_balance(session, leave.staff_id, year, policy)
        new_used, new_unpaid = apply_leave_days_to_balance(
            used=float(bal.used),
            unpaid=float(getattr(bal, "unpaid", 0.0) or 0.0),
            quota=float(bal.entitled),
            earned=earned,
            days=days,
            counts_against_quota=bool(leave_type.counts_against_quota),
            is_paid=bool(leave_type.is_paid),
        )
        bal.used = new_used
        bal.unpaid = new_unpaid
        _touch(bal)
        session.add(bal)


async def _has_approved_wfh(
    session: AsyncSession, staff_id: str, day: DateOnly
) -> bool:
    result = await session.execute(
        select(WfhRequest.id)
        .where(
            WfhRequest.staff_id == staff_id,
            WfhRequest.work_date == day,
            WfhRequest.status == RequestStatus.APPROVED,
        )
        .limit(1)
    )
    return result.scalar_one_or_none() is not None



@router.get(
    "/health",
    dependencies=[Depends(require_any_module("attendance", "attendance-admin"))],
)
async def attendance_health(current_user=Depends(get_current_user)):
    return {"module": "attendance", "ok": True}


# --- Policy (singleton) -------------------------------------------------------

@router.get("/policy", dependencies=[_attendance_user])
async def get_policy(
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    result = await session.execute(select(AttendancePolicy).limit(1))
    policy = result.scalar_one_or_none()
    if policy is None:
        raise HTTPException(status_code=404, detail="Attendance policy not configured")
    if await user_has_module(session, current_user, "attendance-admin"):
        return AttendancePolicyOut.model_validate(policy)
    return EmployeePolicyOut.model_validate(policy)


@router.put("/policy", response_model=AttendancePolicyOut, dependencies=[_admin])
async def update_policy(
    body: AttendancePolicyUpdate,
    session: AsyncSession = Depends(get_session),
):
    result = await session.execute(select(AttendancePolicy).limit(1))
    policy = result.scalar_one_or_none()
    if policy is None:
        raise HTTPException(status_code=404, detail="Attendance policy not configured")

    data = body.model_dump(exclude_unset=True)
    for key, value in data.items():
        setattr(policy, key, value)
    # Keep legacy working_days / std_hours in sync when day_hours is updated.
    if "day_hours" in data and data["day_hours"] is not None:
        working, std = derive_working_days_and_std(data["day_hours"])
        policy.working_days = working
        policy.std_hours = std
    _touch(policy)
    session.add(policy)
    await session.commit()
    await session.refresh(policy)
    return policy


# --- Office locations ---------------------------------------------------------

@router.get("/locations", dependencies=[_attendance_user])
async def list_locations(
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    active_only: bool = Query(default=False),
):
    is_admin = await user_has_module(session, current_user, "attendance-admin")
    stmt = select(OfficeLocation).order_by(OfficeLocation.name)
    # Employees only see active offices as id/name for the check-in picker.
    if not is_admin or active_only:
        stmt = stmt.where(OfficeLocation.is_active.is_(True))
    result = await session.execute(stmt)
    rows = result.scalars().all()
    if is_admin:
        return [_location_out(row) for row in rows]
    return [OfficeLocationPublicOut.model_validate(row) for row in rows]


@router.post("/locations", response_model=OfficeLocationOut, dependencies=[_admin])
async def create_location(
    body: OfficeLocationCreate,
    session: AsyncSession = Depends(get_session),
):
    row = OfficeLocation(
        name=body.name.strip(),
        address=body.address,
        latitude=body.latitude,
        longitude=body.longitude,
        geofence_m=body.geofence_m,
        is_active=body.is_active,
    )
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return _location_out(row)


@router.get("/locations/{location_id}", response_model=OfficeLocationOut, dependencies=[_admin])
async def get_location(location_id: str, session: AsyncSession = Depends(get_session)):
    row = await session.get(OfficeLocation, location_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Location not found")
    return _location_out(row)


@router.put("/locations/{location_id}", response_model=OfficeLocationOut, dependencies=[_admin])
async def update_location(
    location_id: str,
    body: OfficeLocationUpdate,
    session: AsyncSession = Depends(get_session),
):
    row = await session.get(OfficeLocation, location_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Location not found")
    data = body.model_dump(exclude_unset=True)
    if "name" in data and isinstance(data["name"], str):
        data["name"] = data["name"].strip()
    for key, value in data.items():
        setattr(row, key, value)
    _touch(row)
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return _location_out(row)


@router.delete("/locations/{location_id}", dependencies=[_admin])
async def delete_location(location_id: str, session: AsyncSession = Depends(get_session)):
    row = await session.get(OfficeLocation, location_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Location not found")
    await session.delete(row)
    await session.commit()
    return {"message": "Location deleted", "id": location_id}


# --- Holidays -----------------------------------------------------------------

@router.get("/holidays", response_model=List[HolidayOut], dependencies=[_admin])
async def list_holidays(
    year: Optional[int] = Query(default=None),
    session: AsyncSession = Depends(get_session),
):
    stmt = select(Holiday).order_by(Holiday.holiday_date)
    if year is not None:
        stmt = stmt.where(extract("year", Holiday.holiday_date) == year)
    result = await session.execute(stmt)
    return result.scalars().all()


@router.post("/holidays", response_model=HolidayOut, dependencies=[_admin])
async def create_holiday(
    body: HolidayCreate,
    session: AsyncSession = Depends(get_session),
):
    existing = await session.execute(
        select(Holiday).where(Holiday.holiday_date == body.date).limit(1)
    )
    if existing.scalar_one_or_none() is not None:
        raise HTTPException(status_code=400, detail="A holiday already exists on that date")
    row = Holiday(
        holiday_date=body.date,
        name=body.name.strip(),
        is_optional=body.is_optional,
    )
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return row


@router.get("/holidays/{holiday_id}", response_model=HolidayOut, dependencies=[_admin])
async def get_holiday(holiday_id: str, session: AsyncSession = Depends(get_session)):
    row = await session.get(Holiday, holiday_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Holiday not found")
    return row


@router.put("/holidays/{holiday_id}", response_model=HolidayOut, dependencies=[_admin])
async def update_holiday(
    holiday_id: str,
    body: HolidayUpdate,
    session: AsyncSession = Depends(get_session),
):
    row = await session.get(Holiday, holiday_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Holiday not found")
    data = body.model_dump(exclude_unset=True)
    if "date" in data:
        new_date = data.pop("date")
        clash = await session.execute(
            select(Holiday)
            .where(Holiday.holiday_date == new_date, Holiday.id != holiday_id)
            .limit(1)
        )
        if clash.scalar_one_or_none() is not None:
            raise HTTPException(status_code=400, detail="A holiday already exists on that date")
        row.holiday_date = new_date
    if "name" in data and isinstance(data["name"], str):
        data["name"] = data["name"].strip()
    for key, value in data.items():
        setattr(row, key, value)
    _touch(row)
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return row


@router.delete("/holidays/{holiday_id}", dependencies=[_admin])
async def delete_holiday(holiday_id: str, session: AsyncSession = Depends(get_session)):
    row = await session.get(Holiday, holiday_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Holiday not found")
    await session.delete(row)
    await session.commit()
    return {"message": "Holiday deleted", "id": holiday_id}


# --- Leave types --------------------------------------------------------------

@router.get("/leave-types", response_model=List[LeaveTypeOut], dependencies=[_attendance_user])
async def list_leave_types(
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    active_only: bool = Query(default=False),
):
    is_admin = await user_has_module(session, current_user, "attendance-admin")
    stmt = select(LeaveType).order_by(LeaveType.name)
    # Employees may only list active leave types.
    if not is_admin or active_only:
        stmt = stmt.where(LeaveType.is_active.is_(True))
    result = await session.execute(stmt)
    return result.scalars().all()


@router.post("/leave-types", response_model=LeaveTypeOut, dependencies=[_admin])
async def create_leave_type(
    body: LeaveTypeCreate,
    session: AsyncSession = Depends(get_session),
):
    name = body.name.strip()
    existing = await session.execute(select(LeaveType).where(LeaveType.name == name).limit(1))
    if existing.scalar_one_or_none() is not None:
        raise HTTPException(status_code=400, detail="Leave type name already exists")
    row = LeaveType(
        name=name,
        is_paid=body.is_paid,
        counts_against_quota=body.counts_against_quota,
        is_active=body.is_active,
    )
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return row


@router.get("/leave-types/{leave_type_id}", response_model=LeaveTypeOut, dependencies=[_admin])
async def get_leave_type(leave_type_id: str, session: AsyncSession = Depends(get_session)):
    row = await session.get(LeaveType, leave_type_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Leave type not found")
    return row


@router.put("/leave-types/{leave_type_id}", response_model=LeaveTypeOut, dependencies=[_admin])
async def update_leave_type(
    leave_type_id: str,
    body: LeaveTypeUpdate,
    session: AsyncSession = Depends(get_session),
):
    row = await session.get(LeaveType, leave_type_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Leave type not found")
    data = body.model_dump(exclude_unset=True)
    if "name" in data:
        name = data["name"].strip()
        clash = await session.execute(
            select(LeaveType).where(LeaveType.name == name, LeaveType.id != leave_type_id).limit(1)
        )
        if clash.scalar_one_or_none() is not None:
            raise HTTPException(status_code=400, detail="Leave type name already exists")
        data["name"] = name
    for key, value in data.items():
        setattr(row, key, value)
    _touch(row)
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return row


@router.delete("/leave-types/{leave_type_id}", dependencies=[_admin])
async def delete_leave_type(leave_type_id: str, session: AsyncSession = Depends(get_session)):
    row = await session.get(LeaveType, leave_type_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Leave type not found")
    await session.delete(row)
    await session.commit()
    return {"message": "Leave type deleted", "id": leave_type_id}


# --- My attendance (read) -----------------------------------------------------

@router.get("/today", response_model=Optional[AttendanceDayOut], dependencies=[_attendance_user])
async def get_today(
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    """Return today's AttendanceDay for the linked staff member, or null."""
    staff_id = _require_linked_staff(current_user)
    day = today_ist()
    result = await session.execute(
        select(AttendanceDay)
        .where(AttendanceDay.staff_id == staff_id, AttendanceDay.work_date == day)
        .limit(1)
    )
    row = result.scalar_one_or_none()
    return await _day_out(session, row) if row else None


@router.get("/my", response_model=List[AttendanceDayOut], dependencies=[_attendance_user])
async def get_my_range(
    from_date: DateOnly = Query(..., alias="from"),
    to_date: DateOnly = Query(..., alias="to"),
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    """Return AttendanceDay rows for the linked staff between from/to (inclusive, IST dates)."""
    if to_date < from_date:
        raise HTTPException(status_code=400, detail="'to' must be on or after 'from'")
    staff_id = _require_linked_staff(current_user)
    result = await session.execute(
        select(AttendanceDay)
        .where(
            AttendanceDay.staff_id == staff_id,
            AttendanceDay.work_date >= from_date,
            AttendanceDay.work_date <= to_date,
        )
        .order_by(AttendanceDay.work_date)
    )
    rows = list(result.scalars().all())
    policy = await _get_policy(session)
    out = []
    mutated_any = False
    for row in rows:
        sessions = await _load_sessions(session, row.id)
        if await _finalize_day_if_past(session, row, sessions, policy):
            mutated_any = True
    if mutated_any:
        await session.commit()
        for row in rows:
            await session.refresh(row)
    for row in rows:
        out.append(
            await _day_out(
                session,
                row,
                policy=policy,
                commit_finalize=False,
                live_worked=False,
            )
        )
    return out


# --- Check-in / check-out (no field visits) ------------------------------------

@router.post("/check-in", response_model=AttendanceDayOut, dependencies=[_attendance_user])
async def check_in(
    body: CheckInRequest,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    staff_id = _require_linked_staff(current_user)
    policy = await _get_policy(session)
    location = await session.get(OfficeLocation, body.office_location_id)
    if location is None or not location.is_active:
        raise HTTPException(status_code=404, detail="Office location not found or inactive")

    if policy.require_selfie and not (body.selfie_url and body.selfie_url.strip()):
        raise HTTPException(status_code=400, detail="Selfie is required for check-in")

    day = today_ist()
    # Approved WFH for today skips the office geofence check.
    wfh_today = await _has_approved_wfh(session, staff_id, day)
    if not wfh_today:
        allowed_m = effective_geofence_m(location.geofence_m, policy.geofence_m)
        distance_m = haversine_m(
            body.latitude, body.longitude, location.latitude, location.longitude
        )
        if distance_m > allowed_m:
            raise HTTPException(
                status_code=403,
                detail={
                    "message": "Outside geofence",
                    "distance_m": round(distance_m, 2),
                    "allowed_m": allowed_m,
                },
            )

    existing = await session.execute(
        select(AttendanceDay)
        .where(AttendanceDay.staff_id == staff_id, AttendanceDay.work_date == day)
        .limit(1)
    )
    row = existing.scalar_one_or_none()
    if row is None:
        row = AttendanceDay(
            staff_id=staff_id,
            work_date=day,
            status=AttendanceDayStatus.PRESENT,
            office_location_id=location.id,
        )
        session.add(row)
        await session.flush()
    else:
        sessions = await _load_sessions(session, row.id)
        if _open_session(sessions) is not None:
            raise HTTPException(status_code=400, detail="Already checked in")
        row.status = AttendanceDayStatus.PRESENT
        row.office_location_id = location.id
        # Mid-day re-entry: punctuality stays open until end of day.
        row.punctuality = None
        # Checkout approval only after finalization — clear premature PENDING.
        if row.checkout_approval_status == RequestStatus.PENDING:
            row.checkout_approval_status = None
            row.checkout_decided_by = None
            row.checkout_decided_at = None
            row.checkout_decision_comment = None
        _touch(row)
        session.add(row)

    now = _utcnow_naive()
    punch = AttendanceSession(
        attendance_day_id=row.id,
        check_in_at=now,
        check_in_lat=body.latitude,
        check_in_lng=body.longitude,
        office_location_id=location.id,
        check_in_selfie=body.selfie_url,
    )
    session.add(punch)
    await session.flush()
    sessions = await _load_sessions(session, row.id)
    _apply_day_summary_from_sessions(row, sessions)
    _touch(row)
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return await _day_out(session, row, policy=policy, commit_finalize=False)


@router.post("/check-out", response_model=AttendanceDayOut, dependencies=[_attendance_user])
async def check_out(
    body: CheckOutRequest,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    staff_id = _require_linked_staff(current_user)
    policy = await _get_policy(session)
    day = today_ist()

    existing = await session.execute(
        select(AttendanceDay)
        .where(AttendanceDay.staff_id == staff_id, AttendanceDay.work_date == day)
        .limit(1)
    )
    row = existing.scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=400, detail="No open check-in session")
    sessions = await _load_sessions(session, row.id)
    open_sess = _open_session(sessions)
    if open_sess is None:
        raise HTTPException(status_code=400, detail="No open check-in session")

    if policy.require_selfie and not (body.selfie_url and body.selfie_url.strip()):
        raise HTTPException(status_code=400, detail="Selfie is required for check-out")

    wfh_today = await _has_approved_wfh(session, staff_id, day)
    loc_id = open_sess.office_location_id or row.office_location_id
    if loc_id and not wfh_today:
        location = await session.get(OfficeLocation, loc_id)
        if location is not None and location.is_active:
            allowed_m = effective_geofence_m(location.geofence_m, policy.geofence_m)
            distance_m = haversine_m(
                body.latitude, body.longitude, location.latitude, location.longitude
            )
            if distance_m > allowed_m:
                raise HTTPException(
                    status_code=403,
                    detail={
                        "message": "Outside geofence",
                        "distance_m": round(distance_m, 2),
                        "allowed_m": allowed_m,
                    },
                )

    now = _utcnow_naive()
    open_sess.check_out_at = now
    open_sess.check_out_lat = body.latitude
    open_sess.check_out_lng = body.longitude
    open_sess.check_out_selfie = body.selfie_url
    session.add(open_sess)
    await session.flush()

    sessions = await _load_sessions(session, row.id)
    _apply_day_summary_from_sessions(row, sessions)
    row.status = AttendanceDayStatus.PRESENT
    # Final punctuality + checkout approval happen on finalize (past dates / nightly).
    row.punctuality = None
    _touch(row)
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return await _day_out(session, row, policy=policy, commit_finalize=False)


# --- Employee leave / WFH / balance -------------------------------------------

@router.get("/leaves/preview", dependencies=[_attendance_user])
async def preview_leave_days(
    start: DateOnly = Query(...),
    end: DateOnly = Query(...),
    half_day: bool = Query(default=False),
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    """Return calculated leave days for a range (no DB write)."""
    _ = current_user
    policy = await _get_policy(session)
    days = await _compute_leave_days(session, policy, start, end, half_day)
    return {"days": float(days), "start_date": start, "end_date": end, "half_day": half_day}


@router.post("/leaves", response_model=LeaveRequestOut, dependencies=[_employee])
async def apply_leave(
    body: LeaveRequestCreate,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    staff_id = _require_linked_staff(current_user)
    row = await _create_leave_request(
        session,
        staff_id=staff_id,
        body=body,
        filed_by=getattr(current_user, "username", None),
    )
    return _leave_out(row)


@router.get("/leaves/my", response_model=List[LeaveRequestOut], dependencies=[_employee])
async def my_leaves(
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    staff_id = _require_linked_staff(current_user)
    pending_with = await _pending_with_label(session, staff_id)
    result = await session.execute(
        select(LeaveRequest)
        .where(LeaveRequest.staff_id == staff_id)
        .order_by(LeaveRequest.start_date.desc(), LeaveRequest.created_at.desc())
    )
    out = []
    for r in result.scalars().all():
        item = _leave_out(r)
        if r.status == RequestStatus.PENDING:
            item.pending_with = pending_with
        out.append(item)
    return out


@router.delete("/leaves/{leave_id}", dependencies=[_employee])
async def cancel_leave(
    leave_id: str,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    staff_id = _require_linked_staff(current_user)
    row = await session.get(LeaveRequest, leave_id)
    if row is None or row.staff_id != staff_id:
        raise HTTPException(status_code=404, detail="Leave request not found")
    if row.status != RequestStatus.PENDING:
        raise HTTPException(status_code=400, detail="Only PENDING leave can be cancelled")
    await session.delete(row)
    await session.commit()
    return {"message": "Leave cancelled", "id": leave_id}


@router.get("/wfh/my", response_model=List[WfhRequestOut], dependencies=[_employee])
async def my_wfh(
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    staff_id = _require_linked_staff(current_user)
    pending_with = await _pending_with_label(session, staff_id)
    result = await session.execute(
        select(WfhRequest)
        .where(WfhRequest.staff_id == staff_id)
        .order_by(WfhRequest.work_date.desc(), WfhRequest.created_at.desc())
    )
    out = []
    for r in result.scalars().all():
        item = _wfh_out(r)
        if r.status == RequestStatus.PENDING:
            item.pending_with = pending_with
        out.append(item)
    return out


@router.delete("/wfh/{wfh_id}", dependencies=[_employee])
async def cancel_wfh(
    wfh_id: str,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    staff_id = _require_linked_staff(current_user)
    row = await session.get(WfhRequest, wfh_id)
    if row is None or row.staff_id != staff_id:
        raise HTTPException(status_code=404, detail="WFH request not found")
    if row.status != RequestStatus.PENDING:
        raise HTTPException(status_code=400, detail="Only PENDING WFH can be cancelled")
    await session.delete(row)
    await session.commit()
    return {"message": "WFH cancelled", "id": wfh_id}


@router.post("/wfh", response_model=List[WfhRequestOut], dependencies=[_employee])
async def apply_wfh(
    body: WfhRequestCreate,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    staff_id = _require_linked_staff(current_user)
    policy = await _get_policy(session)
    unique_dates = sorted(set(body.dates))
    if not unique_dates:
        raise HTTPException(status_code=400, detail="dates must not be empty")

    existing = await session.execute(
        select(WfhRequest.work_date).where(
            WfhRequest.staff_id == staff_id,
            WfhRequest.work_date.in_(unique_dates),
        )
    )
    clashes = list(existing.scalars().all())
    if clashes:
        raise HTTPException(
            status_code=400,
            detail={
                "message": "WFH already requested for one or more dates",
                "dates": [d.isoformat() for d in clashes],
            },
        )

    now = _utcnow_naive()
    auto_approve = bool(policy.direct_wfh)
    status = RequestStatus.APPROVED if auto_approve else RequestStatus.PENDING
    filed_by = getattr(current_user, "username", None)
    rows: List[WfhRequest] = []
    for d in unique_dates:
        row = WfhRequest(
            staff_id=staff_id,
            work_date=d,
            reason=body.reason,
            status=status,
            filed_by=filed_by,
            decided_by=current_user.id if auto_approve else None,
            decided_at=now if auto_approve else None,
        )
        session.add(row)
        rows.append(row)
    await session.flush()
    if not auto_approve and rows:
        try:
            from notifications.service import (
                leave_approver_user_ids,
                notify_many,
                user_ids_for_staff,
            )

            actor_ids = await user_ids_for_staff(session, staff_id)
            actor_id = actor_ids[0] if actor_ids else None
            approvers = await leave_approver_user_ids(session, staff_id)
            names = await _staff_name_map(session, {staff_id})
            who = names.get(staff_id) or "Someone"
            dates_label = ", ".join(d.isoformat() for d in unique_dates[:3])
            if len(unique_dates) > 3:
                dates_label += f" (+{len(unique_dates) - 3} more)"
            await notify_many(
                session,
                approvers,
                "WFH request waiting",
                f"{who} asked for work from home ({dates_label})",
                link_type="wfh",
                link_id=rows[0].id,
                actor_id=actor_id,
            )
        except Exception:
            pass
    await session.commit()
    for row in rows:
        await session.refresh(row)
    return [_wfh_out(r) for r in rows]


@router.get("/balance", response_model=LeaveBalanceOut, dependencies=[_employee])
async def get_leave_balance(
    year: Optional[int] = Query(default=None),
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    staff_id = _require_linked_staff(current_user)
    policy = await _get_policy(session)
    yr = year if year is not None else today_ist().year
    bal = await _get_or_create_balance(session, staff_id, yr, policy)
    await session.commit()
    await session.refresh(bal)

    year_start = DateOnly(yr, 1, 1)
    year_end = DateOnly(yr, 12, 31)

    # Pending days that count against quota (informational)
    pending_q = await session.execute(
        select(func.coalesce(func.sum(LeaveRequest.days), 0))
        .select_from(LeaveRequest)
        .join(LeaveType, LeaveType.id == LeaveRequest.leave_type_id)
        .where(
            LeaveRequest.staff_id == staff_id,
            LeaveRequest.status == RequestStatus.PENDING,
            LeaveType.counts_against_quota.is_(True),
            LeaveRequest.start_date <= year_end,
            LeaveRequest.end_date >= year_start,
        )
    )
    pending = float(pending_q.scalar() or 0)

    quota = float(bal.entitled)
    used = float(bal.used)
    unpaid = float(getattr(bal, "unpaid", 0.0) or 0.0)
    earned = 0.0  # no separate earned column yet
    left = compute_leave_left(quota, earned, used)
    return LeaveBalanceOut(
        year=yr,
        quota=quota,
        used=used,
        pending=pending,
        left=left,
        unpaid=unpaid,
        earned=earned,
    )


# --- Admin / manager approvals & summary --------------------------------------

@router.post(
    "/leaves/on-behalf",
    response_model=LeaveRequestOut,
    dependencies=[_admin],
)
async def leave_on_behalf(
    body: LeaveOnBehalfCreate,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    from server import Staff

    staff = await session.get(Staff, body.staff_id)
    if staff is None:
        raise HTTPException(status_code=404, detail="Staff not found")
    create_body = LeaveRequestCreate(
        leave_type_id=body.leave_type_id,
        start_date=body.start_date,
        end_date=body.end_date,
        half_day=body.half_day,
        reason=body.reason,
    )
    row = await _create_leave_request(
        session,
        staff_id=body.staff_id,
        body=create_body,
        filed_by="HR",
    )
    _ = current_user
    return _leave_out(row)


@router.get("/approvals", dependencies=[_attendance_user])
async def list_approvals(
    type: str = Query(..., pattern="^(leave|wfh|checkout)$"),
    user_id: Optional[str] = Query(default=None),
    staff_id: Optional[str] = Query(default=None),
    status: str = Query(
        default="PENDING",
        description="ALL | PENDING | APPROVED | DENIED (case-insensitive)",
    ),
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    # Parse status as plain text first — never feed "ALL" into RequestStatus.
    status_key = str(status or "PENDING").strip().upper()
    allowed_status = {"ALL", "PENDING", "APPROVED", "DENIED"}
    if status_key not in allowed_status:
        raise HTTPException(
            status_code=400,
            detail="status must be ALL, PENDING, APPROVED, or DENIED",
        )
    status_enum: Optional[RequestStatus] = (
        None if status_key == "ALL" else RequestStatus(status_key)
    )

    is_admin = await _is_attendance_admin(session, current_user)
    team_ids: Optional[List[str]] = None
    if not is_admin:
        linked = getattr(current_user, "linked_staff_id", None)
        if not linked:
            return []
        team_ids = await _direct_report_ids(session, linked)
        if not team_ids:
            return []

    filter_staff_id: Optional[str] = staff_id
    if filter_staff_id is None and user_id:
        from server import User

        user = await session.get(User, user_id)
        if user is None:
            raise HTTPException(status_code=404, detail="User not found")
        filter_staff_id = user.linked_staff_id
        if not filter_staff_id:
            return []

    if team_ids is not None:
        if filter_staff_id and filter_staff_id not in team_ids:
            return []
        if filter_staff_id is None:
            # Restrict to direct reports
            pass

    def _scope_staff(stmt, column):
        if filter_staff_id:
            return stmt.where(column == filter_staff_id)
        if team_ids is not None:
            return stmt.where(column.in_(team_ids))
        return stmt

    if type == "checkout":
        stmt = select(AttendanceDay).where(
            AttendanceDay.checkout_approval_status.is_not(None)
        )
        if status_enum is not None:
            stmt = stmt.where(AttendanceDay.checkout_approval_status == status_enum)
        stmt = _scope_staff(stmt, AttendanceDay.staff_id)
        stmt = stmt.order_by(
            AttendanceDay.updated_at.desc(),
            AttendanceDay.created_at.desc(),
        )
        result = await session.execute(stmt)
        rows = list(result.scalars().all())
        names = await _staff_name_map(session, {r.staff_id for r in rows})
        requesters = await _requester_user_ids(session, {r.staff_id for r in rows})
        decider_ids = {r.checkout_decided_by for r in rows if r.checkout_decided_by}
        user_names = await _user_display_names(session, decider_ids)
        out = []
        for r in rows:
            item = CheckoutApprovalOut.model_validate(r)
            item.staff_name = names.get(r.staff_id)
            if r.worked_minutes is not None:
                item.worked_minutes = float(r.worked_minutes)
                item.worked_hours = round(float(r.worked_minutes) / 60.0, 4)
            data = item.model_dump(mode="json")
            st = (
                r.checkout_approval_status.value
                if hasattr(r.checkout_approval_status, "value")
                else str(r.checkout_approval_status)
            )
            data["status"] = st
            is_self, by_name, label = _decision_meta(
                r.checkout_decided_by, requesters.get(r.staff_id), user_names
            )
            data["decided_by"] = r.checkout_decided_by
            data["decided_by_name"] = by_name
            data["decided_by_label"] = label
            data["is_self_approved"] = is_self
            data["decided_at"] = (
                r.checkout_decided_at.isoformat() if r.checkout_decided_at else None
            )
            data["decision_comment"] = r.checkout_decision_comment
            out.append(data)
        return out

    if type == "leave":
        stmt = select(LeaveRequest)
        if status_enum is not None:
            stmt = stmt.where(LeaveRequest.status == status_enum)
        stmt = _scope_staff(stmt, LeaveRequest.staff_id)
        stmt = stmt.order_by(LeaveRequest.created_at.desc())
        result = await session.execute(stmt)
        rows = list(result.scalars().all())
        names = await _staff_name_map(session, {r.staff_id for r in rows})
        requesters = await _requester_user_ids(session, {r.staff_id for r in rows})
        decider_ids = {r.decided_by for r in rows if r.decided_by}
        user_names = await _user_display_names(session, decider_ids)
        type_ids = {r.leave_type_id for r in rows}
        type_names: dict = {}
        if type_ids:
            lt_res = await session.execute(select(LeaveType).where(LeaveType.id.in_(list(type_ids))))
            type_names = {t.id: t.name for t in lt_res.scalars().all()}
        out = []
        for r in rows:
            item = _leave_out(r)
            item.staff_name = names.get(r.staff_id)
            item.leave_type_name = type_names.get(r.leave_type_id)
            is_self, by_name, label = _decision_meta(
                r.decided_by, requesters.get(r.staff_id), user_names
            )
            item.is_self_approved = is_self
            item.decided_by_label = label
            data = item.model_dump(mode="json")
            data["decided_by_name"] = by_name
            out.append(data)
        return out

    stmt = select(WfhRequest)
    if status_enum is not None:
        stmt = stmt.where(WfhRequest.status == status_enum)
    stmt = _scope_staff(stmt, WfhRequest.staff_id)
    stmt = stmt.order_by(WfhRequest.created_at.desc())
    result = await session.execute(stmt)
    rows = list(result.scalars().all())
    names = await _staff_name_map(session, {r.staff_id for r in rows})
    requesters = await _requester_user_ids(session, {r.staff_id for r in rows})
    decider_ids = {r.decided_by for r in rows if r.decided_by}
    user_names = await _user_display_names(session, decider_ids)
    out = []
    for r in rows:
        item = _wfh_out(r)
        item.staff_name = names.get(r.staff_id)
        is_self, by_name, label = _decision_meta(
            r.decided_by, requesters.get(r.staff_id), user_names
        )
        item.is_self_approved = is_self
        item.decided_by_label = label
        data = item.model_dump(mode="json")
        data["decided_by_name"] = by_name
        out.append(data)
    return out


async def _notify_request_decision(
    session: AsyncSession,
    *,
    staff_id: str,
    kind: str,
    approved: bool,
    req_id: str,
    comment: Optional[str],
    actor_id: str,
) -> None:
    try:
        from notifications.service import notify_many, user_ids_for_staff

        recipients = await user_ids_for_staff(session, staff_id)
        label = {"leave": "Leave", "wfh": "WFH", "checkout": "Checkout"}.get(kind, kind)
        title = f"{label} approved" if approved else f"{label} denied"
        body = comment.strip() if comment else (
            "Your request was approved." if approved else "Your request was denied."
        )
        if comment and approved:
            body = f"Approved. Note: {comment.strip()}"
        elif comment and not approved:
            body = f"Denied. Reason: {comment.strip()}"
        await notify_many(
            session,
            recipients,
            title,
            body,
            link_type=kind,
            link_id=req_id,
            actor_id=actor_id,
        )
    except Exception:
        pass


async def _notify_checkout_pending(
    session: AsyncSession, *, staff_id: str, day_id: str, actor_id: Optional[str] = None
) -> None:
    try:
        from notifications.service import leave_approver_user_ids, notify_many

        approvers = await leave_approver_user_ids(session, staff_id)
        names = await _staff_name_map(session, {staff_id})
        who = names.get(staff_id) or "Someone"
        await notify_many(
            session,
            approvers,
            "Checkout waiting for approval",
            f"{who} checked out and needs approval",
            link_type="checkout",
            link_id=day_id,
            actor_id=actor_id,
        )
    except Exception:
        pass


@router.post("/approvals/{req_type}/{req_id}/approve", dependencies=[_attendance_user])
async def approve_request(
    req_type: str,
    req_id: str,
    body: ApprovalDecision = Body(default_factory=ApprovalDecision),
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    if req_type not in ("leave", "wfh", "checkout"):
        raise HTTPException(status_code=400, detail="type must be leave, wfh, or checkout")

    policy = await _get_policy(session)
    now = _utcnow_naive()
    comment = (body.comment or "").strip() or None

    if req_type == "checkout":
        row = await session.get(AttendanceDay, req_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Attendance day not found")
        if row.checkout_approval_status != RequestStatus.PENDING:
            raise HTTPException(
                status_code=400, detail="Only PENDING checkout approvals can be approved"
            )
        await _assert_can_decide(session, policy, current_user, row.staff_id)
        row.checkout_approval_status = RequestStatus.APPROVED
        row.checkout_decided_by = current_user.id
        row.checkout_decided_at = now
        row.checkout_decision_comment = comment
        _touch(row)
        session.add(row)
        await _notify_request_decision(
            session,
            staff_id=row.staff_id,
            kind="checkout",
            approved=True,
            req_id=row.id,
            comment=comment,
            actor_id=current_user.id,
        )
        await session.commit()
        await session.refresh(row)
        return CheckoutApprovalOut.model_validate(row)

    if req_type == "leave":
        row = await session.get(LeaveRequest, req_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Leave request not found")
        if row.status != RequestStatus.PENDING:
            raise HTTPException(status_code=400, detail="Only PENDING requests can be approved")
        await _assert_can_decide(session, policy, current_user, row.staff_id)
        row.status = RequestStatus.APPROVED
        row.decided_by = current_user.id
        row.decided_at = now
        row.decision_comment = comment
        _touch(row)
        session.add(row)
        await _apply_leave_approval_to_balance(session, row, policy)
        await _notify_request_decision(
            session,
            staff_id=row.staff_id,
            kind="leave",
            approved=True,
            req_id=row.id,
            comment=comment,
            actor_id=current_user.id,
        )
        await session.commit()
        await session.refresh(row)
        return _leave_out(row)

    row = await session.get(WfhRequest, req_id)
    if row is None:
        raise HTTPException(status_code=404, detail="WFH request not found")
    if row.status != RequestStatus.PENDING:
        raise HTTPException(status_code=400, detail="Only PENDING requests can be approved")
    await _assert_can_decide(session, policy, current_user, row.staff_id)
    row.status = RequestStatus.APPROVED
    row.decided_by = current_user.id
    row.decided_at = now
    row.decision_comment = comment
    _touch(row)
    session.add(row)
    await _notify_request_decision(
        session,
        staff_id=row.staff_id,
        kind="wfh",
        approved=True,
        req_id=row.id,
        comment=comment,
        actor_id=current_user.id,
    )
    await session.commit()
    await session.refresh(row)
    return _wfh_out(row)


@router.post("/approvals/{req_type}/{req_id}/deny", dependencies=[_attendance_user])
async def deny_request(
    req_type: str,
    req_id: str,
    body: ApprovalDecision = Body(default_factory=ApprovalDecision),
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    if req_type not in ("leave", "wfh", "checkout"):
        raise HTTPException(status_code=400, detail="type must be leave, wfh, or checkout")

    policy = await _get_policy(session)
    now = _utcnow_naive()
    comment = (body.comment or "").strip() or None

    if req_type == "checkout":
        row = await session.get(AttendanceDay, req_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Attendance day not found")
        if row.checkout_approval_status != RequestStatus.PENDING:
            raise HTTPException(
                status_code=400, detail="Only PENDING checkout approvals can be denied"
            )
        await _assert_can_decide(session, policy, current_user, row.staff_id)
        row.checkout_approval_status = RequestStatus.DENIED
        row.checkout_decided_by = current_user.id
        row.checkout_decided_at = now
        row.checkout_decision_comment = comment
        _touch(row)
        session.add(row)
        await _notify_request_decision(
            session,
            staff_id=row.staff_id,
            kind="checkout",
            approved=False,
            req_id=row.id,
            comment=comment,
            actor_id=current_user.id,
        )
        await session.commit()
        await session.refresh(row)
        return CheckoutApprovalOut.model_validate(row)

    if req_type == "leave":
        row = await session.get(LeaveRequest, req_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Leave request not found")
        if row.status != RequestStatus.PENDING:
            raise HTTPException(status_code=400, detail="Only PENDING requests can be denied")
        await _assert_can_decide(session, policy, current_user, row.staff_id)
        row.status = RequestStatus.DENIED
        row.decided_by = current_user.id
        row.decided_at = now
        row.decision_comment = comment
        _touch(row)
        session.add(row)
        await _notify_request_decision(
            session,
            staff_id=row.staff_id,
            kind="leave",
            approved=False,
            req_id=row.id,
            comment=comment,
            actor_id=current_user.id,
        )
        await session.commit()
        await session.refresh(row)
        return _leave_out(row)

    row = await session.get(WfhRequest, req_id)
    if row is None:
        raise HTTPException(status_code=404, detail="WFH request not found")
    if row.status != RequestStatus.PENDING:
        raise HTTPException(status_code=400, detail="Only PENDING requests can be denied")
    await _assert_can_decide(session, policy, current_user, row.staff_id)
    row.status = RequestStatus.DENIED
    row.decided_by = current_user.id
    row.decided_at = now
    row.decision_comment = comment
    _touch(row)
    session.add(row)
    await _notify_request_decision(
        session,
        staff_id=row.staff_id,
        kind="wfh",
        approved=False,
        req_id=row.id,
        comment=comment,
        actor_id=current_user.id,
    )
    await session.commit()
    await session.refresh(row)
    return _wfh_out(row)


@router.get("/my-team", dependencies=[_attendance_user])
async def my_team(
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    """Direct reports for the current user's linked staff (Tasks / Live Tracker)."""
    from server import Staff

    linked = getattr(current_user, "linked_staff_id", None)
    if not linked:
        return []
    result = await session.execute(
        select(Staff)
        .where(Staff.reports_to_staff_id == linked, Staff.is_active.is_(True))
        .order_by(Staff.name)
    )
    return [
        {"id": s.id, "name": s.name, "staff_type": s.staff_type, "is_active": s.is_active}
        for s in result.scalars().all()
    ]


def _live_fmt_time(dt: datetime) -> str:
    return to_ist(dt).strftime("%H:%M")


def _live_last_activity(
    check_in_at: Optional[datetime],
    check_out_at: Optional[datetime],
    office_name: Optional[str],
) -> Optional[str]:
    if check_out_at:
        msg = f"Checked out {_live_fmt_time(check_out_at)}"
    elif check_in_at:
        msg = f"Checked in {_live_fmt_time(check_in_at)}"
    else:
        return None
    if office_name:
        return f"{msg} · {office_name}"
    return msg


@router.get("/live", response_model=LiveTrackerOut, dependencies=[_attendance_user])
async def live_tracker(
    date: Optional[DateOnly] = Query(default=None),
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    """Live attendance board for a calendar day (default: today IST)."""
    from server import Staff

    day: DateOnly = date if date is not None else today_ist()
    if not isinstance(day, DateOnly):
        raise HTTPException(status_code=400, detail="date must be YYYY-MM-DD")

    is_admin = await _is_attendance_admin(session, current_user)
    team_ids: Optional[List[str]] = None
    if not is_admin:
        linked = getattr(current_user, "linked_staff_id", None)
        if not linked:
            raise HTTPException(status_code=403, detail="Not enough permissions")
        team_ids = await _direct_report_ids(session, linked)
        if not team_ids:
            raise HTTPException(status_code=403, detail="Not enough permissions")

    staff_stmt = select(Staff).where(Staff.is_active.is_(True)).order_by(Staff.name)
    if team_ids is not None:
        staff_stmt = staff_stmt.where(Staff.id.in_(team_ids))
    staff_rows = list((await session.execute(staff_stmt)).scalars().all())
    staff_ids = [s.id for s in staff_rows]

    policy = await _get_policy(session)
    holiday_dates = await _holiday_dates_in_range(session, day, day)
    scheduled_hours = hours_for_date(policy, day, holiday_dates=holiday_dates)
    is_holiday = day in holiday_dates
    is_off_day = scheduled_hours <= 0

    day_by_staff: dict = {}
    leave_staff: Set[str] = set()
    wfh_staff: Set[str] = set()
    office_names: dict = {}

    if staff_ids:
        day_res = await session.execute(
            select(AttendanceDay).where(
                AttendanceDay.work_date == day,
                AttendanceDay.staff_id.in_(staff_ids),
            )
        )
        for row in day_res.scalars().all():
            day_by_staff[row.staff_id] = row

        leave_res = await session.execute(
            select(LeaveRequest.staff_id).where(
                LeaveRequest.status == RequestStatus.APPROVED,
                LeaveRequest.start_date <= day,
                LeaveRequest.end_date >= day,
                LeaveRequest.staff_id.in_(staff_ids),
            )
        )
        leave_staff = {r[0] for r in leave_res.all()}

        wfh_res = await session.execute(
            select(WfhRequest.staff_id).where(
                WfhRequest.status == RequestStatus.APPROVED,
                WfhRequest.work_date == day,
                WfhRequest.staff_id.in_(staff_ids),
            )
        )
        wfh_staff = {r[0] for r in wfh_res.all()}

        loc_ids = {
            r.office_location_id
            for r in day_by_staff.values()
            if r.office_location_id
        }
        if loc_ids:
            loc_res = await session.execute(
                select(OfficeLocation).where(OfficeLocation.id.in_(list(loc_ids)))
            )
            office_names = {loc.id: loc.name for loc in loc_res.scalars().all()}

    now = _utcnow_naive()
    is_today = day == today_ist()
    rows: List[LiveStaffRowOut] = []
    present = absent = on_leave = wfh = off = 0

    # Batch-load sessions for all attendance days on this date
    sessions_by_day: dict = {}
    if day_by_staff:
        day_ids = [d.id for d in day_by_staff.values()]
        sess_res = await session.execute(
            select(AttendanceSession)
            .where(AttendanceSession.attendance_day_id.in_(day_ids))
            .order_by(AttendanceSession.check_in_at.asc())
        )
        for s in sess_res.scalars().all():
            sessions_by_day.setdefault(s.attendance_day_id, []).append(s)

    for staff in staff_rows:
        att = day_by_staff.get(staff.id)
        sessions = sessions_by_day.get(att.id, []) if att else []
        open_sess = _open_session(sessions)
        check_in = att.first_check_in_at if att else None
        check_out = None if open_sess else (att.last_check_out_at if att else None)
        if open_sess:
            act_in, act_out = open_sess.check_in_at, None
        elif sessions:
            last = sessions[-1]
            act_in, act_out = last.check_in_at, last.check_out_at
        else:
            act_in, act_out = check_in, check_out
        office_name = (
            office_names.get(att.office_location_id)
            if att and att.office_location_id
            else None
        )

        join_d = _as_date(getattr(staff, "join_date", None))
        tracking_start = _as_date(getattr(policy, "tracking_start_date", None))
        before_tracking = tracking_start is not None and day < tracking_start
        before_join = join_d is not None and day < join_d

        if before_tracking or before_join:
            status = "NOT_YET"
        elif staff.id in leave_staff:
            status = "LEAVE"
            on_leave += 1
        elif staff.id in wfh_staff:
            status = "WFH"
            wfh += 1
        elif check_in:
            status = "PRESENT"
            present += 1
        elif is_off_day:
            status = "HOLIDAY" if is_holiday else "WEEKLY_OFF"
            off += 1
        elif is_today:
            # Today with no check-in is not absent until the day ends.
            status = "NOT_YET"
        else:
            status = "ABSENT"
            absent += 1

        punctuality = None
        if att and sessions:
            if is_today:
                punctuality = "IN_PROGRESS"
            elif att.punctuality is not None:
                punctuality = (
                    att.punctuality.value
                    if hasattr(att.punctuality, "value")
                    else str(att.punctuality)
                )

        checkout_status = None
        if att and att.checkout_approval_status is not None:
            checkout_status = (
                att.checkout_approval_status.value
                if hasattr(att.checkout_approval_status, "value")
                else str(att.checkout_approval_status)
            )

        closed_wm = None
        if sessions:
            closed_wm = sum_closed_session_minutes(sessions)
        elif att and att.worked_minutes is not None:
            closed_wm = float(att.worked_minutes)
        wm = (
            live_worked_minutes(sessions, now=now)
            if sessions and is_today
            else closed_wm
        )

        rows.append(
            LiveStaffRowOut(
                staff_id=staff.id,
                name=staff.name,
                status=status,
                check_in_at=check_in,
                check_out_at=check_out,
                last_activity=_live_last_activity(act_in, act_out, office_name),
                worked_minutes=wm,
                worked_minutes_closed=closed_wm,
                has_open_session=open_sess is not None,
                open_check_in_at=open_sess.check_in_at if open_sess else None,
                punctuality=punctuality,
                checkout_approval_status=checkout_status,
            )
        )

    totals = LiveTotalsOut(
        total=len(rows),
        present=present,
        absent=absent,
        on_leave=on_leave,
        wfh=wfh,
        off=off,
    )
    return LiveTrackerOut(date=day, totals=totals, rows=rows)


@router.get("/today-summary", response_model=TodaySummaryOut, dependencies=[_attendance_user])
async def today_summary(
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    from server import Staff

    day = today_ist()
    is_admin = await _is_attendance_admin(session, current_user)
    team_ids: Optional[List[str]] = None
    if not is_admin:
        linked = getattr(current_user, "linked_staff_id", None)
        if not linked:
            return TodaySummaryOut(total_employees=0, checked_in=0, on_leave=0, wfh=0)
        team_ids = await _direct_report_ids(session, linked)
        if not team_ids:
            return TodaySummaryOut(total_employees=0, checked_in=0, on_leave=0, wfh=0)

    staff_stmt = select(func.count()).select_from(Staff).where(Staff.is_active.is_(True))
    if team_ids is not None:
        staff_stmt = staff_stmt.where(Staff.id.in_(team_ids))
    total = (await session.execute(staff_stmt)).scalar() or 0

    checked_stmt = (
        select(func.count())
        .select_from(AttendanceDay)
        .where(
            AttendanceDay.work_date == day,
            AttendanceDay.first_check_in_at.is_not(None),
        )
    )
    if team_ids is not None:
        checked_stmt = checked_stmt.where(AttendanceDay.staff_id.in_(team_ids))
    checked_in = (await session.execute(checked_stmt)).scalar() or 0

    leave_stmt = select(func.count(func.distinct(LeaveRequest.staff_id))).where(
        LeaveRequest.status == RequestStatus.APPROVED,
        LeaveRequest.start_date <= day,
        LeaveRequest.end_date >= day,
    )
    if team_ids is not None:
        leave_stmt = leave_stmt.where(LeaveRequest.staff_id.in_(team_ids))
    on_leave = (await session.execute(leave_stmt)).scalar() or 0

    wfh_stmt = (
        select(func.count())
        .select_from(WfhRequest)
        .where(
            WfhRequest.work_date == day,
            WfhRequest.status == RequestStatus.APPROVED,
        )
    )
    if team_ids is not None:
        wfh_stmt = wfh_stmt.where(WfhRequest.staff_id.in_(team_ids))
    wfh = (await session.execute(wfh_stmt)).scalar() or 0

    return TodaySummaryOut(
        total_employees=int(total),
        checked_in=int(checked_in),
        on_leave=int(on_leave),
        wfh=int(wfh),
    )


# --- Reports (admin = all; manager = team; else 403) ---------------------------

def _as_date(value) -> Optional[DateOnly]:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, DateOnly):
        return value
    return None


async def _report_scope_staff_ids(
    session: AsyncSession,
    current_user,
    staff_id: Optional[str],
) -> Tuple[List[str], Dict[str, str], Dict[str, Optional[DateOnly]]]:
    """Active staff ids + names + join dates. 403 if neither admin nor manager."""
    from server import Staff

    is_admin = await _is_attendance_admin(session, current_user)
    team_ids: Optional[List[str]] = None
    if not is_admin:
        linked = getattr(current_user, "linked_staff_id", None)
        if not linked:
            raise HTTPException(status_code=403, detail="Not enough permissions")
        team_ids = await _direct_report_ids(session, linked)
        if not team_ids:
            raise HTTPException(status_code=403, detail="Not enough permissions")

    stmt = select(Staff).where(Staff.is_active.is_(True)).order_by(Staff.name)
    if team_ids is not None:
        stmt = stmt.where(Staff.id.in_(team_ids))
    if staff_id:
        if team_ids is not None and staff_id not in team_ids:
            raise HTTPException(status_code=403, detail="Not enough permissions")
        stmt = stmt.where(Staff.id == staff_id)
    rows = list((await session.execute(stmt)).scalars().all())
    names = {s.id: s.name for s in rows}
    joins = {s.id: _as_date(getattr(s, "join_date", None)) for s in rows}
    return [s.id for s in rows], names, joins


async def _finalize_days_in_range(
    session: AsyncSession,
    staff_ids: List[str],
    start: DateOnly,
    end: DateOnly,
    policy: AttendancePolicy,
) -> List[AttendanceDay]:
    if not staff_ids:
        return []
    result = await session.execute(
        select(AttendanceDay).where(
            AttendanceDay.staff_id.in_(staff_ids),
            AttendanceDay.work_date >= start,
            AttendanceDay.work_date <= end,
        )
    )
    days = list(result.scalars().all())
    mutated = False
    for row in days:
        sessions = await _load_sessions(session, row.id)
        if await _finalize_day_if_past(session, row, sessions, policy):
            mutated = True
    if mutated:
        await session.commit()
        for row in days:
            await session.refresh(row)
    return days


def _punct_val(p) -> Optional[str]:
    if p is None:
        return None
    return p.value if hasattr(p, "value") else str(p)


@router.get("/reports/summary", dependencies=[_attendance_user])
async def report_summary(
    from_date: DateOnly = Query(..., alias="from"),
    to_date: DateOnly = Query(..., alias="to"),
    staff_id: Optional[str] = Query(default=None),
    format: Optional[str] = Query(default=None),
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    if to_date < from_date:
        raise HTTPException(status_code=400, detail="'to' must be on or after 'from'")
    staff_ids, names, joins = await _report_scope_staff_ids(
        session, current_user, staff_id
    )
    policy = await _get_policy(session)
    holidays = await _holiday_dates_in_range(session, from_date, to_date)
    tracking_start = _as_date(getattr(policy, "tracking_start_date", None))
    today = today_ist()

    days = await _finalize_days_in_range(session, staff_ids, from_date, to_date, policy)
    days_by_staff: Dict[str, List[AttendanceDay]] = {sid: [] for sid in staff_ids}
    for d in days:
        days_by_staff.setdefault(d.staff_id, []).append(d)

    # Leaves overlapping range
    leave_rows: List[LeaveRequest] = []
    leave_types: Dict[str, LeaveType] = {}
    if staff_ids:
        lr = await session.execute(
            select(LeaveRequest).where(
                LeaveRequest.staff_id.in_(staff_ids),
                LeaveRequest.start_date <= to_date,
                LeaveRequest.end_date >= from_date,
            )
        )
        leave_rows = list(lr.scalars().all())
        type_ids = {r.leave_type_id for r in leave_rows}
        if type_ids:
            tr = await session.execute(
                select(LeaveType).where(LeaveType.id.in_(list(type_ids)))
            )
            leave_types = {t.id: t for t in tr.scalars().all()}

    wfh_rows: List[WfhRequest] = []
    if staff_ids:
        wr = await session.execute(
            select(WfhRequest).where(
                WfhRequest.staff_id.in_(staff_ids),
                WfhRequest.work_date >= from_date,
                WfhRequest.work_date <= to_date,
            )
        )
        wfh_rows = list(wr.scalars().all())

    leave_pending_days: Dict[str, float] = {sid: 0.0 for sid in staff_ids}
    unpaid_days: Dict[str, float] = {sid: 0.0 for sid in staff_ids}
    leave_dates_approved: Dict[str, Set[DateOnly]] = {sid: set() for sid in staff_ids}
    for lv in leave_rows:
        days_v = float(lv.days or 0)
        if lv.status == RequestStatus.APPROVED:
            lt = leave_types.get(lv.leave_type_id)
            if lt is not None and not lt.is_paid:
                unpaid_days[lv.staff_id] = unpaid_days.get(lv.staff_id, 0) + days_v
            cursor = max(lv.start_date, from_date)
            end = min(lv.end_date, to_date)
            while cursor <= end:
                leave_dates_approved.setdefault(lv.staff_id, set()).add(cursor)
                cursor += timedelta(days=1)
        elif lv.status == RequestStatus.PENDING:
            leave_pending_days[lv.staff_id] = (
                leave_pending_days.get(lv.staff_id, 0) + days_v
            )

    wfh_pending: Dict[str, int] = {sid: 0 for sid in staff_ids}
    wfh_dates_approved: Dict[str, Set[DateOnly]] = {sid: set() for sid in staff_ids}
    for w in wfh_rows:
        if w.status == RequestStatus.APPROVED:
            wfh_dates_approved.setdefault(w.staff_id, set()).add(w.work_date)
        elif w.status == RequestStatus.PENDING:
            wfh_pending[w.staff_id] = wfh_pending.get(w.staff_id, 0) + 1

    out = []
    for sid in staff_ids:
        staff_days = days_by_staff.get(sid, [])
        present_dates = {
            d.work_date for d in staff_days if d.first_check_in_at is not None
        }
        stats = attendance_presence_stats(
            policy,
            from_date,
            to_date,
            holiday_dates=holidays,
            tracking_start=tracking_start,
            join_date=joins.get(sid),
            today=today,
            present_dates=present_dates,
            leave_dates=leave_dates_approved.get(sid, set()),
            wfh_dates=wfh_dates_approved.get(sid, set()),
        )
        worked_vals = [
            float(d.worked_minutes)
            for d in staff_days
            if d.worked_minutes is not None
        ]
        away_vals = [
            float(d.away_minutes or 0)
            for d in staff_days
            if d.away_minutes is not None
        ]
        avg_hours = (
            round((sum(worked_vals) / len(worked_vals)) / 60.0, 2)
            if worked_vals
            else 0.0
        )
        undertime = sum(
            1 for d in staff_days if _punct_val(d.punctuality) == "UNDERTIME"
        )
        overtime = sum(
            1 for d in staff_days if _punct_val(d.punctuality) == "OVERTIME"
        )
        total_away_hours = round(sum(away_vals) / 60.0, 2) if away_vals else 0.0

        out.append(
            {
                "staff_id": sid,
                "staff_name": names.get(sid),
                "working_days": stats["working_days"],
                "present_days": stats["present_days"],
                "absent_days": stats["absent_days"],
                "avg_worked_hours": avg_hours,
                "undertime_count": undertime,
                "overtime_count": overtime,
                "total_away_hours": total_away_hours,
                "leaves_approved_days": stats["leave_days"],
                "leaves_pending_days": round(leave_pending_days.get(sid, 0), 2),
                "unpaid_days": round(unpaid_days.get(sid, 0), 2),
                "wfh_approved": stats["wfh_days"],
                "wfh_pending": wfh_pending.get(sid, 0),
            }
        )

    if (format or "").lower() == "xlsx":
        cols = [
            ("staff_name", "Staff"),
            ("working_days", "Working days"),
            ("present_days", "Present days"),
            ("absent_days", "Absent days"),
            ("avg_worked_hours", "Avg worked hours"),
            ("undertime_count", "Undertime"),
            ("overtime_count", "Overtime"),
            ("total_away_hours", "Away hours"),
            ("leaves_approved_days", "Leaves approved (days)"),
            ("leaves_pending_days", "Leaves pending (days)"),
            ("unpaid_days", "Unpaid days"),
            ("wfh_approved", "WFH approved"),
            ("wfh_pending", "WFH pending"),
        ]
        return excel_response(
            out,
            cols,
            filename=report_filename("summary", from_date, to_date),
        )
    return out


@router.get("/reports/details", dependencies=[_attendance_user])
async def report_details(
    from_date: DateOnly = Query(..., alias="from"),
    to_date: DateOnly = Query(..., alias="to"),
    staff_id: Optional[str] = Query(default=None),
    punctuality: Optional[str] = Query(default=None),
    format: Optional[str] = Query(default=None),
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    if to_date < from_date:
        raise HTTPException(status_code=400, detail="'to' must be on or after 'from'")
    punct_filter = None
    if punctuality:
        key = punctuality.strip().upper()
        if key not in {"ON_TIME", "UNDERTIME", "OVERTIME"}:
            raise HTTPException(
                status_code=400,
                detail="punctuality must be ON_TIME, UNDERTIME, or OVERTIME",
            )
        punct_filter = key

    staff_ids, names, _joins = await _report_scope_staff_ids(
        session, current_user, staff_id
    )
    policy = await _get_policy(session)
    days = await _finalize_days_in_range(session, staff_ids, from_date, to_date, policy)

    # Session counts
    sess_counts: Dict[str, int] = {}
    if days:
        day_ids = [d.id for d in days]
        sc = await session.execute(
            select(
                AttendanceSession.attendance_day_id,
                func.count(AttendanceSession.id),
            )
            .where(AttendanceSession.attendance_day_id.in_(day_ids))
            .group_by(AttendanceSession.attendance_day_id)
        )
        sess_counts = {row[0]: int(row[1]) for row in sc.all()}

    out = []
    for d in sorted(days, key=lambda x: (names.get(x.staff_id) or "", x.work_date)):
        pv = _punct_val(d.punctuality)
        if punct_filter and pv != punct_filter:
            continue
        status = d.status.value if hasattr(d.status, "value") else str(d.status)
        out.append(
            {
                "staff_id": d.staff_id,
                "staff_name": names.get(d.staff_id),
                "date": d.work_date,
                "status": status,
                "first_check_in_at": d.first_check_in_at,
                "last_check_out_at": d.last_check_out_at,
                "worked_minutes": d.worked_minutes,
                "away_minutes": d.away_minutes,
                "session_count": sess_counts.get(d.id, 0),
                "punctuality": pv,
            }
        )

    if (format or "").lower() == "xlsx":
        cols = [
            ("staff_name", "Staff"),
            ("date", "Date"),
            ("status", "Status"),
            ("first_check_in_at", "First in"),
            ("last_check_out_at", "Last out"),
            ("worked_minutes", "Worked (min)"),
            ("away_minutes", "Away (min)"),
            ("session_count", "Sessions"),
            ("punctuality", "Punctuality"),
        ]
        return excel_response(
            out,
            cols,
            filename=report_filename("details", from_date, to_date),
            date_cols=["date"],
            datetime_cols=["first_check_in_at", "last_check_out_at"],
        )
    # JSON: serialize dates
    json_out = []
    for row in out:
        item = dict(row)
        item["date"] = row["date"].isoformat() if row["date"] else None
        item["first_check_in_at"] = (
            row["first_check_in_at"].isoformat() if row["first_check_in_at"] else None
        )
        item["last_check_out_at"] = (
            row["last_check_out_at"].isoformat() if row["last_check_out_at"] else None
        )
        json_out.append(item)
    return json_out


@router.get("/reports/leaves", dependencies=[_attendance_user])
async def report_leaves(
    from_date: DateOnly = Query(..., alias="from"),
    to_date: DateOnly = Query(..., alias="to"),
    staff_id: Optional[str] = Query(default=None),
    format: Optional[str] = Query(default=None),
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    if to_date < from_date:
        raise HTTPException(status_code=400, detail="'to' must be on or after 'from'")
    staff_ids, names, _joins = await _report_scope_staff_ids(
        session, current_user, staff_id
    )
    if not staff_ids:
        return [] if (format or "").lower() != "xlsx" else excel_response(
            [],
            [("staff_name", "Staff")],
            filename=report_filename("leaves", from_date, to_date),
        )

    result = await session.execute(
        select(LeaveRequest)
        .where(
            LeaveRequest.staff_id.in_(staff_ids),
            LeaveRequest.start_date <= to_date,
            LeaveRequest.end_date >= from_date,
        )
        .order_by(LeaveRequest.start_date.desc())
    )
    rows = list(result.scalars().all())
    type_ids = {r.leave_type_id for r in rows}
    type_names: Dict[str, str] = {}
    if type_ids:
        tr = await session.execute(select(LeaveType).where(LeaveType.id.in_(list(type_ids))))
        type_names = {t.id: t.name for t in tr.scalars().all()}
    decider_ids = {r.decided_by for r in rows if r.decided_by}
    user_names = await _user_display_names(session, decider_ids)

    out = []
    for r in rows:
        st = r.status.value if hasattr(r.status, "value") else str(r.status)
        out.append(
            {
                "staff_id": r.staff_id,
                "staff_name": names.get(r.staff_id),
                "leave_type": type_names.get(r.leave_type_id),
                "start_date": r.start_date,
                "end_date": r.end_date,
                "days": float(r.days) if r.days is not None else None,
                "status": st,
                "decided_by": r.decided_by,
                "decided_by_name": user_names.get(r.decided_by) if r.decided_by else None,
                "decision_comment": r.decision_comment,
                "reason": r.reason,
            }
        )

    if (format or "").lower() == "xlsx":
        cols = [
            ("staff_name", "Staff"),
            ("leave_type", "Type"),
            ("start_date", "Start"),
            ("end_date", "End"),
            ("days", "Days"),
            ("status", "Status"),
            ("decided_by_name", "Decided by"),
            ("decision_comment", "Comment"),
            ("reason", "Reason"),
        ]
        return excel_response(
            out,
            cols,
            filename=report_filename("leaves", from_date, to_date),
            date_cols=["start_date", "end_date"],
        )
    return [
        {
            **row,
            "start_date": row["start_date"].isoformat(),
            "end_date": row["end_date"].isoformat(),
        }
        for row in out
    ]


@router.get("/reports/wfh", dependencies=[_attendance_user])
async def report_wfh(
    from_date: DateOnly = Query(..., alias="from"),
    to_date: DateOnly = Query(..., alias="to"),
    staff_id: Optional[str] = Query(default=None),
    format: Optional[str] = Query(default=None),
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    if to_date < from_date:
        raise HTTPException(status_code=400, detail="'to' must be on or after 'from'")
    staff_ids, names, _joins = await _report_scope_staff_ids(
        session, current_user, staff_id
    )
    if not staff_ids:
        empty = []
        if (format or "").lower() == "xlsx":
            return excel_response(
                empty,
                [("staff_name", "Staff")],
                filename=report_filename("wfh", from_date, to_date),
            )
        return empty

    result = await session.execute(
        select(WfhRequest)
        .where(
            WfhRequest.staff_id.in_(staff_ids),
            WfhRequest.work_date >= from_date,
            WfhRequest.work_date <= to_date,
        )
        .order_by(WfhRequest.work_date.desc())
    )
    rows = list(result.scalars().all())
    decider_ids = {r.decided_by for r in rows if r.decided_by}
    user_names = await _user_display_names(session, decider_ids)

    out = []
    for r in rows:
        st = r.status.value if hasattr(r.status, "value") else str(r.status)
        out.append(
            {
                "staff_id": r.staff_id,
                "staff_name": names.get(r.staff_id),
                "date": r.work_date,
                "status": st,
                "decided_by": r.decided_by,
                "decided_by_name": user_names.get(r.decided_by) if r.decided_by else None,
                "decision_comment": r.decision_comment,
                "reason": r.reason,
            }
        )

    if (format or "").lower() == "xlsx":
        cols = [
            ("staff_name", "Staff"),
            ("date", "Date"),
            ("status", "Status"),
            ("decided_by_name", "Decided by"),
            ("decision_comment", "Comment"),
            ("reason", "Reason"),
        ]
        return excel_response(
            out,
            cols,
            filename=report_filename("wfh", from_date, to_date),
            date_cols=["date"],
        )
    return [
        {**row, "date": row["date"].isoformat()}
        for row in out
    ]


@router.get("/reports/leave-quota", dependencies=[_attendance_user])
async def report_leave_quota(
    year: Optional[int] = Query(default=None),
    staff_id: Optional[str] = Query(default=None),
    format: Optional[str] = Query(default=None),
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    yr = year if year is not None else today_ist().year
    staff_ids, names, _joins = await _report_scope_staff_ids(
        session, current_user, staff_id
    )
    policy = await _get_policy(session)
    year_start = DateOnly(yr, 1, 1)
    year_end = DateOnly(yr, 12, 31)

    out = []
    for sid in staff_ids:
        bal_res = await session.execute(
            select(LeaveBalance).where(
                LeaveBalance.staff_id == sid, LeaveBalance.year == yr
            )
        )
        bal = bal_res.scalar_one_or_none()
        pending_q = await session.execute(
            select(func.coalesce(func.sum(LeaveRequest.days), 0))
            .select_from(LeaveRequest)
            .join(LeaveType, LeaveType.id == LeaveRequest.leave_type_id)
            .where(
                LeaveRequest.staff_id == sid,
                LeaveRequest.status == RequestStatus.PENDING,
                LeaveType.counts_against_quota.is_(True),
                LeaveRequest.start_date <= year_end,
                LeaveRequest.end_date >= year_start,
            )
        )
        pending = float(pending_q.scalar() or 0)
        # Read-only: do not create LeaveBalance rows from reports.
        quota = float(bal.entitled) if bal else float(policy.annual_leave_quota or 0)
        used = float(bal.used) if bal else 0.0
        unpaid = float(getattr(bal, "unpaid", 0.0) or 0.0) if bal else 0.0
        earned = 0.0
        left = compute_leave_left(quota, earned, used)
        out.append(
            {
                "staff_id": sid,
                "staff_name": names.get(sid),
                "year": yr,
                "quota": quota,
                "used": used,
                "pending": pending,
                "left": left,
                "unpaid": unpaid,
                "earned": earned,
            }
        )

    if (format or "").lower() == "xlsx":
        cols = [
            ("staff_name", "Staff"),
            ("year", "Year"),
            ("quota", "Quota"),
            ("used", "Used"),
            ("pending", "Pending"),
            ("left", "Left"),
            ("unpaid", "Unpaid"),
            ("earned", "Earned"),
        ]
        return excel_response(
            out,
            cols,
            filename=f"attendance_leave_quota_{yr}.xlsx",
        )
    return out
