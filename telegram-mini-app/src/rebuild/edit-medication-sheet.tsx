import { useRef, useState } from 'react';
import { canEditInitialUnit, type Medication } from './domain/models';
import { isStockUnit, type StockUnit } from './domain/stock';
import { normalizeDispensing, sameIdentity, type Dispensing } from './domain/dispensing';
import { medicationForms } from './domain/medication-barcode';
import { useLifeCare } from './state/lifecare-store';
import { DispensingField } from './ui/dispensing';
import { Sheet } from './ui/sheet';

const categories = ['От боли и температуры', 'Простуда и кашель', 'Аллергия', 'Желудок и кишечник', 'Сердце и давление', 'Витамины и минералы', 'Без категории'];

export function EditMedicationSheet({ medication, onClose }: { medication: Medication; onClose: () => void }) {
  const { data, updateMedication } = useLifeCare();
  const canEditUnit = canEditInitialUnit(medication, data);
  const [unit, setUnit] = useState<StockUnit>();
  const forms = medicationForms(medication.form);
  const [draft, setDraft] = useState({ name: medication.name, form: medication.form, packageDose: medication.packageDose ?? '' });
  const { name, form, packageDose } = draft;
  const [category, setCategory] = useState(medication.category ?? 'Без категории');
  const [note, setNote] = useState<Dispensing | null | undefined>();
  const original = normalizeDispensing(medication.dispensing);
  const changed = !sameIdentity(medication, draft);
  const dispensing = !changed && (original?.source === 'grls' || note === undefined) ? original : note ?? null;
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const update = (patch: Partial<typeof draft>) => {
    const next = { ...draft, ...patch };
    if (!sameIdentity(draft, next)) setNote(null);
    setDraft(next);
    setError('');
  };
  const save = async () => {
    if (savingRef.current) return;
    if (!name.trim()) { setError('Введите название препарата.'); return; }
    savingRef.current = true; setSaving(true); setError('');
    try {
      await updateMedication(medication.id, {
        name, category: category === 'Без категории' ? null : category, form,
        packageDose: packageDose.trim() || null, dispensing,
        ...(canEditUnit && unit && unit !== medication.initialUnit ? { initialUnit: unit } : {}),
        catalogUnknown: !changed && !!medication.barcode && !original,
      });
      onClose();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось сохранить изменения. Повторите попытку.'); }
    finally { savingRef.current = false; setSaving(false); }
  };
  return <Sheet title="Изменить препарат" onClose={() => { if (!savingRef.current) onClose(); }}
    footer={<button className="lc-primary-button" disabled={saving} onClick={() => void save()}>{saving ? 'Сохраняем...' : 'Сохранить изменения'}</button>}>
    <div className="lc-edit-medication">
      <p className="lc-eyebrow">КАРТОЧКА ПРЕПАРАТА</p><h2>Основные данные</h2>
      <label className="lc-field">Название препарата
        <input disabled={saving} value={name} onChange={(event) => update({ name: event.target.value })} />
      </label>
      <label className="lc-field">Категория
        <select disabled={saving} value={category} onChange={(event) => setCategory(event.target.value)}>
          {categories.map((item) => <option key={item}>{item}</option>)}
        </select>
      </label>
      <label className="lc-field">Лекарственная форма
        <select disabled={saving} value={form} onChange={(event) => update({ form: event.target.value })}>
          {forms.map((item) => <option key={item}>{item}</option>)}
        </select>
      </label>
      <label className="lc-field">Дозировка на упаковке <small>Необязательно</small>
        <input disabled={saving} value={packageDose} onChange={(event) => update({ packageDose: event.target.value })} placeholder="Например, 400 мг" />
      </label>
      {canEditUnit ? <label className="lc-field">Единица учета
        <select disabled={saving} value={unit ?? medication.initialUnit} onChange={(event) => {
          if (isStockUnit(event.target.value)) { setUnit(event.target.value); setError(''); }
        }}>
          <option value="шт.">Штуки (шт.)</option>
          <option value="мл">Миллилитры (мл)</option>
          <option value="г">Граммы (г)</option>
        </select>
      </label> : unit && unit !== medication.initialUnit && <p className="lc-dispensing-change" role="status">
        У препарата появилась упаковка, график или отметка о приеме. Единица учета останется прежней ({medication.initialUnit}).
      </p>}
      {changed && medication.barcode && <div className="lc-dispensing-change" role="status">
        Данные препарата изменились. При сохранении привязка к штрихкоду будет удалена.
      </div>}
      <DispensingField value={dispensing} onChange={setNote} disabled={saving} />
      {error ? <p className="lc-form-error" role="alert">{error}</p> : null}
    </div>
  </Sheet>;
}
