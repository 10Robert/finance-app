import unicodedata
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.database import get_db
from app.dependencies import get_current_user
from app.models import Category, Transaction, User
from app.services import parser_service
from app.schemas import TransactionCreate, TransactionUpdate, TransactionOut, TransactionListOut

router = APIRouter()


@router.get("/", response_model=TransactionListOut)
async def list_transactions(
    start_date: date | None = None,
    end_date: date | None = None,
    category_id: int | None = None,
    type: str | None = None,
    page: int = Query(1, ge=1),
    per_page: int = Query(20, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    base_where = Transaction.user_id == current_user.id
    query = select(Transaction).options(selectinload(Transaction.category)).where(base_where)
    count_query = select(func.count(Transaction.id)).where(base_where)

    if start_date:
        query = query.where(Transaction.date >= start_date)
        count_query = count_query.where(Transaction.date >= start_date)
    if end_date:
        query = query.where(Transaction.date <= end_date)
        count_query = count_query.where(Transaction.date <= end_date)
    if category_id:
        query = query.where(Transaction.category_id == category_id)
        count_query = count_query.where(Transaction.category_id == category_id)
    if type:
        query = query.where(Transaction.type == type)
        count_query = count_query.where(Transaction.type == type)

    total = (await db.execute(count_query)).scalar_one()
    query = query.order_by(Transaction.date.desc(), Transaction.id.desc())
    query = query.offset((page - 1) * per_page).limit(per_page)
    result = await db.execute(query)

    return TransactionListOut(items=result.scalars().all(), total=total, page=page, per_page=per_page)


@router.post("/", response_model=TransactionOut, status_code=201)
async def create_transaction(
    data: TransactionCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    transaction = Transaction(user_id=current_user.id, **data.model_dump())
    db.add(transaction)
    await db.commit()
    await db.refresh(transaction, ["category"])
    return transaction


@router.get("/{transaction_id}", response_model=TransactionOut)
async def get_transaction(
    transaction_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    query = (
        select(Transaction)
        .options(selectinload(Transaction.category))
        .where(Transaction.id == transaction_id, Transaction.user_id == current_user.id)
    )
    result = await db.execute(query)
    transaction = result.scalar_one_or_none()
    if not transaction:
        raise HTTPException(404, "Transaction not found")
    return transaction


@router.put("/{transaction_id}", response_model=TransactionOut)
async def update_transaction(
    transaction_id: int,
    data: TransactionUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    transaction = await db.get(Transaction, transaction_id)
    if not transaction or transaction.user_id != current_user.id:
        raise HTTPException(404, "Transaction not found")
    for key, value in data.model_dump(exclude_unset=True).items():
        setattr(transaction, key, value)
    await db.commit()
    query = (
        select(Transaction)
        .options(selectinload(Transaction.category))
        .where(Transaction.id == transaction_id)
    )
    result = await db.execute(query)
    return result.scalar_one()


@router.delete("/{transaction_id}", status_code=204)
async def delete_transaction(
    transaction_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    transaction = await db.get(Transaction, transaction_id)
    if not transaction or transaction.user_id != current_user.id:
        raise HTTPException(404, "Transaction not found")
    await db.delete(transaction)
    await db.commit()


class JsonTransactionItem(BaseModel):
    date: str
    description: str
    amount: float | str
    type: Optional[str] = "expense"
    category_id: Optional[int] = None
    category: Optional[str] = None  # nome da categoria (ex.: "Alimentação")
    notes: Optional[str] = None


class JsonImportPayload(BaseModel):
    transactions: list[JsonTransactionItem]


def _normalize(text: str) -> str:
    """Minúsculas, sem acentos e espaços extras — para casar nomes de categoria."""
    decomposed = unicodedata.normalize("NFKD", text or "")
    no_accents = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return " ".join(no_accents.lower().split())


@router.post("/import-json", status_code=201)
async def import_json(
    payload: JsonImportPayload,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Importa transações de um JSON (ex.: gerado por um LLM externo), sem chamar a API do Claude.

    - Categoria pode vir por `category_id` ou pelo nome em `category` (sem diferenciar acentos/maiúsculas).
    - Datas em AAAA-MM-DD ou DD/MM/AAAA; valores como número ou texto ("1.234,56").
    - Transações já existentes (mesma data, valor e descrição) são puladas.
    """
    cat_result = await db.execute(select(Category).where(Category.user_id == current_user.id))
    categories = cat_result.scalars().all()
    owned_ids = {c.id for c in categories}
    by_name = {_normalize(c.name): c for c in categories}

    created = 0
    skipped = 0
    errors: list[str] = []
    warnings: list[str] = []

    parsed: list[tuple[int, JsonTransactionItem, date, Decimal]] = []
    for i, item in enumerate(payload.transactions):
        line = i + 1
        try:
            tx_date = parser_service.parse_date(str(item.date))
        except (ValueError, TypeError):
            errors.append(f"Linha {line}: data inválida '{item.date}'")
            continue
        if isinstance(item.amount, str):
            amount = abs(parser_service.parse_brazilian_number(item.amount))
        else:
            try:
                amount = abs(Decimal(str(item.amount)))
            except (InvalidOperation, ValueError):
                amount = Decimal("0")
        if amount == 0:
            errors.append(f"Linha {line}: valor inválido '{item.amount}'")
            continue
        if not (item.description or "").strip():
            errors.append(f"Linha {line}: descrição vazia")
            continue
        parsed.append((line, item, tx_date, amount.quantize(Decimal("0.01"))))

    # Busca de uma vez as transações existentes no intervalo de datas do arquivo (para duplicados).
    existing: set[tuple[date, Decimal, str]] = set()
    if parsed:
        min_d = min(p[2] for p in parsed)
        max_d = max(p[2] for p in parsed)
        rows = await db.execute(
            select(Transaction.date, Transaction.amount, Transaction.description).where(
                Transaction.user_id == current_user.id,
                Transaction.date >= min_d,
                Transaction.date <= max_d,
            )
        )
        existing = {(d, Decimal(a).quantize(Decimal("0.01")), _normalize(desc)) for d, a, desc in rows.all()}

    for line, item, tx_date, amount in parsed:
        description = item.description.strip()
        key = (tx_date, amount, _normalize(description))
        if key in existing:
            skipped += 1
            continue

        tx_type = item.type if item.type in ("expense", "income") else "expense"

        category_id: Optional[int] = None
        if item.category_id is not None:
            if item.category_id in owned_ids:
                category_id = item.category_id
            else:
                warnings.append(f"Linha {line}: category_id {item.category_id} não existe — ficou sem categoria")
        elif item.category:
            cat = by_name.get(_normalize(item.category))
            if cat:
                category_id = cat.id
            else:
                warnings.append(f"Linha {line}: categoria '{item.category}' não encontrada — ficou sem categoria")

        db.add(Transaction(
            user_id=current_user.id,
            date=tx_date,
            description=description,
            amount=amount,
            type=tx_type,
            category_id=category_id,
            notes=item.notes,
            source="json_import",
        ))
        created += 1

    await db.commit()
    return {"created": created, "skipped": skipped, "errors": errors, "warnings": warnings}
