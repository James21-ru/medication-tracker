import assert from 'node:assert/strict';
import test from 'node:test';
import { localContrast, documentSlopes, straightenLines } from '../src/rebuild/domain/document-lines.ts';

const width = 320, height = 240;
function sample(bend: number) {
  const page = new Uint8Array(width * height);
  for (let x = 0; x < width; x++) {
    const curve = Math.round(bend * Math.cos((x - width / 2) / 80));
    for (let y = 0; y < height; y++) {
      const ink = (y + curve + 24) % 24 < 3 && x % 9 < 7;
      page[y * width + x] = ink ? 28 : 150 + Math.floor(x / 4);
    }
  }
  return localContrast(page, width, height, 10);
}

test('Пустой лист, градиент освещения и ровные строки не требуют выравнивания', () => {
  assert.equal(documentSlopes(new Uint8Array(width * height).fill(255), width, height), null);
  assert.equal(documentSlopes(sample(0), width, height), null);
});

test('Восстанавливается общий уровень изогнутых строк, оригинал не меняется', () => {
  const ink = sample(15);
  const original = ink.slice();
  const slope = documentSlopes(ink, width, height);
  assert.ok(slope);
  const result = straightenLines(ink, width, height, 1, slope);
  const alignment = (page: Uint8Array) => {
    let score = 0;
    for (let y = 24; y < height - 24; y++) {
      let count = 0;
      for (let x = 0; x < width; x++) count += Number(page[y * width + x] < 128);
      score += count * count;
    }
    return score;
  };
  assert.deepEqual(ink, original);
  assert.ok(alignment(result) > 2 * alignment(ink));
});
