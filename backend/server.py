from fastapi import FastAPI, APIRouter, HTTPException, Depends, UploadFile, File, Query, Request
import shutil

from fastapi.responses import JSONResponse, FileResponse
from fastapi.encoders import jsonable_encoder
import pandas as pd
import io
from contextlib import asynccontextmanager
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
import os
import logging
import re
import subprocess
import urllib.parse
from pathlib import Path
from typing import List, Optional
import uuid
from datetime import datetime, timezone, tzinfo, timedelta
from enum import Enum
from sqlmodel import SQLModel, Field, Session, create_engine, select, Relationship
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy import CheckConstraint, DateTime, Index, text, extract, or_, cast, String, func, delete as sql_delete
from jose import JWTError, jwt
from passlib.context import CryptContext

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

from core.deps import (  # noqa: E402
    ALGORITHM,
    SECRET_KEY,
    _user_has_module,
    get_admin_user,
    get_current_user,
    get_session,
    oauth2_scheme,
    require_any_module,
    require_module,
    user_has_module,
)
from core.hidden import (  # noqa: E402
    HiddenCtx,
    can_manage_hidden,
    ensure_project_visible,
    ensure_scope_visible,
    ensure_upload_visible,
    get_hidden_ctx,
    get_visible_row,
    hidden_ctx_for,
    strip_hidden_fields,
    visible_link_clause,
    visible_project_clause,
    # B2
    ensure_staff_deletable,
    execute_delete,
    get_visible_customer,
    get_visible_inquiry,
    get_visible_vendor,
    require_hide_manager,
    require_hide_owner,
    visible_customer_clause,
    visible_inquiry_clause,
    visible_vendor_clause,
    check_hide_password,
    username_is_hide_manager,
    PROJECT_NOT_FOUND,
)
from attendance.router import router as attendance_router  # noqa: E402
from attendance import models as attendance_models  # noqa: E402,F401
from tasks.router import router as tasks_router  # noqa: E402
from tasks import models as tasks_models  # noqa: E402,F401
from notifications.router import router as notifications_router  # noqa: E402
from notifications import models as notifications_models  # noqa: E402,F401
from notifications.scheduler import start_scheduler, stop_scheduler  # noqa: E402

def naive_dt(**kwargs):
    """SQLModel 0.0.22+ treats datetime as timezone-aware. This DB stores naive timestamps."""
    return Field(sa_type=DateTime(timezone=False), **kwargs)

# Database connection
DATABASE_URL = os.environ.get('DATABASE_URL')
if not DATABASE_URL:
    raise RuntimeError("DATABASE_URL is required. Set it in backend/.env")
engine = create_async_engine(DATABASE_URL, echo=False)
async_session = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Create tables on startup — legacy app tables only.
    # Attendance/tasks (and future feature packages) register on SQLModel.metadata
    # when imported, but must be created ONLY by Alembic migrations. Passing an
    # explicit tables=[...] list keeps create_all from inventing those schemas
    # (and their enums) ahead of reviewed revisions.
    async with engine.begin() as conn:
        def _create_legacy_tables(sync_conn):
            SQLModel.metadata.create_all(
                sync_conn,
                tables=[
                    Customer.__table__,
                    Inquiry.__table__,
                    VendorTypeMaster.__table__,
                    DesignationMaster.__table__,
                    PermissionMapping.__table__,
                    PartnerShare.__table__,
                    ProjectScope.__table__,
                    Project.__table__,
                    Vendor.__table__,
                    VendorPayment.__table__,
                    VendorContract.__table__,
                    CustomerPayment.__table__,
                    GeneralExpense.__table__,
                    LooseExpense.__table__,
                    ServiceExpense.__table__,
                    Staff.__table__,
                    StaffTransaction.__table__,
                    PersonMaster.__table__,
                    PersonalLoan.__table__,
                    LoanRepayment.__table__,
                    LoosePurchase.__table__,
                    ProjectAdditionalWork.__table__,
                    ProjectDiscount.__table__,
                    User.__table__,
                ],
            )

        await conn.run_sync(_create_legacy_tables)
        
        # Legacy startup ALTER/UPDATE patches (kept for existing installs).
        # New schema changes must use Alembic migrations under backend/alembic/versions/
        # (see local_setup_guide.md). Do not add new statements to this list.
        migrations = [
            "ALTER TABLE vendor ADD COLUMN IF NOT EXISTS vendor_type_id VARCHAR",
            "ALTER TABLE staff ADD COLUMN IF NOT EXISTS designation_id VARCHAR",
            "ALTER TABLE stafftransaction ADD COLUMN IF NOT EXISTS paid_by VARCHAR",
            "ALTER TABLE loanrepayment ADD COLUMN IF NOT EXISTS type VARCHAR DEFAULT 'RETURNED'",
            "ALTER TABLE loanrepayment ADD COLUMN IF NOT EXISTS person_name VARCHAR",
            "ALTER TABLE generalexpense ADD COLUMN IF NOT EXISTS added_by VARCHAR",
            "ALTER TABLE generalexpense ADD COLUMN IF NOT EXISTS paid_by VARCHAR",
            "ALTER TABLE serviceexpense ADD COLUMN IF NOT EXISTS paid_by VARCHAR",
            "ALTER TABLE stafftransaction ADD COLUMN IF NOT EXISTS ledger_type VARCHAR DEFAULT 'BANK'",
            "ALTER TABLE stafftransaction ADD COLUMN IF NOT EXISTS person_name VARCHAR",
            "ALTER TABLE stafftransaction ALTER COLUMN staff_id DROP NOT NULL",
            "ALTER TABLE \"user\" ADD COLUMN IF NOT EXISTS linked_staff_id VARCHAR",
            "ALTER TABLE \"user\" ADD COLUMN IF NOT EXISTS profile_image VARCHAR",
            "ALTER TABLE project ADD COLUMN IF NOT EXISTS parent_id VARCHAR",
            "ALTER TABLE project ADD COLUMN IF NOT EXISTS profit_distributed BOOLEAN DEFAULT FALSE",
            "ALTER TABLE customerpayment ADD COLUMN IF NOT EXISTS scope_id VARCHAR",
            "ALTER TABLE projectscope ADD COLUMN IF NOT EXISTS amount_mode VARCHAR DEFAULT 'text'",
            "UPDATE looseexpense SET category = 'Extra Work' WHERE category = 'Miscellaneous'",
            "ALTER TABLE vendorcontract ADD COLUMN IF NOT EXISTS description VARCHAR",
        ]
        
        for m in migrations:
            try:
                await conn.execute(text(m))
            except Exception as e:
                logging.warning(f"Migration step failed: {m} - {e}")

        # Complex migrations
        try:
            await conn.execute(text("""
                UPDATE loanrepayment 
                SET person_name = (SELECT person_name FROM personalloan WHERE personalloan.id = loanrepayment.loan_id)
                WHERE person_name IS NULL
            """))
        except: pass

        try:
            await conn.execute(text("""
                CREATE TABLE IF NOT EXISTS projectscope (
                    id VARCHAR PRIMARY KEY,
                    project_id VARCHAR NOT NULL REFERENCES project(id),
                    name VARCHAR NOT NULL,
                    contract_amount FLOAT NOT NULL,
                    created_at TIMESTAMP
                )
            """))
        except: pass

        try:
            await conn.execute(text("""
                CREATE TABLE IF NOT EXISTS vendorcontract (
                    id VARCHAR PRIMARY KEY,
                    vendor_id VARCHAR REFERENCES vendor(id),
                    project_id VARCHAR REFERENCES project(id),
                    contract_amount FLOAT NOT NULL,
                    status VARCHAR DEFAULT 'ACTIVE',
                    created_at TIMESTAMP
                )
            """))
        except: pass

        try:
            await conn.execute(text("""
                CREATE TABLE IF NOT EXISTS customer (
                    id VARCHAR PRIMARY KEY,
                    name VARCHAR NOT NULL,
                    contact_number VARCHAR,
                    email VARCHAR,
                    address VARCHAR,
                    created_at TIMESTAMP
                )
            """))
        except: pass

        try:
            await conn.execute(text("""
                CREATE TABLE IF NOT EXISTS inquiry (
                    id VARCHAR PRIMARY KEY,
                    customer_id VARCHAR NOT NULL REFERENCES customer(id),
                    inquiry_date TIMESTAMP NOT NULL,
                    project_type VARCHAR NOT NULL,
                    source VARCHAR NOT NULL,
                    reference_by VARCHAR,
                    approx_budget FLOAT,
                    design_charge FLOAT,
                    square_foot FLOAT,
                    service_requested VARCHAR,
                    description VARCHAR,
                    status VARCHAR NOT NULL,
                    created_at TIMESTAMP
                )
            """))
        except: pass

        try:
            await conn.execute(text("""
                CREATE TABLE IF NOT EXISTS looseexpense (
                    id VARCHAR PRIMARY KEY,
                    project_id VARCHAR NOT NULL REFERENCES project(id),
                    vendor_name VARCHAR NOT NULL,
                    amount FLOAT NOT NULL,
                    date TIMESTAMP NOT NULL,
                    category VARCHAR NOT NULL,
                    description VARCHAR,
                    payment_mode VARCHAR NOT NULL,
                    added_by VARCHAR,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
            """))
        except: pass

        try:
            await conn.execute(text("""
                CREATE TABLE IF NOT EXISTS serviceexpense (
                    id VARCHAR PRIMARY KEY,
                    service_name VARCHAR NOT NULL,
                    vendor_name VARCHAR,
                    amount FLOAT NOT NULL,
                    date TIMESTAMP NOT NULL,
                    category VARCHAR NOT NULL,
                    description VARCHAR,
                    payment_mode VARCHAR NOT NULL,
                    added_by VARCHAR,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
            """))
        except: pass

        try:
            await conn.execute(text("""
                CREATE TABLE IF NOT EXISTS projectadditionalwork (
                    id VARCHAR PRIMARY KEY,
                    project_id VARCHAR NOT NULL REFERENCES project(id),
                    title VARCHAR NOT NULL,
                    amount FLOAT NOT NULL,
                    date TIMESTAMP NOT NULL,
                    description VARCHAR,
                    created_at TIMESTAMP
                )
            """))
        except: pass

        try:
            await conn.execute(text("""
                CREATE TABLE IF NOT EXISTS partnerprojectshare (
                    id VARCHAR PRIMARY KEY,
                    partner_id VARCHAR REFERENCES staff(id),
                    project_id VARCHAR REFERENCES project(id),
                    profit_percentage FLOAT NOT NULL DEFAULT 0.0,
                    created_at TIMESTAMP
                )
            """))
        except: pass

        await conn.commit()
    
    # Pre-populate masters if empty
    async with async_session() as session:
        # Vendor Types
        vt_res = await session.execute(select(VendorTypeMaster))
        if not vt_res.scalars().first():
            for vt in VendorType:
                session.add(VendorTypeMaster(name=vt.value))
        
        # Designations
        d_res = await session.execute(select(DesignationMaster))
        if not d_res.scalars().first():
            # Initial designations from staff table if any
            staff_res = await session.execute(select(Staff))
            staff_members = staff_res.scalars().all()
            designations = {s.designation for s in staff_members if s.designation}
            for d in designations:
                session.add(DesignationMaster(name=d))
            if not designations:
                session.add(DesignationMaster(name="Architect"))
                session.add(DesignationMaster(name="Draftsman"))
                session.add(DesignationMaster(name="Interior Designer"))
        
        await session.commit()

        # Migrate existing Vendors to use vendor_type_id
        vt_map = {vt.name: vt.id for vt in (await session.execute(select(VendorTypeMaster))).scalars().all()}
        vendors_res = await session.execute(select(Vendor).where(Vendor.vendor_type_id == None))
        for v in vendors_res.scalars().all():
            if v.vendor_type and v.vendor_type.value in vt_map:
                v.vendor_type_id = vt_map[v.vendor_type.value]
                session.add(v)
        
        # Migrate existing Staff to use designation_id
        d_map = {d.name: d.id for d in (await session.execute(select(DesignationMaster))).scalars().all()}
        staff_res = await session.execute(select(Staff).where(Staff.designation_id == None))
        for s in staff_res.scalars().all():
            if s.designation and s.designation in d_map:
                s.designation_id = d_map[s.designation]
                session.add(s)

        # Permissions
        p_res = await session.execute(select(PermissionMapping))
        if not p_res.scalars().first():
            # Defaults for ADMIN
            modules = ['dashboard', 'projects', 'procurement', 'vendors', 'staff', 'expenses', 'reports', 'user-management', 'role-management', 'master-settings', 'database-backup']
            for m in modules:
                session.add(PermissionMapping(role='ADMIN', module_id=m, is_enabled=True))
            
            # Defaults for STAFF
            staff_modules = ['dashboard', 'projects', 'procurement', 'vendors', 'expenses']
            for m in staff_modules:
                session.add(PermissionMapping(role='STAFF', module_id=m, is_enabled=True))
            
            # Defaults for USER
            user_modules = ['dashboard', 'projects']
            for m in user_modules:
                session.add(PermissionMapping(role='USER', module_id=m, is_enabled=True))

        await session.commit()

    start_scheduler(async_session)
    yield
    stop_scheduler()

# API docs are off unless ENABLE_API_DOCS=1.
_api_docs = os.environ.get("ENABLE_API_DOCS") == "1"
app = FastAPI(
    lifespan=lifespan,
    docs_url="/docs" if _api_docs else None,
    redoc_url="/redoc" if _api_docs else None,
    openapi_url="/openapi.json" if _api_docs else None,
)
API_PREFIX = os.environ.get("API_PREFIX", "/api")
api_router = APIRouter()

from fastapi.exceptions import RequestValidationError

@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request, exc):
    return JSONResponse(
        status_code=422,
        content={"detail": "Validation Error", "errors": exc.errors(), "body": exc.body},
    )

@app.exception_handler(HTTPException)
async def http_exception_handler(request, exc: HTTPException):
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail}, headers=getattr(exc, "headers", None))

@app.exception_handler(Exception)
async def global_exception_handler(request, exc):
    if isinstance(exc, HTTPException):
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})
    logging.exception("Unhandled server error")
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error"},
    )

# CORS Middleware
cors_origins_str = os.environ.get("CORS_ORIGINS", "http://localhost,http://localhost:3000,http://localhost:80,http://localhost:8080")
cors_origins = [origin.strip() for origin in cors_origins_str.split(",")]

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Auth Configuration (SECRET_KEY / ALGORITHM / oauth2_scheme live in core.deps)
ACCESS_TOKEN_EXPIRE_MINUTES = 60 * 24 * 7 # 7 days

pwd_context = CryptContext(schemes=["bcrypt", "pbkdf2_sha256"], deprecated="auto")



# Uploads (served via GET /api/uploads/..., not StaticFiles)
UPLOAD_DIR = ROOT_DIR / "uploads"
UPLOAD_DIR.mkdir(exist_ok=True)
UPLOAD_FOLDERS = {"general", "selfies", "tasks", "visits", "logos"}
UPLOAD_MAX_BYTES = 10 * 1024 * 1024
UPLOAD_ALLOWED = {
    "jpg": {"ext": ".jpg", "content_types": {"image/jpeg", "image/jpg"}},
    "jpeg": {"ext": ".jpeg", "content_types": {"image/jpeg", "image/jpg"}},
    "png": {"ext": ".png", "content_types": {"image/png"}},
    "webp": {"ext": ".webp", "content_types": {"image/webp"}},
    "pdf": {"ext": ".pdf", "content_types": {"application/pdf"}},
    "xlsx": {
        "ext": ".xlsx",
        "content_types": {
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "application/octet-stream",
        },
    },
    "docx": {
        "ext": ".docx",
        "content_types": {
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/octet-stream",
        },
    },
}
UPLOAD_MEDIA_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".pdf": "application/pdf",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}

# Enums
class Role(str, Enum):
    ADMIN = "ADMIN"
    STAFF = "STAFF"
    USER = "USER"
    
    @classmethod
    def _missing_(cls, value):
        if isinstance(value, str):
            for member in cls:
                if member.value.upper() == value.upper():
                    return member
        return None

class ProjectType(str, Enum):
    TURNKEY = "TURNKEY"
    CONSULTATION = "CONSULTATION"
    
    @classmethod
    def _missing_(cls, value):
        if isinstance(value, str):
            for member in cls:
                if member.value.upper() == value.upper():
                    return member
        return None

class ProjectStatus(str, Enum):
    ACTIVE = "ACTIVE"
    COMPLETED = "COMPLETED"
    ON_HOLD = "ON_HOLD"
    CANCELLED = "CANCELLED"
    
    @classmethod
    def _missing_(cls, value):
        if isinstance(value, str):
            for member in cls:
                if member.value.upper() == value.upper():
                    return member
        return None

class VendorType(str, Enum):
    FURNITURE_CARPENTER = "FURNITURE_CARPENTER"
    CEILING_POP = "CEILING_POP"
    PLYWOOD = "PLYWOOD"
    ELECTRIC = "ELECTRIC"
    DECOR_PAINTER = "DECOR_PAINTER"
    OTHER = "OTHER"
    
    @classmethod
    def _missing_(cls, value):
        if isinstance(value, str):
            for member in cls:
                if member.value.upper() == value.upper():
                    return member
        return None

class InquirySource(str, Enum):
    SOCIAL_MEDIA = "Social Media"
    WALK_IN = "Walk-in"
    REFERENCE = "Reference"
    WEBSITE = "Website"
    OTHER = "Other"

class InquiryStatus(str, Enum):
    NEW = "NEW"
    CONTACTED = "CONTACTED"
    PROPOSAL_SENT = "PROPOSAL_SENT"
    NEGOTIATION = "NEGOTIATION"
    CONVERTED = "CONVERTED"
    LOST = "LOST"

class PaymentMode(str, Enum):
    CASH = "CASH"
    BANK_TRANSFER = "BANK_TRANSFER"
    CHEQUE = "CHEQUE"
    CREDIT_CARD = "CREDIT_CARD"
    UPI = "UPI"
    
    @classmethod
    def _missing_(cls, value):
        if isinstance(value, str):
            for member in cls:
                if member.value.upper() == value.upper():
                    return member
        return None

class ExpenseCategory(str, Enum):
    OFFICE_SUPPLIES = "Office Supplies"
    SOFTWARE = "Software & Tools"
    MARKETING = "Marketing & Advertising"
    UTILITIES = "Utilities"
    CLIENT_MEETING = "Client Meetings"
    TRANSPORTATION = "Transportation"
    MISCELLANEOUS = "Miscellaneous"
    EXTRA_WORK = "Extra Work"
    
    # Aliases to handle cases where SQLAlchemy looks up by value instead of name
    Miscellaneous = "Miscellaneous"
    Software_Tools = "Software & Tools"
    Office_Supplies = "Office Supplies"
    Marketing_Advertising = "Marketing & Advertising"
    Utilities = "Utilities"
    Client_Meetings = "Client Meetings"
    Transportation = "Transportation"
    Extra_Work = "Extra Work"
    
    @classmethod
    def _missing_(cls, value):
        if not value:
            return None
        if isinstance(value, str):
            # Try exact match first
            for member in cls:
                if member.value == value:
                    return member
            # Try case-insensitive and underscore-insensitive match
            normalized_value = value.upper().replace(" ", "_")
            for member in cls:
                if member.name == normalized_value or member.value.upper().replace(" ", "_") == normalized_value:
                    return member
        return None

class StaffType(str, Enum):
    EMPLOYEE = "EMPLOYEE"
    PARTNER = "PARTNER"
    
    @classmethod
    def _missing_(cls, value):
        if isinstance(value, str):
            for member in cls:
                if member.value.upper() == value.upper():
                    return member
        return None

class StaffTransactionType(str, Enum):
    ADVANCE = "ADVANCE"
    EXPENSE = "EXPENSE"
    SALARY = "SALARY"
    SETTLEMENT = "SETTLEMENT"
    PROFIT_SHARE = "PROFIT_SHARE"
    
    @classmethod
    def _missing_(cls, value):
        if isinstance(value, str):
            for member in cls:
                if member.value.upper() == value.upper():
                    return member
        return None

class LoanType(str, Enum):
    HELP = "HELP"

class LoanStatus(str, Enum):
    PAID = "PAID"
    RETURNED = "RETURNED"

class LoanTransactionType(str, Enum):
    GIVEN = "GIVEN"
    RETURNED = "RETURNED"

# SQL Models
class Customer(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    name: str = Field(index=True)
    contact_number: Optional[str] = None
    email: Optional[str] = None
    address: Optional[str] = None
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))

class Inquiry(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    customer_id: str = Field(foreign_key="customer.id")
    inquiry_date: datetime = naive_dt()
    project_type: str # TURNKEY, CONSULTATION
    source: InquirySource = InquirySource.OTHER
    reference_by: Optional[str] = None
    approx_budget: Optional[float] = 0
    design_charge: Optional[float] = 0
    square_foot: Optional[float] = 0
    service_requested: Optional[str] = None
    description: Optional[str] = None
    status: InquiryStatus = InquiryStatus.NEW
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))
class VendorTypeMaster(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    name: str = Field(index=True, unique=True)
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))

class DesignationMaster(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    name: str = Field(index=True, unique=True)

class PermissionMapping(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    role: str = Field(index=True) # ADMIN, STAFF, USER
    module_id: str = Field(index=True) # e.g. 'procurement', 'dashboard'
    is_enabled: bool = Field(default=True)
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))

class PartnerShare(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    project_id: str = Field(foreign_key="project.id")
    staff_id: str
    share_percentage: float

class ProjectScope(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    project_id: str = Field(foreign_key="project.id")
    name: str # e.g. 'Civil', 'Interior'
    contract_amount: float
    amount_mode: str = Field(default="text")  # text = note only, add = +amount, deduct = -amount
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))

class Project(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    name: str
    client_name: str
    project_type: ProjectType
    contract_amount: Optional[float] = None
    status: ProjectStatus = ProjectStatus.ACTIVE
    start_date: datetime = naive_dt()
    end_date: Optional[datetime] = naive_dt(default=None)
    description: Optional[str] = None
    profit_distributed: bool = False
    # Hidden projects: columns added by Alembic revision a9c1d2e3f4b5.
    is_hidden: bool = Field(default=False, index=True, sa_column_kwargs={"server_default": text("false")})
    hidden_at: Optional[datetime] = naive_dt(default=None)
    hidden_by: Optional[str] = None  # user.id
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))

class ProjectHideLog(SQLModel, table=True):
    """Audit of HIDE / UNHIDE. Alembic-owned: keep out of the lifespan create_all list."""
    __table_args__ = (
        CheckConstraint("action IN ('HIDE', 'UNHIDE')", name="ck_projecthidelog_action"),
    )

    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    project_id: str = Field(foreign_key="project.id", index=True)
    action: str  # 'HIDE' | 'UNHIDE'
    user_id: str
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))

class Vendor(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    name: str
    vendor_type_id: Optional[str] = Field(default=None, foreign_key="vendortypemaster.id")
    vendor_type: Optional[VendorType] = None # Deprecated, use vendor_type_id
    contact_number: Optional[str] = None
    email: Optional[str] = None
    address: Optional[str] = None
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))

class VendorPayment(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    vendor_id: str = Field(foreign_key="vendor.id")
    project_id: str = Field(foreign_key="project.id")
    amount: float
    payment_date: datetime = naive_dt()
    payment_mode: PaymentMode
    description: Optional[str] = None
    invoice_number: Optional[str] = None
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))

class VendorContract(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    vendor_id: str = Field(foreign_key="vendor.id")
    project_id: str = Field(foreign_key="project.id")
    contract_amount: float
    description: Optional[str] = None
    status: str = Field(default="ACTIVE") # ACTIVE, COMPLETED
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))

class CustomerPayment(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    project_id: str = Field(foreign_key="project.id")
    scope_id: Optional[str] = Field(default=None, foreign_key="projectscope.id")
    amount: float
    payment_date: datetime = naive_dt()
    payment_mode: PaymentMode
    description: Optional[str] = None
    receipt_number: Optional[str] = None
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))

class GeneralExpense(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    title: str
    amount: float
    category: ExpenseCategory
    date: datetime = naive_dt()
    description: Optional[str] = None
    payment_mode: PaymentMode
    paid_by: Optional[str] = None
    added_by: Optional[str] = None
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))

class LooseExpense(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    project_id: str = Field(foreign_key="project.id")
    vendor_name: str
    amount: float
    date: datetime = naive_dt()
    category: str
    description: Optional[str] = None
    payment_mode: PaymentMode
    added_by: Optional[str] = None
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))

class ServiceExpense(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    service_name: str
    vendor_name: Optional[str] = None
    amount: float
    date: datetime = naive_dt()
    category: str
    description: Optional[str] = None
    payment_mode: PaymentMode
    paid_by: Optional[str] = None
    added_by: Optional[str] = None
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))

class Staff(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    name: str
    staff_type: StaffType
    designation_id: Optional[str] = Field(default=None, foreign_key="designationmaster.id")
    designation: Optional[str] = None # Deprecated, use designation_id
    contact_number: Optional[str] = None
    email: Optional[str] = None
    address: Optional[str] = None
    monthly_salary: Optional[float] = None
    join_date: datetime = naive_dt()
    is_active: bool = True
    reports_to_staff_id: Optional[str] = Field(
        default=None, foreign_key="staff.id", index=True
    )
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))

class StaffTransaction(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    staff_id: Optional[str] = Field(default=None, foreign_key="staff.id")
    person_name: Optional[str] = None
    transaction_type: StaffTransactionType
    amount: float
    transaction_date: datetime = naive_dt()
    project_id: Optional[str] = Field(default=None, foreign_key="project.id")
    description: Optional[str] = None
    is_advance: bool = False
    reference_number: Optional[str] = None
    paid_by: Optional[str] = None
    ledger_type: str = Field(default="BANK")
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))

class PersonMaster(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    name: str = Field(index=True)
    ledger_type: str = Field(default="BANK")
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))

class PersonalLoan(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    person_name: str
    loan_type: LoanType
    amount: float
    given_date: datetime = naive_dt()
    purpose: Optional[str] = None
    contact_number: Optional[str] = None
    address: Optional[str] = None
    status: LoanStatus = LoanStatus.PAID
    expected_return_date: Optional[datetime] = naive_dt(default=None)
    payment_mode: PaymentMode
    notes: Optional[str] = None
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))

class LoanRepayment(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    loan_id: str = Field(foreign_key="personalloan.id")
    amount: float
    repayment_date: datetime = naive_dt()
    payment_mode: PaymentMode
    type: LoanTransactionType = LoanTransactionType.RETURNED
    person_name: Optional[str] = None # Denormalized for easier DB review
    notes: Optional[str] = None
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))

class LoosePurchase(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    item_name: str
    vendor_name: str
    project_id: str = Field(foreign_key="project.id")
    date: datetime = naive_dt()
    added_by: str  # Username of the staff member
    image_url: Optional[str] = None
    status: str = Field(default="ORDERED")
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))


class ProjectAdditionalWork(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    project_id: str = Field(foreign_key="project.id")
    title: str
    amount: float
    date: datetime = naive_dt()
    description: Optional[str] = None
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))


class ProjectDiscount(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    project_id: str = Field(foreign_key="project.id")
    title: str
    amount: float
    date: datetime = naive_dt()
    description: Optional[str] = None
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))


class User(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    username: str = Field(index=True, unique=True)
    full_name: str
    hashed_password: str
    role: Role = Role.USER
    linked_staff_id: Optional[str] = Field(default=None, foreign_key="staff.id")
    profile_image: Optional[str] = None
    locked_until: Optional[datetime] = naive_dt(default=None)
    created_at: datetime = naive_dt(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))


class UserSession(SQLModel, table=True):
    """Login session. The id is the JWT jti. Alembic-owned: keep out of create_all."""

    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    user_id: str = Field(foreign_key="user.id", index=True)
    created_at: datetime = naive_dt()
    last_seen_at: datetime = naive_dt()
    expires_at: datetime = naive_dt()
    revoked_at: Optional[datetime] = naive_dt(default=None)
    revoked_reason: Optional[str] = None
    ip: Optional[str] = None
    user_agent: Optional[str] = None


class LoginLog(SQLModel, table=True):
    """One row per login attempt. Alembic-owned: keep out of create_all."""

    __table_args__ = (
        CheckConstraint(
            "reason IN ('OK', 'BAD_PASSWORD', 'UNKNOWN_USER', 'LOCKED')",
            name="ck_loginlog_reason",
        ),
        Index("ix_loginlog_username_created", "username_tried", "created_at"),
    )

    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    username_tried: str
    user_id: Optional[str] = Field(default=None, foreign_key="user.id")
    success: bool
    reason: str
    ip: Optional[str] = None
    user_agent: Optional[str] = None
    created_at: datetime = naive_dt()

# Module ids match RoleManagement.js / App.js PageWrapper gates.
# Guards: require_module / require_any_module from core.deps (route dependencies=[]).
# attendance / attendance-admin / tasks / tasks-admin -> feature routers under those prefixes.
IMPORT_ENTITY_MODULES = {
    "vendors": ("vendors",),
    "expenses": ("general-expenses",),
    "service-expenses": ("service-expenses",),
    "staff": ("staff-menu", "partner-menu"),
    "partner-advance": ("staff-menu", "partner-menu"),
}


async def resolve_user_from_token(
    token: Optional[str], session: AsyncSession, request: Request
) -> User:
    from core.sessions import authenticate_token

    return await authenticate_token(token, session, request)


def resolve_safe_upload_path(file_path: str) -> Path:
    raw = (file_path or "").replace("\\", "/").strip()
    if raw.startswith("/") or raw.startswith("\\") or Path(raw).is_absolute():
        raise HTTPException(status_code=404, detail="File not found")
    parts = [p for p in raw.split("/") if p not in ("", ".")]
    if not parts or any(p == ".." for p in parts):
        raise HTTPException(status_code=404, detail="File not found")
    upload_root = UPLOAD_DIR.resolve()
    candidate = (UPLOAD_DIR.joinpath(*parts)).resolve()
    try:
        candidate.relative_to(upload_root)
    except ValueError:
        raise HTTPException(status_code=404, detail="File not found")
    if not candidate.is_file():
        raise HTTPException(status_code=404, detail="File not found")
    return candidate


# Pydantic models for API Input
from pydantic import BaseModel as PydanticBaseModel

class PartnerShareInput(PydanticBaseModel):
    staff_id: str
    share_percentage: float

class ProjectScopeInput(PydanticBaseModel):
    name: str
    contract_amount: float
    amount_mode: str = "text"  # text | add | deduct

class ProjectCreate(PydanticBaseModel):
    name: str
    client_name: str
    project_type: ProjectType
    contract_amount: Optional[float] = None
    status: ProjectStatus = ProjectStatus.ACTIVE
    start_date: datetime
    end_date: Optional[datetime] = None
    description: Optional[str] = None
    partner_shares: List[PartnerShareInput] = []
    scopes: List[ProjectScopeInput] = []

class ProjectUpdate(PydanticBaseModel):
    name: Optional[str] = None
    client_name: Optional[str] = None
    project_type: Optional[ProjectType] = None
    contract_amount: Optional[float] = None
    status: Optional[ProjectStatus] = None
    start_date: Optional[datetime] = None
    end_date: Optional[datetime] = None
    description: Optional[str] = None
    partner_shares: Optional[List[PartnerShareInput]] = None
    scopes: Optional[List[ProjectScopeInput]] = None


class LoginInput(PydanticBaseModel):
    username: str
    password: str

class UserCreate(PydanticBaseModel):
    username: str
    full_name: str
    password: Optional[str] = None
    role: Role = Role.USER
    linked_staff_id: Optional[str] = None
    profile_image: Optional[str] = None

# Helper to include partner shares in project response
# Helper to normalize datetimes for database
def normalize_scope_mode(mode):
    mode = (mode or "text").strip().lower()
    return mode if mode in ("text", "add", "deduct") else "text"

def scope_adjustment_total(scopes):
    """Plain amounts do not change the contract. + adds, - deducts."""
    total = 0.0
    for scope in scopes:
        mode = normalize_scope_mode(getattr(scope, "amount_mode", None))
        amount = abs(float(getattr(scope, "contract_amount", 0) or 0))
        if mode == "add":
            total += amount
        elif mode == "deduct":
            total -= amount
    return total

def normalize_dt(dt):
    if dt is None:
        return None
    if isinstance(dt, str):
        try:
            # Handle potential Z suffix or offset
            clean_dt = dt.replace('Z', '+00:00')
            dt = datetime.fromisoformat(clean_dt)
        except ValueError:
            return None
    
    # If it's a datetime object (or now is one)
    if isinstance(dt, datetime):
        if dt.tzinfo is not None:
            # Convert to UTC first, then make naive
            return dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt

# Auth Helpers
def get_password_hash(password):
    return pwd_context.hash(password)

def verify_password(plain_password, hashed_password):
    return pwd_context.verify(plain_password, hashed_password)

def create_access_token(data: dict, expires_at: datetime):
    from core.sessions import encode_token

    return encode_token(data["sub"], data.get("role"), data["jti"], expires_at)

async def get_project_with_shares(project: Project, session: AsyncSession, ctx: HiddenCtx):
    # Get Shares
    share_stmt = select(PartnerShare).where(PartnerShare.project_id == project.id)
    share_res = await session.execute(share_stmt)
    shares = share_res.scalars().all()
    
    # Get Scopes
    scope_stmt = select(ProjectScope).where(ProjectScope.project_id == project.id)
    scope_res = await session.execute(scope_stmt)
    scopes = scope_res.scalars().all()
    scope_adjustment = scope_adjustment_total(scopes)
    total_scope_amount = -scope_adjustment
    add_work_stmt = select(ProjectAdditionalWork).where(ProjectAdditionalWork.project_id == project.id)
    add_work_res = await session.execute(add_work_stmt)
    additional_works = add_work_res.scalars().all()
    total_additional = sum(float(w.amount or 0) for w in additional_works)

    # Get Discounts
    discount_stmt = select(ProjectDiscount).where(ProjectDiscount.project_id == project.id)
    discount_res = await session.execute(discount_stmt)
    discounts = discount_res.scalars().all()
    total_discount = sum(float(d.amount or 0) for d in discounts)
    
    project_dict = project.model_dump()
    project_dict["partner_shares"] = [s.model_dump() for s in shares]
    project_dict["scopes"] = [s.model_dump() for s in scopes]
    project_dict["original_contract_amount"] = project.contract_amount
    project_dict["total_scope_amount"] = total_scope_amount
    project_dict["scope_adjustment"] = scope_adjustment
    # Only + / - scope amounts change the contract. Plain numbers are notes.
    base = float(project.contract_amount or 0)
    project_dict["contract_amount"] = base + total_additional - total_discount + scope_adjustment
    return strip_hidden_fields(project_dict, ctx)

def _refuse_if_hidden(project: Optional[Project]) -> None:
    if project is not None and project.is_hidden:
        raise HTTPException(status_code=400, detail="Unhide the project first")

# Project Routes
@api_router.post("/projects", dependencies=[Depends(require_module("projects"))])
async def create_project(input: ProjectCreate, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    project_data = input.model_dump(exclude={"partner_shares", "scopes"})
    
    project_data["start_date"] = normalize_dt(project_data.get("start_date"))
    project_data["end_date"] = normalize_dt(project_data.get("end_date"))
            
    project_obj = Project(**project_data)
    session.add(project_obj)
    await session.flush()
    
    for share in input.partner_shares:
        session.add(PartnerShare(project_id=project_obj.id, staff_id=share.staff_id, share_percentage=share.share_percentage))
        
    for scope in input.scopes:
        session.add(ProjectScope(
            project_id=project_obj.id,
            name=scope.name,
            contract_amount=abs(float(scope.contract_amount or 0)),
            amount_mode=normalize_scope_mode(scope.amount_mode),
        ))
        
    await session.commit()
    await session.refresh(project_obj)
    return await get_project_with_shares(project_obj, session, ctx)

@api_router.get("/projects", dependencies=[Depends(require_any_module("projects", "vendor-payments", "customer-payments", "vendors-menu", "staff-menu", "partner-menu", "reports"))])
async def get_projects(session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    statement = select(Project).where(visible_project_clause(ctx)).order_by(Project.created_at.desc())
    result = await session.execute(statement)
    projects = result.scalars().all()
    return [await get_project_with_shares(p, session, ctx) for p in projects]


class HideProjectsInput(PydanticBaseModel):
    project_ids: List[str]
    password: str


async def _hide_or_unhide(hide: bool, body: HideProjectsInput, session: AsyncSession, user: User):
    check_hide_password(user, body.password, verify_password)
    raw = [i for i in (body.project_ids or []) if isinstance(i, str) and i]
    if not raw or len(raw) > 500:
        raise HTTPException(status_code=400, detail="Send between 1 and 500 project ids")
    ids = list(dict.fromkeys(raw))

    result = await session.execute(select(Project).where(Project.id.in_(ids)))
    found = {p.id: p for p in result.scalars().all()}
    if len(found) != len(ids):
        raise HTTPException(status_code=404, detail=PROJECT_NOT_FOUND)

    now = datetime.now(timezone.utc).replace(tzinfo=None)
    changed = 0
    skipped = 0
    action = "HIDE" if hide else "UNHIDE"
    for pid in ids:
        project = found[pid]
        if bool(project.is_hidden) == hide:
            skipped += 1
            continue
        project.is_hidden = hide
        project.hidden_at = now if hide else None
        project.hidden_by = user.id if hide else None
        session.add(project)
        session.add(ProjectHideLog(project_id=pid, action=action, user_id=user.id, created_at=now))
        changed += 1
    await session.commit()
    return {"changed": changed, "skipped": skipped}


@api_router.post("/projects/hide")
async def hide_projects(
    body: HideProjectsInput,
    session: AsyncSession = Depends(get_session),
    owner: User = Depends(require_hide_owner),
):
    return await _hide_or_unhide(True, body, session, owner)


@api_router.post("/projects/unhide")
async def unhide_projects(
    body: HideProjectsInput,
    session: AsyncSession = Depends(get_session),
    owner: User = Depends(require_hide_owner),
):
    return await _hide_or_unhide(False, body, session, owner)


@api_router.get("/projects/hide-log")
async def hide_log(
    session: AsyncSession = Depends(get_session),
    owner: User = Depends(require_hide_owner),
):
    result = await session.execute(
        select(ProjectHideLog).order_by(ProjectHideLog.created_at.desc()).limit(200)
    )
    rows = result.scalars().all()
    out = []
    for row in rows:
        project = await session.get(Project, row.project_id)
        actor = await session.get(User, row.user_id)
        out.append({
            "id": row.id,
            "project_id": row.project_id,
            "project_name": project.name if project else None,
            "action": row.action,
            "user_id": row.user_id,
            "user": (actor.username if actor else None),
            "time": row.created_at.isoformat() if row.created_at else None,
        })
    return out


@api_router.get("/projects/{project_id}", dependencies=[Depends(require_module("projects"))])
async def get_project(project_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    project = await ensure_project_visible(session, project_id, ctx)
    return await get_project_with_shares(project, session, ctx)

@api_router.put("/projects/{project_id}", dependencies=[Depends(require_module("projects"))])
async def update_project(project_id: str, input: ProjectUpdate, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    project = await ensure_project_visible(session, project_id, ctx)
    
    update_data = input.model_dump(exclude_unset=True, exclude={"partner_shares", "scopes"})
    for key, value in update_data.items():
        if key in ["start_date", "end_date"]: value = normalize_dt(value)
        setattr(project, key, value)
    
    if input.partner_shares is not None:
        await session.execute(text(f"DELETE FROM partnershare WHERE project_id = '{project_id}'"))
        for share in input.partner_shares:
            session.add(PartnerShare(project_id=project_id, staff_id=share.staff_id, share_percentage=share.share_percentage))

    if input.scopes is not None:
        await session.execute(text(f"DELETE FROM projectscope WHERE project_id = '{project_id}'"))
        for scope in input.scopes:
            session.add(ProjectScope(
                project_id=project_id,
                name=scope.name,
                contract_amount=abs(float(scope.contract_amount or 0)),
                amount_mode=normalize_scope_mode(scope.amount_mode),
            ))
            
    await session.commit()
    await session.refresh(project)
    return await get_project_with_shares(project, session, ctx)

@api_router.post("/projects/bulk-delete", dependencies=[Depends(require_module("projects"))])
async def bulk_delete_projects(current_user: User = Depends(get_current_user)):
    raise HTTPException(status_code=400, detail="Bulk delete of projects is disabled. Delete projects one by one.")

@api_router.delete("/projects/{project_id}", dependencies=[Depends(require_module("projects"))])
async def delete_project(project_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    project = await ensure_project_visible(session, project_id, ctx)
    
    _refuse_if_hidden(project)

    # Cascade Delete related records
    await session.execute(sql_delete(ProjectHideLog).where(ProjectHideLog.project_id == project_id))
    await session.execute(text(f"DELETE FROM partnershare WHERE project_id = '{project_id}'"))
    await session.execute(text(f"DELETE FROM projectscope WHERE project_id = '{project_id}'"))
    await session.execute(text(f"DELETE FROM customerpayment WHERE project_id = '{project_id}'"))
    await session.execute(text(f"DELETE FROM vendorpayment WHERE project_id = '{project_id}'"))
    await session.execute(text(f"DELETE FROM vendorcontract WHERE project_id = '{project_id}'"))
    await session.execute(text(f"DELETE FROM looseexpense WHERE project_id = '{project_id}'"))
    await session.execute(text(f"DELETE FROM loosepurchase WHERE project_id = '{project_id}'"))
    await session.execute(text(f"DELETE FROM projectadditionalwork WHERE project_id = '{project_id}'"))
    # 4. Staff Transactions
    await session.execute(text(f"DELETE FROM stafftransaction WHERE project_id = '{project_id}'"))
    
    await session.delete(project)
    await session.commit()
    return {"message": "Project deleted successfully"}

# Project Additional Work Routes
@api_router.post("/additional-work", dependencies=[Depends(require_module("projects"))])
async def create_additional_work(input: ProjectAdditionalWork, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    input.date = normalize_dt(input.date)
    await ensure_project_visible(session, input.project_id, ctx)
    session.add(input)
    await session.commit()
    await session.refresh(input)
    return input

@api_router.get("/additional-work", dependencies=[Depends(require_module("projects"))])
async def get_additional_works(project_id: Optional[str] = None, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    statement = select(ProjectAdditionalWork).where(visible_link_clause(ProjectAdditionalWork.project_id, ctx)).order_by(ProjectAdditionalWork.date.desc())
    if project_id:
        statement = statement.where(ProjectAdditionalWork.project_id == project_id)
    result = await session.execute(statement)
    return result.scalars().all()

@api_router.put("/additional-work/{work_id}", dependencies=[Depends(require_module("projects"))])
async def update_additional_work(work_id: str, input: ProjectAdditionalWork, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    work = await get_visible_row(session, ProjectAdditionalWork, work_id, ctx, "Additional work item not found")
    
    update_data = input.model_dump(exclude_unset=True, exclude={"id", "created_at"})
    await ensure_project_visible(session, update_data.get("project_id"), ctx)
    for key, value in update_data.items():
        if key == "date":
            value = normalize_dt(value)
        setattr(work, key, value)
    
    await session.commit()
    await session.refresh(work)
    return work

@api_router.delete("/additional-work/{work_id}", dependencies=[Depends(require_module("projects"))])
async def delete_additional_work(work_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    work = await get_visible_row(session, ProjectAdditionalWork, work_id, ctx, "Additional work item not found")
    await session.delete(work)
    await session.commit()
    return {"message": "Additional work item deleted successfully"}

# Project Discount Routes
@api_router.post("/discounts", dependencies=[Depends(require_module("projects"))])
async def create_discount(input: ProjectDiscount, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    input.date = normalize_dt(input.date)
    await ensure_project_visible(session, input.project_id, ctx)
    session.add(input)
    await session.commit()
    await session.refresh(input)
    return input

@api_router.get("/discounts", dependencies=[Depends(require_module("projects"))])
async def get_discounts(project_id: Optional[str] = None, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    statement = select(ProjectDiscount).where(visible_link_clause(ProjectDiscount.project_id, ctx)).order_by(ProjectDiscount.date.desc())
    if project_id:
        statement = statement.where(ProjectDiscount.project_id == project_id)
    result = await session.execute(statement)
    return result.scalars().all()

@api_router.put("/discounts/{discount_id}", dependencies=[Depends(require_module("projects"))])
async def update_discount(discount_id: str, input: ProjectDiscount, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    discount = await get_visible_row(session, ProjectDiscount, discount_id, ctx, "Discount item not found")
    
    update_data = input.model_dump(exclude_unset=True, exclude={"id", "created_at"})
    await ensure_project_visible(session, update_data.get("project_id"), ctx)
    for key, value in update_data.items():
        if key == "date":
            value = normalize_dt(value)
        setattr(discount, key, value)
    
    await session.commit()
    await session.refresh(discount)
    return discount

@api_router.delete("/discounts/{discount_id}", dependencies=[Depends(require_module("projects"))])
async def delete_discount(discount_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    discount = await get_visible_row(session, ProjectDiscount, discount_id, ctx, "Discount item not found")
    await session.delete(discount)
    await session.commit()
    return {"message": "Discount item deleted successfully"}

# Vendor Routes
@api_router.post("/vendors", dependencies=[Depends(require_module("vendors"))])
async def create_vendor(input: Vendor, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    session.add(input)
    await session.commit()
    await session.refresh(input)
    return input

@api_router.get("/vendors", dependencies=[Depends(require_any_module("vendors", "vendor-payments", "projects", "reports"))])
async def get_vendors(session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    statement = select(Vendor).where(visible_vendor_clause(ctx))
    result = await session.execute(statement)
    return result.scalars().all()

@api_router.get("/vendors/{vendor_id}", dependencies=[Depends(require_any_module("vendors", "vendor-payments", "projects", "reports"))])
async def get_vendor(vendor_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    vendor = await get_visible_vendor(session, vendor_id, ctx)
    return vendor

@api_router.put("/vendors/{vendor_id}", dependencies=[Depends(require_module("vendors"))])
async def update_vendor(vendor_id: str, input: Vendor, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    vendor = await get_visible_vendor(session, vendor_id, ctx)
    
    update_data = input.model_dump(exclude_unset=True, exclude={"id", "created_at"})
    for key, value in update_data.items():
        setattr(vendor, key, value)
    
    await session.commit()
    await session.refresh(vendor)
    return vendor

@api_router.post("/vendors/bulk-delete", dependencies=[Depends(require_module("vendors"))])
async def bulk_delete_vendors(input: dict, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    ids = input.get("ids", [])
    if not ids: return {"message": "No IDs"}
    await execute_delete(session, sql_delete(Vendor).where(Vendor.id.in_(ids), visible_vendor_clause(ctx)))
    return {"message": f"Deleted {len(ids)} vendors"}

@api_router.delete("/vendors/{vendor_id}", dependencies=[Depends(require_module("vendors"))])
async def delete_vendor(vendor_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    vendor = await get_visible_vendor(session, vendor_id, ctx)
    await session.delete(vendor)
    await execute_delete(session)
    return {"message": "Vendor deleted successfully"}

# Vendor Payments
@api_router.post("/vendor-payments", dependencies=[Depends(require_module("vendor-payments"))])
async def create_vendor_payment(input: VendorPayment, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    input.payment_date = normalize_dt(input.payment_date)
    await ensure_project_visible(session, input.project_id, ctx)
    await get_visible_vendor(session, input.vendor_id, ctx)
    session.add(input)
    await session.commit()
    await session.refresh(input)
    return input

@api_router.get("/vendor-payments", dependencies=[Depends(require_any_module("vendor-payments", "reports"))])
async def get_vendor_payments(project_id: Optional[str] = None, vendor_id: Optional[str] = None, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    statement = select(VendorPayment).where(visible_link_clause(VendorPayment.project_id, ctx)).order_by(VendorPayment.payment_date.desc())
    if project_id: statement = statement.where(VendorPayment.project_id == project_id)
    if vendor_id: statement = statement.where(VendorPayment.vendor_id == vendor_id)
    result = await session.execute(statement)
    return result.scalars().all()

@api_router.put("/vendor-payments/{payment_id}", dependencies=[Depends(require_module("vendor-payments"))])
async def update_vendor_payment(payment_id: str, input: VendorPayment, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    payment = await get_visible_row(session, VendorPayment, payment_id, ctx, "Payment not found")
    
    update_data = input.model_dump(exclude_unset=True, exclude={"id", "created_at"})
    await ensure_project_visible(session, update_data.get("project_id"), ctx)
    if update_data.get("vendor_id"):
        await get_visible_vendor(session, update_data["vendor_id"], ctx)
    for key, value in update_data.items():
        if key == "payment_date":
            value = normalize_dt(value)
        setattr(payment, key, value)
    
    await session.commit()
    await session.refresh(payment)
    return payment

@api_router.delete("/vendor-payments/{payment_id}", dependencies=[Depends(require_module("vendor-payments"))])
async def delete_vendor_payment(payment_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    payment = await get_visible_row(session, VendorPayment, payment_id, ctx, "Payment not found")
    await session.delete(payment)
    await session.commit()
    return {"message": "Payment deleted successfully"}

# Customer Payments
@api_router.post("/customer-payments", dependencies=[Depends(require_module("customer-payments"))])
async def create_customer_payment(input: CustomerPayment, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    input.payment_date = normalize_dt(input.payment_date)
    await ensure_project_visible(session, input.project_id, ctx)
    await ensure_scope_visible(session, input.scope_id, ctx)
    session.add(input)
    await session.commit()
    await session.refresh(input)
    return input

@api_router.get("/customer-payments", dependencies=[Depends(require_any_module("customer-payments", "projects", "reports"))])
async def get_customer_payments(project_id: Optional[str] = None, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    statement = select(CustomerPayment).where(visible_link_clause(CustomerPayment.project_id, ctx)).order_by(CustomerPayment.payment_date.desc())
    if project_id: statement = statement.where(CustomerPayment.project_id == project_id)
    result = await session.execute(statement)
    return result.scalars().all()

@api_router.put("/customer-payments/{payment_id}", dependencies=[Depends(require_module("customer-payments"))])
async def update_customer_payment(payment_id: str, input: CustomerPayment, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    payment = await get_visible_row(session, CustomerPayment, payment_id, ctx, "Payment not found")
    
    update_data = input.model_dump(exclude_unset=True, exclude={"id", "created_at"})
    await ensure_project_visible(session, update_data.get("project_id"), ctx)
    await ensure_scope_visible(session, update_data.get("scope_id"), ctx)
    for key, value in update_data.items():
        if key == "payment_date":
            value = normalize_dt(value)
        setattr(payment, key, value)
    
    await session.commit()
    await session.refresh(payment)
    return payment

@api_router.delete("/customer-payments/{payment_id}", dependencies=[Depends(require_module("customer-payments"))])
async def delete_customer_payment(payment_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    payment = await get_visible_row(session, CustomerPayment, payment_id, ctx, "Payment not found")
    await session.delete(payment)
    await session.commit()
    return {"message": "Payment deleted successfully"}

# General Expenses
@api_router.post("/general-expenses", dependencies=[Depends(require_module("general-expenses"))])
async def create_general_expense(input: GeneralExpense, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    input.date = normalize_dt(input.date)
    if not input.added_by:
        input.added_by = current_user.full_name or current_user.username
    session.add(input)
    await session.commit()
    await session.refresh(input)
    return input

@api_router.get("/general-expenses", dependencies=[Depends(require_module("general-expenses"))])
async def get_general_expenses(session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    statement = select(GeneralExpense).order_by(GeneralExpense.date.desc())
    result = await session.execute(statement)
    return result.scalars().all()

@api_router.put("/general-expenses/{expense_id}", dependencies=[Depends(require_module("general-expenses"))])
async def update_general_expense(expense_id: str, input: GeneralExpense, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    statement = select(GeneralExpense).where(GeneralExpense.id == expense_id)
    result = await session.execute(statement)
    expense = result.scalar_one_or_none()
    if not expense:
        raise HTTPException(status_code=404, detail="Expense not found")
    
    update_data = input.model_dump(exclude_unset=True, exclude={"id", "created_at"})
    for key, value in update_data.items():
        if key == "date":
            value = normalize_dt(value)
        setattr(expense, key, value)
    
    await session.commit()
    await session.refresh(expense)
    return expense

@api_router.delete("/general-expenses/{expense_id}", dependencies=[Depends(require_module("general-expenses"))])
async def delete_general_expense(expense_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    statement = select(GeneralExpense).where(GeneralExpense.id == expense_id)
    result = await session.execute(statement)
    expense = result.scalar_one_or_none()
    if not expense:
        raise HTTPException(status_code=404, detail="Expense not found")
    await session.delete(expense)
    await session.commit()
    return {"message": "Expense deleted successfully"}

@api_router.post("/general-expenses/bulk-delete", dependencies=[Depends(require_module("general-expenses"))])
async def bulk_delete_general_expenses(expense_ids: List[str], session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    from sqlalchemy import delete
    statement = delete(GeneralExpense).where(GeneralExpense.id.in_(expense_ids))
    await session.execute(statement)
    await session.commit()
    return {"message": f"Successfully deleted {len(expense_ids)} expenses"}

# Procurement Feed (Loose Purchases)
@api_router.post("/purchases", dependencies=[Depends(require_module("projects"))])
async def create_purchase(input: LoosePurchase, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    input.date = normalize_dt(input.date)
    if not input.added_by:
        input.added_by = current_user.username
    await ensure_project_visible(session, input.project_id, ctx)
    session.add(input)
    await session.commit()
    await session.refresh(input)
    return input

@api_router.get("/purchases", dependencies=[Depends(require_module("projects"))])
async def get_purchases(project_id: Optional[str] = None, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    statement = select(LoosePurchase).where(visible_link_clause(LoosePurchase.project_id, ctx)).order_by(LoosePurchase.date.desc())
    if project_id:
        statement = statement.where(LoosePurchase.project_id == project_id)
    result = await session.execute(statement)
    return result.scalars().all()

@api_router.put("/purchases/{purchase_id}", dependencies=[Depends(require_module("projects"))])
async def update_purchase(purchase_id: str, input: LoosePurchase, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    purchase = await get_visible_row(session, LoosePurchase, purchase_id, ctx, "Purchase not found")
    
    update_data = input.model_dump(exclude_unset=True, exclude={"id", "created_at"})
    await ensure_project_visible(session, update_data.get("project_id"), ctx)
    for key, value in update_data.items():
        if key == "date":
            value = normalize_dt(value)
        setattr(purchase, key, value)
    
    await session.commit()
    await session.refresh(purchase)
    return purchase

@api_router.delete("/purchases/{purchase_id}", dependencies=[Depends(require_module("projects"))])
async def delete_purchase(purchase_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    purchase = await get_visible_row(session, LoosePurchase, purchase_id, ctx, "Purchase not found")
    await session.delete(purchase)
    await session.commit()
    return {"message": "Purchase deleted successfully"}

@api_router.post("/upload")
async def upload_file(
    file: UploadFile = File(...),
    folder: str = Query("general"),
    current_user: User = Depends(get_current_user),
):
    folder_name = (folder or "general").strip().lower()
    if folder_name not in UPLOAD_FOLDERS:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid folder. Allowed: {', '.join(sorted(UPLOAD_FOLDERS))}",
        )

    original_name = file.filename or ""
    raw_ext = Path(original_name).suffix.lower().lstrip(".")
    allowed = UPLOAD_ALLOWED.get(raw_ext)
    if not allowed:
        raise HTTPException(
            status_code=400,
            detail="File type not allowed. Allowed: jpg, jpeg, png, webp, pdf, xlsx, docx",
        )

    content_type = (file.content_type or "").split(";")[0].strip().lower()
    if content_type not in allowed["content_types"]:
        raise HTTPException(
            status_code=400,
            detail=f"Content type '{content_type or 'missing'}' does not match extension '.{raw_ext}'",
        )

    data = await file.read()
    if len(data) > UPLOAD_MAX_BYTES:
        raise HTTPException(status_code=400, detail="File too large. Maximum size is 10 MB")
    if not data:
        raise HTTPException(status_code=400, detail="Empty file")

    safe_ext = allowed["ext"]
    new_filename = f"{uuid.uuid4()}{safe_ext}"
    target_dir = UPLOAD_DIR / folder_name
    target_dir.mkdir(parents=True, exist_ok=True)
    file_path = target_dir / new_filename
    with file_path.open("wb") as buffer:
        buffer.write(data)

    relative_name = f"{folder_name}/{new_filename}"
    return {"url": f"/uploads/{relative_name}", "filename": relative_name}


@api_router.get("/uploads/{file_path:path}")
async def get_uploaded_file(
    file_path: str,
    request: Request,
    token: Optional[str] = Query(None),
    bearer: Optional[str] = Depends(oauth2_scheme),
    session: AsyncSession = Depends(get_session),
):
    safe_path = resolve_safe_upload_path(file_path)
    relative = safe_path.relative_to(UPLOAD_DIR.resolve()).as_posix()
    parts = relative.split("/")

    is_logo = len(parts) >= 2 and parts[0] == "logos"
    is_selfie = len(parts) >= 2 and parts[0] == "selfies"

    if not is_logo:
        auth_token = bearer or token
        user = await resolve_user_from_token(auth_token, session, request)
        if is_selfie and user.role != Role.ADMIN:
            raise HTTPException(status_code=403, detail="Not enough permissions")
        ctx = hidden_ctx_for(request, user)
        # Image tags cannot send the header; owners may pass ?show_hidden=1.
        if (
            not ctx.show_hidden
            and ctx.can_manage
            and request.query_params.get("show_hidden") == "1"
        ):
            ctx = HiddenCtx(show_hidden=True, can_manage=True)
        await ensure_upload_visible(session, relative, ctx)

    media_type = UPLOAD_MEDIA_TYPES.get(safe_path.suffix.lower(), "application/octet-stream")
    return FileResponse(safe_path, media_type=media_type, filename=safe_path.name)

# Loose Expenses (Misc Project Expenses)
@api_router.post("/loose-expenses", dependencies=[Depends(require_module("vendors-menu"))])
async def create_loose_expense(input: LooseExpense, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    input.date = normalize_dt(input.date)
    if not input.added_by:
        input.added_by = current_user.full_name or current_user.username
    await ensure_project_visible(session, input.project_id, ctx)
    session.add(input)
    await session.commit()
    await session.refresh(input)
    return input

@api_router.get("/loose-expenses", dependencies=[Depends(require_module("vendors-menu"))])
async def get_loose_expenses(project_id: Optional[str] = None, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    statement = select(LooseExpense).where(visible_link_clause(LooseExpense.project_id, ctx)).order_by(LooseExpense.date.desc())
    if project_id:
        statement = statement.where(LooseExpense.project_id == project_id)
    result = await session.execute(statement)
    return result.scalars().all()

@api_router.put("/loose-expenses/{expense_id}", dependencies=[Depends(require_module("vendors-menu"))])
async def update_loose_expense(expense_id: str, input: LooseExpense, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    expense = await get_visible_row(session, LooseExpense, expense_id, ctx, "Expense not found")
    
    update_data = input.model_dump(exclude_unset=True, exclude={"id", "created_at"})
    await ensure_project_visible(session, update_data.get("project_id"), ctx)
    for key, value in update_data.items():
        if key == "date":
            value = normalize_dt(value)
        setattr(expense, key, value)
    
    await session.commit()
    await session.refresh(expense)
    return expense

@api_router.delete("/loose-expenses/{expense_id}", dependencies=[Depends(require_module("vendors-menu"))])
async def delete_loose_expense(expense_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    expense = await get_visible_row(session, LooseExpense, expense_id, ctx, "Expense not found")
    await session.delete(expense)
    await session.commit()
    return {"message": "Expense deleted successfully"}

# Service Expenses
@api_router.post("/service-expenses", dependencies=[Depends(require_module("service-expenses"))])
async def create_service_expense(input: ServiceExpense, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    input.date = normalize_dt(input.date)
    if not input.added_by:
        input.added_by = current_user.full_name or current_user.username
    session.add(input)
    await session.commit()
    await session.refresh(input)
    return input

@api_router.get("/service-expenses", dependencies=[Depends(require_module("service-expenses"))])
async def get_service_expenses(session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    statement = select(ServiceExpense).order_by(ServiceExpense.date.desc())
    result = await session.execute(statement)
    return result.scalars().all()

@api_router.put("/service-expenses/{expense_id}", dependencies=[Depends(require_module("service-expenses"))])
async def update_service_expense(expense_id: str, input: ServiceExpense, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    statement = select(ServiceExpense).where(ServiceExpense.id == expense_id)
    result = await session.execute(statement)
    expense = result.scalar_one_or_none()
    if not expense:
        raise HTTPException(status_code=404, detail="Expense not found")
    
    update_data = input.model_dump(exclude_unset=True, exclude={"id", "created_at"})
    for key, value in update_data.items():
        if key == "date":
            value = normalize_dt(value)
        setattr(expense, key, value)
    
    await session.commit()
    await session.refresh(expense)
    return expense

@api_router.delete("/service-expenses/{expense_id}", dependencies=[Depends(require_module("service-expenses"))])
async def delete_service_expense(expense_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    statement = select(ServiceExpense).where(ServiceExpense.id == expense_id)
    result = await session.execute(statement)
    expense = result.scalar_one_or_none()
    if not expense:
        raise HTTPException(status_code=404, detail="Expense not found")
    await session.delete(expense)
    await session.commit()
    return {"message": "Expense deleted successfully"}

# Staff Routes
async def _validate_reports_to(
    session: AsyncSession, staff_id: Optional[str], reports_to_staff_id: Optional[str]
) -> None:
    """Reject self-reference and cycles in the reports_to chain."""
    if not reports_to_staff_id:
        return
    if staff_id and reports_to_staff_id == staff_id:
        raise HTTPException(status_code=400, detail="Staff cannot report to themselves")
    manager = await session.get(Staff, reports_to_staff_id)
    if manager is None:
        raise HTTPException(status_code=400, detail="reports_to_staff_id not found")
    # Walk up the chain; if we reach staff_id, it's a cycle.
    seen = {staff_id} if staff_id else set()
    cursor = reports_to_staff_id
    while cursor:
        if cursor in seen:
            raise HTTPException(
                status_code=400,
                detail="reports_to_staff_id would create a reporting cycle",
            )
        seen.add(cursor)
        row = await session.get(Staff, cursor)
        if row is None:
            break
        cursor = row.reports_to_staff_id


@api_router.post("/staff", dependencies=[Depends(require_any_module("staff-menu", "partner-menu"))])
async def create_staff(input: Staff, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    input.join_date = normalize_dt(input.join_date)
    await _validate_reports_to(session, input.id, input.reports_to_staff_id)
    session.add(input)
    await session.commit()
    await session.refresh(input)
    return input

@api_router.get("/staff", dependencies=[Depends(require_any_module("staff-menu", "partner-menu", "user-management"))])
async def get_staff_list(session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    statement = select(Staff)
    result = await session.execute(statement)
    rows = result.scalars().all()
    can_see_salary = (
        await _user_has_module(session, current_user, "staff-menu")
        or await _user_has_module(session, current_user, "partner-menu")
    )
    if can_see_salary:
        return rows
    payload = []
    for staff in rows:
        data = staff.model_dump()
        data.pop("monthly_salary", None)
        payload.append(data)
    return payload

@api_router.get("/staff/{staff_id}", dependencies=[Depends(require_any_module("staff-menu", "partner-menu"))])
async def get_staff(staff_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    statement = select(Staff).where(Staff.id == staff_id)
    result = await session.execute(statement)
    staff = result.scalar_one_or_none()
    if not staff: raise HTTPException(status_code=404, detail="Staff not found")
    return staff

@api_router.put("/staff/{staff_id}", dependencies=[Depends(require_any_module("staff-menu", "partner-menu"))])
async def update_staff(staff_id: str, input: Staff, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    statement = select(Staff).where(Staff.id == staff_id)
    result = await session.execute(statement)
    staff = result.scalar_one_or_none()
    if not staff:
        raise HTTPException(status_code=404, detail="Staff not found")
    
    update_data = input.model_dump(exclude_unset=True, exclude={"id", "created_at"})
    reports_to = update_data.get("reports_to_staff_id", staff.reports_to_staff_id)
    if "reports_to_staff_id" in update_data:
        await _validate_reports_to(session, staff_id, reports_to)
    for key, value in update_data.items():
        if key == "join_date":
            value = normalize_dt(value)
        setattr(staff, key, value)
    
    await session.commit()
    await session.refresh(staff)
    return staff

@api_router.post("/staff/bulk-delete", dependencies=[Depends(require_any_module("staff-menu", "partner-menu"))])
async def bulk_delete_staff(input: dict, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    ids = input.get("ids", [])
    if not ids: return {"message": "No IDs"}
    await ensure_staff_deletable(session, ids)
    await session.execute(sql_delete(StaffTransaction).where(StaffTransaction.staff_id.in_(ids)))
    await session.execute(sql_delete(Staff).where(Staff.id.in_(ids)))
    await session.commit()
    return {"message": f"Deleted {len(ids)} staff"}

@api_router.delete("/staff/{staff_id}", dependencies=[Depends(require_any_module("staff-menu", "partner-menu"))])
async def delete_staff(staff_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    statement = select(Staff).where(Staff.id == staff_id)
    result = await session.execute(statement)
    staff = result.scalar_one_or_none()
    if not staff:
        raise HTTPException(status_code=404, detail="Staff not found")
    
    await ensure_staff_deletable(session, [staff_id])

    # Cascade Delete related records
    # 1. Partner Shares
    await session.execute(sql_delete(PartnerShare).where(PartnerShare.staff_id == staff_id))
    # 2. Transactions
    await session.execute(sql_delete(StaffTransaction).where(StaffTransaction.staff_id == staff_id))
    # 3. Loans linked to staff? (PersonalLoan doesn't have staff_id by default, it uses person_name string usually)
    # But if there are any other links, we clean them here.
    
    await session.delete(staff)
    await session.commit()
    return {"message": "Staff deleted successfully"}

# Staff Transactions
@api_router.post("/staff-transactions", dependencies=[Depends(require_any_module("staff-menu", "partner-menu"))])
async def create_staff_transaction(input: StaffTransaction, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    input.transaction_date = normalize_dt(input.transaction_date)
    await ensure_project_visible(session, input.project_id, ctx)
    session.add(input)
    await session.commit()
    await session.refresh(input)
    return input

@api_router.get("/staff-transactions", dependencies=[Depends(require_any_module("staff-menu", "partner-menu"))])
async def get_staff_transactions(staff_id: Optional[str] = None, project_id: Optional[str] = None, ledger_type: Optional[str] = None, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    statement = select(StaffTransaction).where(visible_link_clause(StaffTransaction.project_id, ctx)).order_by(StaffTransaction.transaction_date.desc())
    if staff_id: statement = statement.where(StaffTransaction.staff_id == staff_id)
    if project_id: statement = statement.where(StaffTransaction.project_id == project_id)
    if ledger_type: statement = statement.where(StaffTransaction.ledger_type == ledger_type)
    result = await session.execute(statement)
    return result.scalars().all()

@api_router.put("/staff-transactions/{tx_id}", dependencies=[Depends(require_any_module("staff-menu", "partner-menu"))])
async def update_staff_transaction(tx_id: str, input: StaffTransaction, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    tx = await get_visible_row(session, StaffTransaction, tx_id, ctx, "Transaction not found")
    
    update_data = input.model_dump(exclude_unset=True, exclude={"id", "created_at"})
    await ensure_project_visible(session, update_data.get("project_id"), ctx)
    for key, value in update_data.items():
        if key == "transaction_date":
            value = normalize_dt(value)
        setattr(tx, key, value)
    
    await session.commit()
    await session.refresh(tx)
    return tx

@api_router.delete("/staff-transactions/{tx_id}", dependencies=[Depends(require_any_module("staff-menu", "partner-menu"))])
async def delete_staff_transaction(tx_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    tx = await get_visible_row(session, StaffTransaction, tx_id, ctx, "Transaction not found")
    await session.delete(tx)
    await session.commit()
    return {"message": "Transaction deleted successfully"}

@api_router.post("/staff-transactions/bulk-delete", dependencies=[Depends(require_any_module("staff-menu", "partner-menu"))])
async def bulk_delete_staff_transactions(tx_ids: List[str], session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    from sqlalchemy import delete
    statement = delete(StaffTransaction).where(StaffTransaction.id.in_(tx_ids), visible_link_clause(StaffTransaction.project_id, ctx))
    await session.execute(statement)
    await session.commit()
    return {"message": f"Successfully deleted {len(tx_ids)} transactions"}

@api_router.get("/staff/{staff_id}/ledger", dependencies=[Depends(require_any_module("staff-menu", "partner-menu"))])
async def get_staff_ledger(staff_id: str, ledger_type: Optional[str] = None, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    # Get transactions for this staff (Focus on Advance/Expense/Settlement)
    stmt = select(StaffTransaction).where(StaffTransaction.staff_id == staff_id, visible_link_clause(StaffTransaction.project_id, ctx))
    if ledger_type:
        stmt = stmt.where(StaffTransaction.ledger_type == ledger_type)
    stmt = stmt.order_by(StaffTransaction.transaction_date)
    result = await session.execute(stmt)
    transactions = result.scalars().all()
    
    ledger = []
    balance = 0.0
    total_advance = 0.0
    total_expense = 0.0
    total_settlement = 0.0
    total_salary = 0.0
    total_profit_share = 0.0

    for tx in transactions:
        received = 0.0
        spent = 0.0
        
        if tx.transaction_type == StaffTransactionType.ADVANCE:
            received = tx.amount
            balance += received
            total_advance += tx.amount
        elif tx.transaction_type == StaffTransactionType.EXPENSE:
            spent = tx.amount
            balance -= spent
            total_expense += tx.amount
        elif tx.transaction_type == StaffTransactionType.SETTLEMENT:
            spent = tx.amount
            balance -= spent
            total_settlement += tx.amount
        elif tx.transaction_type == StaffTransactionType.SALARY:
            received = tx.amount
            balance += received
            total_salary += tx.amount
        elif tx.transaction_type == StaffTransactionType.PROFIT_SHARE:
            received = tx.amount
            balance += received
            total_profit_share += tx.amount
            
        ledger.append({
            **tx.model_dump(),
            "received": received,
            "spent": spent,
            "balance": balance
        })
    
    return {
        "staff_id": staff_id,
        "transactions": ledger[::-1],
        "current_balance": balance,
        "total_advance": total_advance,
        "total_expense": total_expense,
        "total_settlement": total_settlement,
        "total_salary": total_salary,
        "total_profit_share": total_profit_share
    }

@api_router.get("/ledger/{ledger_type}", dependencies=[Depends(require_any_module("staff-menu", "partner-menu"))])
async def get_global_ledger(ledger_type: str, person_name: Optional[str] = None, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    # Get only independent transactions for this ledger type
    stmt = select(StaffTransaction).where(
        StaffTransaction.ledger_type == ledger_type,
        StaffTransaction.staff_id == None,
        visible_link_clause(StaffTransaction.project_id, ctx),
    ).order_by(StaffTransaction.transaction_date)
    
    if person_name:
        stmt = stmt.where(StaffTransaction.person_name == person_name)

    result = await session.execute(stmt)
    transactions = result.scalars().all()
    
    ledger = []
    balance = 0.0
    for tx in transactions:
        received = 0.0
        spent = 0.0
        
        if tx.transaction_type == StaffTransactionType.ADVANCE:
            received = tx.amount
            balance += received
        elif tx.transaction_type in [StaffTransactionType.EXPENSE, StaffTransactionType.SETTLEMENT]:
            spent = tx.amount
            balance -= spent
        else:
            received = tx.amount
            balance += received
            
        display_name = tx.person_name or "Manual Entry"
            
        ledger.append({
            **tx.model_dump(),
            "display_name": display_name,
            "received": received,
            "spent": spent,
            "balance": balance
        })
    
    return {
        "ledger_type": ledger_type,
        "person_name": person_name,
        "transactions": ledger[::-1],
        "current_balance": balance
    }

@api_router.get("/ledger-persons/{ledger_type}", dependencies=[Depends(require_any_module("staff-menu", "partner-menu"))])
async def get_ledger_persons(ledger_type: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    # 1. Get all names from PersonMaster for this ledger
    stmt = select(PersonMaster).where(PersonMaster.ledger_type == ledger_type)
    res = await session.execute(stmt)
    persons = res.scalars().all()
    
    # 2. Also get unique person_names from transactions that might not be in master yet
    tx_names_stmt = select(StaffTransaction.person_name).where(
        StaffTransaction.ledger_type == ledger_type,
        StaffTransaction.staff_id == None,
        StaffTransaction.person_name != None,
        visible_link_clause(StaffTransaction.project_id, ctx),
    ).distinct()
    tx_names_res = await session.execute(tx_names_stmt)
    tx_names = tx_names_res.scalars().all()
    
    master_names = {p.name for p in persons}
    all_names = list(master_names.union(set(tx_names)))
    
    # 3. For each name, calculate balance from StaffTransaction
    person_list = []
    for name in all_names:
        calc_stmt = select(StaffTransaction).where(
            StaffTransaction.ledger_type == ledger_type,
            StaffTransaction.person_name == name,
            visible_link_clause(StaffTransaction.project_id, ctx),
        )
        calc_res = await session.execute(calc_stmt)
        txs = calc_res.scalars().all()
        
        balance = 0.0
        for t in txs:
            if t.transaction_type in [StaffTransactionType.ADVANCE, StaffTransactionType.SALARY, StaffTransactionType.PROFIT_SHARE]:
                balance += t.amount
            elif t.transaction_type in [StaffTransactionType.EXPENSE, StaffTransactionType.SETTLEMENT]:
                balance -= t.amount
        
        person_list.append({
            "id": name, # Use name as ID for filtering if not in master
            "name": name,
            "balance": balance
        })
        
    return sorted(person_list, key=lambda x: x['name'])

@api_router.get("/person-master", dependencies=[Depends(require_any_module("staff-menu", "partner-menu"))])
async def get_person_master(ledger_type: Optional[str] = None, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    stmt = select(PersonMaster)
    if ledger_type:
        stmt = stmt.where(PersonMaster.ledger_type == ledger_type)
    result = await session.execute(stmt)
    return result.scalars().all()

@api_router.post("/person-master", dependencies=[Depends(require_any_module("staff-menu", "partner-menu"))])
async def create_person_master(input: PersonMaster, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    session.add(input)
    await session.commit()
    await session.refresh(input)
    return input

@api_router.delete("/person-master/{p_id}")
async def delete_person_master(p_id: str, session: AsyncSession = Depends(get_session), admin_user: User = Depends(get_admin_user)):
    p = await session.get(PersonMaster, p_id)
    if not p: raise HTTPException(status_code=404, detail="Person not found")
    await session.delete(p)
    await session.commit()
    return {"message": "Person deleted"}

# Personal Loans
@api_router.post("/personal-loans", dependencies=[Depends(require_module("personal-loans"))])
async def create_loan(input: PersonalLoan, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    input.given_date = normalize_dt(input.given_date)
    input.expected_return_date = normalize_dt(input.expected_return_date)
    session.add(input)
    await session.commit()
    await session.refresh(input)
    return input

@api_router.get("/personal-loans", dependencies=[Depends(require_module("personal-loans"))])
async def get_loans(session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    statement = select(PersonalLoan).order_by(PersonalLoan.given_date.desc())
    result = await session.execute(statement)
    loans = result.scalars().all()
    
    # Enrich with repayment data
    enriched_loans = []
    for loan in loans:
        rep_stmt = select(LoanRepayment).where(LoanRepayment.loan_id == loan.id)
        rep_res = await session.execute(rep_stmt)
        repayments = rep_res.scalars().all()
        
        total_repaid = sum(float(r.amount or 0) for r in repayments if r.type == LoanTransactionType.RETURNED or str(r.type) == "RETURNED")
        extra_given = sum(float(r.amount or 0) for r in repayments if r.type == LoanTransactionType.GIVEN or str(r.type) == "GIVEN")
        total_given = float(loan.amount or 0) + extra_given
        
        loan_dict = loan.model_dump()
        loan_dict["total_given"] = total_given
        loan_dict["total_repaid"] = total_repaid
        loan_dict["outstanding"] = max(0, total_given - total_repaid)
        enriched_loans.append(loan_dict)
        
    return jsonable_encoder(enriched_loans)

@api_router.put("/personal-loans/{loan_id}", dependencies=[Depends(require_module("personal-loans"))])
async def update_loan(loan_id: str, input: PersonalLoan, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    statement = select(PersonalLoan).where(PersonalLoan.id == loan_id)
    result = await session.execute(statement)
    loan = result.scalar_one_or_none()
    if not loan:
        raise HTTPException(status_code=404, detail="Loan not found")
    
    update_data = input.model_dump(exclude_unset=True, exclude={"id", "created_at"})
    for key, value in update_data.items():
        if key in ["given_date", "expected_return_date"]:
            value = normalize_dt(value)
        setattr(loan, key, value)
    
    await session.commit()
    await session.refresh(loan)
    return loan

@api_router.post("/personal-loans/bulk-delete", dependencies=[Depends(require_module("personal-loans"))])
async def bulk_delete_loans(input: dict, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    ids = input.get("ids", [])
    if not ids:
        return {"message": "No IDs provided"}
    
    # Delete repayments first
    await session.execute(sql_delete(LoanRepayment).where(LoanRepayment.loan_id.in_(ids)))
    
    # Delete loans
    await session.execute(sql_delete(PersonalLoan).where(PersonalLoan.id.in_(ids)))
    
    await session.commit()
    return {"message": f"Successfully deleted {len(ids)} records"}

@api_router.delete("/personal-loans/{loan_id}", dependencies=[Depends(require_module("personal-loans"))])
async def delete_loan(loan_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    statement = select(PersonalLoan).where(PersonalLoan.id == loan_id)
    result = await session.execute(statement)
    loan = result.scalar_one_or_none()
    if not loan:
        raise HTTPException(status_code=404, detail="Loan not found")
    
    # Cascade delete repayments
    await session.execute(text(f"DELETE FROM loanrepayment WHERE loan_id = '{loan_id}'"))
    
    await session.delete(loan)
    await session.commit()
    return {"message": "Loan deleted successfully"}

@api_router.get("/personal-loans/analytics/summary", dependencies=[Depends(require_module("personal-loans"))])
async def get_loan_analytics(session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    loans_stmt = select(PersonalLoan)
    loans_res = await session.execute(loans_stmt)
    loans = loans_res.scalars().all()
    
    total_initial_given = sum(float(l.amount or 0) for l in loans)
    
    # Repayments & Extra Given
    rep_stmt = select(LoanRepayment)
    rep_res = await session.execute(rep_stmt)
    repayments = rep_res.scalars().all()
    
    total_extra_given = sum(float(r.amount or 0) for r in repayments if r.type == LoanTransactionType.GIVEN or str(r.type) == "GIVEN")
    total_returned = sum(float(r.amount or 0) for r in repayments if r.type == LoanTransactionType.RETURNED or str(r.type) == "RETURNED")
    
    total_given = total_initial_given + total_extra_given
    
    return jsonable_encoder({
        "total_given": total_given,
        "total_returned": total_returned,
        "balance_due": max(0, total_given - total_returned),
        "entries_count": len(loans),
        "paid_entries": len([l for l in loans if l.status == LoanStatus.PAID])
    })

@api_router.get("/personal-loans/{loan_id}/details", dependencies=[Depends(require_module("personal-loans"))])
async def get_loan_details(loan_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    statement = select(PersonalLoan).where(PersonalLoan.id == loan_id)
    result = await session.execute(statement)
    loan = result.scalar_one_or_none()
    if not loan:
        raise HTTPException(status_code=404, detail="Loan not found")
    
    rep_stmt = select(LoanRepayment).where(LoanRepayment.loan_id == loan_id).order_by(LoanRepayment.repayment_date.asc())
    rep_res = await session.execute(rep_stmt)
    repayments = rep_res.scalars().all()
    
    total_repaid = sum(float(r.amount or 0) for r in repayments if r.type == LoanTransactionType.RETURNED or str(r.type) == "RETURNED")
    extra_given = sum(float(r.amount or 0) for r in repayments if r.type == LoanTransactionType.GIVEN or str(r.type) == "GIVEN")
    total_given = float(loan.amount or 0) + extra_given
    outstanding = max(0, total_given - total_repaid)
    
    return jsonable_encoder({
        "loan": loan.model_dump(),
        "repayments": [r.model_dump() for r in repayments],
        "total_given": total_given,
        "total_repaid": total_repaid,
        "outstanding": outstanding
    })

@api_router.delete("/loan-repayments/{repayment_id}", dependencies=[Depends(require_module("personal-loans"))])
async def delete_loan_repayment(repayment_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    statement = select(LoanRepayment).where(LoanRepayment.id == repayment_id)
    result = await session.execute(statement)
    repayment = result.scalar_one_or_none()
    if not repayment:
        raise HTTPException(status_code=404, detail="Repayment not found")
    
    await session.delete(repayment)
    await session.commit()
    return {"message": "Repayment deleted successfully"}

@api_router.post("/loan-repayments", dependencies=[Depends(require_module("personal-loans"))])
async def create_loan_repayment(input: LoanRepayment, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    # Auto-populate person_name from the associated loan
    loan_stmt = select(PersonalLoan).where(PersonalLoan.id == input.loan_id)
    loan_res = await session.execute(loan_stmt)
    loan = loan_res.scalar_one_or_none()
    if loan:
        input.person_name = loan.person_name
        
    input.repayment_date = normalize_dt(input.repayment_date)
    session.add(input)
    await session.commit()
    await session.refresh(input)
    return input

# Analytics: Project Profit Distribution

# Analytics: Project Profit Distribution
@api_router.get("/analytics/project/{project_id}", dependencies=[Depends(require_any_module("projects", "reports"))])
async def get_project_analytics(project_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    project = await ensure_project_visible(session, project_id, ctx)
        
    # Customer Payments
    cust_stmt = select(CustomerPayment).where(CustomerPayment.project_id == project_id)
    cust_res = await session.execute(cust_stmt)
    customer_payments = cust_res.scalars().all()
    total_received = sum(p.amount for p in customer_payments)
    
    # Vendor Payments
    vend_stmt = select(VendorPayment).where(VendorPayment.project_id == project_id)
    vend_res = await session.execute(vend_stmt)
    vendor_payments = vend_res.scalars().all()
    total_vendor_paid = sum(p.amount for p in vendor_payments)
    
    # Staff Expenses linked to project
    staff_stmt = select(StaffTransaction).where(StaffTransaction.project_id == project_id)
    staff_res = await session.execute(staff_stmt)
    staff_transactions = staff_res.scalars().all()
    total_staff_paid = sum(t.amount for t in staff_transactions)

    # Loose Expenses linked to project
    loose_stmt = select(LooseExpense).where(LooseExpense.project_id == project_id)
    loose_res = await session.execute(loose_stmt)
    loose_expenses = loose_res.scalars().all()
    total_loose_paid = sum(e.amount for e in loose_expenses)
    
    # Scope-wise received summary
    scope_stmt = select(ProjectScope).where(ProjectScope.project_id == project_id)
    scope_res = await session.execute(scope_stmt)
    scopes = scope_res.scalars().all()
    scope_adjustment = scope_adjustment_total(scopes)
    total_scope_amount = -scope_adjustment
    scope_received = []
    for s in scopes:
        pay_stmt = select(CustomerPayment).where(CustomerPayment.scope_id == s.id, visible_link_clause(CustomerPayment.project_id, ctx))
        pay_res = await session.execute(pay_stmt)
        total_scope_received = sum(p.amount for p in pay_res.scalars().all())
        scope_amt = abs(float(s.contract_amount or 0))
        scope_received.append({
            "id": s.id,
            "name": s.name,
            "contract_amount": scope_amt,
            "received_amount": total_scope_received,
            "balance": scope_amt - total_scope_received
        })

    # Additional Work
    add_work_stmt = select(ProjectAdditionalWork).where(ProjectAdditionalWork.project_id == project_id)
    add_work_res = await session.execute(add_work_stmt)
    additional_works = add_work_res.scalars().all()
    total_additional_work = sum(w.amount for w in additional_works)

    # Discounts
    disc_stmt = select(ProjectDiscount).where(ProjectDiscount.project_id == project_id)
    disc_res = await session.execute(disc_stmt)
    discounts = disc_res.scalars().all()
    total_discount = sum(d.amount for d in discounts)

    contract_amount = float(project.contract_amount or 0)
    revised_contract_amount = contract_amount + total_additional_work - total_discount + scope_adjustment
    total_spent = total_vendor_paid + total_staff_paid + total_loose_paid
    profit = total_received - total_spent
    
    return jsonable_encoder({
        "contract_amount": contract_amount,
        "total_additional_work": total_additional_work,
        "total_discount": total_discount,
        "total_scope_amount": total_scope_amount,
        "scope_adjustment": scope_adjustment,
        "revised_contract_amount": revised_contract_amount,
        "total_received": total_received,
        "total_vendor_paid": total_vendor_paid,
        "total_staff_paid": total_staff_paid,
        "total_loose_paid": total_loose_paid,
        "loose_expenses": jsonable_encoder(loose_expenses),
        "outstanding_balance": max(0, revised_contract_amount - total_received),
        "profit": profit,
        "scope_breakdown": scope_received,
        "additional_works": jsonable_encoder(additional_works),
        "discounts": jsonable_encoder(discounts)
    })

@api_router.post("/projects/{project_id}/distribute-profit", dependencies=[Depends(require_module("projects"))])
async def distribute_project_profit(project_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    project = await ensure_project_visible(session, project_id, ctx)
    if project.profit_distributed: raise HTTPException(status_code=400, detail="Profit already distributed")
    if project.status != ProjectStatus.COMPLETED: raise HTTPException(status_code=400, detail="Only completed projects can have profit distributed")
    cust_stmt = select(CustomerPayment).where(CustomerPayment.project_id == project_id)
    vend_stmt = select(VendorPayment).where(VendorPayment.project_id == project_id)
    cust_res = await session.execute(cust_stmt)
    vend_res = await session.execute(vend_stmt)
    total_received = sum(p.amount for p in cust_res.scalars().all())
    total_vendor = sum(p.amount for p in vend_res.scalars().all())
    profit = total_received - total_vendor
    if profit <= 0: raise HTTPException(status_code=400, detail=f"No profit to distribute. Profit: {profit}")
    share_stmt = select(PartnerShare).where(PartnerShare.project_id == project_id)
    share_res = await session.execute(share_stmt)
    partner_shares = share_res.scalars().all()
    distributed = []
    for share in partner_shares:
        share_amount = (profit * share.share_percentage) / 100
        tx = StaffTransaction(staff_id=share.staff_id, transaction_type=StaffTransactionType.PROFIT_SHARE, amount=share_amount, transaction_date=datetime.now(timezone.utc), project_id=project_id, description=f"Profit share ({share.share_percentage}%) from project: {project.name}")
        session.add(tx)
        distributed.append({"staff_id": share.staff_id, "percentage": share.share_percentage, "amount": share_amount})
    project.profit_distributed = True
    session.add(project)
    await session.commit()
    return {"message": "Profit distributed successfully", "project_profit": profit, "distributions": distributed}

class SavePartnerShareInput(PydanticBaseModel):
    project_id: str
    partner_id: str
    profit_percentage: float

@api_router.get("/partner-shares/completed-projects", dependencies=[Depends(require_module("partner-menu"))])
async def get_partner_shares_completed_projects(session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    # Requires Alembic migration add_cancelled_project_status (CANCELLED on projectstatus).
    stmt = select(Project).where(
        (Project.status == ProjectStatus.COMPLETED) | (Project.status == ProjectStatus.CANCELLED),
        visible_project_clause(ctx),
    ).order_by(Project.created_at.desc())
    res = await session.execute(stmt)
    projects = res.scalars().all()
    
    # Fetch active partners
    partner_stmt = select(Staff).where(Staff.staff_type == StaffType.PARTNER, Staff.is_active == True)
    partner_res = await session.execute(partner_stmt)
    partners = partner_res.scalars().all()
    
    completed_projects_data = []
    
    for project in projects:
        # Calculate revised contract
        if project.status == ProjectStatus.CANCELLED:
            # For cancelled projects, the revenue is the total received from customer payments
            pay_stmt = select(CustomerPayment).where(CustomerPayment.project_id == project.id)
            pay_res = await session.execute(pay_stmt)
            revised_contract = sum(float(p.amount or 0) for p in pay_res.scalars().all())
        else:
            # Additional work
            add_stmt = select(ProjectAdditionalWork).where(ProjectAdditionalWork.project_id == project.id)
            add_res = await session.execute(add_stmt)
            total_additional = sum(float(w.amount or 0) for w in add_res.scalars().all())
            
            # Discounts
            disc_stmt = select(ProjectDiscount).where(ProjectDiscount.project_id == project.id)
            disc_res = await session.execute(disc_stmt)
            total_discount = sum(float(d.amount or 0) for d in disc_res.scalars().all())

            # Scope bifurcation
            scope_stmt = select(ProjectScope).where(ProjectScope.project_id == project.id)
            scope_res = await session.execute(scope_stmt)
            scopes = scope_res.scalars().all()
            scope_adjustment = scope_adjustment_total(scopes)
            
            revised_contract = float(project.contract_amount or 0) + total_additional - total_discount + scope_adjustment
        
        # Spent calculation
        # Vendor Payments
        vend_stmt = select(VendorPayment).where(VendorPayment.project_id == project.id)
        vend_res = await session.execute(vend_stmt)
        total_vendor = sum(float(p.amount or 0) for p in vend_res.scalars().all())
        
        # Staff transactions (excluding profit share type to avoid circularity if already distributed)
        staff_stmt = select(StaffTransaction).where(
            StaffTransaction.project_id == project.id,
            StaffTransaction.transaction_type != StaffTransactionType.PROFIT_SHARE
        )
        staff_res = await session.execute(staff_stmt)
        total_staff = sum(float(t.amount or 0) for t in staff_res.scalars().all())
        
        # Loose Expenses
        loose_stmt = select(LooseExpense).where(LooseExpense.project_id == project.id)
        loose_res = await session.execute(loose_stmt)
        total_loose = sum(float(e.amount or 0) for e in loose_res.scalars().all())
        
        total_spent = total_vendor + total_staff + total_loose
        net_profit = revised_contract - total_spent
        
        # Get Mapped Partner Shares
        share_stmt = select(PartnerShare).where(PartnerShare.project_id == project.id)
        share_res = await session.execute(share_stmt)
        shares = share_res.scalars().all()
        
        mapped_shares = []
        for s in shares:
            # Get staff name
            staff_stmt = select(Staff).where(Staff.id == s.staff_id)
            staff_res = await session.execute(staff_stmt)
            staff_obj = staff_res.scalar_one_or_none()
            partner_name = staff_obj.name if staff_obj else "Unknown Partner"
            
            payout = net_profit * (s.share_percentage / 100)
            mapped_shares.append({
                "id": s.id,
                "partner_id": s.staff_id,
                "partner_name": partner_name,
                "share_percentage": s.share_percentage,
                "calculated_payout": payout
            })
            
        completed_projects_data.append({
            "project_id": project.id,
            "project_name": project.name,
            "client_name": project.client_name,
            "project_type": project.project_type,
            "status": project.status,
            "contract_amount": project.contract_amount,
            "revised_contract": revised_contract,
            "total_spent": total_spent,
            "net_profit": net_profit,
            "profit_distributed": project.profit_distributed,
            "partner_shares": mapped_shares
        })
        
    # Fetch all settlements for partners
    settlement_stmt = select(StaffTransaction).where(
        StaffTransaction.transaction_type == StaffTransactionType.SETTLEMENT,
        visible_link_clause(StaffTransaction.project_id, ctx),
    )
    settlement_res = await session.execute(settlement_stmt)
    settlements = settlement_res.scalars().all()
    
    partner_settlements = {}
    for s in settlements:
        partner_settlements[s.staff_id] = partner_settlements.get(s.staff_id, 0.0) + float(s.amount or 0)
        
    return {
        "projects": completed_projects_data,
        "partners": [{"id": p.id, "name": p.name, "total_settled": partner_settlements.get(p.id, 0.0)} for p in partners]
    }

@api_router.post("/partner-shares", dependencies=[Depends(require_module("partner-menu"))])
async def save_partner_share(input: SavePartnerShareInput, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    # Verify project exists
    proj = await ensure_project_visible(session, input.project_id, ctx)
    
    # Check if a share for this partner and project already exists
    stmt = select(PartnerShare).where(PartnerShare.project_id == input.project_id, PartnerShare.staff_id == input.partner_id)
    res = await session.execute(stmt)
    existing = res.scalar_one_or_none()
    
    if existing:
        existing.share_percentage = input.profit_percentage
        session.add(existing)
    else:
        new_share = PartnerShare(
            project_id=input.project_id,
            staff_id=input.partner_id,
            share_percentage=input.profit_percentage
        )
        session.add(new_share)
        
    await session.commit()
    return {"status": "success"}

@api_router.delete("/partner-shares/{share_id}", dependencies=[Depends(require_module("partner-menu"))])
async def delete_partner_share(share_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    share = await get_visible_row(session, PartnerShare, share_id, ctx, "Partner share mapping not found")
    await session.delete(share)
    await session.commit()
    return {"status": "success"}

# Vendor Project Contract Routes
@api_router.post("/vendor-contracts", dependencies=[Depends(require_module("vendors"))])
async def create_vendor_contract(input: VendorContract, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    await ensure_project_visible(session, input.project_id, ctx)
    await get_visible_vendor(session, input.vendor_id, ctx)
    session.add(input)
    await session.commit()
    await session.refresh(input)
    return input

@api_router.get("/vendor-contracts", dependencies=[Depends(require_any_module("vendors", "vendor-payments"))])
async def get_vendor_contracts(vendor_id: Optional[str] = None, project_id: Optional[str] = None, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    statement = select(VendorContract).where(visible_link_clause(VendorContract.project_id, ctx))
    if vendor_id:
        statement = statement.where(VendorContract.vendor_id == vendor_id)
    if project_id:
        statement = statement.where(VendorContract.project_id == project_id)
    result = await session.execute(statement)
    return result.scalars().all()

@api_router.delete("/vendor-contracts/{contract_id}", dependencies=[Depends(require_module("vendors"))])
async def delete_vendor_contract(contract_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    contract = await get_visible_row(session, VendorContract, contract_id, ctx, "Contract not found")
    await session.delete(contract)
    await session.commit()
    return {"message": "Contract deleted"}

# Customer Routes
@api_router.post("/customers", dependencies=[Depends(require_module("customer-payments"))])
async def create_customer(input: Customer, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    session.add(input)
    await session.commit()
    await session.refresh(input)
    return input

@api_router.get("/customers", dependencies=[Depends(require_any_module("customer-payments", "inquiries"))])
async def get_customers(session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    statement = select(Customer).where(visible_customer_clause(ctx)).order_by(Customer.name)
    result = await session.execute(statement)
    return result.scalars().all()

@api_router.put("/customers/{customer_id}", dependencies=[Depends(require_module("customer-payments"))])
async def update_customer(customer_id: str, input: Customer, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    customer = await get_visible_customer(session, customer_id, ctx)
    update_data = input.model_dump(exclude_unset=True, exclude={"id", "created_at"})
    for key, value in update_data.items():
        setattr(customer, key, value)
    await session.commit()
    await session.refresh(customer)
    return customer

@api_router.delete("/customers/{customer_id}", dependencies=[Depends(require_module("customer-payments"))])
async def delete_customer(customer_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    customer = await get_visible_customer(session, customer_id, ctx)
    await session.delete(customer)
    await session.commit()
    return {"message": "Customer deleted"}

# Inquiry Routes
@api_router.post("/inquiries", dependencies=[Depends(require_module("inquiries"))])
async def create_inquiry(input: Inquiry, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    input.inquiry_date = normalize_dt(input.inquiry_date)
    await get_visible_customer(session, input.customer_id, ctx)
    session.add(input)
    await session.commit()
    await session.refresh(input)
    return input

@api_router.get("/inquiries", dependencies=[Depends(require_module("inquiries"))])
async def get_inquiries(session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    statement = select(Inquiry).where(visible_inquiry_clause(ctx)).order_by(Inquiry.inquiry_date.desc())
    result = await session.execute(statement)
    inquiries = result.scalars().all()
    
    res = []
    for inc in inquiries:
        cust = await session.get(Customer, inc.customer_id)
        inc_dict = inc.model_dump()
        inc_dict["customer"] = cust.model_dump() if cust else None
        res.append(inc_dict)
    return res

@api_router.put("/inquiries/{inquiry_id}", dependencies=[Depends(require_module("inquiries"))])
async def update_inquiry(inquiry_id: str, input: Inquiry, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    inquiry = await get_visible_inquiry(session, inquiry_id, ctx)
    update_data = input.model_dump(exclude_unset=True, exclude={"id", "created_at"})
    if update_data.get("customer_id"):
        await get_visible_customer(session, update_data["customer_id"], ctx)
    for key, value in update_data.items():
        if key == "inquiry_date": value = normalize_dt(value)
        setattr(inquiry, key, value)
    await session.commit()
    await session.refresh(inquiry)
    return inquiry

@api_router.delete("/inquiries/{inquiry_id}", dependencies=[Depends(require_module("inquiries"))])
async def delete_inquiry(inquiry_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    inquiry = await get_visible_inquiry(session, inquiry_id, ctx)
    await session.delete(inquiry)
    await session.commit()
    return {"message": "Inquiry deleted"}

@api_router.put("/vendor-contracts/{contract_id}", dependencies=[Depends(require_module("vendors"))])
async def update_vendor_contract(contract_id: str, input: VendorContract, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    contract = await get_visible_row(session, VendorContract, contract_id, ctx, "Contract not found")
    
    update_data = input.model_dump(exclude_unset=True, exclude={"id", "created_at"})
    await ensure_project_visible(session, update_data.get("project_id"), ctx)
    if update_data.get("vendor_id"):
        await get_visible_vendor(session, update_data["vendor_id"], ctx)
    for key, value in update_data.items():
        setattr(contract, key, value)
    
    await session.commit()
    await session.refresh(contract)
    return contract

@api_router.get("/projects/{project_id}/ledger", dependencies=[Depends(require_module("projects"))])
async def get_project_ledger(project_id: str, session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    try:
        # 1. Get Project Details
        project = await ensure_project_visible(session, project_id, ctx)
        
        # 2. Get Inflows (Customer Payments)
        cust_stmt = select(CustomerPayment).where(CustomerPayment.project_id == project_id).order_by(CustomerPayment.payment_date)
        customer_payments = (await session.execute(cust_stmt)).scalars().all()
        
        # 3. Get Outflows (Vendor Payments)
        vend_stmt = select(VendorPayment).where(VendorPayment.project_id == project_id).order_by(VendorPayment.payment_date)
        vendor_payments = (await session.execute(vend_stmt)).scalars().all()
        
        # 4. Get Outflows (Staff Expenses)
        staff_stmt = select(StaffTransaction).where(StaffTransaction.project_id == project_id).order_by(StaffTransaction.transaction_date)
        staff_transactions = (await session.execute(staff_stmt)).scalars().all()

        # 4b. Get Outflows (Loose Expenses)
        loose_stmt = select(LooseExpense).where(LooseExpense.project_id == project_id).order_by(LooseExpense.date)
        loose_expenses = (await session.execute(loose_stmt)).scalars().all()

        # 4c. Get Vendor Contracts
        contract_stmt = select(VendorContract).where(VendorContract.project_id == project_id)
        vendor_contracts = (await session.execute(contract_stmt)).scalars().all()

        # 4d. Get Project Additional Works
        add_work_stmt = select(ProjectAdditionalWork).where(ProjectAdditionalWork.project_id == project_id)
        additional_works = (await session.execute(add_work_stmt)).scalars().all()
        total_additional = sum(float(w.amount or 0) for w in additional_works)

        # 4e. Get Project Discounts
        discount_stmt = select(ProjectDiscount).where(ProjectDiscount.project_id == project_id)
        project_discounts = (await session.execute(discount_stmt)).scalars().all()
        total_discount = sum(float(d.amount or 0) for d in project_discounts)
        
        # Get Staff list for names
        staff_list = {str(s.id): getattr(s, 'name', 'Unknown') for s in (await session.execute(select(Staff))).scalars().all()}
        # Get Vendor list for names
        vendor_list = {str(v.id): getattr(v, 'name', 'Unknown') for v in (await session.execute(select(Vendor))).scalars().all()}

        # 5. Combine and Sort
        ledger = []
        
        for p in customer_payments:
            try:
                mode = getattr(p, 'payment_mode', 'CASH')
                mode_val = mode.value if hasattr(mode, 'value') else str(mode)
                ledger.append({
                    "id": str(p.id),
                    "date": p.payment_date.isoformat() if getattr(p, 'payment_date', None) else "",
                    "type": "Inflow",
                    "category": "Customer Payment",
                    "particulars": f"From Client: {getattr(project, 'client_name', 'Unknown')}",
                    "amount": float(getattr(p, 'amount', 0) or 0),
                    "reference": getattr(p, 'receipt_number', None) or mode_val,
                    "source_type": "customer_payment"
                })
            except Exception as e:
                logging.error(f"Error processing customer payment {getattr(p, 'id', 'unknown')}: {e}")
            
        for p in vendor_payments:
            try:
                mode = getattr(p, 'payment_mode', 'CASH')
                mode_val = mode.value if hasattr(mode, 'value') else str(mode)
                ledger.append({
                    "id": str(p.id),
                    "date": p.payment_date.isoformat() if getattr(p, 'payment_date', None) else "",
                    "type": "Outflow",
                    "category": "Vendor Payment",
                    "particulars": f"To Vendor: {vendor_list.get(str(getattr(p, 'vendor_id', '')), 'Unknown')}",
                    "amount": float(getattr(p, 'amount', 0) or 0),
                    "reference": getattr(p, 'invoice_number', None) or mode_val,
                    "source_type": "vendor_payment"
                })
            except Exception as e:
                logging.error(f"Error processing vendor payment {getattr(p, 'id', 'unknown')}: {e}")
            
        for t in staff_transactions:
            try:
                t_type = getattr(t, 'transaction_type', 'GIVEN')
                t_val = t_type.value if hasattr(t_type, 'value') else str(t_type)
                ledger.append({
                    "id": str(t.id),
                    "date": t.transaction_date.isoformat() if getattr(t, 'transaction_date', None) else "",
                    "type": "Outflow",
                    "category": f"Staff {t_val}",
                    "particulars": f"By Staff: {staff_list.get(str(getattr(t, 'staff_id', '')), 'Unknown')}",
                    "amount": float(getattr(t, 'amount', 0) or 0),
                    "reference": getattr(t, 'reference_number', None) or getattr(t, 'description', ''),
                    "source_type": "staff_transaction"
                })
            except Exception as e:
                logging.error(f"Error processing staff transaction {getattr(t, 'id', 'unknown')}: {e}")

        for e in loose_expenses:
            try:
                mode = getattr(e, 'payment_mode', 'CASH')
                mode_val = mode.value if hasattr(mode, 'value') else str(mode)
                ledger.append({
                    "id": str(e.id),
                    "date": e.date.isoformat() if getattr(e, 'date', None) else "",
                    "type": "Outflow",
                    "category": f"Loose: {getattr(e, 'category', 'General')}",
                    "particulars": f"To: {getattr(e, 'vendor_name', 'Unknown')}",
                    "amount": float(getattr(e, 'amount', 0) or 0),
                    "reference": mode_val,
                    "source_type": "loose_expense"
                })
            except Exception as ex:
                logging.error(f"Error processing loose expense {getattr(e, 'id', 'unknown')}: {ex}")

        for w in additional_works:
            try:
                is_deduction = float(w.amount or 0) < 0
                ledger.append({
                    "id": str(w.id),
                    "date": w.date.isoformat() if getattr(w, 'date', None) else "",
                    "type": "Outflow" if is_deduction else "Inflow",
                    "category": "Reduced Work" if is_deduction else "Extra Work",
                    "particulars": f"{'Reduced Work' if is_deduction else 'Extra Work'}: {getattr(w, 'title', '')}",
                    "amount": float(abs(w.amount or 0)),
                    "reference": getattr(w, 'description', '') or "",
                    "source_type": "additional_work",
                    "is_additional_work": True
                })
            except Exception as ex:
                logging.error(f"Error processing additional work {getattr(w, 'id', 'unknown')}: {ex}")

        for d in project_discounts:
            try:
                ledger.append({
                    "id": str(d.id),
                    "date": d.date.isoformat() if getattr(d, 'date', None) else "",
                    "type": "Outflow",
                    "category": "Discount",
                    "particulars": f"Discount: {getattr(d, 'title', '')}",
                    "amount": float(d.amount or 0),
                    "reference": getattr(d, 'description', '') or "",
                    "source_type": "discount",
                    "is_discount": True
                })
            except Exception as ex:
                logging.error(f"Error processing discount {getattr(d, 'id', 'unknown')}: {ex}")
            
        # Sort by date (handle None/Empty dates)
        ledger.sort(key=lambda x: x["date"] or "0000-00-00")
        
        # 6. Calculate Running Balance
        balance = 0.0
        for item in ledger:
            if item["type"] == "Inflow":
                balance += item["amount"]
            else:
                balance -= item["amount"]
            item["balance"] = balance
            
        # 7. Vendor Specific Summary (+ scope bifurcation rows for Agency Ledger)
        vendor_sum = []
        for v_id, v_name in vendor_list.items():
            try:
                contract = next((c for c in vendor_contracts if str(getattr(c, 'vendor_id', '')) == v_id), None)
                paid = sum((getattr(p, 'amount', 0) or 0) for p in vendor_payments if str(getattr(p, 'vendor_id', '')) == v_id)
                if contract or paid > 0:
                    c_amt = float(getattr(contract, 'contract_amount', 0) or 0)
                    vendor_sum.append({
                        "vendor_id": v_id,
                        "vendor_name": v_name,
                        "contract_amount": c_amt,
                        "total_paid": float(paid),
                        "remaining": float(c_amt - paid),
                        "source_type": "vendor"
                    })
            except Exception as ex:
                logging.error(f"Error processing vendor summary for {v_name}: {ex}")

        # Scope bifurcation amounts reduce effective contract and appear in Agency Ledger
        scope_stmt = select(ProjectScope).where(ProjectScope.project_id == project_id)
        scopes = (await session.execute(scope_stmt)).scalars().all()
        scope_adjustment = scope_adjustment_total(scopes)
        total_scope_amount = -scope_adjustment

        for s in scopes:
            try:
                scope_amt = abs(float(s.contract_amount or 0))
                scope_paid = sum(
                    float(getattr(p, 'amount', 0) or 0)
                    for p in customer_payments
                    if str(getattr(p, 'scope_id', '') or '') == str(s.id)
                )
                vendor_sum.append({
                    "vendor_id": f"scope:{s.id}",
                    "vendor_name": s.name,
                    "contract_amount": scope_amt,
                    "total_paid": float(scope_paid),
                    "remaining": float(scope_amt - scope_paid),
                    "source_type": "scope",
                    "scope_id": s.id,
                    "amount_mode": normalize_scope_mode(getattr(s, "amount_mode", None))
                })
            except Exception as ex:
                logging.error(f"Error processing scope summary for {getattr(s, 'name', 'unknown')}: {ex}")

        total_received = float(sum((getattr(p, 'amount', 0) or 0) for p in customer_payments))
        total_spent = float(sum((getattr(p, 'amount', 0) or 0) for p in vendor_payments) + sum((getattr(t, 'amount', 0) or 0) for t in staff_transactions) + sum((getattr(e, 'amount', 0) or 0) for e in loose_expenses))
        original_contract = float(getattr(project, 'contract_amount', 0) or 0)
        revised_contract = original_contract + total_additional - total_discount + scope_adjustment
        project_profit = revised_contract - total_spent

        return jsonable_encoder({
            "project": {
                "id": project.id,
                "name": project.name,
                "client_name": project.client_name,
                "original_contract_amount": original_contract,
                "total_scope_amount": total_scope_amount,
                "scope_adjustment": scope_adjustment,
                "contract_amount": revised_contract
            },
            "ledger": ledger[::-1], 
            "vendor_summary": vendor_sum,
            "scopes": [{"id": s.id, "name": s.name, "contract_amount": abs(float(s.contract_amount or 0)), "amount_mode": normalize_scope_mode(getattr(s, "amount_mode", None))} for s in scopes],
            "summary": {
                "contract_value": revised_contract,
                "original_contract_amount": original_contract,
                "total_scope_amount": total_scope_amount,
                "scope_adjustment": scope_adjustment,
                "total_received": total_received,
                "total_spent": total_spent,
                "total_discount": total_discount,
                "net_balance": project_profit,
                "total_inflow": float(sum((getattr(p, 'amount', 0) or 0) for p in customer_payments) + sum(float(w.amount or 0) for w in additional_works if float(w.amount or 0) >= 0)),
                "total_outflow": float(sum((getattr(p, 'amount', 0) or 0) for p in vendor_payments) + sum((getattr(t, 'amount', 0) or 0) for t in staff_transactions) + sum((getattr(e, 'amount', 0) or 0) for e in loose_expenses) + sum(float(abs(w.amount or 0)) for w in additional_works if float(w.amount or 0) < 0) + total_discount)
            }
        })
    except HTTPException:
        raise
    except Exception as e:
        import traceback
        error_msg = f"Error in get_project_ledger: {str(e)}\n{traceback.format_exc()}"
        print(error_msg)
        raise HTTPException(status_code=500, detail=error_msg)
@api_router.post("/import/{entity_type}")
async def import_from_excel(
    entity_type: str, 
    file: UploadFile = File(...), 
    staff_id: Optional[str] = Query(None),
    session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    modules = IMPORT_ENTITY_MODULES.get(entity_type)
    if not modules:
        raise HTTPException(status_code=400, detail="Unsupported entity type")
    if current_user.role != Role.ADMIN:
        allowed = False
        for module_id in modules:
            if await _user_has_module(session, current_user, module_id):
                allowed = True
                break
        if not allowed:
            raise HTTPException(status_code=403, detail="Not enough permissions")

    if not file.filename.endswith(('.xlsx', '.xls')):
        raise HTTPException(status_code=400, detail="Invalid file format. Please upload an Excel file.")

    contents = await file.read()
    df = pd.read_excel(io.BytesIO(contents))
    
    # Replace NaN with None for database compatibility
    df = df.where(pd.notnull(df), None)
    
    records_imported = 0
    errors = []

    if entity_type == "vendors":
        for _, row in df.iterrows():
            try:
                vendor = Vendor(
                    name=str(row.get("name", "")),
                    vendor_type=VendorType(row.get("vendor_type", VendorType.OTHER)),
                    contact_number=str(row.get("contact_number", "")) if row.get("contact_number") else None,
                    email=str(row.get("email", "")) if row.get("email") else None,
                    address=str(row.get("address", "")) if row.get("address") else None,
                )
                session.add(vendor)
                records_imported += 1
            except Exception as e:
                errors.append(f"Error importing row {_+2}: {str(e)}")

    elif entity_type == "expenses":
        for _, row in df.iterrows():
            try:
                category_val = row.get("category", "Miscellaneous")
                # Robustly find the enum member
                category_obj = None
                if category_val:
                    for member in ExpenseCategory:
                        if member.value == category_val:
                            category_obj = member
                            break
                    if not category_obj:
                        category_obj = ExpenseCategory._missing_(category_val)
                
                if not category_obj:
                    category_obj = ExpenseCategory.MISCELLANEOUS
                
                expense = GeneralExpense(
                    title=str(row.get("title", "")),
                    amount=float(row.get("amount", 0)),
                    category=category_obj,
                    date=normalize_dt(row.get("date", datetime.now())),
                    description=str(row.get("description", "")) if row.get("description") else None,
                    payment_mode=PaymentMode(row.get("payment_mode", PaymentMode.CASH)),
                    paid_by=str(row.get("paid_by", "")) if row.get("paid_by") else None,
                    added_by=current_user.username
                )
                session.add(expense)
                records_imported += 1
            except Exception as e:
                errors.append(f"Error importing row {_+2}: {str(e)}")

    elif entity_type == "service-expenses":
        for _, row in df.iterrows():
            try:
                # Basic validation
                service_name = row.get("service_name")
                if not service_name:
                    errors.append(f"Row {_ + 2}: Service Name is required")
                    continue
                
                amount = row.get("amount")
                if not amount or float(amount or 0) <= 0:
                    errors.append(f"Row {_ + 2}: Invalid amount")
                    continue

                expense = ServiceExpense(
                    service_name=str(service_name),
                    category=str(row.get("category", "Professional Services")),
                    vendor_name=str(row.get("vendor_name", "")) if row.get("vendor_name") else None,
                    amount=float(amount),
                    date=normalize_dt(row.get("date", datetime.now())),
                    description=str(row.get("description", "")) if row.get("description") else None,
                    payment_mode=PaymentMode(row.get("payment_mode", PaymentMode.CASH)),
                    paid_by=str(row.get("paid_by", "")) if row.get("paid_by") else None,
                    added_by=current_user.full_name or current_user.username
                )
                session.add(expense)
                records_imported += 1
            except Exception as e:
                errors.append(f"Error importing row {_+2}: {str(e)}")

    elif entity_type == "staff":
        for _, row in df.iterrows():
            try:
                staff = Staff(
                    name=str(row.get("name", "")),
                    staff_type=StaffType(row.get("staff_type", StaffType.EMPLOYEE)),
                    designation=str(row.get("designation", "")) if row.get("designation") else None,
                    contact_number=str(row.get("contact_number", "")) if row.get("contact_number") else None,
                    email=str(row.get("email", "")) if row.get("email") else None,
                    address=str(row.get("address", "")) if row.get("address") else None,
                    monthly_salary=float(row.get("monthly_salary", 0)) if row.get("monthly_salary") else None,
                    join_date=normalize_dt(row.get("join_date", datetime.now())),
                    is_active=True
                )
                session.add(staff)
                records_imported += 1
            except Exception as e:
                errors.append(f"Error importing row {_+2}: {str(e)}")

    elif entity_type == "partner-advance":
        if not staff_id:
            raise HTTPException(status_code=400, detail="Staff ID is required for partner advance import")
        
        # Pre-fetch projects for lookup (hidden ones do not exist)
        projects_res = await session.execute(select(Project).where(visible_project_clause(ctx)))
        projects_map = {p.name.strip().lower(): p.id for p in projects_res.scalars().all()}
        
        for _, row in df.iterrows():
            try:
                # Basic validation
                amount = row.get("amount")
                if not amount or float(amount) <= 0:
                    errors.append(f"Row {_ + 2}: Invalid amount")
                    continue
                
                date_val = row.get("date")
                if isinstance(date_val, str):
                    transaction_date = datetime.strptime(str(date_val), "%Y-%m-%d")
                elif hasattr(date_val, "to_pydatetime"):
                    transaction_date = date_val.to_pydatetime()
                else:
                    transaction_date = datetime.now()

                raw_name = row.get("project_name")
                project_name = "" if pd.isna(raw_name) else str(raw_name).strip().lower()
                proj_id = projects_map.get(project_name) if project_name else None
                if project_name and proj_id is None:
                    # Unknown and hidden names get the same answer.
                    errors.append(f"Row {_ + 2}: Project not found")
                    continue

                # Robustly find transaction type
                tx_type_val = str(row.get("transaction_type", "ADVANCE")).upper().strip()
                tx_type = StaffTransactionType._missing_(tx_type_val) or StaffTransactionType.ADVANCE
                
                # Robustly find ledger type (CASH/BANK)
                ledger_type_val = str(row.get("ledger_type", "BANK")).upper().strip()
                if ledger_type_val not in ["CASH", "BANK"]:
                    ledger_type_val = "BANK"

                tx = StaffTransaction(
                    staff_id=staff_id,
                    transaction_type=tx_type,
                    amount=float(amount),
                    transaction_date=transaction_date,
                    project_id=proj_id,
                    description=str(row.get("description", "")) if row.get("description") else f"Imported {tx_type}",
                    reference_number=str(row.get("reference_number", "")) if row.get("reference_number") else None,
                    paid_by=str(row.get("paid_by", "")) if row.get("paid_by") else None,
                    ledger_type=ledger_type_val
                )
                session.add(tx)
                records_imported += 1
            except Exception as e:
                errors.append(f"Row {_ + 2}: {str(e)}")
    else:
        raise HTTPException(status_code=400, detail="Unsupported entity type")

    if records_imported > 0:
        await session.commit()
    
    return {
        "message": f"Successfully imported {records_imported} records.",
        "errors": errors
    }


# Analytics: Dashboard Summary
@api_router.get("/analytics/dashboard")
async def get_dashboard_analytics(
    year: Optional[int] = None, 
    months: Optional[str] = None, 
    session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    # Any logged-in user may call this. Financial totals require "dashboard" (ADMIN always).
    show_financials = await _user_has_module(session, current_user, "dashboard")

    # Aggregates for dashboard
    projects_res = await session.execute(select(Project).where(visible_project_clause(ctx)))
    projects = projects_res.scalars().all()
    
    total_revenue = None
    total_project_expenses = None
    total_general_expenses = None
    total_profit = None

    if show_financials:
        cust_stmt = select(CustomerPayment).where(visible_link_clause(CustomerPayment.project_id, ctx))
        vend_stmt = select(VendorPayment).where(visible_link_clause(VendorPayment.project_id, ctx))
        exp_stmt = select(GeneralExpense)
        staff_exp_stmt = select(StaffTransaction).where(StaffTransaction.transaction_type == StaffTransactionType.EXPENSE, visible_link_clause(StaffTransaction.project_id, ctx))
        
        if year:
            cust_stmt = cust_stmt.where(extract('year', CustomerPayment.payment_date) == year)
            vend_stmt = vend_stmt.where(extract('year', VendorPayment.payment_date) == year)
            exp_stmt = exp_stmt.where(extract('year', GeneralExpense.date) == year)
            staff_exp_stmt = staff_exp_stmt.where(extract('year', StaffTransaction.transaction_date) == year)
        
        month_list = None
        if months:
            month_list = [int(m) for m in months.split(',')]
            cust_stmt = cust_stmt.where(extract('month', CustomerPayment.payment_date).in_(month_list))
            vend_stmt = vend_stmt.where(extract('month', VendorPayment.payment_date).in_(month_list))
            exp_stmt = exp_stmt.where(extract('month', GeneralExpense.date).in_(month_list))
            staff_exp_stmt = staff_exp_stmt.where(extract('month', StaffTransaction.transaction_date).in_(month_list))

        cust_payments_res = await session.execute(cust_stmt)
        total_revenue = sum(p.amount for p in cust_payments_res.scalars().all())
        
        vend_payments_res = await session.execute(vend_stmt)
        total_vendor_payments = sum(p.amount for p in vend_payments_res.scalars().all())
        
        gen_expenses_res = await session.execute(exp_stmt)
        total_general_expenses = sum(p.amount for p in gen_expenses_res.scalars().all())

        staff_expenses_res = await session.execute(staff_exp_stmt)
        total_staff_expenses = sum(p.amount for p in staff_expenses_res.scalars().all())
        
        total_project_expenses = total_vendor_payments + total_staff_expenses
        total_profit = total_revenue - total_project_expenses - total_general_expenses
    
    active_projects = len([p for p in projects if p.status == ProjectStatus.ACTIVE])
    
    # Inquiries Analytics
    inc_stmt = select(Inquiry).where(visible_inquiry_clause(ctx))
    if year:
        inc_stmt = inc_stmt.where(extract('year', Inquiry.inquiry_date) == year)
    if months:
        month_list = [int(m) for m in months.split(',')]
        inc_stmt = inc_stmt.where(extract('month', Inquiry.inquiry_date).in_(month_list))
    
    inquiries_list = (await session.execute(inc_stmt)).scalars().all()
    total_inquiries = len(inquiries_list)
    converted_inquiries = len([i for i in inquiries_list if i.status == InquiryStatus.CONVERTED or i.status == "CONVERTED"])
    conversion_rate = round((converted_inquiries / total_inquiries * 100), 1) if total_inquiries > 0 else 0

    return {
        "total_revenue": total_revenue,
        "total_vendor_payments": total_project_expenses,
        "total_general_expenses": total_general_expenses,
        "total_profit": total_profit,
        "total_projects": len(projects),
        "active_projects": active_projects,
        "total_inquiries": total_inquiries,
        "conversion_rate": conversion_rate,
        "converted_leads": converted_inquiries
    }

# Auth Routes
@api_router.post("/auth/login")
async def login(input: LoginInput, request: Request, session: AsyncSession = Depends(get_session)):
    from core.sessions import (
        LOCKED_DETAIL,
        create_session,
        record_failed_login,
        username_is_locked,
        username_key,
        write_login_log,
    )

    logger.info("Login attempt")
    key = username_key(input.username)
    statement = select(User).where(func.lower(User.username) == key)
    result = await session.execute(statement)
    user = result.scalars().first()

    if await username_is_locked(session, input.username, user):
        await write_login_log(
            session, request, input.username,
            success=False, reason="LOCKED", user_id=user.id if user else None,
        )
        await session.commit()
        raise HTTPException(status_code=429, detail=LOCKED_DETAIL)

    if not user:
        await write_login_log(
            session, request, input.username,
            success=False, reason="UNKNOWN_USER", user_id=None,
        )
        await session.commit()
        raise HTTPException(status_code=401, detail="Invalid username or password")

    if not verify_password(input.password, user.hashed_password):
        await write_login_log(
            session, request, input.username,
            success=False, reason="BAD_PASSWORD", user_id=user.id,
        )
        await session.flush()
        await record_failed_login(session, user)
        await session.commit()
        raise HTTPException(status_code=401, detail="Invalid username or password")

    jti, expires_at = await create_session(session, request, user)
    await write_login_log(
        session, request, input.username,
        success=True, reason="OK", user_id=user.id,
    )
    await session.commit()
    logger.info(f"Login successful for user: {user.username}, role: {user.role}")
    access_token = create_access_token(
        data={"sub": user.username, "role": user.role, "jti": jti},
        expires_at=expires_at,
    )
    has_reports = False
    if user.linked_staff_id:
        has_reports = (
            await session.execute(
                select(Staff.id)
                .where(Staff.reports_to_staff_id == user.linked_staff_id)
                .limit(1)
            )
        ).scalar_one_or_none() is not None
    return {
        "access_token": access_token, 
        "token_type": "bearer", 
        "user": {
            "id": user.id,
            "username": user.username, 
            "full_name": user.full_name, 
            "role": user.role,
            "profile_image": user.profile_image,
            "linked_staff_id": user.linked_staff_id,
            "has_direct_reports": has_reports,
            "can_manage_hidden": can_manage_hidden(user),
        }
    }

@api_router.post("/auth/logout")
async def logout(
    request: Request,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    from core.sessions import current_jti, revoke_session

    jti = current_jti(request)
    if jti:
        await revoke_session(session, jti, "LOGOUT")
        await session.commit()
    return {"message": "Logged out"}


@api_router.get("/auth/me")
async def get_me(
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    has_reports = False
    if current_user.linked_staff_id:
        has_reports = (
            await session.execute(
                select(Staff.id)
                .where(Staff.reports_to_staff_id == current_user.linked_staff_id)
                .limit(1)
            )
        ).scalar_one_or_none() is not None
    return {
        "id": current_user.id,
        "username": current_user.username,
        "full_name": current_user.full_name,
        "role": current_user.role,
        "profile_image": current_user.profile_image,
        "linked_staff_id": current_user.linked_staff_id,
        "has_direct_reports": has_reports,
        "can_manage_hidden": can_manage_hidden(current_user),
    }


@api_router.post("/auth/setup-admin")
async def setup_admin(input: UserCreate, session: AsyncSession = Depends(get_session)):
    # Check if any users exist
    result = await session.execute(select(User))
    if result.scalars().first():
        raise HTTPException(status_code=400, detail="Admin setup already completed")
    
    user_obj = User(
        username=input.username,
        full_name=input.full_name,
        hashed_password=get_password_hash(input.password),
        role=Role.ADMIN
    )
    session.add(user_obj)
    await session.commit()
    await session.refresh(user_obj)
    return {"message": "Admin user created successfully", "username": user_obj.username}

@api_router.get("/users")
async def get_users(session: AsyncSession = Depends(get_session), admin_user: User = Depends(get_admin_user)):
    result = await session.execute(select(User))
    users = result.scalars().all()
    # Return everything except hashed_password
    return [u.model_dump(exclude={"hashed_password"}) for u in users]

async def _username_taken(session: AsyncSession, username: str, exclude_id: Optional[str] = None) -> bool:
    """True if the name matches a HIDE_MANAGERS name or an existing user, ignoring case."""
    key = (username or "").strip().casefold()
    if not key or username_is_hide_manager(key):
        return True
    result = await session.execute(select(User.id, User.username))
    for uid, existing in result.all():
        if exclude_id and uid == exclude_id:
            continue
        if (existing or "").strip().casefold() == key:
            return True
    return False


def _refuse_protected_account(target: User, actor: User) -> None:
    if username_is_hide_manager(target.username) and actor.id != target.id:
        raise HTTPException(status_code=403, detail="This account is protected")


@api_router.post("/users")
async def create_user(input: UserCreate, session: AsyncSession = Depends(get_session), admin_user: User = Depends(get_admin_user)):
    if await _username_taken(session, input.username):
        raise HTTPException(status_code=400, detail="Username already exists")

    if not input.password or not input.password.strip():
        raise HTTPException(status_code=400, detail="Password is required")

    user_obj = User(
        username=input.username.strip(),
        full_name=input.full_name,
        hashed_password=get_password_hash(input.password),
        role=input.role,
        linked_staff_id=input.linked_staff_id or None,
        profile_image=input.profile_image or None,
    )
    session.add(user_obj)
    await session.commit()
    await session.refresh(user_obj)
    return user_obj.model_dump(exclude={"hashed_password"})

@api_router.put("/users/{user_id}")
async def update_user(user_id: str, input: UserCreate, session: AsyncSession = Depends(get_session), admin_user: User = Depends(get_admin_user)):
    stmt = select(User).where(User.id == user_id)
    result = await session.execute(stmt)
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    new_password = (input.password or "").strip()
    password_change = bool(new_password) and new_password != "********"
    username_change = (input.username or "") != user.username
    role_change = input.role != user.role
    if username_change or role_change or password_change:
        _refuse_protected_account(user, admin_user)
    if username_change and await _username_taken(session, input.username, exclude_id=user.id):
        raise HTTPException(status_code=400, detail="Username already exists")

    user.username = input.username
    user.full_name = input.full_name
    user.role = input.role
    user.linked_staff_id = input.linked_staff_id or None
    if input.profile_image is not None:
        user.profile_image = input.profile_image or None

    # Only change password when a non-empty new value is explicitly sent.
    # Ignore browser autofill placeholders like "********".
    if password_change:
        user.hashed_password = get_password_hash(new_password)

    if password_change or role_change:
        from core.sessions import revoke_user_sessions

        await revoke_user_sessions(
            session,
            user.id,
            "PASSWORD_CHANGED" if password_change else "ROLE_CHANGED",
        )

    await session.commit()
    await session.refresh(user)
    return user.model_dump(exclude={"hashed_password"})

@api_router.delete("/users/{user_id}")
async def delete_user(user_id: str, session: AsyncSession = Depends(get_session), admin_user: User = Depends(get_admin_user)):
    stmt = select(User).where(User.id == user_id)
    result = await session.execute(stmt)
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    _refuse_protected_account(user, admin_user)

    from core.sessions import revoke_user_sessions

    await revoke_user_sessions(session, user.id, "DELETED")
    await session.delete(user)
    await session.commit()
    return {"message": "User deleted successfully"}

# Master Management Routes
@api_router.get("/masters/vendor-types", dependencies=[Depends(require_any_module("vendors", "vendor-payments", "master-settings"))])
async def get_vendor_types(session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    result = await session.execute(select(VendorTypeMaster).order_by(VendorTypeMaster.name))
    return result.scalars().all()

@api_router.post("/masters/vendor-types")
async def create_vendor_type(input: VendorTypeMaster, session: AsyncSession = Depends(get_session), admin_user: User = Depends(get_admin_user)):
    session.add(input)
    await session.commit()
    await session.refresh(input)
    return input

@api_router.delete("/masters/vendor-types/{vt_id}")
async def delete_vendor_type(vt_id: str, session: AsyncSession = Depends(get_session), admin_user: User = Depends(get_admin_user)):
    vt = await session.get(VendorTypeMaster, vt_id)
    if not vt: raise HTTPException(status_code=404, detail="Vendor type not found")
    await session.delete(vt)
    await session.commit()
    return {"message": "Vendor type deleted"}

@api_router.get("/masters/designations", dependencies=[Depends(require_any_module("staff-menu", "partner-menu", "master-settings"))])
async def get_designations(session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    result = await session.execute(select(DesignationMaster).order_by(DesignationMaster.name))
    return result.scalars().all()

@api_router.post("/masters/designations")
async def create_designation(input: DesignationMaster, session: AsyncSession = Depends(get_session), admin_user: User = Depends(get_admin_user)):
    session.add(input)
    await session.commit()
    await session.refresh(input)
    return input

@api_router.delete("/masters/designations/{d_id}")
async def delete_designation(d_id: str, session: AsyncSession = Depends(get_session), admin_user: User = Depends(get_admin_user)):
    await session.commit()
    return {"message": "Designation deleted"}

# Permission Management Routes
@api_router.get("/permissions")
async def get_permissions(session: AsyncSession = Depends(get_session), current_user: User = Depends(get_current_user)):
    result = await session.execute(select(PermissionMapping))
    return result.scalars().all()

@api_router.post("/permissions/sync")
async def sync_permissions(permissions: List[dict], session: AsyncSession = Depends(get_session), admin_user: User = Depends(get_admin_user)):
    # Upsert on (role, module_id) — unique constraint uq_permissionmapping_role_module.
    # Never wipe-and-reinsert (duplicates / constraint violations).
    from sqlalchemy.dialects.postgresql import insert as pg_insert

    if not permissions:
        raise HTTPException(status_code=400, detail="Permission payload is empty")

    # Reject wiping every module for every non-admin role in the payload.
    non_admin_any_enabled: dict[str, bool] = {}
    for p in permissions:
        role = p.get("role")
        if not role or role == "ADMIN":
            continue
        non_admin_any_enabled.setdefault(role, False)
        if p.get("is_enabled"):
            non_admin_any_enabled[role] = True
    if non_admin_any_enabled and not any(non_admin_any_enabled.values()):
        raise HTTPException(
            status_code=400,
            detail="Refusing to disable every module for every non-admin role",
        )

    now = datetime.now(timezone.utc).replace(tzinfo=None)
    for p in permissions:
        stmt = (
            pg_insert(PermissionMapping)
            .values(
                id=str(uuid.uuid4()),
                role=p["role"],
                module_id=p["module_id"],
                is_enabled=bool(p["is_enabled"]),
                created_at=now,
            )
            .on_conflict_do_update(
                constraint="uq_permissionmapping_role_module",
                set_={"is_enabled": bool(p["is_enabled"])},
            )
        )
        await session.execute(stmt)
    await session.commit()
    return {"message": "Permissions synced successfully"}


@api_router.get("/ping")
async def ping():
    return {"status": "ok"}

@app.get("/")
async def root():
    return {"message": "Project Management API (SQL Version)"}

# --- Global Search ---
def _search_pattern(q: str) -> str:
    return f"%{q.strip()}%"

def _ilike_cols(pattern: str, *cols):
    clauses = [cast(col, String).ilike(pattern) for col in cols if col is not None]
    return or_(*clauses) if clauses else text("false")

def _fmt_amount(amount) -> str:
    try:
        return f"₹{float(amount or 0):,.0f}"
    except Exception:
        return str(amount or "")

def _fmt_date(value) -> str:
    if not value:
        return ""
    if isinstance(value, datetime):
        return value.strftime("%d %b %Y")
    return str(value)[:10]

def _enum_val(value):
    return value.value if hasattr(value, "value") else (str(value) if value is not None else "")

# Global search result type -> module(s). ADMIN sees all types.
# type              | modules (any)
# project           | projects
# customer          | customer-payments, inquiries
# inquiry           | inquiries
# vendor            | vendors, vendor-payments
# customer_payment  | customer-payments, projects
# vendor_payment    | vendor-payments
# staff_transaction | staff-menu, partner-menu
# loan_repayment    | personal-loans
# general_expense   | general-expenses
# loose_expense     | vendors-menu
# service_expense   | service-expenses
# staff             | staff-menu, partner-menu
# personal_loan     | personal-loans
SEARCH_TYPE_MODULES = {
    "project": ("projects",),
    "customer": ("customer-payments", "inquiries"),
    "inquiry": ("inquiries",),
    "vendor": ("vendors", "vendor-payments"),
    "customer_payment": ("customer-payments", "projects"),
    "vendor_payment": ("vendor-payments",),
    "staff_transaction": ("staff-menu", "partner-menu"),
    "loan_repayment": ("personal-loans",),
    "general_expense": ("general-expenses",),
    "loose_expense": ("vendors-menu",),
    "service_expense": ("service-expenses",),
    "staff": ("staff-menu", "partner-menu"),
    "personal_loan": ("personal-loans",),
}


async def _allowed_modules(session: AsyncSession, user: User):
    if user.role == Role.ADMIN:
        return None
    role_value = user.role.value if isinstance(user.role, Role) else str(user.role)
    result = await session.execute(
        select(PermissionMapping).where(
            PermissionMapping.role == role_value,
            PermissionMapping.is_enabled == True,
        )
    )
    return {p.module_id for p in result.scalars().all()}

def _can_access(allowed, *module_ids: str) -> bool:
    if allowed is None:
        return True
    return any(m in allowed for m in module_ids)

def _can_search_type(allowed, result_type: str) -> bool:
    modules = SEARCH_TYPE_MODULES.get(result_type, ())
    return _can_access(allowed, *modules) if modules else False

@api_router.get("/search")
async def global_search(
    q: str = Query(..., min_length=1),
    limit: int = Query(20, ge=1, le=50),
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    query = (q or "").strip()
    if len(query) < 2:
        raise HTTPException(status_code=400, detail="Query must be at least 2 characters")

    pattern = _search_pattern(query)
    allowed = await _allowed_modules(session, current_user)
    groups = []

    # Projects
    if _can_search_type(allowed, "project"):
        result = await session.execute(
            select(Project)
            .where(visible_project_clause(ctx))
            .where(_ilike_cols(
                pattern,
                Project.name,
                Project.client_name,
                Project.project_type,
                Project.status,
                Project.description,
                Project.contract_amount,
            ))
            .order_by(Project.created_at.desc())
            .limit(limit)
        )
        rows = result.scalars().all()
        if rows:
            groups.append({
                "key": "projects",
                "label": "Projects",
                "results": [{
                    "id": p.id,
                    "type": "project",
                    "title": p.name,
                    "subtitle": f"{p.client_name} · {_enum_val(p.project_type)}",
                    "meta": f"{_enum_val(p.status)} · {_fmt_amount(p.contract_amount)}",
                    "page": "projects",
                    "open": {"modal": "project-details", "id": p.id},
                } for p in rows],
            })

    # Clients
    if _can_search_type(allowed, "customer"):
        result = await session.execute(
            select(Customer)
            .where(visible_customer_clause(ctx))
            .where(_ilike_cols(
                pattern,
                Customer.name,
                Customer.contact_number,
                Customer.email,
                Customer.address,
            ))
            .order_by(Customer.created_at.desc())
            .limit(limit)
        )
        rows = result.scalars().all()
        if rows:
            groups.append({
                "key": "clients",
                "label": "Clients",
                "results": [{
                    "id": c.id,
                    "type": "customer",
                    "title": c.name,
                    "subtitle": c.contact_number or c.email or "",
                    "meta": (c.address or "")[:80],
                    "page": "inquiries",
                    "open": {"modal": "customer", "id": c.id},
                } for c in rows],
            })

    # Inquiries
    if _can_search_type(allowed, "inquiry"):
        result = await session.execute(
            select(Inquiry, Customer)
            .join(Customer, Customer.id == Inquiry.customer_id)
            .where(visible_inquiry_clause(ctx))
            .where(or_(
                _ilike_cols(
                    pattern,
                    Inquiry.service_requested,
                    Inquiry.source,
                    Inquiry.reference_by,
                    Inquiry.description,
                    Inquiry.status,
                    Inquiry.project_type,
                    Inquiry.approx_budget,
                ),
                Customer.name.ilike(pattern),
                cast(Customer.contact_number, String).ilike(pattern),
            ))
            .order_by(Inquiry.created_at.desc())
            .limit(limit)
        )
        rows = result.all()
        if rows:
            groups.append({
                "key": "inquiries",
                "label": "Inquiries",
                "results": [{
                    "id": inc.id,
                    "type": "inquiry",
                    "title": cust.name if cust else "Inquiry",
                    "subtitle": f"{inc.service_requested or _enum_val(inc.project_type)} · {_enum_val(inc.source)}",
                    "meta": f"{_enum_val(inc.status)} · {_fmt_date(inc.inquiry_date)}",
                    "page": "inquiries",
                    "open": {"modal": "inquiry", "id": inc.id},
                } for inc, cust in rows],
            })

    # Agencies / Vendors
    if _can_search_type(allowed, "vendor"):
        result = await session.execute(
            select(Vendor)
            .where(visible_vendor_clause(ctx))
            .where(_ilike_cols(
                pattern,
                Vendor.name,
                Vendor.contact_number,
                Vendor.email,
                Vendor.address,
            ))
            .order_by(Vendor.created_at.desc())
            .limit(limit)
        )
        rows = result.scalars().all()
        if rows:
            groups.append({
                "key": "agencies",
                "label": "Agencies",
                "results": [{
                    "id": v.id,
                    "type": "vendor",
                    "title": v.name,
                    "subtitle": v.contact_number or v.email or "",
                    "meta": (v.address or "")[:80],
                    "page": "vendors",
                    "open": {"modal": "vendor", "id": v.id},
                } for v in rows],
            })

    # Transactions (payments + staff tx + loan repayments)
    tx_results = []
    if _can_search_type(allowed, "customer_payment"):
        result = await session.execute(
            select(CustomerPayment, Project)
            .join(Project, Project.id == CustomerPayment.project_id)
            .where(visible_link_clause(CustomerPayment.project_id, ctx))
            .where(_ilike_cols(
                pattern,
                CustomerPayment.amount,
                CustomerPayment.payment_mode,
                CustomerPayment.description,
                CustomerPayment.receipt_number,
                Project.name,
                Project.client_name,
            ))
            .order_by(CustomerPayment.payment_date.desc())
            .limit(limit)
        )
        for pay, proj in result.all():
            tx_results.append({
                "id": pay.id,
                "type": "customer_payment",
                "title": f"Client payment · {_fmt_amount(pay.amount)}",
                "subtitle": f"{proj.name} · {proj.client_name}",
                "meta": f"{_fmt_date(pay.payment_date)} · {_enum_val(pay.payment_mode)}"
                        + (f" · {pay.receipt_number}" if pay.receipt_number else ""),
                "page": "customer-payments",
                "open": {"modal": "customer-payment", "id": pay.id},
            })

    if _can_search_type(allowed, "vendor_payment"):
        result = await session.execute(
            select(VendorPayment, Vendor, Project)
            .join(Vendor, Vendor.id == VendorPayment.vendor_id)
            .join(Project, Project.id == VendorPayment.project_id)
            .where(visible_link_clause(VendorPayment.project_id, ctx))
            .where(_ilike_cols(
                pattern,
                VendorPayment.amount,
                VendorPayment.payment_mode,
                VendorPayment.description,
                VendorPayment.invoice_number,
                Vendor.name,
                Project.name,
            ))
            .order_by(VendorPayment.payment_date.desc())
            .limit(limit)
        )
        for pay, vend, proj in result.all():
            tx_results.append({
                "id": pay.id,
                "type": "vendor_payment",
                "title": f"Agency payment · {_fmt_amount(pay.amount)}",
                "subtitle": f"{vend.name} · {proj.name}",
                "meta": f"{_fmt_date(pay.payment_date)} · {_enum_val(pay.payment_mode)}"
                        + (f" · {pay.invoice_number}" if pay.invoice_number else ""),
                "page": "vendor-payments",
                "open": {"modal": "vendor-payment", "id": pay.id},
            })

    if _can_search_type(allowed, "staff_transaction"):
        result = await session.execute(
            select(StaffTransaction)
            .where(visible_link_clause(StaffTransaction.project_id, ctx))
            .where(_ilike_cols(
                pattern,
                StaffTransaction.person_name,
                StaffTransaction.transaction_type,
                StaffTransaction.amount,
                StaffTransaction.description,
                StaffTransaction.reference_number,
                StaffTransaction.paid_by,
                StaffTransaction.ledger_type,
            ))
            .order_by(StaffTransaction.transaction_date.desc())
            .limit(limit)
        )
        for tx in result.scalars().all():
            page = "staff-cash" if (tx.ledger_type or "").upper() == "CASH" else "staff-advances"
            tx_results.append({
                "id": tx.id,
                "type": "staff_transaction",
                "title": f"{_enum_val(tx.transaction_type)} · {_fmt_amount(tx.amount)}",
                "subtitle": tx.person_name or tx.paid_by or "Staff transaction",
                "meta": f"{_fmt_date(tx.transaction_date)}"
                        + (f" · {tx.reference_number}" if tx.reference_number else ""),
                "page": page,
                "open": {"modal": "staff-transaction", "id": tx.id},
            })

    if _can_search_type(allowed, "loan_repayment"):
        result = await session.execute(
            select(LoanRepayment, PersonalLoan)
            .join(PersonalLoan, PersonalLoan.id == LoanRepayment.loan_id)
            .where(_ilike_cols(
                pattern,
                LoanRepayment.amount,
                LoanRepayment.payment_mode,
                LoanRepayment.type,
                LoanRepayment.person_name,
                LoanRepayment.notes,
                PersonalLoan.person_name,
            ))
            .order_by(LoanRepayment.repayment_date.desc())
            .limit(limit)
        )
        for rep, loan in result.all():
            tx_results.append({
                "id": rep.id,
                "type": "loan_repayment",
                "title": f"Loan repayment · {_fmt_amount(rep.amount)}",
                "subtitle": rep.person_name or loan.person_name,
                "meta": f"{_fmt_date(rep.repayment_date)} · {_enum_val(rep.payment_mode)}",
                "page": "personal-loans",
                "open": {"modal": "loan-details", "id": loan.id},
            })

    if tx_results:
        groups.append({
            "key": "transactions",
            "label": "Transactions",
            "results": tx_results[:limit],
        })

    # Expenses
    exp_results = []
    if _can_search_type(allowed, "general_expense"):
        result = await session.execute(
            select(GeneralExpense)
            .where(_ilike_cols(
                pattern,
                GeneralExpense.title,
                GeneralExpense.amount,
                GeneralExpense.category,
                GeneralExpense.description,
                GeneralExpense.payment_mode,
                GeneralExpense.paid_by,
            ))
            .order_by(GeneralExpense.date.desc())
            .limit(limit)
        )
        for e in result.scalars().all():
            exp_results.append({
                "id": e.id,
                "type": "general_expense",
                "title": e.title,
                "subtitle": f"{_enum_val(e.category)} · {_fmt_amount(e.amount)}",
                "meta": _fmt_date(e.date),
                "page": "general-expenses",
                "open": {"modal": "general-expense", "id": e.id},
            })

    if _can_search_type(allowed, "loose_expense"):
        result = await session.execute(
            select(LooseExpense, Project)
            .join(Project, Project.id == LooseExpense.project_id)
            .where(visible_link_clause(LooseExpense.project_id, ctx))
            .where(_ilike_cols(
                pattern,
                LooseExpense.vendor_name,
                LooseExpense.amount,
                LooseExpense.category,
                LooseExpense.description,
                Project.name,
            ))
            .order_by(LooseExpense.date.desc())
            .limit(limit)
        )
        for e, proj in result.all():
            exp_results.append({
                "id": e.id,
                "type": "loose_expense",
                "title": f"{e.vendor_name} · {_fmt_amount(e.amount)}",
                "subtitle": f"{proj.name} · {e.category}",
                "meta": _fmt_date(e.date),
                "page": "loose-expenses",
                "open": {"modal": "loose-expense", "id": e.id},
            })

    if _can_search_type(allowed, "service_expense"):
        result = await session.execute(
            select(ServiceExpense)
            .where(_ilike_cols(
                pattern,
                ServiceExpense.service_name,
                ServiceExpense.vendor_name,
                ServiceExpense.amount,
                ServiceExpense.category,
                ServiceExpense.description,
                ServiceExpense.paid_by,
            ))
            .order_by(ServiceExpense.date.desc())
            .limit(limit)
        )
        for e in result.scalars().all():
            exp_results.append({
                "id": e.id,
                "type": "service_expense",
                "title": e.service_name,
                "subtitle": f"{e.vendor_name or e.category} · {_fmt_amount(e.amount)}",
                "meta": _fmt_date(e.date),
                "page": "service-expenses",
                "open": {"modal": "service-expense", "id": e.id},
            })

    if exp_results:
        groups.append({
            "key": "expenses",
            "label": "Expenses",
            "results": exp_results[:limit],
        })

    # Staff
    if _can_search_type(allowed, "staff"):
        result = await session.execute(
            select(Staff)
            .where(_ilike_cols(
                pattern,
                Staff.name,
                Staff.contact_number,
                Staff.email,
                Staff.designation,
                Staff.staff_type,
                Staff.address,
            ))
            .order_by(Staff.name.asc())
            .limit(limit)
        )
        rows = result.scalars().all()
        if rows:
            groups.append({
                "key": "staff",
                "label": "Staff & Partners",
                "results": [{
                    "id": s.id,
                    "type": "staff",
                    "title": s.name,
                    "subtitle": f"{_enum_val(s.staff_type)} · {s.designation or s.contact_number or ''}",
                    "meta": s.email or s.contact_number or "",
                    "page": "partner-master" if _enum_val(s.staff_type) == "PARTNER" else "employees",
                    "open": {"modal": "staff", "id": s.id},
                } for s in rows],
            })

    # Loans
    if _can_search_type(allowed, "personal_loan"):
        result = await session.execute(
            select(PersonalLoan)
            .where(_ilike_cols(
                pattern,
                PersonalLoan.person_name,
                PersonalLoan.loan_type,
                PersonalLoan.amount,
                PersonalLoan.purpose,
                PersonalLoan.contact_number,
                PersonalLoan.address,
                PersonalLoan.status,
                PersonalLoan.notes,
            ))
            .order_by(PersonalLoan.given_date.desc())
            .limit(limit)
        )
        rows = result.scalars().all()
        if rows:
            groups.append({
                "key": "loans",
                "label": "Loans & Help",
                "results": [{
                    "id": loan.id,
                    "type": "personal_loan",
                    "title": loan.person_name,
                    "subtitle": f"{_enum_val(loan.loan_type)} · {_fmt_amount(loan.amount)}",
                    "meta": f"{_enum_val(loan.status)} · {_fmt_date(loan.given_date)}",
                    "page": "personal-loans",
                    "open": {"modal": "loan-details", "id": loan.id},
                } for loan in rows],
            })

    return {"query": query, "groups": groups}

# --- Database Backup helpers & admin APIs ---
PROJECT_ROOT = ROOT_DIR.parent
BACKUP_DIR = PROJECT_ROOT / "backup"
BACKUP_FILENAME_RE = re.compile(r"^aemje_architect_db_\d{8}_\d{6}\.backup$")

def get_backup_dir() -> Path:
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    return BACKUP_DIR

def resolve_pg_dump() -> Path:
    candidates = [
        Path(r"C:\Program Files\PostgreSQL\18\bin\pg_dump.exe"),
        Path(r"C:\Program Files\PostgreSQL\17\bin\pg_dump.exe"),
        Path(r"C:\Program Files\PostgreSQL\16\bin\pg_dump.exe"),
    ]
    for path in candidates:
        if path.exists():
            return path
    which = shutil.which("pg_dump")
    if which:
        return Path(which)
    raise HTTPException(
        status_code=500,
        detail="pg_dump not found. Install PostgreSQL client tools or set PATH.",
    )

def parse_database_url():
    raw = os.environ.get("DATABASE_URL") or DATABASE_URL
    # postgresql+asyncpg://user:pass@host:port/dbname
    m = re.match(
        r"postgresql(?:\+asyncpg)?://([^:]+):([^@]+)@([^:/]+)(?::(\d+))?/([^?\s]+)",
        raw.strip().strip('"'),
    )
    if not m:
        raise HTTPException(status_code=500, detail="Invalid DATABASE_URL for backup")
    user, password, host, port, dbname = m.groups()
    return {
        "user": urllib.parse.unquote(user),
        "password": urllib.parse.unquote(password),
        "host": host,
        "port": port or "5432",
        "dbname": dbname,
    }

def safe_backup_path(filename: str) -> Path:
    name = Path(filename).name
    if not BACKUP_FILENAME_RE.match(name):
        raise HTTPException(status_code=400, detail="Invalid backup filename")
    path = (get_backup_dir() / name).resolve()
    if path.parent != get_backup_dir().resolve():
        raise HTTPException(status_code=400, detail="Invalid backup path")
    return path

@api_router.get("/admin/backups")
async def list_backups(admin_user: User = Depends(get_admin_user), owner: User = Depends(require_hide_manager)):
    backup_dir = get_backup_dir()
    files = []
    for path in backup_dir.glob("*.backup"):
        if not BACKUP_FILENAME_RE.match(path.name):
            continue
        stat = path.stat()
        files.append({
            "filename": path.name,
            "size": stat.st_size,
            "modified_at": datetime.fromtimestamp(stat.st_mtime).isoformat(timespec="seconds"),
        })
    files.sort(key=lambda f: f["modified_at"], reverse=True)
    return files

@api_router.post("/admin/backups")
async def create_backup(admin_user: User = Depends(get_admin_user), owner: User = Depends(require_hide_manager)):
    pg_dump = resolve_pg_dump()
    db = parse_database_url()
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    filename = f"aemje_architect_db_{stamp}.backup"
    out_path = get_backup_dir() / filename

    env = os.environ.copy()
    env["PGPASSWORD"] = db["password"]
    try:
        result = subprocess.run(
            [
                str(pg_dump),
                "-U", db["user"],
                "-h", db["host"],
                "-p", db["port"],
                "-d", db["dbname"],
                "-F", "c",
                "-f", str(out_path),
            ],
            env=env,
            capture_output=True,
            text=True,
            timeout=600,
        )
    except subprocess.TimeoutExpired:
        if out_path.exists():
            out_path.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail="Backup timed out")
    except Exception as e:
        if out_path.exists():
            out_path.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail=f"Backup failed: {e}")

    if result.returncode != 0 or not out_path.exists():
        err = (result.stderr or result.stdout or "unknown error").strip()
        if out_path.exists():
            out_path.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail=f"pg_dump failed: {err}")

    stat = out_path.stat()
    return {
        "filename": filename,
        "size": stat.st_size,
        "created_at": datetime.fromtimestamp(stat.st_mtime).isoformat(timespec="seconds"),
    }

@api_router.get("/admin/backups/{filename}")
async def download_backup(filename: str, admin_user: User = Depends(get_admin_user), owner: User = Depends(require_hide_manager)):
    path = safe_backup_path(filename)
    if not path.exists():
        raise HTTPException(status_code=404, detail="Backup not found")
    return FileResponse(
        path=str(path),
        filename=path.name,
        media_type="application/octet-stream",
    )

@api_router.delete("/admin/backups/{filename}")
async def delete_backup(filename: str, admin_user: User = Depends(get_admin_user), owner: User = Depends(require_hide_manager)):
    path = safe_backup_path(filename)
    if not path.exists():
        raise HTTPException(status_code=404, detail="Backup not found")
    path.unlink()
    return {"message": "Backup deleted", "filename": filename}

def _refuse_other_owner(target: User, actor: User) -> None:
    if username_is_hide_manager(target.username) and actor.id != target.id:
        raise HTTPException(status_code=403, detail="This account is protected")


@api_router.get("/admin/sessions")
async def list_sessions(
    session: AsyncSession = Depends(get_session),
    admin_user: User = Depends(get_admin_user),
):
    from core.sessions import idle_minutes, utcnow

    now = utcnow()
    idle_cut = now - timedelta(minutes=idle_minutes())
    result = await session.execute(
        select(UserSession, User)
        .join(User, User.id == UserSession.user_id)
        .where(
            UserSession.revoked_at.is_(None),
            UserSession.expires_at > now,
            UserSession.last_seen_at >= idle_cut,
        )
        .order_by(UserSession.last_seen_at.desc())
    )
    rows = []
    for sess, user in result.all():
        if username_is_hide_manager(user.username) and user.id != admin_user.id:
            continue
        rows.append({
            "id": sess.id,
            "user_id": user.id,
            "username": user.username,
            "full_name": user.full_name,
            "created_at": sess.created_at.isoformat() if sess.created_at else None,
            "last_seen_at": sess.last_seen_at.isoformat() if sess.last_seen_at else None,
            "ip": sess.ip,
            "device": sess.user_agent,
        })
    return rows


@api_router.post("/admin/sessions/revoke-all")
async def revoke_all_sessions(
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin_user: User = Depends(get_admin_user),
):
    from core.sessions import current_jti, utcnow

    keep = current_jti(request)
    now = utcnow()
    result = await session.execute(
        select(UserSession, User).join(User, User.id == UserSession.user_id).where(
            UserSession.revoked_at.is_(None)
        )
    )
    count = 0
    for sess, user in result.all():
        if keep and sess.id == keep:
            continue
        if username_is_hide_manager(user.username) and user.id != admin_user.id:
            continue
        sess.revoked_at = now
        sess.revoked_reason = "ADMIN"
        session.add(sess)
        count += 1
    await session.commit()
    return {"revoked": count}


@api_router.post("/admin/sessions/{session_id}/revoke")
async def revoke_one_session(
    session_id: str,
    session: AsyncSession = Depends(get_session),
    admin_user: User = Depends(get_admin_user),
):
    row = await session.get(UserSession, session_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Session not found")
    target = await session.get(User, row.user_id)
    if target is not None:
        _refuse_other_owner(target, admin_user)
    from core.sessions import revoke_session

    await revoke_session(session, session_id, "ADMIN")
    await session.commit()
    return {"message": "Session revoked"}


@api_router.post("/admin/users/{user_id}/sessions/revoke-all")
async def revoke_user_all_sessions(
    user_id: str,
    session: AsyncSession = Depends(get_session),
    admin_user: User = Depends(get_admin_user),
):
    target = await session.get(User, user_id)
    if target is None:
        raise HTTPException(status_code=404, detail="User not found")
    _refuse_other_owner(target, admin_user)
    from core.sessions import revoke_user_sessions

    count = await revoke_user_sessions(session, user_id, "ADMIN")
    await session.commit()
    return {"revoked": count}


@api_router.get("/admin/login-log")
async def login_log(
    username: Optional[str] = None,
    success: Optional[bool] = None,
    session: AsyncSession = Depends(get_session),
    admin_user: User = Depends(get_admin_user),
):
    statement = select(LoginLog).order_by(LoginLog.created_at.desc()).limit(500)
    if username:
        statement = statement.where(LoginLog.username_tried == username.strip().casefold())
    if success is not None:
        statement = statement.where(LoginLog.success.is_(success))
    result = await session.execute(statement)
    return [
        {
            "id": row.id,
            "username_tried": row.username_tried,
            "user_id": row.user_id,
            "success": row.success,
            "reason": row.reason,
            "ip": row.ip,
            "user_agent": row.user_agent,
            "created_at": row.created_at.isoformat() if row.created_at else None,
        }
        for row in result.scalars().all()
    ]


@api_router.post("/admin/users/{user_id}/unlock")
async def unlock_user(
    user_id: str,
    session: AsyncSession = Depends(get_session),
    admin_user: User = Depends(get_admin_user),
):
    from core.sessions import utcnow

    target = await session.get(User, user_id)
    if target is None:
        raise HTTPException(status_code=404, detail="User not found")
    _refuse_other_owner(target, admin_user)
    # Mark the lock as ended now so earlier failures do not immediately re-lock.
    target.locked_until = utcnow()
    session.add(target)
    await session.commit()
    return {"message": "User unlocked"}


@api_router.post("/admin/restart")
async def restart_server(admin_user: User = Depends(get_admin_user)):
    # Force process exit. IIS will restart it automatically.
    import os
    os._exit(0)

api_router.include_router(attendance_router)
api_router.include_router(tasks_router)
api_router.include_router(notifications_router)

app.include_router(api_router, prefix="/api")
app.include_router(api_router, prefix="")

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(levelname)s - %(message)s')
logger = logging.getLogger(__name__)

