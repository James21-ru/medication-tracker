import { useMemo, useRef, useState } from 'react';
import type { Cabinet, Medication } from './domain/models';
import { AddMedicationFlow } from './add-medication-flow';
import { ScheduleFlow } from './schedule-flow';
import { amountText, isStockUnit, occursOn, type StockOverview } from './domain/stock';
import { AddPackageSheet } from './add-package-sheet';
import { useLifeCare } from './state/lifecare-store';
import { EmptyState } from './ui/empty-state';
import { Icon } from './ui/icons';
import { Sheet } from './ui/sheet';
import { SheetPresence } from './ui/sheet-presence';

const key = (date: Date) => new Intl.DateTimeFormat('en-CA').format(date);
const addDays = (date: Date, offset: number) => { const result = new Date(date); result.setDate(result.getDate() + offset); return result; };
const dayLabel = (date: Date) => new Intl.DateTimeFormat('ru-RU', { weekday: 'short' }).format(date).replace('.', '').toUpperCase();
type PlannedDose = { slotId: string; medication: Medication; time: string; quantity: number; unit: string; date: string };

export function DosesScreen({ announce, stock }: { announce: (text: string) => void; stock: StockOverview }) {
  const { data, doseStatus, setDoseStatus } = useLifeCare();
  const [selected, setSelected] = useState(() => new Date());
  const [message, setMessage] = useState('');
  const [messageError, setMessageError] = useState(false);
  const [lastDose, setLastDose] = useState<PlannedDose | null>(null);
  const [refillOpen, setRefillOpen] = useState(false);
  const recent = data.medications.find((item) => item.id === lastDose?.medication.id);
  const reminder = recent && stock.reminders.find((item) => item.medication.id === recent.id);
  const showRefill = recent && lastDose && (messageError || reminder);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [selectMedicationOpen, setSelectMedicationOpen] = useState(false);
  const [cabinetPickerOpen, setCabinetPickerOpen] = useState(false);
  const [cabinetForMedication, setCabinetForMedication] = useState<Cabinet | null>(null);
  const [medicationForSchedule, setMedicationForSchedule] = useState<Medication | null>(null);
  const todayKey = key(new Date());
  const selectedKey = key(selected);
  const week = Array.from({ length: 7 }, (_, index) => addDays(new Date(), index - 3));
  const doses = useMemo<PlannedDose[]>(() => data.schedules.filter((schedule) => occursOn(schedule, selectedKey)).flatMap((schedule) => {
    const medication = data.medications.find((item) => item.id === schedule.medicationId);
    return medication ? schedule.times.map((time) => ({ slotId: [schedule.id, time.id, selectedKey].join(':'), medication, time: time.time, quantity: time.quantity, unit: time.unit, date: selectedKey })) : [];
  }).sort((left, right) => left.time.localeCompare(right.time)), [data, selectedKey]);
  const pending = doses.filter((dose) => doseStatus(dose.slotId) === 'pending');
  const nextDose = selectedKey === todayKey ? pending[0] : null;
  const setStatus = async (dose: PlannedDose, status: 'taken' | 'skipped') => {
    if (savingRef.current) return;
    setLastDose(null);
    savingRef.current = true; setSaving(true); setMessageError(false); setMessage('Сохраняем отметку...');
    try {
      const result = await setDoseStatus({ slotId: dose.slotId, medicationId: dose.medication.id, date: dose.date, time: dose.time, quantity: dose.quantity, unit: dose.unit, status });
      if (status === 'taken') setLastDose(dose);
      setMessageError(!result.ok);
      setMessage(result.ok ? (status === 'taken' ? `${dose.medication.name}: прием отмечен` : `${dose.medication.name}: прием пропущен`) : (result.error ?? 'Не удалось отметить прием.'));
    } catch (reason) {
      setMessageError(true);
      setMessage(reason instanceof Error ? reason.message : 'Не удалось сохранить отметку. Повторите попытку.');
    } finally { savingRef.current = false; setSaving(false); }
  };
  const selectNewMedicationCabinet = (cabinet: Cabinet) => { setCabinetPickerOpen(false); setCabinetForMedication(cabinet); };
  return <><section className="lc-doses-screen"><div className="lc-section-heading lc-section-heading--today"><div><p>{selectedKey === todayKey ? 'ПЛАН НА СЕГОДНЯ' : new Intl.DateTimeFormat('ru-RU', { month: 'long' }).format(selected).toUpperCase()}</p><h1>{selectedKey === todayKey ? 'Сегодня' : new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' }).format(selected)}</h1></div><span className="lc-day-progress">{doses.length - pending.length} / {doses.length}</span></div><div className="lc-week" role="list" aria-label="Выбор дня">{week.map((day) => <button key={key(day)} className={key(day) === selectedKey ? 'is-selected' : ''} onClick={() => { setSelected(day); setLastDose(null); setMessage(''); setMessageError(false); }}><small>{dayLabel(day)}</small><strong>{day.getDate()}</strong></button>)}</div>
    {message && <div className={`lc-action-message${messageError ? ' is-error' : ''}`} role="status">
      {message}
      {showRefill && <button className="lc-after-dose" onClick={() => setRefillOpen(true)}>
        <span>{!messageError && reminder ? reminder.forecast.quantity === 0 ? 'Запас закончился'
          : `Осталось ${amountText(reminder.forecast.quantity, reminder.forecast.unit)}` : recent.name}</span>
        <b>Пополнить</b>
      </button>}
    </div>}
    {nextDose ? <NextDose dose={nextDose} saving={saving} onStatus={setStatus} /> : null}{doses.length ? <><div className="lc-doses-summary"><span>{pending.length ? `Осталось ${pending.length} ${pending.length === 1 ? 'прием' : pending.length < 5 ? 'приема' : 'приемов'}` : 'План на день выполнен'}</span><strong>{doses.length - pending.length} из {doses.length}</strong><i><b style={{ width: `${((doses.length - pending.length) / doses.length) * 100}%` }} /></i></div><div className="lc-dose-list"><h2>{nextDose ? 'Остальные приемы' : 'Приемы на день'}</h2>{doses.filter((dose) => dose.slotId !== nextDose?.slotId).map((dose) => <DoseCard key={dose.slotId} dose={dose} saving={saving} status={doseStatus(dose.slotId)} onStatus={(status) => setStatus(dose, status)} />)}</div></> : <EmptyState icon="calendar" title="На этот день приемов нет" description="Создайте прием: выберите препарат и настройте удобный график." />}</section><button className="lc-doses-add" onClick={() => setSelectMedicationOpen(true)}><Icon name="plus" />Создать прием</button><SheetPresence>{selectMedicationOpen ? <MedicationPicker medications={data.medications} cabinets={data.cabinets} onClose={() => setSelectMedicationOpen(false)} onMedication={(medication) => { setSelectMedicationOpen(false); setMedicationForSchedule(medication); }} onNewMedication={() => { setSelectMedicationOpen(false); setCabinetPickerOpen(true); }} /> : null}</SheetPresence>
    <SheetPresence>{refillOpen && recent && lastDose ? <AddPackageSheet medication={recent} unit={lastDose.unit}
      onClose={() => setRefillOpen(false)} onSaved={() => {
        setRefillOpen(false); setLastDose(null);
        setMessage(messageError ? 'Упаковка добавлена. Прием пока не отмечен.' : 'Упаковка добавлена.');
        setMessageError(false);
      }} /> : null}</SheetPresence>
    <SheetPresence>{cabinetPickerOpen ? <CabinetPicker cabinets={data.cabinets} onClose={() => setCabinetPickerOpen(false)} onChoose={selectNewMedicationCabinet} /> : null}</SheetPresence>
    <SheetPresence>{cabinetForMedication ? <AddMedicationFlow cabinet={cabinetForMedication} onClose={() => setCabinetForMedication(null)} onAdded={(medication) => { setCabinetForMedication(null); setMedicationForSchedule(medication); }} /> : null}</SheetPresence>
    <SheetPresence>{medicationForSchedule ? <ScheduleFlow medication={medicationForSchedule}
      unit={data.packages.find((item) => item.medicationId === medicationForSchedule.id)?.unit
        ?? (isStockUnit(medicationForSchedule.initialUnit) ? medicationForSchedule.initialUnit : 'шт.')}
      onClose={() => setMedicationForSchedule(null)} onSaved={() => {
      setMedicationForSchedule(null);
      announce('График сохранен');
    }} /> : null}</SheetPresence></>;
}

function NextDose({ dose, saving, onStatus }: { dose: PlannedDose; saving: boolean; onStatus: (dose: PlannedDose, status: 'taken' | 'skipped') => Promise<void> }) {
  return <article className="lc-next-dose"><p>БЛИЖАЙШИЙ ПРИЕМ</p><time>{dose.time}</time><div><span className="lc-dose-card__icon"><Icon name="pill" /></span><section><h2>{dose.medication.name}</h2><small>{dose.quantity} {dose.unit} · {dose.medication.form.toLowerCase()}</small></section></div><button className="lc-primary-button" disabled={saving} onClick={() => void onStatus(dose, 'taken')}><Icon name="check" />Принять</button><button className="lc-subtle-button" disabled={saving} onClick={() => void onStatus(dose, 'skipped')}>Пропустить прием</button></article>;
}

function MedicationPicker({ medications, cabinets, onClose, onMedication, onNewMedication }: { medications: Medication[]; cabinets: Cabinet[]; onClose: () => void; onMedication: (medication: Medication) => void; onNewMedication: () => void }) {
  return <Sheet title="Создать прием" onClose={onClose} footer={cabinets.length ? <button className="lc-secondary-button" onClick={onNewMedication}><Icon name="plus" />Добавить новый препарат</button> : undefined}><div className="lc-dose-medication-choice"><p className="lc-eyebrow">ВСЕ АПТЕЧКИ</p><h2>Какой препарат принимать?</h2><p>Выберите препарат из списка.</p>{medications.length ? <div className="lc-choice-list">{medications.map((medication) => <button key={medication.id} onClick={() => onMedication(medication)}><span><strong>{medication.name}</strong><small>{cabinets.find((cabinet) => cabinet.id === medication.cabinetId)?.name ?? 'Аптечка'} · {medication.form.toLowerCase()}</small></span><Icon name="chevron" /></button>)}</div> : <EmptyState icon="pill" title="Препаратов пока нет" description="Добавьте препарат в аптечку, затем настройте прием." action={<button className="lc-primary-button" onClick={onNewMedication}>Добавить препарат</button>} />}</div></Sheet>;
}

function CabinetPicker({ cabinets, onClose, onChoose }: { cabinets: Cabinet[]; onClose: () => void; onChoose: (cabinet: Cabinet) => void }) {
  return <Sheet title="Новый препарат" onClose={onClose}><div className="lc-dose-medication-choice"><p className="lc-eyebrow">ВЫБОР АПТЕЧКИ</p><h2>Куда добавить препарат?</h2><p>После сохранения сразу настроим его прием.</p><div className="lc-choice-list">{cabinets.map((cabinet) => <button key={cabinet.id} onClick={() => onChoose(cabinet)}><span><strong>{cabinet.name}</strong><small>Добавить препарат в эту аптечку</small></span><Icon name="chevron" /></button>)}</div></div></Sheet>;
}

function DoseCard({ dose, status, saving, onStatus }: { dose: PlannedDose; status: 'pending' | 'taken' | 'skipped'; saving: boolean; onStatus: (value: 'taken' | 'skipped') => Promise<void> }) {
  return <article className={['lc-dose-card', 'lc-dose-card--' + status].join(' ')}><time>{dose.time}</time><div className="lc-dose-card__main"><div className="lc-dose-card__icon"><Icon name="pill" /></div><div><h2>{dose.medication.name}</h2><p>{dose.quantity} {dose.unit} · {dose.medication.form.toLowerCase()}</p>{status === 'pending' ? <div className="lc-dose-actions"><button disabled={saving} onClick={() => void onStatus('taken')}>Принять</button><button disabled={saving} onClick={() => void onStatus('skipped')}>Пропустить</button></div> : <strong>{status === 'taken' ? 'Принято' : 'Пропущено'}</strong>}</div></div></article>;
}
