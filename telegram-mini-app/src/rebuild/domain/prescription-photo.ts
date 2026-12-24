export type CropArea = { left: number; top: number; right: number; bottom: number };
export const fullPage: CropArea = { left: 0, top: 0, right: 1, bottom: 1 };
export type PhotoLine = { text: string; top: number; bottom: number; uncertain: boolean; uncertainDigits: boolean };
export type PageGeometry = {
  width: number; height: number; scale: number; zoom: number; margin: number;
  slope?: (x: number, y: number) => number;
};

// Возвращаем границы строки на цветном оригинале, включая изгибы листа и небольшой запас.
export function photoBand(page: PageGeometry, y0: number, y1: number, radians: number) {
  const { margin, zoom, width, height, scale, slope } = page;
  const from = (y0 - margin) / zoom, to = (y1 - margin) / zoom;
  if (![from, to, radians].every(Number.isFinite) || to <= from || Math.abs(radians) > .18) return null;
  let upper = from, lower = to;
  if (slope) {
    for (const direction of [-1, 1]) {
      let a = from, b = to;
      for (let x = Math.floor(width / 2); x >= 0 && x < width; x += direction) {
        a += direction * slope(x * scale, a * scale);
        b += direction * slope(x * scale, b * scale);
        upper = Math.min(upper, a);
        lower = Math.max(lower, b);
      }
    }
  }
  const pad = Math.max(3, (to - from) * .25) + width * Math.abs(radians);
  const top = Math.max(0, (upper - pad) / height);
  const bottom = Math.min(1, (lower + pad) / height);
  return bottom > top ? { top, bottom } : null;
}

const compact = (text: string) => text.trim().replace(/\s+/g, ' ');

// Не подбираем фрагмент по похожему названию. При повторах или правке доступен весь лист.
export function locateSource(source: string, lines: PhotoLine[]) {
  if (!source || !lines.length) return;
  const pieces = source.split('\n').map(compact);
  const positions: number[] = [];
  for (const piece of pieces) {
    if (!piece) return;
    const matches: number[] = [];
    lines.forEach((line, i) => {
      const text = compact(line.text);
      for (let start = text.indexOf(piece); start >= 0; start = text.indexOf(piece, start + piece.length)) {
        const before = text.slice(0, start), after = text.slice(start + piece.length);
        if (/[\p{L}\d]$/u.test(before) || /^[\p{L}\d]/u.test(after)) continue;
        if (/[+/]\s*$/u.test(before) || /^\s*[+/]/u.test(after)) continue;
        if (/\d$/u.test(piece) && /^[.,]\d/u.test(after)) continue;
        if (/^\d/u.test(piece) && /\d[.,]$/u.test(before)) continue;
        matches.push(i);
      }
    });
    if (matches.length !== 1 || (positions.length && matches[0] !== positions.at(-1)! + 1)) return;
    positions.push(matches[0]);
  }
  const group = positions.map((i) => lines[i]);
  return {
    top: Math.min(...group.map((line) => line.top)), bottom: Math.max(...group.map((line) => line.bottom)),
    uncertain: group.some((line) => line.uncertain), uncertainDigits: group.some((line) => line.uncertainDigits),
  };
}

// Это предупреждение о читаемости, окончательный выбор остается у пользователя.
export function photoQuality(gray: Uint8Array, width: number, height: number) {
  if (Math.min(width, height) < 80 || Math.max(width, height) < 250) return 'На фото мало деталей. Попробуйте снять лист крупнее.';
  let dark = 0, edges = 0, changes = 0;
  for (let i = width; i < gray.length; i++) {
    if (gray[i] < 195) dark++;
    const delta = Math.max(Math.abs(gray[i] - gray[i - width]), i % width ? Math.abs(gray[i] - gray[i - 1]) : 0);
    if (delta > 42) edges++;
    if (delta > 8) changes++;
  }
  if (dark < gray.length * .0015 || dark > gray.length * .995 || changes < gray.length * .002) {
    return 'Текст плохо различим. Проверьте освещение и блики или выберите другое фото.';
  }
  if (edges < changes * .025) return 'Контуры размыты. Проверьте резкость или снимите лист заново.';
  return '';
}
