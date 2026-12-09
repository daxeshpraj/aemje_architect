"""Attendance request/response schemas."""

from __future__ import annotations

from datetime import date as DateOnly
from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator


class AttendancePolicyOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    geofence_m: int
    require_selfie: bool
    approve_visits: bool
    checkout_approval: bool
    working_days: List[str]
    std_hours: float
    grace_min: int
    annual_leave_quota: int
    leave_credit: str
    optional_holidays: int
    auto_leave: bool
    direct_wfh: bool
    created_at: datetime
    updated_at: datetime


class AttendancePolicyUpdate(BaseModel):
    geofence_m: Optional[int] = Field(default=None, ge=0)
    require_selfie: Optional[bool] = None
    approve_visits: Optional[bool] = None
    checkout_approval: Optional[bool] = None
    working_days: Optional[List[str]] = None
    std_hours: Optional[float] = Field(default=None, gt=0)
    grace_min: Optional[int] = Field(default=None, ge=0)
    annual_leave_quota: Optional[int] = Field(default=None, ge=0)
    leave_credit: Optional[str] = None
    optional_holidays: Optional[int] = Field(default=None, ge=0)
    auto_leave: Optional[bool] = None
    direct_wfh: Optional[bool] = None

    @field_validator("working_days")
    @classmethod
    def _validate_working_days(cls, v: Optional[List[str]]) -> Optional[List[str]]:
        if v is None:
            return v
        allowed = {"MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"}
        cleaned = [d.upper() for d in v]
        bad = [d for d in cleaned if d not in allowed]
        if bad:
            raise ValueError(f"Invalid working_days values: {bad}")
        return cleaned


class OfficeLocationCreate(BaseModel):
    name: str = Field(min_length=1)
    address: Optional[str] = None
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    # Optional per-location override; not persisted until a future schema migration.
    geofence_m: Optional[int] = Field(default=None, ge=0)
    is_active: bool = True


class OfficeLocationUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1)
    address: Optional[str] = None
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)
    geofence_m: Optional[int] = Field(default=None, ge=0)
    is_active: Optional[bool] = None


class OfficeLocationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    address: Optional[str] = None
    latitude: float
    longitude: float
    is_active: bool
    geofence_m: Optional[int] = None
    created_at: datetime
    updated_at: datetime


class HolidayCreate(BaseModel):
    date: DateOnly
    name: str = Field(min_length=1)
    is_optional: bool = False


class HolidayUpdate(BaseModel):
    date: Optional[DateOnly] = None
    name: Optional[str] = Field(default=None, min_length=1)
    is_optional: Optional[bool] = None


class HolidayOut(BaseModel):
    model_config = ConfigDict(from_attributes=True, populate_by_name=True)

    id: str
    date: DateOnly = Field(validation_alias="holiday_date")
    name: str
    is_optional: bool
    created_at: datetime
    updated_at: datetime


class LeaveTypeCreate(BaseModel):
    name: str = Field(min_length=1)
    is_paid: bool = True
    counts_against_quota: bool = True
    is_active: bool = True


class LeaveTypeUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1)
    is_paid: Optional[bool] = None
    counts_against_quota: Optional[bool] = None
    is_active: Optional[bool] = None


class LeaveTypeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    is_paid: bool
    counts_against_quota: bool
    is_active: bool
    created_at: datetime
    updated_at: datetime
