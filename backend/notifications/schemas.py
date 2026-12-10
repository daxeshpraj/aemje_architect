from __future__ import annotations

from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, Field


class NotificationOut(BaseModel):
    id: str
    title: str
    body: str
    link_type: str
    link_id: str
    created_at: datetime
    read_at: Optional[datetime] = None
    is_read: bool = False

    model_config = {"from_attributes": True}


class NotificationListOut(BaseModel):
    items: List[NotificationOut]
    unread_count: int = 0


class NotificationCountOut(BaseModel):
    unread: int = Field(default=0)
