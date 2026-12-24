import type { PrescriptionItem } from './prescription.ts';

// Показываем только дословные фрагменты. По разовой дозе и частоте не вычисляем время приема.
const fragment = /(?:^|[\s(,;])((?:по\s+)?(?:\d+(?:[.,/]\d+)?\s*(?:мкг|мг|г|мл|ме|ед|mg|mcg|ml|кап(?:с|ли|ель)?\.?|таб(?:л|летк[уие]|леток)?\.?)|\d{1,2}\s*(?:раза?|р\.?)\s*(?:в\s+|\/\s*)(?:день|сутки|сут\.?|д\.?)|(?:каждые\s+)?\d{1,3}\s*(?:дня|дней|день|недел[юиь]|час(?:а|ов)?)|(?:[01]?\d|2[0-3]):[0-5]\d|утром|вечером|на ночь))(?=$|[\s,.;)\-\u2013\u2014])/giu;

export function prescriptionFragments(item: PrescriptionItem): { text: string; highlight: boolean }[] {
  const { source, instructions } = item;
  const start = instructions ? source.lastIndexOf(instructions) : -1;
  if (!instructions || start < 0) return [{ text: source, highlight: false }];
  const parts = [];
  let cursor = 0;
  for (const part of instructions.matchAll(fragment)) {
    const text = part[1];
    const index = start + part.index! + part[0].length - text.length;
    if (cursor < index) parts.push({ text: source.slice(cursor, index), highlight: false });
    parts.push({ text, highlight: true });
    cursor = index + text.length;
  }
  if (cursor < source.length) parts.push({ text: source.slice(cursor), highlight: false });
  return parts;
}
