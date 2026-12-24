import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPrescriptionCatalog, buildPrescriptionNames, createPrescriptionLookup } from '../src/rebuild/domain/prescription-catalog.ts';

test('Справочник убирает повторы и пропускает непригодные для карточки записи', () => {
  const values = ['  ЛЮТАРИН ', 'Лютарин®', 'Лютарин', '«Ферликс»', '', '123', 'x'.repeat(151), 'Ритол \u2013 М'];
  const names = buildPrescriptionNames(values.values());
  assert.deepEqual(names, ['Лютарин', 'Ритол-М', 'Ферликс']);
  assert.equal(values[0], '  ЛЮТАРИН ');
  const lookup = createPrescriptionLookup(names);
  assert.ok(lookup.has('  Лютарин™'));
  assert.deepEqual(lookup('ритол - м'), { exact: true, suggestions: [] });
  assert.deepEqual(lookup(''), { exact: false, suggestions: [] });
});

test('Подсказка по опечатке и смешению алфавитов не становится точным совпадением', () => {
  const lookup = createPrescriptionLookup(['Астеролин', 'Лютарин', 'Ферликс']);
  for (const [query, expected] of [
    ['Лютрин', 'Лютарин'], ['Лютраин', 'Лютарин'], ['Лютаренн', ''], ['Лютаринн', 'Лютарин'],
    ['Фeрликc', 'Ферликс'], ['Остеролим', 'Астеролин'], ['Осторолим', ''],
  ]) {
    assert.equal(lookup.has(query), false);
    assert.deepEqual(lookup(query), { exact: false, suggestions: expected ? [expected] : [] }, query);
  }
});

test('Из вариантов остаются только ближайшие названия, максимум три', () => {
  const lookup = createPrescriptionLookup(['Астеролин', 'Астеролис', 'Астеролит', 'Астеролир', 'Устеролим']);
  assert.deepEqual(lookup('Астеролид').suggestions, ['Астеролин', 'Астеролир', 'Астеролис']);
  assert.deepEqual(lookup('Устеролив').suggestions, ['Устеролим']);
  assert.deepEqual(lookup('Астеролин'), { exact: true, suggestions: [] });
});

test('Цифры, суффиксы, короткие слова и составные названия не заменяются по сходству', () => {
  const lookup = createPrescriptionLookup(['Астир D3', 'Астир С', 'Сола', 'Лютарин+Тест', 'Лютарин 0,5', 'Астир-Ф']);
  for (const query of ['Астир D2', 'Астир D', 'Астир 0', 'Астир', 'Соли', 'Лютарин', 'Лютарин 5', 'Астир-Т']) {
    assert.deepEqual(lookup(query), { exact: false, suggestions: [] }, query);
  }
  assert.deepEqual(lookup('Люторин + Тест').suggestions, ['Лютарин+Тест']);
});

test('В индексе только неповторяющиеся сочетания из одной упаковки, без прочих полей', () => {
  const records = [
    { name: 'АСТЕРОЛИН', form: 'ТАБЛЕТКИ', dosage: '2,5 мг', manufacturer: 'Изготовитель' },
    { name: 'Астеролин', form: 'Таблетка', dosage: '2.5мг', code: '123' },
    { name: 'Астеролин', form: 'Капсулы', dosage: '10 мг' },
    { name: 'Лютарин', form: null, dosage: '10 мг' },
    { name: 'Лютарин', form: 'Капсулы', dosage: null },
  ];
  const { names, combinations } = buildPrescriptionCatalog(records.values());
  assert.deepEqual(names, ['Астеролин', 'Лютарин']);
  assert.deepEqual(combinations, [['Астеролин', 'таблетки', '2.5 мг'], ['Астеролин', 'капсулы', '10 мг']]);
  const lookup = createPrescriptionLookup(names, combinations);
  assert.equal(lookup.verify('Астеролин', 'Таблетка', '2,5 МГ'), 'match');
  assert.equal(lookup.verify('Астеролин', 'Капсула', '2,5 мг'), 'mismatch');
  assert.equal(lookup.verify('Астеролин', 'Таблетка', '10 мг'), 'mismatch');
  assert.equal(lookup.verify('Астеролин', 'Сироп', '10 мг'), 'mismatch');
  assert.equal(lookup.verify('Лютарин', 'Капсула', '10 мг'), 'unknown');
});

test('Цифры, единицы, порядок компонентов и знаменатель концентрации сохраняются', () => {
  const lookup = createPrescriptionLookup(['Астеролин'], [
    ['Астеролин', 'Сироп', '100 мг / 5 мл'],
    ['Астеролин', 'Таблетки', '20 мг + 0,5 мг'],
    ['Астеролин', 'Капли', '0.1 %'],
  ]);
  assert.equal(lookup.verify('АСТЕРОЛИН', 'Сироп', '100mg/5ml'), 'match');
  assert.equal(lookup.verify('Астеролин', 'Таблетка', '20мг+0.5 мг'), 'match');
  assert.equal(lookup.verify('Астеролин', 'Капли', '0,1%'), 'match');
  for (const dose of ['100мг', '100 мг/мл', '100 мкг/5 мл', '1 00 мг/5 мл', '20 мг/мл']) {
    assert.equal(lookup.verify('Астеролин', 'Сироп', dose), 'mismatch', dose);
  }
  for (const dose of ['20 мг', '0,5 мг + 20 мг', '20 мг + 5 мг']) {
    assert.equal(lookup.verify('Астеролин', 'Таблетка', dose), 'mismatch', dose);
  }
});

test('Частичная форма, неизвестное название и старый формат справочника не дают подтверждения', () => {
  const names = ['Астеролин'];
  const lookup = createPrescriptionLookup(names, [
    ['Астеролин', 'ТАБЛЕТКИ С ПРОЛОНГИРОВАННЫМ ВЫСВОБОЖДЕНИЕМ', '15 мг'],
    ['Астеролин', 'капли глазные', '1 %'],
  ]);
  assert.equal(lookup.verify('Астеролин', 'Таблетка', '15 мг'), 'unknown');
  assert.equal(lookup.verify('Астеролин', 'Капли', '1%'), 'unknown');
  assert.equal(lookup.verify('Астеролин', 'Капли глазные', '1%'), 'match');
  assert.equal(lookup.verify('Астеролин', 'Капли назальные', '1%'), 'mismatch');
  assert.equal(lookup.verify('Астеролим', 'Капли глазные', '1%'), 'unknown');
  assert.equal(lookup.verify('Астеролин', 'Капли глазные', ''), 'unknown');
  assert.equal(lookup.verify('Астеролин', '', '1%'), 'unknown');
  assert.equal(lookup.verify('Астеролин', 'Мазь или крем', '1%'), 'unknown');
  assert.equal(lookup.verify('Астеролин', 'Другая форма', '1%'), 'unknown');
  assert.equal(createPrescriptionLookup(names).verify('Астеролин', 'Капли глазные', '1%'), 'unknown');
});

test('Похожие точные названия показываются отдельно, без подмены цифр и без самого запроса', () => {
  const names = ['Астеролин', 'Астеролин 2', 'Астеролит', 'Астеролим', 'Астеролис', 'Астиролир'];
  const lookup = createPrescriptionLookup(names);
  assert.deepEqual(lookup('Астеролин'), { exact: true, suggestions: [] });
  assert.deepEqual(lookup.similar('Астеролин'), ['Астеролим', 'Астеролис']);
  assert.deepEqual(lookup.similar('АСТЕРОЛИН®'), ['Астеролим', 'Астеролис']);
  assert.deepEqual(lookup.similar('Астеролин 2'), []);
  assert.deepEqual(lookup.similar('Астиролир'), []);
  assert.deepEqual(lookup.similar('Астеролик'), []);
});
