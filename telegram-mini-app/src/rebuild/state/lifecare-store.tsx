import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { editedMedication, emptyData, makeId, type AddMedicationInput, type Cabinet, type CreateScheduleInput, type DoseRecord, type DoseStatus, type LifeCareData, type Medication, type MedicationPackage, type MedicationPatch, type MedicationSchedule } from '../domain/models';
import { normalizeDispensing } from '../domain/dispensing';
import { consumeStock, localDay, normalizeStockReminder, type StockReminder } from '../domain/stock';
import { createBrowserSyncStorage, readLegacyData } from '../domain/storage';
import { createTelegramSync, telegramSyncIdentity } from '../telegram-sync';
import { bindSyncEvents, createSyncController, type SyncSnapshot } from '../domain/sync-controller';
import { equal, mergeLifeCareData } from '../domain/sync-merge';
import { importPrescription, type PrescriptionRow } from '../domain/prescription-import';

type Store = {
  data: LifeCareData;
  isReady: boolean;
  sync: SyncSnapshot;
  deviceOnly: boolean;
  acceptServerCopy: () => Promise<void>;
  exportLocalCopy: () => void;
  legacyCopies: LifeCareData[];
  importLegacy: (index: number) => Promise<string | null>;
  exportLegacy: (index: number) => void;
  createCabinet: (name: string) => Promise<{ cabinet?: Cabinet; existing?: Cabinet; error?: string }>;
  addMedication: (input: AddMedicationInput, operationId?: string) => Promise<Medication>;
  addPrescription: (cabinetId: string, rows: PrescriptionRow[]) => Promise<void>;
  addPackage: (input: Omit<MedicationPackage, 'id' | 'createdAt'>, operationId?: string) => Promise<void>;
  updateMedication: (medicationId: string, patch: MedicationPatch) => Promise<void>;
  saveStockReminder: (medicationId: string, settings: StockReminder) => Promise<void>;
  deleteMedication: (medicationId: string) => Promise<void>;
  resetData: () => Promise<void>;
  saveSchedule: (input: CreateScheduleInput, scheduleId?: string) => Promise<MedicationSchedule>;
  doseStatus: (slotId: string) => DoseStatus;
  setDoseStatus: (input: Omit<DoseRecord, 'id' | 'completedAt' | 'status'> & { status: Exclude<DoseStatus, 'pending'> }) => Promise<{ ok: boolean; error?: string }>;
};

const LifeCareContext = createContext<Store | null>(null);
const deviceScope = import.meta.env.LIFECARE_SCANNER_LOCAL ? 'lifecare-scanner-demo-v1' : 'lifecare-device-only-v1';
const initialSnapshot = (): SyncSnapshot => ({
  data: emptyData(), status: 'loading', hydrated: false, remoteLoaded: false, pending: false, error: null, conflicts: [],
});
const normalized = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru-RU');

export function LifeCareProvider({ children }: { children: ReactNode }) {
  const [scope, setScope] = useState(() => telegramSyncIdentity()?.key ?? deviceScope);
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [legacyCopies, setLegacyCopies] = useState<LifeCareData[]>([]);
  const engine = useRef<ReturnType<typeof createSyncController> | null>(null);
  const identity = telegramSyncIdentity();
  const accountMatches = scope === (identity?.key ?? deviceScope);
  const data = useMemo(() => {
    if (!accountMatches) return emptyData();
    // Копии из синхронизации проверяем для отображения, не меняя исходные версии.
    const medications = snapshot.data.medications.map((item) => {
      if (item.dispensing == null) return item;
      const dispensing = normalizeDispensing(item.dispensing);
      return equal(dispensing, item.dispensing) ? item : { ...item, dispensing };
    });
    return { ...snapshot.data, medications };
  }, [accountMatches, snapshot.data]);
  const hasLocalWork = data.cabinets.length > 0 || snapshot.pending;
  const isReady = accountMatches && snapshot.hydrated && (!identity || snapshot.remoteLoaded || hasLocalWork);

  useEffect(() => {
    const current = telegramSyncIdentity();
    const controller = createSyncController({ storage: createBrowserSyncStorage(scope), transport: current?.key === scope ? createTelegramSync(current) : null });
    engine.current = controller;
    setSnapshot(controller.getSnapshot());
    const unsubscribe = controller.subscribe(() => setSnapshot(controller.getSnapshot()));
    const checkAccount = () => {
      const key = telegramSyncIdentity()?.key ?? deviceScope;
      if (key !== scope) {
        controller.dispose();
        setSnapshot(initialSnapshot());
        setScope(key);
      }
    };
    window.addEventListener('focus', checkAccount);
    window.addEventListener('online', checkAccount);
    document.addEventListener('visibilitychange', checkAccount);
    const unbind = bindSyncEvents(controller, { window, document });
    // Открытый экран также получает изменения с другого устройства.
    const retryTimer = window.setInterval(() => {
      checkAccount();
      if (document.visibilityState !== 'hidden') void controller.sync();
    }, 30_000);
    void controller.start();
    if (!import.meta.env.LIFECARE_SCANNER_LOCAL) void readLegacyData().then(setLegacyCopies);
    return () => {
      controller.dispose(); unsubscribe(); unbind(); window.clearInterval(retryTimer);
      window.removeEventListener('focus', checkAccount);
      window.removeEventListener('online', checkAccount);
      document.removeEventListener('visibilitychange', checkAccount);
    };
  }, [scope]);

  const update = useCallback(async (mutator: (current: LifeCareData) => LifeCareData) => {
    if (scope !== (telegramSyncIdentity()?.key ?? deviceScope)) throw new Error('Аккаунт изменился. Откройте приложение заново.');
    if (!engine.current) throw new Error('Дождитесь загрузки данных.');
    await engine.current.update(mutator);
  }, [scope]);
  const download = (value: unknown, filename: string) => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = filename; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  };
  const store = useMemo<Store>(() => ({
    data,
    isReady,
    sync: { ...snapshot, data },
    deviceOnly: scope === deviceScope,
    legacyCopies,
    async acceptServerCopy() { await engine.current?.acceptRemote(); },
    exportLocalCopy() { download(engine.current?.getEnvelope(), 'lifecare-copy.json'); },
    exportLegacy(index) { if (legacyCopies[index]) download(legacyCopies[index], 'lifecare-old-copy.json'); },
    async importLegacy(index) {
      const legacy = legacyCopies[index];
      if (!legacy || !engine.current) return 'Копия не найдена.';
      const current = engine.current.getSnapshot().data;
      const merged = mergeLifeCareData(emptyData(), current, legacy);
      if (merged.conflicts.length) return 'В копиях есть разные версии одних записей. Скачайте старую копию для сравнения. Данные не изменены.';
      await update(() => equal(current, merged.data) ? current : merged.data);
      return null;
    },
    async createCabinet(name) {
      const data = engine.current!.getSnapshot().data;
      const cleanName = name.trim().replace(/\s+/g, ' ');
      if (!cleanName) return { error: 'Введите название аптечки.' };
      const existing = data.cabinets.find((cabinet) => normalized(cabinet.name) === normalized(cleanName));
      if (existing) { await update((current) => current); return { existing }; }
      const cabinet: Cabinet = { id: makeId('cabinet'), name: cleanName, createdAt: new Date().toISOString() };
      await update((current) => ({ ...current, cabinets: [...current.cabinets, cabinet] }));
      return { cabinet };
    },
    async addMedication(input, operationId = makeId('medication')) {
      const existing = engine.current!.getSnapshot().data.medications.find((item) => item.id === operationId);
      if (existing) { await update((current) => current); return existing; }
      const medication: Medication = {
        id: operationId, cabinetId: input.cabinetId, name: input.name.trim(), category: input.category,
        form: input.form, packageDose: input.packageDose, barcode: input.barcode,
        dispensing: normalizeDispensing(input.dispensing), createdAt: new Date().toISOString(),
      };
      await update((current) => ({
        ...current,
        medications: [...current.medications, medication],
        packages: [...current.packages, { id: `${operationId}:package`, medicationId: medication.id, quantity: input.quantity, unit: input.unit, expiresOn: input.expiresOn, createdAt: new Date().toISOString() }],
      }));
      return medication;
    },
    async addPrescription(cabinetId, rows) {
      await update((current) => importPrescription(current, cabinetId, rows));
    },
    async addPackage(input, operationId = makeId('package')) {
      await update((current) => current.packages.some((item) => item.id === operationId) ? current : ({ ...current, packages: [...current.packages, { ...input, id: operationId, createdAt: new Date().toISOString() }] }));
    },
    async updateMedication(medicationId, patch) {
      await update((current) => {
        const target = current.medications.find((item) => item.id === medicationId);
        if (!target) throw new Error('Препарат больше не в аптечке.');
        const edited = editedMedication(target, patch, current);
        return { ...current, medications: current.medications.map((item) => item.id === medicationId ? edited : item) };
      });
    },
    async saveStockReminder(medicationId, settings) {
      const stockReminder = normalizeStockReminder(settings);
      if (scope === deviceScope) stockReminder.telegram = false;
      await update((current) => {
        if (!current.medications.some((item) => item.id === medicationId)) {
          throw new Error('Препарат больше не в аптечке.');
        }
        return {
          ...current,
          medications: current.medications.map((item) => item.id === medicationId ? { ...item, stockReminder } : item),
        };
      });
    },
    async deleteMedication(medicationId) {
      await update((current) => ({ ...current, medications: current.medications.filter((item) => item.id !== medicationId), packages: current.packages.filter((item) => item.medicationId !== medicationId), schedules: current.schedules.filter((item) => item.medicationId !== medicationId), doseRecords: current.doseRecords.filter((item) => item.medicationId !== medicationId) }));
    },
    async resetData() {
      await engine.current?.clearLocal();
    },
    async saveSchedule(input, scheduleId) {
      const data = engine.current!.getSnapshot().data;
      const currentSchedule = scheduleId ? data.schedules.find((item) => item.id === scheduleId) : undefined;
      const schedule: MedicationSchedule = { id: currentSchedule?.id ?? scheduleId ?? makeId('schedule'), medicationId: input.medicationId, frequency: input.frequency, startOn: input.startOn, endOn: input.endOn, weekdays: input.weekdays ?? [], intervalDays: input.intervalDays ?? null, activeDays: input.activeDays ?? null, restDays: input.restDays ?? null, active: true, createdAt: currentSchedule?.createdAt ?? new Date().toISOString(), times: input.times.map((time, index) => ({ id: currentSchedule?.times[index]?.id ?? makeId('time'), ...time })) };
      await update((current) => ({ ...current, schedules: current.schedules.filter((item) => item.id !== schedule.id).map((item) => item.medicationId === input.medicationId ? { ...item, active: false } : item).concat(schedule) }));
      return schedule;
    },
    doseStatus(slotId) {
      const record = data.doseRecords.find((item) => item.slotId === slotId);
      return record?.status ?? 'pending';
    },
    async setDoseStatus(input) {
      let error = '';
      await update((current) => {
        const existing = current.doseRecords.find((item) => item.slotId === input.slotId);
        if (existing?.status === input.status) return current;
        const records = existing ? current.doseRecords.map((item) => item.slotId === input.slotId ? { ...item, status: input.status, completedAt: new Date().toISOString() } : item) : [...current.doseRecords, { ...input, id: `dose:${input.slotId}`, completedAt: new Date().toISOString() }];
        if (input.status !== 'taken' || existing?.status === 'taken') return { ...current, doseRecords: records };
        const { available, packages } = consumeStock(current.packages, input, localDay());
        if (!packages) {
          error = `Недостаточно пригодного запаса. Доступно ${available} ${input.unit}.`;
          return current;
        }
        return { ...current, packages, doseRecords: records };
      });
      return error ? { ok: false, error } : { ok: true };
    },
  }), [data, isReady, snapshot, scope, legacyCopies, update]);

  return <LifeCareContext.Provider value={store}>{children}</LifeCareContext.Provider>;
}

export function useLifeCare() {
  const value = useContext(LifeCareContext);
  if (!value) throw new Error('useLifeCare must be used inside LifeCareProvider');
  return value;
}
