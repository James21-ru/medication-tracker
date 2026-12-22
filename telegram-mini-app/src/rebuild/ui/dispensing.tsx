import { useId } from 'react';
import { dispensingLabel, manualDispensing, normalizeDispensing, type Dispensing } from '../domain/dispensing';
import './dispensing.css';

type Props = { value?: Dispensing | null };

export function DispensingBadge({ value, standalone = true }: Props & { standalone?: boolean }) {
  const entry = normalizeDispensing(value);
  const status = entry?.status ?? 'unknown';
  return <span className={`lc-dispensing-badge lc-dispensing-badge--${status}`}>
    {standalone && !entry ? 'Отпуск не указан' : dispensingLabel(status)}
    {standalone && entry?.source === 'manual' && ' · вручную'}
  </span>;
}

export function DispensingDetails({ value }: Props) {
  const entry = normalizeDispensing(value);
  return <div className="lc-dispensing-details">
    <span>Условия отпуска</span>
    <DispensingBadge value={entry} standalone={false} />
    <small>{entry?.source === 'grls'
      ? <>ГРЛС РФ на <time dateTime={entry.asOf}>{entry.asOf.split('-').reverse().join('.')}</time></>
      : entry?.source === 'manual' ? 'Личная пометка, добавлена вручную.' : 'Нет однозначных данных для этой упаковки.'}</small>
  </div>;
}

type FieldProps = Props & { disabled: boolean; onChange: (choice: Dispensing | null) => void };

export function DispensingField({ value, onChange, disabled }: FieldProps) {
  const hint = useId();
  const entry = normalizeDispensing(value);
  if (entry?.source === 'grls') return <DispensingDetails value={entry} />;
  return <div className="lc-dispensing-field">
    <label className="lc-field">Условия отпуска
      <select value={entry?.status ?? 'unknown'} disabled={disabled} aria-label="Условия отпуска" aria-describedby={hint}
        onChange={(event) => onChange(manualDispensing(event.target.value))}>
        {(['unknown', 'rx', 'otc'] as const).map((status) =>
          <option key={status} value={status}>{dispensingLabel(status)}</option>)}
      </select>
    </label>
    <small id={hint}>Личная пометка. Заполняется вручную по желанию.</small>
  </div>;
}
