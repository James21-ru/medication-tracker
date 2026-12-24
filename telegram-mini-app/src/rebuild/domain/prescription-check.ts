import type { Medication } from './models.ts';
import { prescriptionConflict, prescriptionKey, unsafeDose, type PrescriptionRow } from './prescription-import.ts';
import type { createPrescriptionLookup } from './prescription-catalog.ts';
import type { PrescriptionItem, restrictionLookup } from './prescription.ts';
import type { locateSource } from './prescription-photo.ts';

export type Draft = PrescriptionItem & PrescriptionRow & {
  checked: boolean;
  originalName: string;
  previous?: string;
  separate?: string;
  band?: ReturnType<typeof locateSource>;
};

export function checkRow(row: Draft, cabinet: Medication[], otherRows: Draft[], restricted?: ReturnType<typeof restrictionLookup>) {
  const marker = restricted?.([row.name, ...(row.aliases ? [row.originalName, ...row.aliases] : [])]);
  if (marker) return {
    restricted: true,
    block: 'На странице ' + marker.page + ' название «' + marker.name + '» встречается в пометках об отмене или ограничениях. Проверьте исходный текст. Автодобавление недоступно.',
  };
  const invalid = !row.name.replace(/[®™]/gu, '').trim() || !row.form || row.name.length > 150 || row.packageDose.length > 80;
  if (invalid) return { block: 'Проверьте название и выберите форму.' };
  if (unsafeDose(row.packageDose)) return { block: 'Проверьте цифры и разделители по упаковке или очистите поле дозировки.' };
  const possible: string[] = [];
  let warning = '';
  for (const group of [cabinet, otherRows]) {
    for (const item of group) {
      if (item.id === row.id || item.form.toLowerCase().trim() !== row.form.toLowerCase().trim()) continue;
      const conflict = prescriptionConflict(item, row);
      if (conflict === 'exact') {
        if (group === cabinet) return { block: 'Такая карточка уже есть в аптечке.', duplicate: true };
        if ('checked' in item && item.checked) return { block: 'Такой препарат уже выбран.', duplicate: true };
      }
      if (conflict === 'possible') {
        const location = group === cabinet ? 'В аптечке' : 'В списке';
        const info = [item.name, item.form, item.packageDose || 'дозировка не указана'].join(' · ');
        warning ||= location + ' есть похожая карточка «' + info + '».';
        possible.push(item.id + prescriptionKey(item));
      }
    }
  }
  const fingerprint = possible.length ? JSON.stringify(possible.sort()) : undefined;
  return { warning, fingerprint, block: fingerprint && fingerprint !== row.separate ? 'Уточните, нужна ли отдельная карточка.' : '' };
}

export function checkMatch(row: Draft, lookup: ReturnType<typeof createPrescriptionLookup> | null, poorPhoto: boolean) {
  const match = lookup?.(row.name);
  const similar = match?.exact ? lookup!.similar(row.name) : [];
  const combination = lookup?.verify(row.name, row.form, row.packageDose);
  const unresolved = !row.name.trim() || !row.form || unsafeDose(row.packageDose);
  const uncertain = row.caution || row.previous || row.band?.uncertain || row.band?.uncertainDigits || poorPhoto;
  const full = combination === 'match' && !uncertain && !similar.length;
  const state = unresolved ? 'missing' : full ? 'match' : 'review';
  const note = !match ? 'Сверьте данные с упаковкой.' :
    !match.exact ? 'Точного совпадения названия в справочнике нет.' :
    combination === 'match' ? 'В справочнике есть упаковка с таким названием, формой и дозировкой.' :
    combination === 'mismatch' ? 'Название есть в справочнике, но форма или дозировка отличаются. Сверьте с упаковкой.' :
    'В справочнике найдено название. Сверьте форму и дозировку с упаковкой.';
  return { state, note, exact: match?.exact, similar, suggestions: match?.suggestions ?? [] };
}
