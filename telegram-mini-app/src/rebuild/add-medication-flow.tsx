import { useEffect, useRef, useState } from 'react';
import type { Cabinet, Medication } from './domain/models';
import { isStockAmount } from './domain/stock';
import { dispensingFromCatalog, matchesIdentity, sameIdentity, type Dispensing } from './domain/dispensing';
import {
  hasPackageEdits, lookupMedication, manualStock, medicationDraft, medicationForms, packageSize,
  type MedicationDraft, type MedicationScan,
} from './domain/medication-barcode';
import { BarcodeScanner } from './barcode-scanner';
import { PrescriptionSheet } from './prescription-sheet';
import { requestCamera, stopCamera } from './scanner-camera';
import { expiryDateToIso, formatExpiryDate } from './date-input';
import { useLifeCare } from './state/lifecare-store';
import { DispensingDetails, DispensingField } from './ui/dispensing';
import { Icon } from './ui/icons';
import { Sheet } from './ui/sheet';
import { SheetPresence } from './ui/sheet-presence';

const messages = {
  loading: 'Ищем препарат в справочнике…',
  disabled: 'Справочник не подключен. Заполните карточку вручную.',
  unavailable: 'Справочник недоступен. Повторите поиск или заполните карточку вручную.',
  invalid: 'Справочник отклонил код. Проверьте цифры на упаковке.',
  not_found: 'Код не найден среди действующих записей. Заполните карточку вручную.',
  ambiguous: 'Коду соответствует несколько препаратов. Заполните карточку вручную.',
};

function ScanResult({ scan, mismatch, apply, clear }: { scan: MedicationScan; mismatch: boolean; apply: () => void; clear: () => void }) {
  const { result } = scan;
  const size = packageSize(scan);
  return <div className="lc-barcode-value" role="status">
    <span>GTIN {scan.gtin}</span>
    {result.status === 'found' ? <>
      <strong>{result.medication.package || result.medication.name}</strong>
      {size && <span>В полной упаковке <b>{size.quantity.replace('.', ',')} {size.unit}</b></span>}
      <DispensingDetails value={dispensingFromCatalog(result.medication)} />
      {result.medication.form && <span>{result.medication.form.toLocaleLowerCase('ru-RU')}</span>}
      {!result.medication.package && result.medication.dosage && <span>{result.medication.dosage}</span>}
      {result.medication.manufacturer && <span>{result.medication.manufacturer}</span>}
      {result.medication.registration_number && <span>РУ {result.medication.registration_number}</span>}
      <span>Сверьте данные с упаковкой.</span>
      {(!scan.autofill || mismatch) && <>
        {!scan.autofill && <span>Чтобы оставить введенные данные, уберите код.</span>}
        <button className="lc-scan-button" onClick={apply}>Использовать данные упаковки</button>
      </>}
    </> : <span>{messages[result.status]}</span>}
    <button className="lc-text-button" onClick={clear}>Убрать код</button>
  </div>;
}

export function AddMedicationFlow({ cabinet, onClose, onAdded, onImported }: {
  cabinet: Cabinet; onClose: () => void; onAdded?: (medication: Medication) => void; onImported?: () => void;
}) {
  const { addMedication } = useLifeCare();
  const [step, setStep] = useState<0 | 1 | 2 | 3>(0);
  const [manual, setManual] = useState<Partial<MedicationDraft>>({});
  const [note, setNote] = useState<Dispensing | null>(null);
  const [scan, setScan] = useState<MedicationScan | null>(null);
  const [replacement, setReplacement] = useState<string | null>(null);
  const card = scan?.autofill && scan.result.status === 'found' ? scan.result.medication : null;
  const entered = medicationDraft(scan, manual);
  const mismatch = !!card && !matchesIdentity(card, entered);
  const linked = mismatch ? null : scan;
  const dispensing = (card && !mismatch ? dispensingFromCatalog(card) : null) ?? note;
  // При смене препарата сохраняем ручной остаток, но убираем подсказки от старой упаковки.
  const draft = mismatch ? { ...entered, quantity: manual.quantity ?? '', unit: manual.unit ?? 'шт.' } : entered;
  const size = linked?.autofill ? packageSize(linked) : null;
  const pending = scan?.result.status === 'loading' ? scan.gtin : null;
  const needsChoice = scan?.result.status === 'found' && !scan.autofill;
  const forms = medicationForms(scan?.result.status === 'found' ? scan.result.medication.form?.trim() ?? '' : draft.form);
  const [error, setError] = useState('');
  const [camera, setCamera] = useState<ReturnType<typeof requestCamera> | null>(null);
  const [prescription, setPrescription] = useState(false);
  // Запрашиваем камеру при нажатии, до загрузки распознавателя.
  const startScanner = () => setCamera(requestCamera());
  useEffect(() => {
    if (camera) return () => { void camera.then(stopCamera); };
  }, [camera]);
  const [saving, setSaving] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const savingRef = useRef(false);
  const [operationId] = useState(() => `medication-${crypto.randomUUID()}`);
  useEffect(() => {
    if (!pending) return;
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4_000);
    const catalog = import.meta.env.LIFECARE_BUNDLED_CATALOG ? `${import.meta.env.BASE_URL}catalog` : undefined;
    void lookupMedication(import.meta.env.VITE_CATALOG_API_BASE_URL, pending, controller.signal, catalog).then((result) => {
      if (active) setScan((current) => current?.gtin === pending ? { ...current, result } : current);
    });
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [pending]);

  const search = (gtin: string, edits: Partial<MedicationDraft>) => {
    const autofill = !edits.name?.trim() && !edits.form && !edits.packageDose?.trim();
    setNote(null);
    setManual(autofill ? manualStock(edits) : edits);
    setScan({ gtin, result: { status: 'loading' }, autofill });
    setReplacement(null);
  };
  const detect = (gtin: string) => {
    setCamera(null);
    setError('');
    if (scan?.gtin !== gtin && hasPackageEdits(manual)) {
      setReplacement(gtin);
      return;
    }
    search(gtin, manual);
  };
  const update = (patch: Partial<MedicationDraft>) => {
    if (!sameIdentity(draft, { ...draft, ...patch })) setNote(null);
    setManual((current) => ({ ...current, ...patch }));
    if (pending) setScan((current) => current && { ...current, autofill: false });
    setError('');
  };
  const back = () => { setError(''); setStep((current) => Math.max(0, current - 1) as 0 | 1 | 2); };
  const next = async () => {
    if (savingRef.current || pending || needsChoice || replacement) return;
    if (step === 0) {
      if (!draft.name.trim()) { setError('Введите название препарата.'); return; }
      setStep(1);
      return;
    }
    if (step === 1) {
      if (!draft.form) { setError('Выберите форму препарата.'); return; }
      setStep(2);
      return;
    }
    if (!draft.quantity.trim() || !isStockAmount(Number(draft.quantity))) {
      setError('Укажите ноль или положительное число, до шести знаков после запятой.');
      return;
    }
    if (draft.expiresOn && !expiryDateToIso(draft.expiresOn)) { setError('Введите существующую дату в формате ДД.ММ.ГГ или ДД.ММ.ГГГГ.'); return; }
    savingRef.current = true; setSaving(true); setSubmitted(true); setError('');
    try {
      const medication = await addMedication({
        cabinetId: cabinet.id, name: draft.name.trim(), category: null, form: draft.form,
        packageDose: draft.packageDose.trim() || null, dispensing,
        barcode: linked && linked.result.status !== 'invalid' ? linked.gtin : null,
        quantity: Number(draft.quantity), unit: draft.unit, expiresOn: draft.expiresOn ? expiryDateToIso(draft.expiresOn) : null,
      }, operationId);
      if (onAdded) { onAdded(medication); return; }
      setStep(3);
    } catch (reason) { setError(`${reason instanceof Error ? reason.message : 'Не удалось сохранить препарат.'} Повтор сохранит те же данные.`); }
    finally { savingRef.current = false; setSaving(false); }
  };
  const codeWarning = mismatch && <div className="lc-dispensing-change" role="status">
    Данные отличаются от справочника. Препарат сохранится без привязки к штрихкоду.
  </div>;
  const footer = replacement ? <div className="lc-flow-actions">
    <button className="lc-secondary-button" onClick={() => setReplacement(null)}>Отмена</button>
    <button className="lc-primary-button" onClick={() => search(replacement, {})}>Сменить упаковку</button>
  </div> : step === 3
    ? <button className="lc-primary-button" onClick={onClose}>Готово</button>
    : <div className="lc-flow-actions">
      {step > 0 ? <button className="lc-secondary-button" disabled={saving || submitted} onClick={back}>Назад</button> : null}
      <button className="lc-primary-button" disabled={saving || !!pending || needsChoice} onClick={() => void next()}>
        {saving ? 'Сохраняем...' : step === 2 ? 'Сохранить препарат' : 'Продолжить'}
      </button>
    </div>;

  return <><Sheet stepKey={step} title={step === 3 ? 'Препарат добавлен' : 'Новый препарат'} onClose={() => { if (!savingRef.current) onClose(); }} footer={footer}>
    {replacement ? <section className="lc-flow lc-flow--compact">
      <h3>Сменить упаковку?</h3>
      <p>Для нового кода {replacement} откроется чистая карточка. Введенные данные, включая остаток и срок годности, будут сброшены.</p>
    </section> : step === 0 ? <section className="lc-flow lc-flow--compact">
      <p className="lc-eyebrow">НОВЫЙ ПРЕПАРАТ</p><h3>Как называется препарат?</h3>
      <label className="lc-field lc-field--name">
        <input disabled={saving || submitted} aria-label="Название препарата" value={draft.name} onChange={(event) => update({ name: event.target.value })} placeholder="Например, Ибупрофен" />
      </label>
      <div className="lc-entry-methods">
        <button type="button" onClick={startScanner} aria-haspopup="dialog">
          <span><Icon name="barcode" width={22} height={22} /></span>
          {scan ? 'Сканировать снова' : 'Сканировать штрихкод'}
          <Icon name="chevron" width={18} height={18} />
        </button>
        {!scan && !draft.name.trim() && !hasPackageEdits(manual) && <button type="button" onClick={() => setPrescription(true)} aria-haspopup="dialog">
          <span><Icon name="document" width={21} height={21} /></span>
          Фото назначения
          <Icon name="chevron" width={18} height={18} />
        </button>}
      </div>
      {codeWarning}
      {scan && <ScanResult scan={scan} mismatch={mismatch} clear={() => { setNote(null); setScan(null); setError(''); }} apply={() => {
        setNote(null);
        setManual(manualStock(manual));
        setScan({ ...scan, autofill: true });
        setError('');
      }} />}
      {error ? <p className="lc-form-error" role="alert">{error}</p> : null}
    </section> : null}
    {step === 1 ? <section className="lc-flow lc-flow--compact">
      <p className="lc-eyebrow">ОПИСАНИЕ ПРЕПАРАТА</p><h3>Форма и дозировка</h3>
      <p>Укажите данные с упаковки. Дозировку можно добавить позже.</p>
      <div className="lc-split-fields lc-split-fields--balanced">
        <label className="lc-field">Форма
          <select disabled={saving || submitted} value={draft.form} onChange={(event) => update({ form: event.target.value })}>
            {!draft.form && <option value="" disabled>Выберите форму</option>}
            {forms.map((item) => <option key={item}>{item}</option>)}
          </select>
        </label>
        <label className="lc-field">Дозировка <small>Необязательно</small>
          <input disabled={saving || submitted} value={draft.packageDose} onChange={(event) => update({ packageDose: event.target.value })} placeholder="400 мг" />
        </label>
      </div>
      {codeWarning}
      <DispensingField value={dispensing} onChange={setNote} disabled={saving || submitted} />
      {error ? <p className="lc-form-error" role="alert">{error}</p> : null}
    </section> : null}
    {step === 2 ? <section className="lc-flow lc-flow--compact">
      <p className="lc-eyebrow">ОСТАТОК В УПАКОВКЕ</p><h3>Количество и срок годности</h3>
      {codeWarning}
      {size
        ? <p>В полной упаковке <strong>{size.quantity.replace('.', ',')} {size.unit}</strong><br />Если упаковка открыта, укажите, сколько осталось.</p>
        : <p>Укажите, сколько препарата осталось в одной упаковке. Срок годности можно добавить позже.</p>}
      <div className="lc-split-fields lc-split-fields--balanced">
        <label className="lc-field">Количество
          <input disabled={saving || submitted} inputMode="decimal" value={draft.quantity}
            onChange={(event) => update({ quantity: event.target.value.replace(',', '.'), unit: draft.unit })} placeholder="0" />
        </label>
        <label className="lc-field">Единица
          <select disabled={saving || submitted} value={draft.unit} onChange={(event) => update({ unit: event.target.value })}>
            <option>шт.</option><option>мл</option><option>г</option>
          </select>
        </label>
      </div>
      <label className="lc-field">Срок годности <small>Необязательно</small>
        <input disabled={saving || submitted} value={draft.expiresOn}
          onChange={(event) => update({ expiresOn: formatExpiryDate(event.target.value) })}
          placeholder="ДД.ММ.ГГ" inputMode="numeric" autoComplete="off" maxLength={10} />
      </label>
      {error ? <p className="lc-form-error" role="alert">{error}</p> : null}
    </section> : null}
    {step === 3 ? <div className="lc-success"><div><Icon name="check" /></div><h3>{draft.name}</h3><p>{draft.form}{draft.packageDose ? ` · ${draft.packageDose}` : ''}</p><strong>Препарат добавлен в «{cabinet.name}»</strong><button className="lc-text-button" onClick={onClose}>Настроить прием позже</button></div> : null}
  </Sheet>
  <SheetPresence>{camera ? <BarcodeScanner camera={camera} retry={startScanner} onClose={() => setCamera(null)} onDetected={detect} /> : null}</SheetPresence>
  <SheetPresence>{prescription ? <PrescriptionSheet cabinet={cabinet} onClose={() => setPrescription(false)}
    onDone={onImported ?? onClose} onPick={onAdded ? (row) => {
      setManual({ name: row.name.trim(), form: row.form, packageDose: row.packageDose.trim(), unit: row.initialUnit });
      setNote(null);
      setError('');
      setPrescription(false);
      setStep(1);
    } : undefined} /> : null}</SheetPresence></>;
}
