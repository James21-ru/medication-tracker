"""Подготовить открытый справочник упаковок для тестового мини-приложения."""

import argparse
import gzip
import json
import re
import tempfile
from collections import Counter
from contextlib import closing
from datetime import date
from pathlib import Path

from .catalog_data import catalog_query, open_catalog, package_card

DESTINATION = Path(__file__).resolve().parents[2] / "telegram-mini-app" / "catalog-dev"


def export_catalog(path: Path, destination: Path) -> Counter:
    # Делим по предпоследней цифре, чтобы на телефоне читать только одну часть.
    # Каждая часть содержит только публичные поля, необходимые сканеру.
    parts: list[dict] = [{} for _ in range(10)]
    counts: Counter = Counter()
    with closing(open_catalog(path.resolve())) as db:
        db.execute("BEGIN")
        source = db.execute(
            "SELECT source_as_of FROM sources WHERE name='МДЛП'"
        ).fetchone()
        if not source:
            raise ValueError("Не найдена дата снимка МДЛП.")
        published = date.fromisoformat(source[0]).isoformat()
        expected = db.execute("SELECT count(*) FROM barcode_lookup").fetchone()[0]
        for row in db.execute(catalog_query(db) + " ORDER BY b.gtin"):
            gtin = row["gtin"]
            if not re.fullmatch(r"[0-9]{14}", gtin) or not gtin.strip("0"):
                raise ValueError("Некорректный формат GTIN.")
            if sum(int(n) * (1 if i % 2 else 3) for i, n in enumerate(gtin)) % 10:
                raise ValueError("Ошибка контрольной цифры GTIN.")
            target = parts[int(gtin[-2])]
            if gtin in target or not (row["name"] or "").strip():
                raise ValueError("Повтор кода или пустое наименование.")
            card = package_card(row)
            target[gtin] = card
            counts[card.get("package_unit", "вручную")] += 1
        if not expected or counts.total() != expected:
            raise ValueError("Число выгруженных карточек не совпадает с базой.")

    destination.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination) as folder:
        for i, items in enumerate(parts):
            part = {"version": 1, "date": published, "part": i, "items": items}
            raw = json.dumps(
                part, ensure_ascii=False, separators=(",", ":"), allow_nan=False
            ).encode()
            file = Path(folder) / f"{i}.json.gz"
            file.write_bytes(gzip.compress(raw, compresslevel=8, mtime=0))
            if json.loads(gzip.decompress(file.read_bytes())) != part:
                raise ValueError("Не прошла контрольная распаковка справочника.")
        for file in Path(folder).iterdir():
            file.replace(destination / file.name)
    return counts


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    parser.add_argument("--out", type=Path, default=DESTINATION)
    args = parser.parse_args()
    stats = export_catalog(args.database, args.out)
    print(
        f"Всего упаковок {stats.total()}. "
        + ", ".join(f"{n} {key}" for key, n in stats.items())
    )
