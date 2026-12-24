import assert from 'node:assert/strict';
import test from 'node:test';
import { canEditInitialUnit, editedMedication, emptyData, normalizeLifeCareData } from '../src/rebuild/domain/models.ts';
import {
  importPrescription, prescriptionConflict, prescriptionKey, unsafeDose, type PrescriptionRow,
} from '../src/rebuild/domain/prescription-import.ts';
import { stockOverview } from '../src/rebuild/domain/stock.ts';

const create = () => ({
  ...emptyData(), cabinets: ['one', 'two'].map((id) => ({ id, name: id, createdAt: '2026-01-01' })),
});
const first: PrescriptionRow = { id: 'm1', name: 'Учебный А', packageDose: '0,5 мг', form: 'Таблетка', initialUnit: 'шт.' };
const second: PrescriptionRow = { id: 'm2', name: 'Учебный Б', packageDose: '', form: 'Сироп', initialUnit: 'мл' };

test('Сохраняются только карточки выбранной аптечки без текста, фото, графика и упаковок', () => {
  const full = { ...first, checked: true, source: 'служебный текст', photo: 'blob:file', barcode: 'extra', dispensing: 'rx' };
  const initial = create();
  const next = importPrescription(initial, 'two', [full, second]);
  assert.equal(initial.medications.length, 0);
  assert.deepEqual(next.medications.map((item) => item.cabinetId), ['two', 'two']);
  for (const item of next.medications) {
    assert.equal(item.barcode, null);
    assert.equal(item.dispensing, null);
    for (const key of ['source', 'photo', 'checked', 'stockReminder']) assert.equal(key in item, false);
  }
  assert.equal(next.medications[1].packageDose, null);
  assert.deepEqual(normalizeLifeCareData(JSON.parse(JSON.stringify(next))), next);
  assert.equal(next.packages.length + next.schedules.length + next.doseRecords.length, 0);
  const overview = stockOverview(next, '2026-01-01');
  assert.equal(overview.forecasts.get('m2')?.unit, 'мл');
  assert.equal(overview.reminders.length, 0);
});

test('Повторная отправка тех же строк безопасна, разные дозировки и аптечки сохраняются отдельно', () => {
  const next = importPrescription(create(), 'one', [first, second]);
  assert.equal(importPrescription(next, 'one', [first, second]), next);
  const other = { ...first, id: 'm3' };
  assert.equal(importPrescription(next, 'two', [other]).medications.length, 3);
  assert.equal(importPrescription(next, 'one', [{ ...other, packageDose: '1 мг' }]).medications.length, 3);
  assert.throws(() => importPrescription(next, 'two', [first]));
  assert.throws(() => importPrescription(next, 'one', [{ ...first, name: 'Другой' }]));
});

test('Знаки регистрации, конечные нули и русские или латинские единицы не создают дубль', () => {
  for (const [a, b] of [
    ['0,5 мг', '0.500 MG'], ['1.0 мг', '1mg'], ['50 мкг', '50.00 mcg'], ['0,05 мг/мл', '0.050 mg / ml'],
    ['1,20 мкг / 2,00 мл', '1.2mcg/2ml'], ['2 мг + 3 мг', '2.0mg+3mg'], ['0,25 %', '0.250%'],
  ]) {
    const original = { ...first, name: 'Вымарин®', packageDose: a };
    const copy = { ...first, id: 'again', name: ' ВЫМАРИН ™ ', packageDose: b };
    assert.equal(prescriptionKey(original), prescriptionKey(copy));
    assert.equal(prescriptionConflict(original, copy), 'exact');
    const saved = importPrescription(create(), 'one', [original]);
    assert.equal(saved.medications[0].packageDose, a);
    assert.equal(saved.medications[0].name, original.name);
    assert.throws(() => importPrescription(saved, 'one', [copy]), /Одинаковые/);
    assert.throws(() => importPrescription(create(), 'two', [copy, original]), /Одинаковые/);
    assert.equal(importPrescription(saved, 'two', [copy]).medications.length, 2);
  }
});

test('Разные дозировки, концентрации, формы, аптечки и обозначения не объединяются', () => {
  for (const [a, b] of [
    ['5 мг', '5 мкг'], ['5mg', '5mcg'], ['1.0 мг', '10 мг'], ['1,2 мг', '1.02 мг'],
    ['2 мг/мл', '2 мг/5 мл'], ['1 мг+2 мг', '12 мг'], ['1 0 мг', '10 мг'],
    ['0.123456789012345678 мг', '0.123456789012345679 мг'],
  ]) {
    const original = { ...first, packageDose: a };
    const other = { ...first, id: 'different', packageDose: b };
    assert.notEqual(prescriptionKey(original), prescriptionKey(other));
    assert.equal(prescriptionConflict(original, other), null);
    assert.equal(importPrescription(create(), 'one', [original, other]).medications.length, 2);
  }
  assert.equal(prescriptionConflict(first, { ...first, form: 'Капсула' }), null);
  assert.equal(prescriptionConflict({ ...first, cabinetId: 'one' }, { ...first, cabinetId: 'two' }), null);
  assert.equal(prescriptionConflict({ ...first, name: 'Вымарин+' }, { ...first, name: 'Вымарин' }), null);
  assert.equal(prescriptionConflict({ ...first, name: 'Вымарин-2' }, { ...first, name: 'Вымарин-3' }), null);
});

test('Пропущенную дозировку и визуально одинаковые названия нужно сверить вручную', () => {
  const noDose = { ...first, id: 'unspecified', packageDose: '' };
  assert.equal(prescriptionConflict(first, noDose), 'possible');
  assert.equal(prescriptionConflict(noDose, first), 'possible');
  assert.equal(prescriptionConflict(noDose, { ...first, packageDose: null }), 'exact');
  assert.equal(prescriptionConflict({ ...first, name: 'Вымарин' }, { ...first, name: 'Вымaрин' }), 'possible');
  assert.equal(prescriptionConflict({ ...first, name: 'Вымарин' }, { ...first, name: 'Вымалин' }), null);
  assert.equal(importPrescription(create(), 'one', [first, noDose]).medications.length, 2);
});

test('Неоднозначную ручную дозировку нельзя импортировать до исправления', () => {
  for (const packageDose of [
    '05 мг', '00,5 мг', '0, 5 мг', '0 .5 mg', '0. 05 г', '.5 мг', '5, мг', '0.5.0 мг', '0,5.5 мг',
    '50 мг/', '50 мг / ', '50 мг//мл', '50 мг/05 мл', '5 мг/0 мл',
    '0 мг', '0.00 мг', '0%', '50 мг + 0 мг', '0 , 5 мг', '5 . 8 мг',
  ]) {
    assert.equal(unsafeDose(packageDose), true, packageDose);
    const before = create();
    assert.throws(() => importPrescription(before, 'one', [second, { ...first, packageDose }]), /дозировки/);
    assert.equal(before.medications.length, 0);
  }
  for (const packageDose of ['', ' ', '0,5 мг', '0.05 мг', '10 мг', '0,005 мг/0,05 мл', '1.0 мг', '15 mg / 5 ml', '1/2', '0,10%']) {
    assert.equal(unsafeDose(packageDose), false, packageDose);
  }
});

test('Единицу учета можно исправить только у импортированной карточки без записей', () => {
  const data = importPrescription(create(), 'one', [first, second]);
  const [item, other] = data.medications;
  const patch = { name: item.name, form: 'Раствор', packageDose: null, category: null, initialUnit: 'мл' as const };
  const pack = { id: 'p', medicationId: other.id, quantity: 0, unit: 'мл', expiresOn: null, createdAt: item.createdAt };
  data.packages.push(pack);
  assert.equal(canEditInitialUnit(item, data), true);
  const changed = editedMedication(item, patch, data);
  assert.equal(changed.initialUnit, 'мл');
  assert.equal(item.initialUnit, 'шт.');
  const after = normalizeLifeCareData({ ...data, medications: [changed, other] });
  assert.equal(stockOverview(after, '2026-01-01').forecasts.get(item.id)?.unit, 'мл');
  const legacy = { ...item, initialUnit: undefined };
  assert.equal(canEditInitialUnit(legacy, data), false);
  assert.throws(() => editedMedication(legacy, patch, data));
  assert.throws(() => editedMedication(item, patch));
  assert.throws(() => editedMedication(item, { ...patch, initialUnit: 'мг' as never }, data));

  // Пока открыто редактирование, с другого устройства могли прийти новые данные.
  const common = { medicationId: item.id, createdAt: item.createdAt };
  for (const updated of [
    { ...data, packages: [{ ...pack, ...common }] },
    { ...data, schedules: [{ ...common, id: 's', active: false, frequency: 'as-needed' as const, times: [],
      startOn: '2026-01-01', endOn: null, weekdays: [], intervalDays: null, activeDays: null, restDays: null }] },
    { ...data, doseRecords: [{ ...common, id: 'r', slotId: 'slot', date: '2026-01-01', time: '09:00',
      quantity: 1, unit: 'шт.', status: 'skipped' as const, completedAt: item.createdAt }] },
  ]) {
    assert.equal(canEditInitialUnit(item, updated), false);
    assert.throws(() => editedMedication(item, patch, updated), /Единицу учета/);
    assert.equal(editedMedication(item, { ...patch, initialUnit: undefined }, updated).initialUnit, 'шт.');
  }
});

test('При дубле, неполной строке или удаленной аптечке весь список остается без изменений', () => {
  const before = create();
  const duplicate = { ...first, id: 'again', name: ' УЧЕБНЫЙ  а ', packageDose: '0.5мг' };
  assert.throws(() => importPrescription(before, 'one', [first, duplicate]));
  const saved = importPrescription(before, 'one', [first]);
  assert.throws(() => importPrescription(saved, 'one', [second, duplicate]));
  assert.equal(saved.medications.length, 1);
  assert.throws(() => importPrescription(before, 'missing', [first]));
  for (const patch of [{ name: ' ' }, { form: '' }, { packageDose: 'x'.repeat(81) }]) {
    assert.throws(() => importPrescription(before, 'one', [first, { ...second, ...patch }]));
  }
  assert.equal(before.medications.length, 0);
});
