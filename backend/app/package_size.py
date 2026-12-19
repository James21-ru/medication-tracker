"""Подсказка для запаса полной упаковки по исходной строке МДЛП."""

import re
import sqlite3
from collections.abc import Mapping
from decimal import Decimal

_UNITS = {
    "шт": ("шт.", 1),
    "мл": ("мл", 1),
    "литр": ("мл", 1000),
    "г": ("г", 1),
    "кг": ("г", 1000),
}
_PACK = re.compile(
    r"(?:(\d{1,6})\s*[xх×]\s*)?(.+?) по (\d{1,9}(?:[.,]\d{1,6})?)\s*(шт|мл|литр|г|кг)\.?"
)
_CONTAINERS = re.compile(
    r"\b(\d+)\s*(?:блистер\w*|флакон\w*|ампул\w*|пакетик\w*|саше|шприц\w*|туб[аы]?)\b"
)
_PIECES = re.compile(
    r"\b(\d+)\s*(?:шт|табл|таблеток|таблетк[аиу]|капс|капсул[аы]?|драже|суппозитор\w*)\b"
)
_WEIGHT_OR_VOLUME = re.compile(r"\b(\d+(?:[.,]\d+)?)\s*(мл|г|кг|литр)\b(?!\s*/)")


def _consistent(label: str, count: int, size: Decimal, unit: str) -> bool:
    """Используем этикетку только для отбраковки противоречивых данных."""
    total = size * count
    pieces = total if unit == "шт" else count
    if any(int(n) != count for n in _CONTAINERS.findall(label)):
        return False
    numbered = re.findall(r"№\s*(\d+)\b", label)
    if any(int(n) != pieces for n in numbered):
        return False
    for m in _PIECES.finditer(label):
        per_pack = unit == "шт" and label[: m.start()].endswith("по ")
        if int(m[1]) != (size if per_pack else pieces):
            return False
    if unit != "шт":
        for m in _WEIGHT_OR_VOLUME.finditer(label):
            # В «120 мг / 5 мл» знаменатель относится к концентрации.
            if m[2] != unit or label[: m.start()].rstrip().endswith(("/", "|")):
                continue
            if Decimal(m[1].replace(",", ".")) not in (size, total):
                return False
    return True


def package_size(
    row: sqlite3.Row | Mapping[str, object],
) -> tuple[int | float, str] | None:
    """Вернуть общее количество в пачке, оставив сомнительные случаи для ручного ввода."""

    def field(key: str) -> str:
        try:
            value = row[key]
        except (KeyError, IndexError):
            return ""
        return " ".join(str(value).lower().split()) if value is not None else ""

    match = _PACK.fullmatch(field("prod_pack_1_desc"))
    if not match or match[2] != field("prod_pack_1_name"):
        return None
    count = int(match[1] or "1")
    size = Decimal(match[3].replace(",", "."))
    unit = match[4]
    if count <= 0 or size <= 0 or (unit == "шт" and size != int(size)):
        return None
    # В МДЛП у штучных форм поле единицы обычно пустое. Встречаются
    # также записи, где размер задан в дозах, а описание в миллилитрах.
    if (field("mass_volume_name").rstrip(".") or "шт") != unit:
        return None
    raw_size = field("prod_pack_1_size").replace(",", ".")
    if field("prod_pack_1_2") != str(count) or not re.fullmatch(
        r"\d{1,9}(?:\.\d{1,6})?", raw_size
    ):
        return None
    if Decimal(raw_size) != size or not _consistent(
        field("prod_desc"), count, size, unit
    ):
        return None
    result_unit, scale = _UNITS[unit]
    total = count * size * scale
    return (int(total) if total == int(total) else float(total)), result_unit
