from fastapi import APIRouter, Depends

from core.deps import get_current_user, require_any_module

router = APIRouter(prefix="/attendance", tags=["attendance"])


@router.get(
    "/health",
    dependencies=[Depends(require_any_module("attendance", "attendance-admin"))],
)
async def attendance_health(current_user=Depends(get_current_user)):
    return {"module": "attendance", "ok": True}
