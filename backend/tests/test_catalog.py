import gzip
import json
import sqlite3
from collections.abc import Iterator
from contextlib import closing
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.catalog import app
from app.export_catalog import export_catalog

ENDPOINT = "/api/v1/catalog/barcode/"
LOCAL = "http://127.0.0.1:8001"
GTIN = "02000000000015"
MEDICINE = {
    "name": "Учебный препарат",
    "form": "таблетки",
    "dosage": "10 мг",
    "package": "10 шт.",
    "manufacturer": None,
    "registration_number": "ТЕСТ-1",
}


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.delenv("MEDICINE_CATALOG_PATH", raising=False)
    with TestClient(app, base_url=LOCAL, client=("127.0.0.1", 50000)) as http:
        yield http


@pytest.fixture
def catalog(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    path = tmp_path / "Тест #1?.sqlite"
    with closing(sqlite3.connect(path)) as db:
        db.executescript(
            """CREATE TABLE packages (
                 gtin TEXT, name TEXT, form TEXT, dosage TEXT, package TEXT,
                 manufacturer TEXT, registration_number TEXT
               );
               CREATE VIEW barcode_lookup AS SELECT * FROM packages;
               CREATE TABLE sources (name TEXT, source_as_of TEXT);
               INSERT INTO sources VALUES ('МДЛП', '2026-12-14');
               CREATE TABLE mdlp_packages (
                   gtin TEXT PRIMARY KEY, prod_desc, prod_pack_1_desc, prod_pack_1_name,
                   prod_pack_1_2, prod_pack_1_size, mass_volume_name
               );"""
        )
        db.execute("INSERT INTO mdlp_packages(gtin) VALUES (?)", (GTIN,))
        db.execute(
            "INSERT INTO packages VALUES (?, ?, ?, ?, ?, ?, ?)",
            (GTIN, *MEDICINE.values()),
        )
        db.commit()
    monkeypatch.setenv("MEDICINE_CATALOG_PATH", str(path))
    return path


def test_export_only_public_fields(catalog: Path, tmp_path: Path):
    with closing(sqlite3.connect(catalog)) as db:
        db.executescript(
            """ALTER TABLE packages ADD COLUMN private_note TEXT;
               UPDATE packages SET private_note='Внутренние данные';"""
        )
    before = catalog.read_bytes()
    out = tmp_path / "out"
    assert export_catalog(catalog, out) == {"вручную": 1}
    for i in range(10):
        data = json.loads(gzip.decompress((out / f"{i}.json.gz").read_bytes()))
        assert data == {
            "version": 1,
            "date": "2026-12-14",
            "part": i,
            "items": {GTIN: MEDICINE} if i == int(GTIN[-2]) else {},
        }
    assert catalog.read_bytes() == before


def test_export_rejects_incomplete_catalog(catalog: Path, tmp_path: Path):
    with closing(sqlite3.connect(catalog)) as db:
        db.execute("DELETE FROM mdlp_packages")
        db.commit()
    out = tmp_path / "out"
    with pytest.raises(ValueError, match="Число выгруженных карточек"):
        export_catalog(catalog, out)
    assert not out.exists()


def test_ean_lookup_preserves_fields_and_file(client: TestClient, catalog: Path):
    before = catalog.read_bytes()
    for code in (GTIN[1:], GTIN):
        response = client.get(ENDPOINT + code)
        assert response.status_code == 200
        assert response.json() == {"gtin": GTIN, "matches": [MEDICINE]}
        assert response.headers["cache-control"] == "no-store"
    assert catalog.read_bytes() == before


def test_full_package_amount(client: TestClient, catalog: Path):
    with closing(sqlite3.connect(catalog)) as db:
        db.execute("""UPDATE mdlp_packages SET prod_desc='10 таблеток',
            prod_pack_1_desc='2 x БЛИСТЕР по 5 шт', prod_pack_1_name='БЛИСТЕР',
            prod_pack_1_2='2', prod_pack_1_size='5', mass_volume_name=''""")
        db.commit()
    result = client.get(ENDPOINT + GTIN).json()["matches"]
    assert result == [dict(MEDICINE, package_quantity=10, package_unit="шт.")]


@pytest.mark.parametrize("code", ["12345670", "111223344557", "14600000000005"])
def test_valid_unknown_codes(client: TestClient, catalog: Path, code: str):
    response = client.get(ENDPOINT + code)
    assert response.status_code == 200
    assert response.json() == {"gtin": code.zfill(14), "matches": []}


@pytest.mark.parametrize(
    "code",
    [
        "1234567",
        "12345671",
        "00000000",
        "１２３４５６７０",
        "abcd5670",
        "01" + GTIN,
        "1'OR'1=1",
    ],
)
def test_invalid_before_opening_catalog(client: TestClient, code: str):
    assert client.get(ENDPOINT + code).status_code == 422


def test_no_arbitrary_selection(client: TestClient, catalog: Path):
    with closing(sqlite3.connect(catalog)) as db:
        db.execute("INSERT INTO packages(gtin, name) VALUES (?, 'Второй')", (GTIN,))
        db.commit()
    matches = client.get(ENDPOINT + GTIN).json()["matches"]
    assert {row["name"] for row in matches} == {MEDICINE["name"], "Второй"}


def test_unavailable_catalog(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    missing = tmp_path / "missing.sqlite"
    bad = tmp_path / "bad.sqlite"
    bad.write_bytes(b"invalid")
    empty = tmp_path / "wrong-schema.sqlite"
    empty.touch()
    for path in (None, "relative.sqlite", missing, bad, empty, tmp_path):
        if path is not None:
            monkeypatch.setenv("MEDICINE_CATALOG_PATH", str(path))
        response = client.get(ENDPOINT + GTIN)
        assert response.status_code == 503
        assert response.json() == {"detail": "Справочник лекарств недоступен."}
    assert not missing.exists()


def test_local_access_only(client: TestClient, catalog: Path):
    url = ENDPOINT + GTIN
    for origin in ("http://127.0.0.1:5173", "http://localhost:5173"):
        response = client.get(url, headers={"Origin": origin})
        assert response.headers["access-control-allow-origin"] == origin
    response = client.get(url, headers={"Origin": "https://example.org"})
    assert "access-control-allow-origin" not in response.headers
    assert client.get(url, headers={"Host": "example.org"}).status_code == 400
    with TestClient(app, base_url=LOCAL, client=("192.0.2.1", 50000)) as remote:
        assert remote.get(url).status_code == 403
    assert client.get("/api/v1/cabinets").status_code == 404
