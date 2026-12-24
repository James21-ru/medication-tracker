import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePrescription } from '../src/rebuild/domain/prescription.ts';
import { prescriptionFragments } from '../src/rebuild/domain/prescription-fragments.ts';

test('Частота, срок и время выделены в исходном тексте без пересчета в график', () => {
  const source = 'Лютарин по 1 таб. 2 раза в день 5 дней в 09:00';
  const [row] = parsePrescription(source);
  const parts = prescriptionFragments(row);
  assert.equal(parts.map(({ text }) => text).join(''), source);
  assert.deepEqual(parts.filter((v) => v.highlight).map((v) => v.text),
    ['по 1 таб.', '2 раза в день', '5 дней', '09:00']);
  assert.equal(row.packageDose, '');
});

test('Ошибочные символы остаются для сверки, без подстановки цифр', () => {
  const source = 'Марлин 1 таб, Зр/д рассасывать';
  const [row] = parsePrescription(source);
  const parts = prescriptionFragments(row);
  assert.equal(parts.map(({ text }) => text).join(''), source);
  assert.deepEqual(parts.filter((v) => v.highlight).map((v) => v.text), ['1 таб']);
});
