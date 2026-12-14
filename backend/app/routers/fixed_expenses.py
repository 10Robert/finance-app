"""CRUD for fixed monthly expenses with auto-generation of Transaction records."""
from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select, delete
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.database import get_db
from app.dependencies import get_current_user
from app.models import FixedExpense, Transaction, User
from app.schemas import FixedExpenseCreate, FixedExpenseOut, FixedExpenseUpdate

router = APIRouter()


def _months_between(start: date, end: date) -> list[date]:
    months: list[date] = []
    cur = date(start.year, start.month, 1)
    last = date(end.year, end.month, 1)
    while cur <= last:
        months.append(cur)
        if cur.month == 12:
            cur = date(cur.year + 1, 1, 1)
        else:
            cur = date(cur.year, cur.month + 1, 1)
    return months


def _gen_date(year: int, month: int, day: int) -> date:
    import calendar
    max_day = calendar.monthrange(year, month)[1]
    return date(year, month, min(day, max_day))


async def _generate_transactions(
    fe: FixedExpense,
    user_id: int,
    db: AsyncSession,
    skip_months: set[tuple[int, int]] | None = None,
):
    skip_months = skip_months or set()
    source_tag = f"fixed_{fe.id}"
    start = date(fe.start_date.year, fe.start_date.month, 1)
    if fe.is_permanent:
        today = date.today()
        ref = max(start, date(today.year, today.month, 1))
        end_month = date(ref.year + 2, ref.month, 1)
    else:
        end_month = date(fe.end_date.year, fe.end_date.month, 1) if fe.end_date else start

    months = _months_between(start, end_month)
    for m in months:
        if (m.year, m.month) in skip_months:
            continue
        tx_date = _gen_date(m.year, m.month, fe.day_of_month)
        tx = Transaction(
            user_id=user_id,
            date=tx_date,
            description=fe.description,
            amount=fe.amount,
            type="expense",
            category_id=fe.category_id,
            icon=fe.icon,
            source=source_tag,
            is_recurring=True,
            recurring_day=fe.day_of_month,
        )
        db.add(tx)


@router.get("/", response_model=list[FixedExpenseOut])
async def list_fixed_expenses(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(FixedExpense)
        .options(selectinload(FixedExpense.category))
        .where(FixedExpense.user_id == current_user.id)
        .order_by(FixedExpense.created_at.desc())
    )
    return result.scalars().all()


@router.post("/", response_model=FixedExpenseOut, status_code=201)
async def create_fixed_expense(
    data: FixedExpenseCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    fe = FixedExpense(user_id=current_user.id, **data.model_dump())
    db.add(fe)
    await db.flush()
    await _generate_transactions(fe, current_user.id, db)
    await db.commit()
    await db.refresh(fe, ["category"])
    return fe


@router.put("/{expense_id}", response_model=FixedExpenseOut)
async def update_fixed_expense(
    expense_id: int,
    data: FixedExpenseUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Update a fixed expense and resync its generated transactions.

    Months before the current one are history: they keep their original
    values (only removed if they fall outside the new start/end range, or
    added if the range now covers them). From the current month onward the
    transactions are regenerated with the new values.
    """
    fe = await db.get(FixedExpense, expense_id)
    if not fe or fe.user_id != current_user.id:
        raise HTTPException(404, "Fixed expense not found")

    changes = data.model_dump(exclude_unset=True)
    for field, value in changes.items():
        setattr(fe, field, value)
    if fe.is_permanent:
        fe.end_date = None
    elif not fe.end_date:
        raise HTTPException(422, "end_date é obrigatório para gasto fixo não permanente")
    if fe.end_date and fe.end_date < fe.start_date:
        raise HTTPException(422, "end_date não pode ser anterior a start_date")
    if not 1 <= fe.day_of_month <= 31:
        raise HTTPException(422, "day_of_month deve estar entre 1 e 31")

    today = date.today()
    cutoff = date(today.year, today.month, 1)
    range_start = date(fe.start_date.year, fe.start_date.month, 1)
    source_tag = f"fixed_{fe.id}"

    existing = (
        await db.execute(
            select(Transaction).where(
                Transaction.source == source_tag,
                Transaction.user_id == current_user.id,
            )
        )
    ).scalars().all()

    kept_past: set[tuple[int, int]] = set()
    for tx in existing:
        month_start = date(tx.date.year, tx.date.month, 1)
        out_of_range = month_start < range_start or (
            not fe.is_permanent
            and fe.end_date is not None
            and month_start > date(fe.end_date.year, fe.end_date.month, 1)
        )
        if month_start >= cutoff or out_of_range:
            await db.delete(tx)
        else:
            kept_past.add((tx.date.year, tx.date.month))

    await db.flush()
    await _generate_transactions(fe, current_user.id, db, skip_months=kept_past)
    await db.commit()
    await db.refresh(fe, ["category"])
    return fe


@router.delete("/{expense_id}", status_code=204)
async def delete_fixed_expense(
    expense_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    fe = await db.get(FixedExpense, expense_id)
    if not fe or fe.user_id != current_user.id:
        raise HTTPException(404, "Fixed expense not found")
    source_tag = f"fixed_{fe.id}"
    await db.execute(
        delete(Transaction).where(
            Transaction.source == source_tag,
            Transaction.user_id == current_user.id,
        )
    )
    await db.delete(fe)
    await db.commit()
