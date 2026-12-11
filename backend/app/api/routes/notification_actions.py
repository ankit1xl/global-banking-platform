"""User-owned notification inbox operations. Audit history is never deleted."""
import uuid
from datetime import UTC, date, datetime, time, timedelta
from typing import Literal

from fastapi import APIRouter, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, func, select, update

from app.api.deps import DB, Principal, require
from app.api import serializers as S
from app.audit.service import record
from app.models import Notification

router = APIRouter(prefix="/notification-inbox", tags=["notifications"])


class Filters(BaseModel):
    model_config = ConfigDict(extra="forbid")
    search: str = Field("", max_length=200)
    type: str = Field("", max_length=60)
    read: Literal["", "read", "unread"] = ""
    date_from: date | None = None
    date_to: date | None = None


def scope(p, filters):
    terms = [Notification.tenant_id == p.tenant_id, Notification.user_id == p.user_id]
    if filters.search:
        terms.append(Notification.title.icontains(filters.search, autoescape=True) | Notification.body.icontains(filters.search, autoescape=True))
    if filters.type:
        terms.append(Notification.type == filters.type)
    if filters.read:
        terms.append(Notification.read_at.is_(None) if filters.read == "unread" else Notification.read_at.is_not(None))
    if filters.date_from:
        terms.append(Notification.created_at >= datetime.combine(filters.date_from, time.min, UTC))
    if filters.date_to:
        terms.append(Notification.created_at < datetime.combine(filters.date_to + timedelta(days=1), time.min, UTC))
    return terms


@router.get("")
def inbox(db: DB, p: Principal = require("notifications:read"), search: str = Query("", max_length=200), type: str = "",
          read: Literal["", "read", "unread"] = "", date_from: date | None = None, date_to: date | None = None,
          page: int = Query(1, ge=1), page_size: int = Query(30, ge=1, le=100)):
    terms = scope(p, Filters(search=search, type=type, read=read, date_from=date_from, date_to=date_to))
    total = db.scalar(select(func.count()).select_from(Notification).where(*terms)) or 0
    rows = db.scalars(select(Notification).where(*terms).order_by(Notification.created_at.desc(), Notification.id)
                      .offset((page-1)*page_size).limit(page_size))
    unread = db.scalar(select(func.count()).select_from(Notification).where(Notification.tenant_id == p.tenant_id,
        Notification.user_id == p.user_id, Notification.read_at.is_(None))) or 0
    return {**S.page([S.notification(n) for n in rows], total, page, page_size), "unread": unread}


class Bulk(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["read", "delete"]
    ids: list[uuid.UUID] = Field(default_factory=list, max_length=1000)
    all_matching: bool = False
    filters: Filters = Field(default_factory=Filters)


@router.post("/bulk")
def bulk(body: Bulk, db: DB, p: Principal = require("notifications:read")):
    terms = scope(p, body.filters)
    if not body.all_matching:
        terms.append(Notification.id.in_(body.ids))
    statement = delete(Notification) if body.action == "delete" else update(Notification).values(read_at=datetime.now(UTC))
    result = db.execute(statement.where(*terms))
    record(db, action=f"notification.bulk.{body.action}", tenant_id=p.tenant_id, actor_user_id=p.user_id,
           meta={"affected": result.rowcount, "all_matching": body.all_matching})
    return {"affected": result.rowcount}
