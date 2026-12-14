import pytest
from sqlalchemy import select

from app.dependencies import get_current_user
from app.models import Category, Transaction, User


@pytest.fixture
async def auth_user(session_factory, test_app):
    async with session_factory() as session:
        user = User(email="json@test.local", name="Json", password_hash="x")
        other = User(email="other@test.local", name="Other", password_hash="x")
        session.add_all([user, other])
        await session.flush()
        session.add_all([
            Category(user_id=user.id, name="Alimentação", type="expense"),
            Category(user_id=user.id, name="Salário", type="income"),
            Category(user_id=other.id, name="Alheia", type="expense"),
        ])
        await session.commit()
        await session.refresh(user)
        await session.refresh(other)

    test_app.dependency_overrides[get_current_user] = lambda: user
    return user, other


@pytest.mark.asyncio
async def test_import_json_maps_category_names_and_formats(client, auth_user, session_factory):
    user, other = auth_user
    async with session_factory() as session:
        foreign_cat = (await session.execute(select(Category).where(Category.user_id == other.id))).scalar_one()

    payload = {"transactions": [
        {"date": "2026-11-03", "description": "Supermercado Extra", "amount": 245.9,
         "type": "expense", "category": "alimentacao"},
        {"date": "05/11/2026", "description": "Salário Empresa", "amount": "4.500,00",
         "type": "income", "category": "Salário"},
        {"date": "2026-11-06", "description": "Loja X", "amount": 10, "category": "Inexistente"},
        {"date": "2026-11-07", "description": "Outra", "amount": 5, "category_id": foreign_cat.id},
        {"date": "data ruim", "description": "Erro", "amount": 1},
        {"date": "2026-11-08", "description": "Zero", "amount": 0},
    ]}
    resp = await client.post("/api/transactions/import-json", json=payload)
    assert resp.status_code == 201
    body = resp.json()
    assert body["created"] == 4
    assert body["skipped"] == 0
    assert len(body["errors"]) == 2
    assert len(body["warnings"]) == 2

    async with session_factory() as session:
        rows = {t.description: t for t in (await session.execute(select(Transaction))).scalars()}
        cats = {c.name: c.id for c in (await session.execute(select(Category))).scalars()}
    assert rows["Supermercado Extra"].category_id == cats["Alimentação"]
    assert str(rows["Salário Empresa"].amount) == "4500.00"
    assert rows["Salário Empresa"].type == "income"
    assert rows["Salário Empresa"].date.isoformat() == "2026-11-05"
    assert rows["Loja X"].category_id is None
    assert rows["Outra"].category_id is None  # categoria de outro usuário é recusada
    assert all(t.user_id == user.id and t.source == "json_import" for t in rows.values())


@pytest.mark.asyncio
async def test_import_json_skips_duplicates_on_reimport(client, auth_user):
    payload = {"transactions": [
        {"date": "2026-11-03", "description": "iFood", "amount": 50, "category": "Alimentação"},
        {"date": "2026-11-04", "description": "Uber", "amount": 22.5},
    ]}
    first = await client.post("/api/transactions/import-json", json=payload)
    assert first.json()["created"] == 2

    payload["transactions"].append({"date": "2026-11-05", "description": "Padaria", "amount": 12})
    second = await client.post("/api/transactions/import-json", json=payload)
    assert second.json()["created"] == 1
    assert second.json()["skipped"] == 2
