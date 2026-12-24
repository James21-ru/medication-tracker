import { createPrescriptionLookup } from './domain/prescription-catalog';
import type { PrescriptionItem } from './domain/prescription';

export type PrescriptionLookup = ReturnType<typeof createPrescriptionLookup>;
let available: PrescriptionLookup | null = null;

// Загружается только общий словарь. Строки назначения и поисковые запросы остаются в памяти.
export async function loadPrescriptionLookup(signal: AbortSignal): Promise<PrescriptionLookup | null> {
  if (available) return available;
  const url = new URL(`${import.meta.env.BASE_URL}ocr/names.json`, document.baseURI);
  if (url.origin !== location.origin || signal.aborted) return null;
  const controller = new AbortController();
  const stop = () => controller.abort();
  const timeout = setTimeout(stop, 4000);
  signal.addEventListener('abort', stop, { once: true });
  try {
    const response = await fetch(url, { signal: controller.signal, mode: 'same-origin', redirect: 'error', credentials: 'omit' });
    if (!response.ok) return null;
    const payload = await response.json();
    const names = Array.isArray(payload) ? payload : payload?.names;
    if (!Array.isArray(names) || !names.length || !names.every((name) => typeof name === 'string')) return null;
    const combinations = payload.combinations;
    const valid = Array.isArray(combinations) && combinations.every((row) =>
      Array.isArray(row) && row.length === 3 && row.every((field) => typeof field === 'string'));
    available = createPrescriptionLookup(names, valid ? combinations : []);
    return available;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', stop);
  }
}

export function rereadName(item: PrescriptionItem, variants: Map<string, string>) {
  const variant = variants.get(item.source.split('\n')[0]);
  // Повторное чтение касается только отдельного индекса в названии.
  if (variant && /\s\d$/u.test(item.name) && item.name.slice(0, -1) === variant.slice(0, -1)) {
    return { name: variant, previous: item.name };
  }
  return { name: item.name };
}

export function unassignedLines(text: string, rows: { source: string }[]) {
  const lines = text.split(/[\r\n;]+/).map((line) => line.trim());
  for (const row of rows) {
    for (const part of row.source.split('\n').map((line) => line.trim()).filter(Boolean)) {
      const exact = lines.indexOf(part);
      if (exact >= 0) { lines[exact] = ''; continue; }
      const split = lines.findIndex((line) => line.includes(part));
      if (split >= 0) lines[split] = lines[split].replace(part, '').trim();
    }
  }
  return lines.filter((line) => /[\p{L}\d]/u.test(line));
}
