from fastapi import APIRouter, Depends

from core.deps import get_current_user, require_any_module

router = APIRouter(prefix="/tasks", tags=["tasks"])


@router.get(
    "/health",
    dependencies=[Depends(require_any_module("tasks", "tasks-admin"))],
)
async def tasks_health(current_user=Depends(get_current_user)):
    return {"module": "tasks", "ok": True}
