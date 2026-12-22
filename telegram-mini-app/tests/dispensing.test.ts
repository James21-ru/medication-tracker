import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cabinetDispensing, dispensingFromCatalog, dispensingLabel, manualDispensing, matchesIdentity, normalizeDispensing, sameIdentity,
  type Dispensing,
} from '../src/rebuild/domain/dispensing.ts';
import { medicationDraft, type CatalogMedication } from '../src/rebuild/domain/medication-barcode.ts';
import { editedMedication, emptyData, normalizeLifeCareData, type Medication } from '../src/rebuild/domain/models.ts';
import { mergeLifeCareData } from '../src/rebuild/domain/sync-merge.ts';

const date = '2024-02-29';
const official: Dispensing = { status: 'rx', source: 'grls', asOf: date };
const manual: Dispensing = { status: 'otc', source: 'manual' };
const card: CatalogMedication = {
  name: ' Пример А ', form: ' Форма А ', dosage: ' 5 мг ', package: null,
  manufacturer: null, registration_number: null, dispensing: 'rx', dispensing_as_of: date,
};
const fields = { name: 'Пример А', form: 'Форма А', packageDose: '5 мг', category: null };
const old: Medication = {
  ...fields, id: 'example', cabinetId: 'test', createdAt: '2024-03-01T00:00:00.000Z', barcode: '00000012345670',
};
const data = (medication: Medication) => ({
  ...emptyData(), cabinets: [{ id: old.cabinetId, name: 'Пример', createdAt: old.createdAt }], medications: [medication],
});

test('Для трех условий отпуска сохраняются код, источник и дата ГРЛС', () => {
  for (const [status, label] of [['rx', 'По рецепту'], ['otc', 'Без рецепта'], ['restricted', 'Особые условия']] as const) {
    assert.equal(dispensingLabel(status), label);
    const value = dispensingFromCatalog({ ...card, dispensing: status });
    assert.deepEqual(value, { status, source: 'grls', asOf: date });
    assert.deepEqual(normalizeDispensing(value), value);
  }
  assert.equal(dispensingLabel('unknown'), 'Не указано');
  assert.equal(dispensingFromCatalog({ ...card, dispensing: 'unknown' }), null);
  assert.equal(dispensingFromCatalog({ ...card, dispensing: undefined }), null);
});

test('Без действительной даты среза ГРЛС статус остается неизвестным', () => {
  for (const value of [undefined, '', '0000-01-01', '9999-01-01', '2025-02-29', '2024-04-31', '2024-01-00', '2024-13-01', '2024-2-1', '2024-01-01T00:00:00Z']) {
    assert.equal(dispensingFromCatalog({ ...card, dispensing_as_of: value }), null);
    assert.equal(normalizeDispensing({ ...official, asOf: value }), null);
  }
});

test('Срез за сегодня принимается по местному дню, завтрашний отклоняется', () => {
  const now = new Date();
  const day = (offset: number) => new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + offset)).toISOString().slice(0, 10);
  assert.deepEqual(normalizeDispensing({ ...official, asOf: day(0) }), { ...official, asOf: day(0) });
  assert.equal(normalizeDispensing({ ...official, asOf: day(1) }), null);
});

test('Справочник дополняет старую карточку только для совпадающего препарата, не изменяя ее', () => {
  const unchanged = structuredClone(old);
  assert.deepEqual(cabinetDispensing(old, card), official);
  assert.equal(cabinetDispensing(old, { ...card, dosage: '20 мг' }), null);
  assert.equal(cabinetDispensing(old, undefined), null);
  assert.equal(cabinetDispensing(old, null), null);
  assert.deepEqual(old, unchanged);
  assert.deepEqual(cabinetDispensing({ ...old, dispensing: manual }, card), official);
  assert.deepEqual(cabinetDispensing({ ...old, dispensing: manual }, { ...card, dispensing: 'unknown' }), manual);
});

test('Свежий статус заменяет прежний, при сбое чтения остается сохраненная пометка', () => {
  const stored = { ...old, dispensing: official };
  const current = { ...card, dispensing: 'restricted' as const, dispensing_as_of: '2024-03-01' };
  assert.deepEqual(cabinetDispensing(stored, current), { source: 'grls', status: 'restricted', asOf: '2024-03-01' });
  assert.deepEqual(cabinetDispensing(stored, { ...current, dispensing_as_of: '2024-02-01' }), official);
  assert.deepEqual(cabinetDispensing(stored, undefined), official);
  assert.deepEqual(cabinetDispensing(stored, { ...card, dispensing: undefined }), official);
  assert.equal(cabinetDispensing(stored, { ...card, dispensing: 'unknown' }), null);
  assert.equal(cabinetDispensing(stored, { ...current, form: 'Другая форма' }), null);
  assert.equal(cabinetDispensing(stored, null), null);
  assert.deepEqual(stored.dispensing, official);
});

test('Ручная пометка допускает только два явных варианта, без реквизитов ГРЛС', () => {
  assert.deepEqual(manualDispensing('rx'), { status: 'rx', source: 'manual' });
  assert.deepEqual(manualDispensing('otc'), manual);
  assert.deepEqual(normalizeDispensing({ ...manual, asOf: date }), manual);
  for (const status of ['restricted', 'unknown', 'RX', '', true, 1, null, undefined, {}, ['rx']]) {
    assert.equal(manualDispensing(status), null);
    assert.equal(normalizeDispensing({ status, source: 'manual' }), null);
  }
  for (const value of [null, true, 'otc', [], {}, { status: 'rx' }, { ...official, source: 'other' }, { ...official, status: 'other' }]) {
    assert.equal(normalizeDispensing(value), null);
  }
});

test('Сравнение повторяет автозаполнение без подбора похожего имени, формы или дозировки', () => {
  const draft = medicationDraft({ gtin: old.barcode!, autofill: true, result: { status: 'found', medication: card } }, {});
  assert.equal(matchesIdentity(card, draft), true);
  assert.equal(sameIdentity(old, draft), true);
  for (const patch of [{ name: 'Пример Б' }, { name: 'пример а' }, { form: 'Форма Б' }, { packageDose: '5мг' }, { packageDose: null }]) {
    assert.equal(matchesIdentity(card, { ...draft, ...patch }), false);
  }
  assert.equal(matchesIdentity({ ...card, dosage: null }, { ...draft, packageDose: null }), true);
  assert.equal(matchesIdentity({ ...card, dosage: null }, draft), false);
  assert.equal(matchesIdentity({ ...card, form: null }, draft), false);
});

test('Старая база не требует миграции, поврежденная пометка не удаляет препарат', () => {
  assert.deepEqual(normalizeLifeCareData(data(old)), data(old));
  for (const dispensing of [official, manual, null]) {
    const original = data({ ...old, dispensing });
    assert.deepEqual(normalizeLifeCareData(JSON.parse(JSON.stringify(original))), original);
  }
  const invalid = { ...data(old), medications: [{ ...old, dispensing: { status: 'otc', source: 'grls' } }] };
  assert.deepEqual(normalizeLifeCareData(invalid).medications, [{ ...old, dispensing: null }]);
});

test('Редактирование категории сохраняет код и подтвержденную пометку, в том числе для старой записи', () => {
  assert.deepEqual(editedMedication(old, fields), old);
  const linked = editedMedication(old, { ...fields, dispensing: official });
  assert.deepEqual(linked, { ...old, dispensing: official });
  const changed = editedMedication(linked, { ...fields, category: 'Другая', dispensing: manual });
  assert.deepEqual(changed, { ...linked, category: 'Другая' });
  const updated = { ...official, asOf: '2024-03-01' };
  assert.deepEqual(editedMedication(linked, { ...fields, dispensing: updated }).dispensing, updated);
  assert.deepEqual(editedMedication(linked, { ...fields, dispensing: manual, catalogUnknown: true }).dispensing, manual);
  assert.equal(editedMedication({ ...old, dispensing: manual }, { ...fields, dispensing: null }).dispensing, null);
});

test('Изменение любого поля идентичности снимает старую пометку и привязку к коду', () => {
  for (const patch of [{ name: 'Пример Б' }, { form: 'Форма Б' }, { packageDose: '10 мг' }]) {
    for (const dispensing of [official, manual]) {
      const updated = editedMedication({ ...old, dispensing }, { ...fields, ...patch });
      assert.equal(updated.dispensing, null);
      assert.equal(updated.barcode, null);
    }
    const item: Medication = { ...old, dispensing: official };
    assert.equal(editedMedication(item, { ...fields, ...patch, dispensing: official }).dispensing, null);
    assert.deepEqual(editedMedication(item, { ...fields, ...patch, dispensing: manual }).dispensing, manual);
  }
});

test('При одновременной правке разных устройств пометка не переходит на другой препарат', () => {
  const marked = data({ ...old, dispensing: official });
  for (const initial of [old, { ...old, dispensing: manual }]) {
    const renamed = data(editedMedication(initial, { ...fields, name: 'Пример Б' }));
    for (const [local, remote] of [[marked, renamed], [renamed, marked]]) {
      const merged = mergeLifeCareData(data(initial), local, remote);
      assert.deepEqual(merged.conflicts.map((entry) => entry.field), ['dispensing']);
      assert.deepEqual(merged.data.medications, local.medications);
    }
  }
});

test('Смена категории и добавление пометки не конфликтуют, обычные записи объединяются как раньше', () => {
  const categorized = data({ ...old, category: 'Группа' });
  for (const patch of [{ dispensing: manual }, { name: 'Пример Б' }]) {
    const merged = mergeLifeCareData(data(old), categorized, data({ ...old, ...patch }));
    assert.deepEqual(merged.conflicts, []);
    assert.deepEqual(merged.data.medications, [{ ...old, ...patch, category: 'Группа' }]);
  }
});
