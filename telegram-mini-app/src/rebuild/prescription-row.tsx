import { useMemo } from 'react';
import { medicationForms } from './domain/medication-barcode';
import { prescriptionFragments } from './domain/prescription-fragments';
import type { PrescriptionRow } from './domain/prescription-import';
import { checkMatch, type checkRow, type Draft } from './domain/prescription-check';
import { isStockUnit, type StockUnit } from './domain/stock';
import type { PrescriptionLookup } from './prescription-review';
import { Icon } from './ui/icons';

export const defaultUnit = (form: string): StockUnit =>
  form === 'Раствор' || form === 'Сироп' || form === 'Капли' ? 'мл' : form === 'Мазь или крем' ? 'г' : 'шт.';

export type RowChange = Partial<PrescriptionRow & { separate: string | undefined }>;

export function ReviewRow({ item, index, issue, change, check, remove, single, lookup, compact, photo, viewPhoto }: {
  item: Draft; index: number; issue: ReturnType<typeof checkRow>; change: (patch: RowChange) => void;
  check: () => void; remove: () => void; single: boolean; lookup: PrescriptionLookup | null; compact: boolean;
  photo?: { url: string; ratio: number; quality: string }; viewPhoto?: () => void;
}) {
  const poor = !!photo?.quality;
  const match = useMemo(() => checkMatch(item, lookup, poor), [item, lookup, poor]);
  const aliases = item.aliases ? [...new Set([item.originalName, ...item.aliases])].filter((name) => name !== item.name) : [];
  const band = item.band;
  const state = issue.duplicate || (issue.block && !issue.warning) ? 'missing' : issue.warning ? 'review' : match.state;
  const status = issue.restricted ? 'Проверьте ограничения' : issue.duplicate ? 'Дубликат' : issue.warning && issue.block ? 'Возможный повтор'
    : item.checked ? 'Сверено вручную' : !item.name.trim() ? 'Введите название' : !item.form ? 'Выберите форму'
    : state === 'missing' ? 'Проверьте дозировку' : state === 'match' ? 'Совпало в справочнике' : 'Требует сверки';
  return <article className="lc-rx-row" data-checked={item.checked && !issue.block} data-status={state}>
    <details open={!compact || !item.source}>
      <summary className="lc-rx-summary">
        <span className="lc-rx-number">{item.checked && !issue.block ? <Icon name="check" width={17} height={17} /> : index + 1}</span>
        <span><strong>{item.name.trim() || 'Новый препарат'}</strong>
          {(item.form || item.packageDose) && <small>{[item.form, item.packageDose].filter(Boolean).join(' · ')}</small>}
          <span className="lc-rx-state">{status}</span>
        </span>
        <Icon name="chevron" width={17} height={17} />
      </summary>
      <div className="lc-rx-content">
        <div className="lc-rx-row__head">
          <h3>{item.source ? 'Строка назначения' : 'Ручной ввод'}</h3>
          {viewPhoto && <button type="button" className="lc-rx-compare" onClick={viewPhoto}>Сверить с фото</button>}
          <button type="button" onClick={remove} aria-label={`Убрать препарат ${index + 1}`}>
            <Icon name="close" width={18} height={18} />
          </button>
        </div>
        {band && photo && <button type="button" className="lc-rx-snippet" onClick={viewPhoto} aria-label="Увеличить фрагмент на фото">
          <span style={{ aspectRatio: String(photo.ratio / (band.bottom - band.top)) }}>
            <img src={photo.url} alt="" style={{ top: (-100 * band.top / (band.bottom - band.top)) + '%' }} />
          </span>
        </button>}
        {item.source && <p className="lc-rx-source" translate="no">{prescriptionFragments(item).map((part, i) =>
          part.highlight ? <mark key={i}>{part.text}</mark> : part.text)}</p>}
        {item.previous && <p className="lc-rx-warning">Два чтения дали разные обозначения. Проверьте название по фото.</p>}
        {item.caution && <p className="lc-rx-caution">{item.caution}</p>}
        {band?.uncertain && !item.caution && <p className="lc-rx-caution">Строка плохо читается. Сверьте ее с фото.</p>}
        <label>Название
          <input value={item.name} maxLength={150} autoComplete="off" autoCorrect="off" spellCheck={false}
            placeholder="Сверьте с назначением" onChange={(e) => change({ name: e.target.value })} />
        </label>
        {item.name.trim() && <div className="lc-rx-match" data-exact={match.exact} data-verified={state === 'match'}>
          {match.note}
          {match.similar.length > 0 && <p className="lc-rx-caution">Есть похожие названия. Проверьте написание по фото ({match.similar.join(', ')}).</p>}
          {match.suggestions.length > 0 && <div className="lc-rx-options">{match.suggestions.map((name) =>
            <button key={name} type="button" onClick={() => change({ name, packageDose: '' })}>{name}</button>)}</div>}
        </div>}
        {aliases.length > 0 && <div className="lc-rx-match">
          Другие названия в этой строке
          <div className="lc-rx-options">{aliases.map((name) =>
            <button key={name} type="button" onClick={() => change({ name, packageDose: '' })}>{name}</button>)}</div>
        </div>}
        <div className="lc-rx-fields">
          <label>Форма
            <select value={item.form} onChange={(e) => change({ form: e.target.value, initialUnit: defaultUnit(e.target.value) })}>
              <option value="" disabled>Выберите</option>
              {medicationForms(item.form).map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>
          <label>Ед. учета
            <select value={item.initialUnit} onChange={(e) => {
              if (isStockUnit(e.target.value)) change({ initialUnit: e.target.value });
            }}>
              <option>шт.</option><option>мл</option><option>г</option>
            </select>
          </label>
        </div>
        <label>Дозировка на упаковке
          <input value={item.packageDose} autoComplete="off" spellCheck={false} maxLength={80}
            placeholder="Необязательно" onChange={(e) => change({ packageDose: e.target.value })} />
          {item.instructions && !item.packageDose && <small>Дозу на прием сюда не переносим.</small>}
        </label>
        {issue.warning && <>
          <p className="lc-rx-caution">{issue.warning}</p>
          <label className="lc-rx-check lc-rx-separate">
            <input type="checkbox" checked={item.separate === issue.fingerprint}
              onChange={(e) => change({ separate: e.target.checked ? issue.fingerprint : undefined })} />
            Создать отдельную карточку
          </label>
        </>}
        {issue.block && !issue.warning && <p className="lc-rx-warning">{issue.block}</p>}
        {(!issue.block || item.checked) && <label className="lc-rx-check">
            <input type={single && !issue.block ? 'radio' : 'checkbox'} name="verified" checked={item.checked} onChange={check} />
            {issue.block ? 'Снять отметку' : single ? 'Выбрать препарат' : 'Данные сверены'}
          </label>}
      </div>
    </details>
  </article>;
}
