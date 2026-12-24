import { useId, useRef, useState } from 'react';
import type { Medication } from './domain/models';
import { useLifeCare } from './state/lifecare-store';
import { amountText, isStockAmount, localDay } from './domain/stock';
import { Sheet } from './ui/sheet';
import { expiryDateToIso, formatExpiryDate } from './date-input';

export function AddPackageSheet({ medication, unit, onClose, onSaved }: {
  medication: Medication; unit: string; onClose: () => void; onSaved: () => void;
}) {
  const { addPackage, data } = useLifeCare();
  const formId = useId();
  const today = localDay();
  const cabinet = data.cabinets.find((item) => item.id === medication.cabinetId);
  const current = data.packages
    .filter((pack) => pack.medicationId === medication.id && pack.unit === unit && (!pack.expiresOn || pack.expiresOn >= today))
    .reduce((sum, pack) => sum + pack.quantity, 0);
  const [quantity, setQuantity] = useState('');
  const [expiresOn, setExpiresOn] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const savingRef = useRef(false);
  const [operationId] = useState(() => `package-${crypto.randomUUID()}`);
  const raw = quantity.trim().replace(',', '.');
  const amount = Number(raw);
  const valid = /^(?:\d+|\d*\.\d{1,6})$/.test(raw) && amount > 0 && isStockAmount(amount);
  const save = async () => {
    if (savingRef.current) return;
    if (!valid) { setError('Укажите количество больше нуля, до шести знаков после запятой.'); return; }
    const expiryDate = expiresOn ? expiryDateToIso(expiresOn) : null;
    if (expiresOn && !expiryDate) { setError('Укажите срок в формате ДД.ММ.ГГ или ДД.ММ.ГГГГ.'); return; }
    if (expiryDate && expiryDate < today) { setError('Срок годности уже истек. Проверьте дату на упаковке.'); return; }
    savingRef.current = true; setSaving(true); setSubmitted(true); setError('');
    try {
      await addPackage({ medicationId: medication.id, quantity: amount, unit, expiresOn: expiryDate }, operationId);
      onSaved();
    } catch (reason) { setError(`${reason instanceof Error ? reason.message : 'Не удалось сохранить упаковку.'} Повтор сохранит те же данные.`); }
    finally { savingRef.current = false; setSaving(false); }
  };
  return <Sheet title="Добавить упаковку" onClose={() => { if (!savingRef.current) onClose(); }}
    footer={<button className="lc-primary-button" type="submit" form={formId} disabled={saving}>
      {saving ? 'Сохраняем...' : 'Добавить упаковку'}
    </button>}>
    <form id={formId} className="lc-package-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <p className="lc-eyebrow">{cabinet?.name}</p>
      <h2>{medication.name}</h2>
      <p>{[medication.form, medication.packageDose].filter(Boolean).join(' · ')}</p>
      <label className="lc-field">Сколько добавить, {unit}
        <input disabled={saving || submitted} aria-label="Количество в упаковке" inputMode="decimal" value={quantity}
          onChange={(event) => { setQuantity(event.target.value); setError(''); }} placeholder="Например, 20" />
      </label>
      <div className="lc-refill-preview" aria-live="polite">
        {medication.initialUnit && !data.packages.some((pack) => pack.medicationId === medication.id)
          ? <span>Первая упаковка</span> : <span>Сейчас <b>{amountText(current, unit)}</b></span>}
        {valid && <span>Станет <b>{amountText(current + amount, unit)}</b></span>}
      </div>
      <label className="lc-field">Срок годности <small>Необязательно</small>
        <input disabled={saving || submitted} aria-label="Срок годности" value={expiresOn}
          onChange={(event) => { setExpiresOn(formatExpiryDate(event.target.value)); setError(''); }}
          placeholder="ДД.ММ.ГГ" inputMode="numeric" autoComplete="off" maxLength={10} />
      </label>
      {error && <p className="lc-form-error" role="alert">{error}</p>}
    </form>
  </Sheet>;
}
