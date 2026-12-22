import { useEffect, useMemo, useState } from 'react';
import { cabinetDispensing } from '../domain/dispensing';
import { createCabinetCatalog, readGtin, type CabinetCards } from '../domain/medication-barcode';
import type { Medication } from '../domain/models';

const directory = import.meta.env.LIFECARE_BUNDLED_CATALOG ? `${import.meta.env.BASE_URL}catalog` : '';

export function useCabinetDispensing(medications: Medication[]): Medication[] {
  const [lookup] = useState(() => createCabinetCatalog(directory));
  const [cards, setCards] = useState<CabinetCards>(() => new Map());
  const gtins = useMemo(() => medications.map((item) => {
    if (!directory || typeof item.barcode !== 'string') return null;
    return readGtin(item.barcode);
  }), [medications]);
  // Поиск и сортировка не должны перезапускать загрузку одних и тех же кодов.
  const key = [...new Set(gtins.filter((code) => code !== null))].sort().join(',');

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const codes = key.split(',');
    let loading = false;
    async function load() {
      if (loading || controller.signal.aborted) return;
      loading = true;
      const matches = await lookup(codes, controller.signal);
      loading = false;
      if (!controller.signal.aborted) setCards(matches);
    }
    queueMicrotask(load);
    window.addEventListener('online', load);
    return () => {
      controller.abort();
      window.removeEventListener('online', load);
    };
  }, [key, lookup]);

  return useMemo(() => medications.map((item, index) => {
    const gtin = gtins[index];
    if (!gtin || !cards.has(gtin)) return item;
    const dispensing = cabinetDispensing(item, cards.get(gtin));
    return { ...item, dispensing };
  }), [medications, gtins, cards]);
}
