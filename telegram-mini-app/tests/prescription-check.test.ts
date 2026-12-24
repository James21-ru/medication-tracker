import assert from 'node:assert/strict';
import test from 'node:test';
import type { Medication } from '../src/rebuild/domain/models.ts';
import { createPrescriptionLookup } from '../src/rebuild/domain/prescription-catalog.ts';
import { checkMatch, checkRow, type Draft } from '../src/rebuild/domain/prescription-check.ts';
import { restrictionLookup } from '../src/rebuild/domain/prescription.ts';

const row: Draft = {
  id: 'new', name: 'Астеролин', originalName: 'Астеролин', form: 'Таблетка', packageDose: '5 мг',
  source: 'Астеролин 5 мг', initialUnit: 'шт.', checked: false,
};
const saved: Medication = {
  id: 'saved', cabinetId: 'demo', name: 'АСТЕРОЛИН®', form: 'Таблетка', packageDose: '5.00mg',
  category: null, barcode: null, createdAt: '2026-01-01',
};
const lookup = createPrescriptionLookup([row.name], [[row.name, 'Таблетки', '5 мг']]);

test('Пометка на другом листе блокирует повторное добавление по названию или варианту в скобках', () => {
  for (const text of ['Отменить Астеролин®', 'Аллергия:\nАСТЕРОЛИН\nНазначения:\nСирол', 'Астеролин\nне\nпринимать']) {
    const restricted = restrictionLookup([row.source, text]);
    const check = checkRow(row, [], [], restricted);
    assert.ok(check.restricted);
    assert.match(check.block, /странице 2/);
    assert.ok(checkRow({ ...row, name: 'Другое', aliases: [row.name] }, [], [], restricted).restricted);
    assert.ok(checkRow({ ...row, name: 'Другое', aliases: ['Другое'] }, [], [], restricted).restricted);
    for (const name of ['Сирол', 'Астеролин-Х', 'Астерол', 'Астеролин2']) {
      assert.equal(checkRow({ ...row, name }, [], [], restricted).block, '');
    }
  }
});

test('Поврежденная дозировка и незаполненные обязательные поля блокируют выбор', () => {
  for (const fields of [{ name: ' ' }, { form: '' }, ...['05 мг', '0, 5 мг', '50 мг/'].map(packageDose => ({ packageDose }))]) {
    const draft = { ...row, ...fields };
    assert.ok(checkRow(draft, [], []).block);
    assert.equal(checkMatch(draft, lookup, false).state, 'missing');
  }
  for (const fields of [{ name: '®™' }, { name: 'А'.repeat(151) }, { packageDose: '1'.repeat(81) }]) {
    assert.ok(checkRow({ ...row, ...fields }, [], []).block);
  }
  const noDose = { ...row, packageDose: '' };
  assert.equal(checkRow(noDose, [], []).block, '');
  assert.equal(checkMatch(noDose, lookup, false).state, 'review');
});

test('Точный дубль блокируется в аптечке и среди выбранных строк, сама строка не мешает', () => {
  const other = { ...row, id: 'other' };
  const inCabinet = checkRow(row, [saved], []);
  assert.ok(inCabinet.duplicate);
  assert.match(inCabinet.block, /аптечке/);
  const selected = checkRow(row, [], [{ ...other, checked: true }]);
  assert.ok(selected.duplicate);
  assert.match(selected.block, /выбран/);
  assert.equal(checkRow(row, [], [{ ...row, checked: true }, other]).block, '');
  for (const fields of [{ packageDose: '5 мкг' }, { packageDose: '15 мг' }, { form: 'Капсула' }]) {
    assert.equal(checkRow({ ...row, ...fields }, [saved], []).block, '');
  }
});

test('Подтверждение отдельной карточки привязано к набору совпадений и не снимает запрет точного дубля', () => {
  const draft = { ...row, packageDose: '' };
  const other = { ...saved, id: 'other', packageDose: '15 мг' };
  const result = checkRow(draft, [saved, other], []);
  assert.ok(result.block && result.fingerprint);
  assert.match(result.warning ?? '', /В аптечке/);
  const accepted = { ...draft, separate: result.fingerprint };
  assert.equal(checkRow(accepted, [other, saved], []).block, '');
  assert.ok(checkRow(accepted, [saved, { ...other, packageDose: '20 мг' }], []).block);
  assert.ok(checkRow(accepted, [saved, other, { ...saved, id: 'exact', packageDose: null }], []).duplicate);
  const inList = checkRow(draft, [], [{ ...row, id: 'next', checked: true }]);
  assert.match(inList.warning ?? '', /В списке/);
  assert.ok(inList.block);
});

test('Для подтверждения требуется совпадение названия, формы и дозировки без признаков ошибки', () => {
  assert.equal(checkMatch(row, lookup, false).state, 'match');
  assert.equal(checkMatch(row, lookup, true).state, 'review');
  assert.equal(checkMatch(row, null, false).state, 'review');
  assert.equal(checkMatch(row, createPrescriptionLookup([row.name]), false).state, 'review');
  const band = { top: 0.1, bottom: 0.2, uncertain: false, uncertainDigits: false };
  for (const fields of [
    { form: 'Капсула' }, { packageDose: '15 мг' }, { caution: 'Проверьте' }, { previous: 'Астеролит' },
    { band: { ...band, uncertain: true } }, { band: { ...band, uncertainDigits: true } },
  ]) {
    assert.equal(checkMatch({ ...row, ...fields }, lookup, false).state, 'review');
  }
});

test('Похожее название требует сверки даже при полном совпадении, опечатка дает только подсказку', () => {
  const ambiguous = createPrescriptionLookup([row.name, 'Астеролит'], [[row.name, 'Таблетки', '5 мг']]);
  const exact = checkMatch(row, ambiguous, false);
  assert.equal(exact.state, 'review');
  assert.equal(exact.exact, true);
  assert.deepEqual(exact.similar, ['Астеролит']);
  assert.deepEqual(exact.suggestions, []);
  const typo = checkMatch({ ...row, name: 'Астеролим' }, lookup, false);
  assert.equal(typo.state, 'review');
  assert.equal(typo.exact, false);
  assert.deepEqual(typo.suggestions, [row.name]);
});
