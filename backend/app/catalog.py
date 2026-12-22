"""Локальный поиск упаковок по GTIN в отдельном снимке справочника."""

import os
import sqlite3
from contextlib import closing
from datetime import date
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .catalog_data import catalog_query, open_catalog, package_card

app = FastAPI(title="Справочник лекарств", openapi_url=None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
    allow_methods=["GET"],
)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])


class Medicine(BaseModel):
    name: str = Field(min_length=1)
    form: str | None
    dosage: str | None
    package: str | None
    manufacturer: str | None
    registration_number: str | None
    dispensing: Literal["rx", "otc", "restricted", "unknown"]
    dispensing_as_of: date | None = None
    package_quantity: int | float | None = Field(default=None, gt=0)
    package_unit: Literal["шт.", "мл", "г"] | None = None


class LookupResult(BaseModel):
    gtin: str
    matches: list[Medicine]


def normalize_gtin(code: str) -> str:
    if len(code) not in (8, 12, 13, 14) or not code.isascii() or not code.isdecimal():
        raise HTTPException(422, "Ожидается GTIN из 8, 12, 13 или 14 цифр.")
    gtin = code.zfill(14)
    # В GTIN-14 каждый второй разряд слева, включая контрольный, имеет вес 1.
    checksum = sum(int(d) * (3 if i % 2 == 0 else 1) for i, d in enumerate(gtin))
    if not checksum or checksum % 10:
        raise HTTPException(422, "Некорректный GTIN.")
    return gtin


def find_medicines(gtin: str) -> list[Medicine]:
    path = Path(os.environ.get("MEDICINE_CATALOG_PATH", ""))
    with closing(open_catalog(path)) as db:
        rows = db.execute(catalog_query(db) + " WHERE b.gtin = ?", (gtin,))
        return [Medicine.model_validate(package_card(row)) for row in rows]


@app.get("/api/v1/catalog/barcode/{gtin}", response_model_exclude_unset=True)
def lookup(gtin: str, request: Request, response: Response) -> LookupResult:
    if not request.client or request.client.host not in ("127.0.0.1", "::1"):
        raise HTTPException(403, "Доступ только с этого компьютера.")
    gtin = normalize_gtin(gtin)
    try:
        matches = find_medicines(gtin)
    except (OSError, sqlite3.Error, ValueError):
        raise HTTPException(503, "Справочник лекарств недоступен.") from None
    response.headers["Cache-Control"] = "no-store"
    return LookupResult(gtin=gtin, matches=matches)
