from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import extract, select
from sqlalchemy.ext.asyncio import AsyncSession

from attendance.models import AttendancePolicy, Holiday, LeaveType, OfficeLocation, _utcnow_naive
from attendance.schemas import (
    AttendancePolicyOut,
    AttendancePolicyUpdate,
    HolidayCreate,
    HolidayOut,
    HolidayUpdate,
    LeaveTypeCreate,
    LeaveTypeOut,
    LeaveTypeUpdate,
    OfficeLocationCreate,
    OfficeLocationOut,
    OfficeLocationUpdate,
)
from core.deps import get_current_user, get_session, require_any_module, require_module

router = APIRouter(prefix="/attendance", tags=["attendance"])

_admin = Depends(require_module("attendance-admin"))


def _touch(row) -> None:
    row.updated_at = _utcnow_naive()


def _location_out(row: OfficeLocation) -> OfficeLocationOut:
    return OfficeLocationOut.model_validate(row)


@router.get(
    "/health",
    dependencies=[Depends(require_any_module("attendance", "attendance-admin"))],
)
async def attendance_health(current_user=Depends(get_current_user)):
    return {"module": "attendance", "ok": True}


# --- Policy (singleton) -------------------------------------------------------

@router.get("/policy", response_model=AttendancePolicyOut, dependencies=[_admin])
async def get_policy(session: AsyncSession = Depends(get_session)):
    result = await session.execute(select(AttendancePolicy).limit(1))
    policy = result.scalar_one_or_none()
    if policy is None:
        raise HTTPException(status_code=404, detail="Attendance policy not configured")
    return policy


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
    _touch(policy)
    session.add(policy)
    await session.commit()
    await session.refresh(policy)
    return policy


# --- Office locations ---------------------------------------------------------

@router.get("/locations", response_model=List[OfficeLocationOut], dependencies=[_admin])
async def list_locations(session: AsyncSession = Depends(get_session)):
    result = await session.execute(select(OfficeLocation).order_by(OfficeLocation.name))
    return [_location_out(row) for row in result.scalars().all()]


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

@router.get("/leave-types", response_model=List[LeaveTypeOut], dependencies=[_admin])
async def list_leave_types(session: AsyncSession = Depends(get_session)):
    result = await session.execute(select(LeaveType).order_by(LeaveType.name))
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
