import assert from 'node:assert/strict';
import test from 'node:test';
import { locateSource, photoBand, photoQuality, type PhotoLine } from '../src/rebuild/domain/prescription-photo.ts';

const page = { width: 100, height: 200, scale: 1, zoom: 2, margin: 20 };

test('Границы строки учитывают поля, увеличение и края исходного фото', () => {
  assert.deepEqual(photoBand(page, 100, 140, 0), { top: 0.175, bottom: 0.325 });
  assert.equal(photoBand(page, 18, 32, 0)?.top, 0);
  assert.equal(photoBand(page, 400, 424, 0)?.bottom, 1);
  assert.equal(photoBand(page, 450, 480, 0), null);
  assert.equal(photoBand(page, 100, 100, 0), null);
  assert.equal(photoBand(page, 140, 100, 0), null);
  assert.equal(photoBand(page, NaN, 100, 0), null);
  assert.equal(photoBand(page, 100, 140, 0.3), null);
});

test('Наклон и изгиб расширяют полосу по обе стороны от строки', () => {
  const straight = photoBand(page, 100, 140, 0);
  assert.ok(straight);
  for (const band of [
    photoBand(page, 100, 140, -0.1),
    photoBand(page, 100, 140, 0.1),
    photoBand({ ...page, slope: () => 0.2 }, 100, 140, 0),
  ]) {
    assert.ok(band && band.top < straight.top && band.bottom > straight.bottom);
  }
});

const first: PhotoLine = { text: 'Астеролин  15 мг', top: 0.1, bottom: 0.2, uncertain: true, uncertainDigits: false };
const next: PhotoLine = { text: 'Строка 2', top: 0.21, bottom: 0.33, uncertain: false, uncertainDigits: true };

test('У последовательных строк объединяются границы и признаки сомнительного распознавания', () => {
  const lines = [first, next];
  assert.deepEqual(locateSource(' Астеролин 15 мг \n Строка  2 ', lines), {
    top: first.top, bottom: next.bottom, uncertain: true, uncertainDigits: true,
  });
  assert.deepEqual(locateSource('Строка 2', lines), {
    top: next.top, bottom: next.bottom, uncertain: false, uncertainDigits: true,
  });
});

test('При повторах, пропусках и перестановке строк привязка к фото снимается', () => {
  assert.equal(locateSource(first.text, [first, next, first]), undefined);
  assert.equal(locateSource(first.text, [{ ...first, text: first.text + ', ' + first.text }]), undefined);
  assert.equal(locateSource(first.text + '\n' + next.text, [first, { ...first, text: 'Пропуск' }, next]), undefined);
  assert.equal(locateSource(next.text + '\n' + first.text, [first, next]), undefined);
  assert.equal(locateSource('Астеролин 25 мг', [first]), undefined);
  assert.equal(locateSource('', [first]), undefined);
  assert.equal(locateSource(first.text, []), undefined);
});

test('Нельзя принять часть названия или числа за исходную строку', () => {
  assert.equal(locateSource('5 мг', [first]), undefined);
  assert.equal(locateSource('Астеролин 1', [first]), undefined);
  for (const dose of ['1,5 мг', '1.5 мг']) {
    const decimal = { ...first, text: 'Астеролин ' + dose };
    assert.equal(locateSource('5 мг', [decimal]), undefined);
    assert.equal(locateSource('Астеролин 1', [decimal]), undefined);
    assert.ok(locateSource(decimal.text, [decimal]));
  }
  assert.equal(locateSource('Астеролин 5 мг', [{ ...first, text: 'МакроАстеролин 5 мг' }]), undefined);
  for (const suffix of ['/мл', ' / 5 мл', ' + 5 мг']) {
    assert.equal(locateSource(first.text, [{ ...first, text: first.text + suffix }]), undefined);
  }
  assert.ok(locateSource('Астеролин 15 мг', [{ ...first, text: '• Астеролин 15 мг' }]));
});

test('Оценка качества отличает маленький снимок, засветку, темноту, слабые контуры и резкий текст', () => {
  const width = 320, height = 240;
  const gray = new Uint8Array(width * height);
  assert.match(photoQuality(new Uint8Array(60 * height), 60, height), /мало деталей/);
  for (const value of [0, 255]) {
    assert.match(photoQuality(gray.fill(value), width, height), /освещение/);
  }
  const stripes = (ink: number) => gray.map((_, i) => i % 16 < 8 ? ink : 206);
  assert.match(photoQuality(stripes(174), width, height), /размыты/);
  assert.equal(photoQuality(stripes(20), width, height), '');
});
