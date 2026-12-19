"""Публичные поля упаковки для службы поиска и автономного справочника."""

import sqlite3
from pathlib import Path

from .package_size import package_size

FIELDS = ("name", "form", "dosage", "package", "manufacturer", "registration_number")
QUERY = """
    SELECT b.gtin, b.name, b.form, b.dosage, b.package, b.manufacturer, b.registration_number,
           m.prod_desc, m.prod_pack_1_desc, m.prod_pack_1_name, m.prod_pack_1_2,
           m.prod_pack_1_size, m.mass_volume_name
    FROM barcode_lookup b JOIN mdlp_packages m ON m.gtin=b.gtin
"""


def open_catalog(path: Path) -> sqlite3.Connection:
    if not path.is_absolute() or not path.is_file():
        raise FileNotFoundError
    db = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=0.5)
    db.execute("PRAGMA trusted_schema = OFF")
    db.row_factory = sqlite3.Row
    return db


def package_card(row: sqlite3.Row) -> dict:
    card = {key: row[key] for key in FIELDS}
    size = package_size(row)
    if size:
        card["package_quantity"], card["package_unit"] = size
    return card
