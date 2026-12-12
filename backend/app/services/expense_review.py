import re
import uuid
from decimal import Decimal
from typing import Literal
from pydantic import BaseModel,ConfigDict,Field,StrictBool
from sqlalchemy import select
from app.audit.service import record as audit
from app.core.errors import NotFound,ValidationFailed
from app.models import Transaction,TransactionCategory,ExpenseAssignment,Statement
from app.services.expenses import category_rows

class Review(BaseModel):
    model_config=ConfigDict(extra='forbid')
    category_id:uuid.UUID|None=None
    internal_transfer:bool|None=None
    refund_of_id:uuid.UUID|None=None
    duplicate_of_id:uuid.UUID|None=None
    recurring:bool=False
    subscription:bool=False
    note:str=Field(min_length=3,max_length=1000)


def transaction(db,tenant,tx_id,lock=False):
    q=select(Transaction).where(Transaction.tenant_id==tenant,Transaction.id==tx_id,Transaction.is_demo.is_(False))
    t=db.scalar(q.with_for_update(of=Transaction) if lock else q)
    if not t:raise NotFound('Transaction not found within your account access')
    return t


def overlay(db,t):
    row=db.scalar(select(ExpenseAssignment).where(ExpenseAssignment.tenant_id==t.tenant_id,ExpenseAssignment.transaction_id==t.id))
    if row is None:
        row=ExpenseAssignment(tenant_id=t.tenant_id,account_id=t.account_id,transaction_id=t.id,suggestion={})
        db.add(row);db.flush()
    return row


def review(db,p,tx_id,body):
    t=transaction(db,p.tenant_id,tx_id,True)
    if body.category_id and not db.scalar(select(TransactionCategory.id).where(TransactionCategory.id==body.category_id,TransactionCategory.tenant_id==p.tenant_id)):
        raise ValidationFailed('Choose a category from your organisation')
    if body.refund_of_id and body.duplicate_of_id:raise ValidationFailed('Review a refund and a duplicate as separate decisions')
    if body.refund_of_id:
        original=transaction(db,p.tenant_id,body.refund_of_id)
        if t.id==original.id or t.credit<=0 or t.debit or original.debit<=0 or original.currency!=t.currency:
            raise ValidationFailed('A refund must link a credit to a debit in the same currency')
        parent_statement=db.get(Statement,original.statement_id) if original.statement_id else None
        if original.source!='provider' and not (parent_statement and parent_statement.arithmetic_valid and parent_statement.processing_status in ('processed','processed_with_warnings')):raise ValidationFailed('Link a refund to a verified original debit')
        other=db.scalars(select(ExpenseAssignment).where(ExpenseAssignment.tenant_id==p.tenant_id,ExpenseAssignment.refund_of_id==original.id,ExpenseAssignment.transaction_id!=t.id)).all()
        prior=sum((transaction(db,p.tenant_id,o.transaction_id).credit for o in other),Decimal(0))
        if prior+t.credit>original.debit:raise ValidationFailed('Linked refunds exceed the original debit')
    if body.duplicate_of_id:
        original=transaction(db,p.tenant_id,body.duplicate_of_id)
        existing=db.scalar(select(ExpenseAssignment).where(ExpenseAssignment.tenant_id==p.tenant_id,ExpenseAssignment.transaction_id==original.id))
        children=db.scalar(select(ExpenseAssignment.id).where(ExpenseAssignment.tenant_id==p.tenant_id,ExpenseAssignment.duplicate_of_id==t.id).limit(1))
        if t.id==original.id or original.account_id!=t.account_id or original.booking_date!=t.booking_date or original.currency!=t.currency or original.debit!=t.debit or original.credit!=t.credit or (existing and existing.duplicate_of_id) or children:
            raise ValidationFailed('Choose a canonical matching transaction from the same account, date, currency and amount. Duplicate chains are not allowed')
    row=overlay(db,t)
    before={'category_id':str(row.category_id) if row.category_id else None,'internal_transfer':row.internal_transfer,'refund_of_id':str(row.refund_of_id) if row.refund_of_id else None,'duplicate_of_id':str(row.duplicate_of_id) if row.duplicate_of_id else None}
    row.category_id=body.category_id
    row.internal_transfer=body.internal_transfer;row.refund_of_id=body.refund_of_id;row.duplicate_of_id=body.duplicate_of_id
    row.recurring=body.recurring;row.subscription=body.subscription;row.reviewed_by=p.user_id;row.review_note=body.note
    if body.refund_of_id and not row.category_id:
        parent_overlay=db.scalar(select(ExpenseAssignment).where(ExpenseAssignment.transaction_id==body.refund_of_id,ExpenseAssignment.tenant_id==p.tenant_id))
        row.category_id=parent_overlay.category_id if parent_overlay and parent_overlay.category_id else original.category_id
    if row.suggestion:
        row.suggestion={**row.suggestion,'status':'approved' if row.suggestion.get('category_id')==str(row.category_id) else 'reviewed_not_applied'}
    audit(db,action='expense.review',tenant_id=p.tenant_id,actor_user_id=p.user_id,entity_type='transaction',entity_id=t.id,before=before,after=body.model_dump(mode='json'))
    return {'id':str(t.id),'reviewed':True}

class SuggestRequest(BaseModel):
    model_config=ConfigDict(extra='forbid')
    transaction_ids:list[uuid.UUID]=Field(min_length=1,max_length=100)
    method:Literal['local','ai']='local'
    consent:bool=False
    provider:str|None=None
    model:str|None=None

class AISuggestion(BaseModel):
    model_config=ConfigDict(extra='forbid')
    transaction_id:uuid.UUID
    category_id:uuid.UUID
    confidence:Decimal=Field(ge=0,le=1)
    evidence_quote:str=Field(min_length=1,max_length=500)
    recurring:StrictBool=False
    subscription:StrictBool=False
    unusual:StrictBool=False


def suggest(db,p,body):
    from app.services.intelligence import config,external_analysis
    from pydantic import ValidationError
    txs=[transaction(db,p.tenant_id,key,True) for key in sorted(set(body.transaction_ids),key=str)]
    cats=category_rows(db,p.tenant_id);lookup={str(t.id):t for t in txs};categories={str(c.id):c for c in cats}
    suggestions=[]
    if body.method=='ai':
        cfg=config(db,p.tenant_id)
        if not body.consent or not cfg.get('external_processing_enabled') or not cfg.get('api_key') or cfg.get('provider')!=body.provider or cfg.get('model')!=body.model:
            raise ValidationFailed('Choose an enabled AI provider and explicitly authorise sending these selected transaction descriptions to the displayed provider/model')
        result=external_analysis(cfg,[],expense_context={'transactions':[{'id':str(t.id),'description':t.description[:2000],'date':t.booking_date.isoformat(),'debit':str(t.debit),'currency':t.currency} for t in txs],
            'categories':[{'id':str(c.id),'name':c.name} for c in cats]})
        try:
            raw=result.get('suggestions',[])
            if not isinstance(raw,list) or len(raw)>len(txs):raise ValueError()
            suggestions=[AISuggestion.model_validate(s) for s in raw]
            if len({str(s.transaction_id) for s in suggestions})!=len(suggestions):raise ValueError()
            for s in suggestions:
                if str(s.transaction_id) not in lookup or str(s.category_id) not in categories or s.evidence_quote not in lookup[str(s.transaction_id)].description:raise ValueError()
        except (ValidationError,ValueError,TypeError,AttributeError):raise ValidationFailed('AI returned unsupported evidence or IDs; no suggestions were saved') from None
    else:
        for t in txs:
            matches=[(len(word),c,word) for c in cats for word in c.keywords if word and re.search(r'(?<!\w)'+re.escape(word)+r'(?!\w)',t.description,re.I)]
            if matches:
                _,c,word=max(matches,key=lambda item:item[0]);match=re.search(re.escape(word),t.description,re.I)
                suggestions.append(AISuggestion(transaction_id=t.id,category_id=c.id,confidence=Decimal('.65'),evidence_quote=match.group(),subscription=c.name=='Subscriptions'))
    for suggestion in suggestions:
        t=lookup[str(suggestion.transaction_id)];row=overlay(db,t)
        row.suggestion={**suggestion.model_dump(mode='json'),'category':categories[str(suggestion.category_id)].name,'method':body.method,'status':'pending_review'}
    audit(db,action='expense.suggest',tenant_id=p.tenant_id,actor_user_id=p.user_id,meta={'method':body.method,'provider':body.provider if body.method=='ai' else None,'model':body.model if body.method=='ai' else None,'transaction_ids':[str(t.id) for t in txs],'suggestions':len(suggestions),'consent':body.consent})
    return {'suggestions':len(suggestions),'method':body.method,'status':'pending_review','message':'Suggestions saved for review. Confirmed categories and bank records were not changed.'}
