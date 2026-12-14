import re
from datetime import date, timedelta
from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select, func, case, extract, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.database import get_db
from app.dependencies import get_current_user
from app.models import (
    Transaction,
    Category,
    User,
    FixedExpense,
    CreditCardExpense,
    CreditCardInstallment,
)
from app.schemas import (
    DashboardSummary,
    BalanceOut,
    MonthlyRevenueOut,
    SpendingFlowOut,
    SpendingFlowPoint,
    SpendingByCategory,
    MonthlyTrend,
    RecentTransactionOut,
    ChartMonthOut,
    CategoryProgressOut,
    TransactionGroupedOut,
    TransactionOut,
    ExpensesChartBar,
    ExpensesChartOut,
    PeriodBreakdownGroup,
    PeriodBreakdownItem,
    PeriodBreakdownOut,
)

router = APIRouter()

CATEGORY_ICONS = {
    "Alimentação": "shopping_cart",
    "Aluguel": "home",
    "Utilidades": "bolt",
    "Transporte": "directions_car",
    "Restaurantes": "restaurant",
    "Entretenimento": "movie",
    "Saúde": "fitness_center",
    "Seguros": "shield",
    "Roupas": "checkroom",
    "Educação": "school",
    "Assinaturas": "subscriptions",
    "Cuidados Pessoais": "spa",
    "Presentes": "redeem",
    "Viagem": "flight",
    "Taxas e Tarifas": "account_balance",
    "Salário": "work",
    "Freelance": "laptop",
    "Investimentos": "trending_up",
    "Reembolso": "replay",
    "Transferência Recebida": "swap_horiz",
}

CATEGORY_COLORS = [
    "#a78bfa", "#34d399", "#71717a", "#ef4444", "#f59e0b",
    "#3b82f6", "#ec4899", "#8b5cf6", "#14b8a6", "#f97316",
]


def _get_month_range(year: int, month: int):
    start = date(year, month, 1)
    if month == 12:
        end = date(year + 1, 1, 1) - timedelta(days=1)
    else:
        end = date(year, month + 1, 1) - timedelta(days=1)
    return start, end


def _get_year_range(year: int):
    return date(year, 1, 1), date(year, 12, 31)


@router.get("/balance", response_model=BalanceOut)
async def get_balance(
    year: int = Query(None),
    month: Optional[int] = None,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if start_date and end_date:
        start, end = start_date, end_date
        delta = (end_date - start_date).days
        prev_end = start_date - timedelta(days=1)
        prev_start = prev_end - timedelta(days=delta)
    elif year and month:
        start, end = _get_month_range(year, month)
        if month == 1:
            prev_start, prev_end = _get_month_range(year - 1, 12)
        else:
            prev_start, prev_end = _get_month_range(year, month - 1)
    elif year:
        start, end = _get_year_range(year)
        prev_start, prev_end = _get_year_range(year - 1)
    else:
        today = date.today()
        year = today.year
        month = today.month
        start, end = _get_month_range(year, month)
        if month == 1:
            prev_start, prev_end = _get_month_range(year - 1, 12)
        else:
            prev_start, prev_end = _get_month_range(year, month - 1)

    async def _sum_period(s: date, e: date):
        q = select(
            func.coalesce(func.sum(case((Transaction.type == "income", Transaction.amount), else_=Decimal(0))), 0).label("inc"),
            func.coalesce(func.sum(case((Transaction.type == "expense", func.abs(Transaction.amount)), else_=Decimal(0))), 0).label("exp"),
        ).where(
            Transaction.user_id == current_user.id,
            Transaction.date >= s,
            Transaction.date <= e,
        )
        return (await db.execute(q)).one()

    current = await _sum_period(start, end)
    prev = await _sum_period(prev_start, prev_end)

    current_net = current.inc - current.exp
    prev_net = prev.inc - prev.exp

    variation = None
    if prev_net and prev_net != 0:
        variation = ((current_net - prev_net) / abs(prev_net) * 100).quantize(Decimal("0.1"))

    return BalanceOut(
        balance=current_net,
        income_total=current.inc,
        expense_total=current.exp,
        variation_percent=variation,
    )


@router.get("/monthly-revenue", response_model=MonthlyRevenueOut)
async def get_monthly_revenue(
    year: int = Query(...),
    month: Optional[int] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if month:
        start, end = _get_month_range(year, month)
    else:
        start, end = _get_year_range(year)

    q = select(
        func.coalesce(func.sum(case((Transaction.type == "income", Transaction.amount), else_=Decimal(0))), 0).label("revenue"),
    ).where(
        Transaction.user_id == current_user.id,
        Transaction.date >= start,
        Transaction.date <= end,
    )
    result = (await db.execute(q)).one()

    return MonthlyRevenueOut(revenue=result.revenue, goal=None, goal_percent=None)


@router.get("/spending-flow", response_model=SpendingFlowOut)
async def get_spending_flow(
    year: int = Query(...),
    month: Optional[int] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if month:
        start, end = _get_month_range(year, month)
        q = (
            select(
                func.to_char(Transaction.date, "DD Mon").label("label"),
                Transaction.date.label("dt"),
                func.sum(func.abs(Transaction.amount)).label("amount"),
            )
            .where(
                Transaction.user_id == current_user.id,
                Transaction.type == "expense",
                Transaction.date >= start,
                Transaction.date <= end,
            )
            .group_by(Transaction.date, func.to_char(Transaction.date, "DD Mon"))
            .order_by(Transaction.date)
        )
        rows = (await db.execute(q)).all()
        if not rows:
            return SpendingFlowOut(period="monthly", points=[])

        total_days = (end - start).days + 1
        segment_size = max(total_days // 5, 1)
        segments: list[SpendingFlowPoint] = []

        for row in rows:
            day_num = (row.dt - start).days
            seg_idx = min(day_num // segment_size, 4)
            while len(segments) <= seg_idx:
                seg_date = start + timedelta(days=len(segments) * segment_size)
                segments.append(SpendingFlowPoint(label=seg_date.strftime("%d %b"), amount=Decimal(0)))
            segments[seg_idx].amount += row.amount

        while len(segments) < 5:
            seg_date = start + timedelta(days=len(segments) * segment_size)
            segments.append(SpendingFlowPoint(label=seg_date.strftime("%d %b"), amount=Decimal(0)))

        return SpendingFlowOut(period="monthly", points=segments)
    else:
        start, end = _get_year_range(year)
        q = (
            select(
                func.to_char(Transaction.date, "Mon").label("label"),
                extract("month", Transaction.date).label("m"),
                func.sum(func.abs(Transaction.amount)).label("amount"),
            )
            .where(
                Transaction.user_id == current_user.id,
                Transaction.type == "expense",
                Transaction.date >= start,
                Transaction.date <= end,
            )
            # Agrupa pelos rótulos: o Postgres não reconhece dois to_char() com parâmetros
            # ligados separadamente como a mesma expressão (GroupingError).
            .group_by("label", "m")
            .order_by("m")
        )
        rows = (await db.execute(q)).all()
        points = [SpendingFlowPoint(label=r.label, amount=r.amount) for r in rows]
        return SpendingFlowOut(period="annual", points=points)


@router.get("/top-categories", response_model=list[SpendingByCategory])
async def top_categories(
    year: int = Query(None),
    month: Optional[int] = None,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    limit: int = Query(5, ge=1, le=20),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if start_date and end_date:
        start, end = start_date, end_date
    elif year and month:
        start, end = _get_month_range(year, month)
    elif year:
        start, end = _get_year_range(year)
    else:
        today = date.today()
        start, end = _get_year_range(today.year)

    q = (
        select(
            Category.name.label("category_name"),
            Category.icon.label("category_icon"),
            func.sum(func.abs(Transaction.amount)).label("total"),
        )
        .join(Category, Transaction.category_id == Category.id)
        .where(
            Transaction.user_id == current_user.id,
            Transaction.type == "expense",
            Transaction.date >= start,
            Transaction.date <= end,
        )
        .group_by(Category.name, Category.icon)
        .order_by(func.sum(func.abs(Transaction.amount)).desc())
        .limit(limit)
    )
    rows = (await db.execute(q)).all()
    return [
        SpendingByCategory(
            category_name=r.category_name,
            category_icon=r.category_icon,
            total=r.total,
            color=CATEGORY_COLORS[i % len(CATEGORY_COLORS)],
        )
        for i, r in enumerate(rows)
    ]


_SERIES_SUFFIX_RE = re.compile(r"\s*(?:\((?:Parcela\s*)?\d+/\d+\)|-\s*parcela\s*\d+/\d+)", re.IGNORECASE)


def _series_base_description(desc: str) -> str:
    """Remove o sufixo "(Parcela 3/10)" / "(3/10)" das descrições de séries."""
    return _SERIES_SUFFIX_RE.sub("", desc).strip()


@router.get("/recent-transactions", response_model=list[RecentTransactionOut])
async def recent_transactions(
    limit: int = Query(10, ge=1, le=50),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Últimas transações cadastradas.

    Séries (gasto fixo, compra parcelada, parcelas/assinaturas de cartão) geram
    uma transação por mês; aqui elas viram UMA linha com a quantidade de
    ocorrências e a data final.
    """
    q = (
        select(Transaction)
        .options(selectinload(Transaction.category))
        .where(Transaction.user_id == current_user.id)
        .order_by(Transaction.created_at.desc(), Transaction.id.desc())
        .limit(1000)
    )
    candidates = (await db.execute(q)).scalars().all()

    # cc_inst_<id> → expense_id (uma série por compra do cartão)
    cc_inst_ids = [
        int(t.source[len("cc_inst_"):])
        for t in candidates
        if t.source and t.source.startswith("cc_inst_") and t.source[len("cc_inst_"):].isdigit()
    ]
    inst_to_expense: dict[int, int] = {}
    if cc_inst_ids:
        rows = await db.execute(
            select(CreditCardInstallment.id, CreditCardInstallment.expense_id)
            .where(CreditCardInstallment.id.in_(cc_inst_ids))
        )
        inst_to_expense = {r.id: r.expense_id for r in rows}

    def series_key(t: Transaction) -> Optional[str]:
        src = t.source or ""
        if src.startswith("fixed_") or src.startswith("installment_"):
            return src
        if src.startswith("cc_inst_"):
            raw = src[len("cc_inst_"):]
            if raw.isdigit() and int(raw) in inst_to_expense:
                return f"cc_exp_{inst_to_expense[int(raw)]}"
        return None

    picked: list[tuple[Transaction, Optional[str]]] = []
    seen: set[str] = set()
    for t in candidates:
        key = series_key(t)
        if key:
            if key in seen:
                continue
            seen.add(key)
        picked.append((t, key))
        if len(picked) >= limit:
            break

    # Agregados de cada série (sobre TODAS as ocorrências, não só as candidatas)
    series_stats: dict[str, tuple[int, date, date]] = {}
    plain_sources = [k for k in seen if not k.startswith("cc_exp_")]
    if plain_sources:
        rows = await db.execute(
            select(
                Transaction.source,
                func.count(Transaction.id),
                func.min(Transaction.date),
                func.max(Transaction.date),
            )
            .where(Transaction.user_id == current_user.id, Transaction.source.in_(plain_sources))
            .group_by(Transaction.source)
        )
        for src, cnt, dmin, dmax in rows:
            series_stats[src] = (cnt, dmin, dmax)

    cc_expense_ids = [int(k[len("cc_exp_"):]) for k in seen if k.startswith("cc_exp_")]
    subscription_ids: set[int] = set()
    if cc_expense_ids:
        inst_rows = (await db.execute(
            select(CreditCardInstallment.id, CreditCardInstallment.expense_id)
            .where(CreditCardInstallment.expense_id.in_(cc_expense_ids))
        )).all()
        src_to_exp = {f"cc_inst_{r.id}": r.expense_id for r in inst_rows}
        if src_to_exp:
            rows = await db.execute(
                select(Transaction.source, Transaction.date)
                .where(Transaction.user_id == current_user.id, Transaction.source.in_(list(src_to_exp)))
            )
            for src, d in rows:
                key = f"cc_exp_{src_to_exp[src]}"
                cnt, dmin, dmax = series_stats.get(key, (0, d, d))
                series_stats[key] = (cnt + 1, min(dmin, d), max(dmax, d))
        sub_rows = await db.execute(
            select(CreditCardExpense.id).where(
                CreditCardExpense.id.in_(cc_expense_ids), CreditCardExpense.is_subscription.is_(True)
            )
        )
        subscription_ids = {r[0] for r in sub_rows}

    fixed_ids = [int(k[len("fixed_"):]) for k in seen if k.startswith("fixed_") and k[len("fixed_"):].isdigit()]
    permanent_fixed: set[int] = set()
    if fixed_ids:
        rows = await db.execute(
            select(FixedExpense.id).where(FixedExpense.id.in_(fixed_ids), FixedExpense.is_permanent.is_(True))
        )
        permanent_fixed = {r[0] for r in rows}

    out: list[RecentTransactionOut] = []
    for t, key in picked:
        base = dict(
            id=t.id,
            date=t.date,
            description=t.description,
            amount=t.amount,
            type=t.type,
            category_name=t.category.name if t.category else None,
            category_icon=t.category.icon if t.category else None,
            icon=CATEGORY_ICONS.get(t.category.name, "payments") if t.category else "payments",
        )
        cnt = series_stats[key][0] if key and key in series_stats else 0
        # Compra à vista no cartão (1 ocorrência) não é série: mostra como linha normal
        if key and cnt and (cnt > 1 or key.startswith("fixed_")):
            cnt, dmin, dmax = series_stats[key]
            if key.startswith("fixed_"):
                kind = "fixed"
            elif key.startswith("installment_"):
                kind = "installment"
            elif int(key[len("cc_exp_"):]) in subscription_ids:
                kind = "subscription"
            else:
                kind = "card_installment"
            is_perm = kind == "fixed" and int(key[len("fixed_"):]) in permanent_fixed
            base.update(
                description=_series_base_description(t.description),
                date=dmin,
                group_kind=kind,
                occurrences=cnt,
                start_date=dmin,
                end_date=None if is_perm else dmax,
                is_permanent=is_perm,
            )
        out.append(RecentTransactionOut(**base))
    return out


@router.get("/period-breakdown", response_model=PeriodBreakdownOut)
async def period_breakdown(
    type: str = Query(..., pattern="^(income|expense)$"),
    year: int = Query(...),
    month: Optional[int] = Query(None, ge=1, le=12),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Transações de receita ou despesa do período, agrupadas por categoria."""
    start, end = _get_month_range(year, month) if month else _get_year_range(year)
    q = (
        select(Transaction)
        .options(selectinload(Transaction.category))
        .where(
            Transaction.user_id == current_user.id,
            Transaction.type == type,
            Transaction.date >= start,
            Transaction.date <= end,
        )
        .order_by(Transaction.date.desc(), Transaction.id.desc())
    )
    txns = (await db.execute(q)).scalars().all()

    groups: dict[str, PeriodBreakdownGroup] = {}
    total = Decimal(0)
    for t in txns:
        name = t.category.name if t.category else "Sem categoria"
        amount = abs(t.amount)
        total += amount
        g = groups.get(name)
        if not g:
            g = PeriodBreakdownGroup(
                category_name=name,
                icon=CATEGORY_ICONS.get(name, t.icon or "payments"),
                total=Decimal(0),
                items=[],
            )
            groups[name] = g
        g.total += amount
        g.items.append(PeriodBreakdownItem(id=t.id, date=t.date, description=t.description, amount=amount))

    return PeriodBreakdownOut(
        type=type,
        total=total,
        count=len(txns),
        groups=sorted(groups.values(), key=lambda g: g.total, reverse=True),
    )


@router.get("/summary", response_model=DashboardSummary)
async def get_summary(
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    query = select(
        func.coalesce(func.sum(case((Transaction.type == "income", Transaction.amount), else_=Decimal(0))), 0).label("income"),
        func.coalesce(func.sum(case((Transaction.type == "expense", func.abs(Transaction.amount)), else_=Decimal(0))), 0).label("expenses"),
        func.count(Transaction.id).label("count"),
    ).where(Transaction.user_id == current_user.id)
    if start_date:
        query = query.where(Transaction.date >= start_date)
    if end_date:
        query = query.where(Transaction.date <= end_date)

    result = (await db.execute(query)).one()
    return DashboardSummary(
        total_income=result.income,
        total_expenses=result.expenses,
        net=result.income - result.expenses,
        transaction_count=result.count,
    )


@router.get("/spending-by-category", response_model=list[SpendingByCategory])
async def spending_by_category(
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = (
        select(
            Category.name.label("category_name"),
            Category.icon.label("category_icon"),
            func.sum(func.abs(Transaction.amount)).label("total"),
        )
        .join(Category, Transaction.category_id == Category.id)
        .where(Transaction.user_id == current_user.id, Transaction.type == "expense")
        .group_by(Category.name, Category.icon)
        .order_by(func.sum(func.abs(Transaction.amount)).desc())
    )
    if start_date:
        q = q.where(Transaction.date >= start_date)
    if end_date:
        q = q.where(Transaction.date <= end_date)

    result = await db.execute(q)
    return [
        SpendingByCategory(category_name=r.category_name, category_icon=r.category_icon, total=r.total, color=None)
        for r in result.all()
    ]


@router.get("/monthly-trends", response_model=list[MonthlyTrend])
async def monthly_trends(
    months: int = Query(12, ge=1, le=24),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = (
        select(
            func.to_char(Transaction.date, "YYYY-MM").label("month"),
            func.coalesce(func.sum(case((Transaction.type == "income", Transaction.amount), else_=Decimal(0))), 0).label("income"),
            func.coalesce(func.sum(case((Transaction.type == "expense", func.abs(Transaction.amount)), else_=Decimal(0))), 0).label("expenses"),
        )
        # Só até hoje: gastos fixos já lançados para meses futuros não contam como "últimos meses".
        .where(Transaction.user_id == current_user.id, Transaction.date <= date.today())
        .group_by("month")
        .order_by(text("month DESC"))
        .limit(months)
    )
    rows = (await db.execute(q)).all()
    return [
        MonthlyTrend(month=r.month, income=r.income, expenses=r.expenses, net=r.income - r.expenses)
        for r in reversed(rows)
    ]


MONTH_LABELS_PT = {
    1: "Jan", 2: "Fev", 3: "Mar", 4: "Abr", 5: "Mai", 6: "Jun",
    7: "Jul", 8: "Ago", 9: "Set", 10: "Out", 11: "Nov", 12: "Dez",
}


@router.get("/chart-6months", response_model=list[ChartMonthOut])
async def chart_6_months(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    today = date.today()
    y0, m0 = today.year, today.month - 5
    while m0 <= 0:
        m0 += 12
        y0 -= 1
    window_start = date(y0, m0, 1)

    q = (
        select(
            extract("year", Transaction.date).label("y"),
            extract("month", Transaction.date).label("m"),
            func.coalesce(func.sum(func.abs(Transaction.amount)), Decimal(0)).label("total"),
        )
        .where(
            Transaction.user_id == current_user.id,
            Transaction.type == "expense",
            Transaction.date >= window_start,
        )
        .group_by("y", "m")
    )
    rows = (await db.execute(q)).all()
    totals_by_period = {(int(r.y), int(r.m)): r.total for r in rows}

    results: list[ChartMonthOut] = []
    for i in range(5, -1, -1):
        m = today.month - i
        y = today.year
        while m <= 0:
            m += 12
            y -= 1
        results.append(ChartMonthOut(
            month_label=MONTH_LABELS_PT[m],
            total=totals_by_period.get((y, m), Decimal(0)),
        ))
    return results


@router.get("/category-progress", response_model=list[CategoryProgressOut])
async def category_progress(
    year: Optional[int] = None,
    month: Optional[int] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    today = date.today()
    y = year or today.year
    m = month or today.month
    start, end = _get_month_range(y, m)

    q = (
        select(
            Category.name.label("name"),
            func.sum(func.abs(Transaction.amount)).label("total"),
        )
        .join(Category, Transaction.category_id == Category.id)
        .where(
            Transaction.user_id == current_user.id,
            Transaction.type == "expense",
            Transaction.date >= start,
            Transaction.date <= end,
        )
        .group_by(Category.name)
        .order_by(func.sum(func.abs(Transaction.amount)).desc())
    )
    rows = (await db.execute(q)).all()

    grand_total = sum(r.total for r in rows) if rows else Decimal("1")
    return [
        CategoryProgressOut(
            name=r.name,
            total=r.total,
            percentage=(r.total / grand_total * 100).quantize(Decimal("0.1")),
        )
        for r in rows
    ]


@router.get("/transactions-grouped", response_model=TransactionGroupedOut)
async def transactions_grouped(
    year: Optional[int] = None,
    month: Optional[int] = None,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if start_date and end_date:
        start, end = start_date, end_date
    else:
        today = date.today()
        y = year or today.year
        m = month or today.month
        start, end = _get_month_range(y, m)

    q = (
        select(Transaction)
        .options(selectinload(Transaction.category))
        .where(
            Transaction.user_id == current_user.id,
            Transaction.type == "expense",
            Transaction.date >= start,
            Transaction.date <= end,
        )
        .order_by(Transaction.date.desc())
    )
    txns = (await db.execute(q)).scalars().all()

    one_time: list[Transaction] = []
    recurring: list[Transaction] = []
    for t in txns:
        if t.is_recurring or (t.source or "").startswith("fixed_"):
            recurring.append(t)
        else:
            one_time.append(t)

    return TransactionGroupedOut(one_time=one_time, recurring=recurring)


_INC_SUM = func.coalesce(
    func.sum(case((Transaction.type == "income", Transaction.amount), else_=Decimal(0))),
    Decimal(0),
).label("inc")
_EXP_SUM = func.coalesce(
    func.sum(case((Transaction.type == "expense", func.abs(Transaction.amount)), else_=Decimal(0))),
    Decimal(0),
).label("exp")


@router.get("/expenses-chart", response_model=ExpensesChartOut)
async def expenses_chart(
    mode: str = Query("annual"),
    year: Optional[int] = None,
    month: Optional[int] = None,
    week_start: Optional[date] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    today = date.today()
    bars: list[ExpensesChartBar] = []
    user_filter = Transaction.user_id == current_user.id

    if mode == "monthly" and year and month:
        start, end = _get_month_range(year, month)
        import calendar
        num_days = calendar.monthrange(year, month)[1]
        seg_size = max(num_days // 4, 7)

        seg1_end = start + timedelta(days=seg_size - 1)
        seg2_end = start + timedelta(days=2 * seg_size - 1)
        seg3_end = start + timedelta(days=3 * seg_size - 1)

        seg_expr = case(
            (Transaction.date <= seg1_end, 0),
            (Transaction.date <= seg2_end, 1),
            (Transaction.date <= seg3_end, 2),
            else_=3,
        ).label("seg")

        q = (
            select(seg_expr, _INC_SUM, _EXP_SUM)
            .where(user_filter, Transaction.date >= start, Transaction.date <= end)
            .group_by("seg")
        )
        rows = (await db.execute(q)).all()
        agg = {int(r.seg): (r.inc, r.exp) for r in rows}

        accumulated = Decimal(0)
        for seg_i in range(4):
            inc, exp = agg.get(seg_i, (Decimal(0), Decimal(0)))
            net = inc - exp
            accumulated += net
            bars.append(ExpensesChartBar(label=f"Sem {seg_i + 1}", income=inc, expenses=exp, net=net, accumulated=accumulated))

    elif mode == "weekly" and week_start:
        week_end = week_start + timedelta(days=6)
        q = (
            select(Transaction.date.label("d"), _INC_SUM, _EXP_SUM)
            .where(user_filter, Transaction.date >= week_start, Transaction.date <= week_end)
            .group_by(Transaction.date)
        )
        rows = (await db.execute(q)).all()
        agg = {r.d: (r.inc, r.exp) for r in rows}

        DAYS_PT = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"]
        accumulated = Decimal(0)
        for i in range(7):
            d = week_start + timedelta(days=i)
            inc, exp = agg.get(d, (Decimal(0), Decimal(0)))
            net = inc - exp
            accumulated += net
            bars.append(ExpensesChartBar(label=DAYS_PT[i], income=inc, expenses=exp, net=net, accumulated=accumulated))

    else:
        y = year or today.year
        year_start, year_end = _get_year_range(y)
        q = (
            select(extract("month", Transaction.date).label("m"), _INC_SUM, _EXP_SUM)
            .where(user_filter, Transaction.date >= year_start, Transaction.date <= year_end)
            .group_by("m")
        )
        rows = (await db.execute(q)).all()
        agg = {int(r.m): (r.inc, r.exp) for r in rows}

        accumulated = Decimal(0)
        for m in range(1, 13):
            inc, exp = agg.get(m, (Decimal(0), Decimal(0)))
            net = inc - exp
            accumulated += net
            bars.append(ExpensesChartBar(label=MONTH_LABELS_PT[m], income=inc, expenses=exp, net=net, accumulated=accumulated))

    total_expenses = sum((b.expenses for b in bars), Decimal(0))
    num_bars = len(bars) or 1
    monthly_average = total_expenses / num_bars
    highest = max(bars, key=lambda b: b.expenses) if bars else None

    return ExpensesChartOut(
        mode=mode,
        bars=bars,
        total_expenses=total_expenses,
        monthly_average=monthly_average.quantize(Decimal("0.01")),
        highest_label=highest.label if highest else "",
    )


@router.get("/category-transactions", response_model=list[TransactionOut])
async def category_transactions(
    category_name: str = Query(...),
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    year: Optional[int] = None,
    month: Optional[int] = None,
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if start_date and end_date:
        start, end = start_date, end_date
    else:
        today = date.today()
        y = year or today.year
        m = month or today.month
        start, end = _get_month_range(y, m)

    q = (
        select(Transaction)
        .options(selectinload(Transaction.category))
        .join(Category, Transaction.category_id == Category.id)
        .where(
            Transaction.user_id == current_user.id,
            Category.name == category_name,
            Transaction.type == "expense",
            Transaction.date >= start,
            Transaction.date <= end,
        )
        .order_by(Transaction.date.desc())
        .limit(limit)
        .offset(offset)
    )
    result = await db.execute(q)
    return result.scalars().all()
