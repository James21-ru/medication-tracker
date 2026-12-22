"""Публичные поля упаковки для службы поиска и автономного справочника."""

import sqlite3
from datetime import date
from pathlib import Path

from .package_size import package_size

FIELDS = ("name", "form", "dosage", "package", "manufacturer", "registration_number")


def open_catalog(path: Path) -> sqlite3.Connection:
    if not path.is_absolute() or not path.is_file():
        raise FileNotFoundError
    db = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=0.5)
    db.execute("PRAGMA trusted_schema = OFF")
    db.row_factory = sqlite3.Row
    return db


def catalog_query(db: sqlite3.Connection) -> str:
    columns = {row[1] for row in db.execute("PRAGMA table_info(barcode_lookup)")}
    # В старых снимках нет условий отпуска или даты их подтверждения.
    dispensing = (
        "b.dispensing, b.dispensing_as_of"
        if {"dispensing", "dispensing_as_of"} <= columns
        else "NULL AS dispensing, NULL AS dispensing_as_of"
    )
    return f"""
        SELECT b.gtin, b.name, b.form, b.dosage, b.package, b.manufacturer,
               b.registration_number, {dispensing},
               m.prod_desc, m.prod_pack_1_desc, m.prod_pack_1_name, m.prod_pack_1_2,
               m.prod_pack_1_size, m.mass_volume_name
        FROM barcode_lookup b JOIN mdlp_packages m ON m.gtin=b.gtin
    """


def _snapshot_date(value: object) -> bool:
    if not isinstance(value, str):
        return False
    try:
        snapshot = date.fromisoformat(value)
    except ValueError:
        return False
    return snapshot.isoformat() == value and snapshot <= date.today()


def package_card(row: sqlite3.Row) -> dict:
    card = {key: row[key] for key in FIELDS}
    status, as_of = row["dispensing"], row["dispensing_as_of"]
    if status in ("rx", "otc", "restricted") and _snapshot_date(as_of):
        card["dispensing"] = status
        card["dispensing_as_of"] = as_of
    else:
        card["dispensing"] = "unknown"
    size = package_size(row)
    if size:
        card["package_quantity"], card["package_unit"] = size
    return card
