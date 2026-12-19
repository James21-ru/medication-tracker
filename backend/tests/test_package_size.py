import sqlite3
from contextlib import closing

import pytest

from app.package_size import package_size

# Поля двух GTIN из одного РУ. Размер одной ячейковой упаковки одинаковый.
PARACETAMOL = {
    "gtin": "04601669023124",
    "prod_desc": "Парацетамол, 500 мг, 20 таблеток",
    "prod_pack_1_name": "УПАКОВКА ЯЧЕЙКОВАЯ КОНТУРНАЯ",
    "prod_pack_1_desc": "2 x УПАКОВКА ЯЧЕЙКОВАЯ КОНТУРНАЯ по 10 шт",
    "prod_pack_1_2": "2",
    "prod_pack_1_size": "10",
    "mass_volume_name": "",
}


def test_two_consumer_packages_with_same_strength() -> None:
    small = {
        **PARACETAMOL,
        "gtin": "04601669023117",
        "prod_desc": "Парацетамол, 500 мг, 10 таблеток",
        "prod_pack_1_desc": "УПАКОВКА ЯЧЕЙКОВАЯ КОНТУРНАЯ по 10 шт",
        "prod_pack_1_2": "1",
    }
    assert package_size(small) == (10, "шт.")
    assert package_size(PARACETAMOL) == (20, "шт.")
    with closing(sqlite3.connect(":memory:")) as db:
        db.row_factory = sqlite3.Row
        columns = ", ".join(f":{key} AS {key}" for key in PARACETAMOL)
        row = db.execute(f"SELECT {columns}", PARACETAMOL).fetchone()
        assert package_size(row) == (20, "шт.")


@pytest.mark.parametrize(
    ("name", "pack", "count", "size", "unit", "description", "expected"),
    [
        (
            "ТУБА",
            "ТУБА по 15.000 г",
            "1",
            "15.000",
            "г",
            "Синафлан мазь для наружного применения 0,025 %, 15 г",
            (15, "г"),
        ),
        (
            "ФЛАКОН",
            "ФЛАКОН по 80.000 мл",
            "1",
            "80.000",
            "мл",
            "Ибупрофен, 20 мг/мл, 100 г (80 мл)",
            (80, "мл"),
        ),
        (
            "ФЛАКОН",
            "ФЛАКОН по 90.000 мл",
            "1",
            "90.000",
            "мл",
            "Суспензия 200 мг / 5 мл",
            (90, "мл"),
        ),
        (
            "ФЛАКОН-КАПЕЛЬНИЦА",
            "3 x ФЛАКОН-КАПЕЛЬНИЦА по 2.500 мл",
            "3",
            "2.500",
            "мл",
            "Ксалатан® глазные капли 0,005%,2,5 мл",
            (7.5, "мл"),
        ),
        (
            "АМПУЛЫ",
            "10 x АМПУЛЫ по 5.000 мл",
            "10",
            "5.000",
            "мл",
            "Раствор для внутривенного введения, 200 мг/мл, 5 мл - ампулы №10",
            (50, "мл"),
        ),
        (
            "БЛИСТЕР",
            "5 × БЛИСТЕР по 20 шт.",
            "5",
            "20",
            "",
            "В 5 блистерах по 20 шт",
            (100, "шт."),
        ),
        ("КОНТЕЙНЕР", "3 х КОНТЕЙНЕР по 0,4 мл", "3", "0.400", "мл", "", (1.2, "мл")),
        ("КАНИСТРА", "КАНИСТРА по 1.500 литр", "1", "1.5", "литр", "", (1500, "мл")),
        ("ПАКЕТ", "ПАКЕТ по 0.250 кг", "1", "0.25", "кг", "", (250, "г")),
        # По одному только числу нельзя определять, что в нем измеряется.
        ("БАЛЛОНЫ", "БАЛЛОНЫ по 200 доз", "1", "200", "", "100 мкг/доза", None),
        ("ФЛАКОН", "ФЛАКОН по 250.000 МЕ", "1", "250.000", "МЕ", "", None),
        (
            "ФЛАКОН",
            "ФЛАКОН по 100.000 миллиграмм",
            "1",
            "100",
            "миллиграмм",
            "100 мг",
            None,
        ),
        ("ФЛАКОН", "ФЛАКОН по 15.000 мл", "1", "83", "мл", "Спрей дозированный", None),
        ("ТУБА", "ТУБА по 30.000 г", "1", "30", "г", "Крем, 0.1%, 15 г", None),
        ("ФЛАКОН", "2 x ФЛАКОН по 5 мл", "2", "5", "мл", "3 флакона по 5 мл", None),
        ("БУТЫЛЬ", "БУТЫЛЬ по 200 мл", "1", "200", "мл", "200 мл х 28 шт", None),
        (
            "БЛИСТЕР",
            "БЛИСТЕР по 10 шт",
            "1",
            "10",
            "",
            "Для рассасывания, 30 таблеток",
            None,
        ),
        ("БЛИСТЕР", "БЛИСТЕР по 0.5 шт", "1", "0.5", "", "", None),
    ],
)
def test_package_details(
    name: str,
    pack: str,
    count: str,
    size: str,
    unit: str,
    description: str,
    expected: tuple[int | float, str] | None,
) -> None:
    assert (
        package_size(
            {
                "prod_pack_1_name": name,
                "prod_pack_1_desc": pack,
                "prod_pack_1_2": count,
                "prod_pack_1_size": size,
                "mass_volume_name": unit,
                "prod_desc": description,
            }
        )
        == expected
    )


@pytest.mark.parametrize(
    "changes",
    [
        {"prod_pack_1_name": "БЛИСТЕР"},
        {"prod_pack_1_2": "1"},
        {"prod_pack_1_2": "0"},
        {"prod_pack_1_size": "~"},
        {"prod_pack_1_size": "NaN"},
        {"mass_volume_name": "мл"},
        {"prod_pack_1_desc": None},
        {"prod_desc": "Таблетки 500 мг №30"},
    ],
)
def test_uncertain_sources_do_not_supply_a_quantity(changes: dict[str, object]) -> None:
    assert package_size({**PARACETAMOL, **changes}) is None


def test_label_alone_is_not_a_package_size() -> None:
    assert package_size({"prod_desc": "Раствор 15 мг/5 мл"}) is None
    assert package_size({}) is None
