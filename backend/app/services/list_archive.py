"""Reversible list visibility. Original financial and audit records stay intact."""
import uuid
from datetime import datetime, UTC
from sqlalchemy import String, cast, exists, select, literal
from sqlalchemy.dialects.postgresql import insert
from app.models.system import SystemSetting


def key(resource, record_id):
    return f'list_archive:{resource}:{record_id}'


def scope(query, model, resource, tenant_id, archived=False):
    marker=exists(select(SystemSetting.id).where(SystemSetting.tenant_id==tenant_id,
        SystemSetting.key==literal(f'list_archive:{resource}:')+cast(model.id,String)))
    return query.where(marker if archived else ~marker)


def mark_many(db, tenant_id, resource, record_ids, user_id):
    stamp=datetime.now(UTC)
    records=list(record_ids)
    for offset in range(0,len(records),1000):
        values=[{'id':uuid.uuid4(),'tenant_id':tenant_id,'key':key(resource,rid),
            'value':{'archived_at':stamp.isoformat()},'updated_by':user_id} for rid in records[offset:offset+1000]]
        db.execute(insert(SystemSetting).values(values).on_conflict_do_update(index_elements=['tenant_id','key'],
            set_={'value':{'archived_at':stamp.isoformat()},'updated_by':user_id,'updated_at':stamp}))
