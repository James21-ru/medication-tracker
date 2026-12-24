import { useEffect, useMemo, useRef, useState } from 'react';
import { makeId, type Cabinet } from './domain/models';
import { parsePrescription, restrictionLookup, type PrescriptionItem } from './domain/prescription';
import type { PrescriptionRow } from './domain/prescription-import';
import { checkRow, type Draft } from './domain/prescription-check';
import { fullPage, locateSource, type CropArea, type PhotoLine } from './domain/prescription-photo';
import { preparePrescriptionPhoto, readPrescription, validatePhoto } from './prescription-ocr';
import { PrescriptionCrop } from './prescription-crop';
import { ReviewRow, defaultUnit, type RowChange } from './prescription-row';
import { loadPrescriptionLookup, rereadName, unassignedLines, type PrescriptionLookup } from './prescription-review';
import { useLifeCare } from './state/lifecare-store';
import { Icon } from './ui/icons';
import { Sheet } from './ui/sheet';
import { SheetPresence } from './ui/sheet-presence';
import './prescription.css';

type Props = {
  cabinet: Cabinet;
  onClose: () => void;
  onDone: () => void;
  onPick?: (row: PrescriptionRow) => void;
};
type Stage = 'choose' | 'reading' | 'review' | 'text' | 'done';
const titles = {
  choose: 'Фото назначения', reading: 'Читаем назначение', review: 'Проверьте препараты',
  text: 'Текст назначения', done: 'Готово',
};

const maxPages = 5;
type Photo = {
  file: File; turns: number; area: CropArea; url: string; ratio: number; quality: string;
  variants: Map<string, string>; lines: PhotoLine[]; original: string;
};
type Page = { text: string; rows: Draft[]; photo?: Photo; problem?: string };
type Scan = { files: File[]; area: CropArea; turns: number; replace?: number };

function draftRow(item: PrescriptionItem, photo?: Photo): Draft {
  const band = photo && locateSource(item.source, photo.lines);
  const reading = band && photo ? rereadName(item, photo.variants) : { name: item.name };
  const unclear = photo && (!band || band.uncertainDigits) && item.packageDose;
  return {
    ...item, ...reading, originalName: reading.name, band, packageDose: unclear ? '' : item.packageDose,
    caution: unclear ? 'Не удалось уверенно прочитать цифры. Укажите дозировку по упаковке или оставьте поле пустым.' : item.caution,
    id: makeId('medication'), checked: false, initialUnit: defaultUnit(item.form),
  };
}
function parsePage(text: string, catalog: PrescriptionLookup | null, photo?: Photo): Page {
  const found = text.length <= 12000 ? parsePrescription(text, catalog?.has) : [];
  if (text.length > 12000 || found.length > 30) return { photo, text, rows: [],
    problem: 'Разделите назначение на части. На странице может быть до 30 препаратов и 12 000 знаков.' };
  if (!found.length) return { photo, text, rows: [],
    problem: 'Не удалось выделить препараты. Проверьте текст или введите название и форму вручную.' };
  return { photo, text, rows: found.map((item) => draftRow(item, text === photo?.original ? photo : undefined)) };
}

export function PrescriptionSheet({ cabinet, onClose, onDone, onPick }: Props) {
  const { data, addPrescription } = useLifeCare();
  const [stage, setStage] = useState<Stage>('choose');
  const [pages, setPages] = useState<Page[]>([]);
  const [active, setActive] = useState(0);
  const page = pages[active];
  const photo = page?.photo;
  const rows = page?.rows ?? [];
  const [cropFirst, setCropFirst] = useState(false);
  const [crop, setCrop] = useState<Scan | null>(null);
  const [scanning, setScanning] = useState({ index: 0, total: 0, url: '' });
  const [confirmRemove, setConfirmRemove] = useState(false);
  const returnStage = useRef<Stage>('choose');
  const [fragment, setFragment] = useState<Draft['band']>();
  const [viewer, setViewer] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [text, setText] = useState('');
  const [lookup, setLookup] = useState<PrescriptionLookup | null>(null);
  const [parsing, setParsing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [latin, setLatin] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [count, setCount] = useState(0);
  const savingRef = useRef(false);
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const previews = useRef(new Set<string>());
  useEffect(() => {
    const urls = previews.current;
    return () => {
      request.current?.abort();
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, []);
  useEffect(() => {
    if (stage === 'reading') return;
    for (const url of previews.current) {
      if (pages.some((p) => p.photo?.url === url)) continue;
      URL.revokeObjectURL(url);
      previews.current.delete(url);
    }
  }, [pages, stage]);

  const reset = () => {
    request.current?.abort();
    setConfirmRotate(false); setConfirmRemove(false); setCrop(null);
    setActive(0); setText(''); setPages([]); setError(''); setStage('choose'); setParsing(false);
  };
  const replacePage = (next: Page) => {
    setPages((current) => current.length ? current.map((p, i) => i === active ? next : p) : [next]);
    setError(''); setStage('review');
  };
  const reviewText = async () => {
    if (parsing) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setParsing(true);
    const catalog = lookup ?? await loadPrescriptionLookup(controller.signal);
    if (controller.signal.aborted) return;
    setParsing(false); setLookup(() => catalog);
    const parsed = parsePage(text, catalog, photo);
    if (parsed.problem) setError(parsed.problem);
    else replacePage(parsed);
  };
  const read = async ({ files, area, turns, replace }: Scan) => {
    request.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    returnStage.current = stage;
    setStage('reading'); setError(''); setParsing(false); setCrop(null);
    const batch: Page[] = [];
    const catalogRequest = loadPrescriptionLookup(signal);
    try {
      // Обрабатываем листы по очереди. При отмене сохраняем предыдущий список и правки.
      for (let index = 0; index < files.length; index++) {
        const file = files[index];
        setProgress(0); setScanning({ index, total: files.length, url: '' });
        const image = await preparePrescriptionPhoto(file, turns, signal, area);
        if (signal.aborted) return;
        const url = URL.createObjectURL(image.preview);
        previews.current.add(url);
        setScanning({ index, total: files.length, url }); setProgress(5);
        const current: Photo = {
          file, turns, area, url, ratio: image.geometry.width / image.geometry.height,
          quality: image.quality, variants: new Map(), lines: [], original: '',
        };
        try {
          const result = await readPrescription(image.input, signal, setProgress, latin, image.geometry);
          const catalog = await catalogRequest;
          if (signal.aborted) return;
          if (!current.quality && result.faint) current.quality = 'Текст плохо читается. Сверьте все строки или переснимите лист.';
          current.original = result.text; current.variants = result.variants; current.lines = result.lines;
          batch.push(parsePage(result.text, catalog, current));
        } catch {
          if (signal.aborted) return;
          batch.push({ photo: current, text: '', rows: [],
            problem: 'Не удалось прочитать снимок. Проверьте подключение для загрузки распознавателя или вставьте текст.' });
        }
      }
      const catalog = await catalogRequest;
      if (signal.aborted) return;
      setLookup(() => catalog);
      if (replace !== undefined && batch[0].problem && (rows.length || text)) {
        setError('Не удалось повторно разобрать фото. Сохранили прежние данные.');
        setStage(returnStage.current);
        return;
      }
      const next = replace === undefined ? [...pages, ...batch] : pages.map((p, i) => i === replace ? batch[0] : p);
      setPages(next); setActive(replace ?? pages.length); setText(batch[0].text);
      if (next.length === 1 && batch[0].problem) {
        setError(batch[0].problem); setStage('text');
      } else setStage('review');
    } catch (reason) {
      if (signal.aborted) return;
      setError(reason instanceof Error ? reason.message : 'Не удалось открыть фото.');
      setStage(returnStage.current);
    }
  };
  const choose = (input: HTMLInputElement) => {
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length) return;
    if (files.length + pages.length > maxPages) { setError('За один раз можно добавить до 5 страниц.'); return; }
    try { files.forEach(validatePhoto); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Проверьте формат снимков.'); return; }
    const scan = { files, area: fullPage, turns: 0 };
    if (cropFirst && !pages.length) setCrop(scan);
    else void read(scan);
  };
  const rotate = () => {
    setConfirmRotate(false);
    if (photo) void read({ files: [photo.file], turns: (photo.turns + 1) % 4, area: photo.area, replace: active });
  };
  const viewPhoto = (band?: Draft['band']) => { setFragment(band); setZoom(false); setViewer(true); };
  const allRows = useMemo(() => pages.flatMap((p) => p.rows), [pages]);
  const selected = allRows.filter((item) => item.checked);
  const unassigned = unassignedLines(page?.text ?? '', rows);
  const retry = !!error && selected.some((item) => data.medications.some((m) => m.id === item.id));
  const locked = saving || retry || parsing;
  const issues = useMemo(() => {
    const ids = new Set(allRows.map((row) => row.id));
    const existing = data.medications.filter((m) => m.cabinetId === cabinet.id && !ids.has(m.id));
    const restricted = restrictionLookup(pages.map((p) => p.text));
    return new Map(allRows.map((row) => [row.id, checkRow(row, existing, allRows, restricted)]));
  }, [pages, allRows, data.medications, cabinet.id]);
  const blockedPage = pages.findIndex((p) => p.rows.some((row) => row.checked && issues.get(row.id)?.block));
  const blocked = blockedPage >= 0;
  const change = (id: string, patch: RowChange) => {
    replacePage({ ...page, rows: rows.map((item) => item.id === id
      ? { ...item, separate: undefined, ...patch, checked: false } : item) });
  };
  const toggle = (id: string) => {
    setError('');
    setPages((current) => current.map((p) => ({ ...p, rows: p.rows.map((item) => item.id === id
      ? { ...item, checked: !item.checked } : onPick && item.checked ? { ...item, checked: false } : item) })));
  };
  const save = async () => {
    if (savingRef.current || !selected.length || blocked) return;
    if (onPick) { onPick(selected[0]); return; }
    savingRef.current = true; setSaving(true); setError('');
    try {
      await addPrescription(cabinet.id, selected);
      setCount(selected.length); reset(); setStage('done');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось добавить препараты. Повторите попытку.');
    } finally { savingRef.current = false; setSaving(false); }
  };
  const close = () => {
    if (savingRef.current) return;
    request.current?.abort();
    if (stage === 'done') onDone();
    else onClose();
  };
  const footer = stage === 'done' ? <button className="lc-primary-button" onClick={onDone}>В аптечку</button>
    : stage === 'review' ? <>
      {blocked && <div role="alert" className="lc-rx-warning">Проверьте выбранные препараты{pages.length > 1 && ' на странице ' + (blockedPage + 1)}. Есть противоречия.</div>}
      {error && <div role="alert" className="lc-rx-warning">{retry ? 'Не удалось сохранить список на устройстве. Повторите сохранение тех же карточек.' : error}</div>}
      <button className="lc-primary-button" disabled={saving || !selected.length || blocked} onClick={() => void save()}>
        {saving ? 'Сохраняем…' : retry ? 'Повторить сохранение' : onPick ? 'Использовать данные' : selected.length ? `Добавить в аптечку · ${selected.length}` : 'Сначала сверьте данные'}
      </button>
    </> : stage === 'text' ? <button className="lc-primary-button" disabled={parsing || !text.trim()} onClick={() => void reviewText()}>
      {parsing ? 'Проверяем названия…' : rows.length ? 'Заменить список из текста' : 'Разобрать текст'}
    </button>
      : stage === 'reading' ? <button className="lc-secondary-button" onClick={() => {
        request.current?.abort(); setStage(returnStage.current);
      }}>Отменить</button> : undefined;

  return <>
    <Sheet title={titles[stage]} stepKey={active * 10 + Object.keys(titles).indexOf(stage)} onClose={close} footer={footer}>
      <div className="lc-rx">
        {(stage === 'choose' || stage === 'review') && <>
          <input ref={camera} hidden type="file" accept="image/*" capture="environment" onChange={(e) => choose(e.currentTarget)} />
          <input ref={gallery} hidden type="file" accept="image/*" multiple={stage === 'review' || !cropFirst}
            onChange={(e) => choose(e.currentTarget)} />
        </>}
        {stage === 'choose' && <>
          <div className="lc-rx-intro">
            <span className="lc-rx-symbol"><Icon name="document" width={30} height={30} /></span>
            <h3>Добавить по фото</h3>
            <p>Снимите печатный список препаратов ровно, при хорошем освещении. Можно выбрать до 5 страниц.</p>
          </div>
          {error && <p className="lc-rx-warning" role="alert">{error}</p>}
          <button type="button" className="lc-primary-button" onClick={() => camera.current?.click()}><Icon name="camera" />Сделать фото</button>
          <button type="button" className="lc-secondary-button" onClick={() => gallery.current?.click()}><Icon name="photo" />Выбрать фото</button>
          <label className="lc-rx-latin">
            <input type="checkbox" checked={latin} onChange={(e) => setLatin(e.target.checked)} />
            Есть названия на латинице
          </label>
          <label className="lc-rx-crop-option">
            <input type="checkbox" checked={cropFirst} onChange={(e) => setCropFirst(e.target.checked)} />
            Обрезать фото перед разбором
          </label>
          <button className="lc-rx-link" onClick={() => { setError(''); setStage('text'); }}>Вставить текст назначения</button>
          <div className="lc-rx-privacy"><Icon name="lock" width={18} height={18} />
            <p>Фото обрабатывается на устройстве. В аптечке сохранятся только выбранные данные. Рукописный текст может читаться неверно.</p>
          </div>
        </>}
        {stage === 'reading' && <div className="lc-rx-progress" role="status">
          {scanning.total > 1 && <p>Страница {scanning.index + 1} из {scanning.total}</p>}
          {scanning.url && <img src={scanning.url} alt="Снимок назначения" />}
          <h3>{progress < 35 ? 'Готовим распознавание' : progress > 90 ? 'Уточняем обозначения' : 'Читаем текст'}</h3>
          <progress value={progress} max={100} aria-label="Распознавание" />
          <p>При первом запуске загрузятся языковые файлы. Фото останется на устройстве.</p>
        </div>}
        {stage === 'review' && pages.length > 1 && <nav className="lc-rx-pages" aria-label="Страницы назначения">
          {pages.map((p, i) => <button key={i} type="button" aria-current={i === active ? 'page' : undefined}
            aria-label={'Страница ' + (i + 1) + (p.problem ? ', не разобрана' : '')} onClick={() => {
              setActive(i); setText(p.text);
            }}>{i + 1}{p.problem && ' !'}</button>)}
          <span>из {pages.length}</span>
        </nav>}
        {(stage === 'review' || stage === 'text') && photo && <>
          <div className="lc-rx-preview">
            <button disabled={saving} onClick={() => viewPhoto()} aria-label="Посмотреть фото">
              <img src={photo.url} alt="" /><span>Весь снимок</span>
            </button>
            <button disabled={locked} onClick={() => setCrop({
              files: [photo.file], turns: photo.turns, area: photo.area, replace: active,
            })}>Обрезать</button>
            <button aria-label="Повернуть фото и распознать заново" disabled={locked}
              onClick={() => rows.length || text ? setConfirmRotate(true) : rotate()}><Icon name="rotate" width={21} height={21} /></button>
          </div>
          {photo.quality && <p className="lc-rx-caution" role="status">{photo.quality}</p>}
        </>}
        {stage === 'text' && <>
          <p>По одному препарату в строке. Укажите название, форму и дозировку с упаковки, если она известна.</p>
          <textarea disabled={parsing} aria-label="Текст назначения" autoCapitalize="off" autoCorrect="off" spellCheck={false} autoComplete="off"
            value={text} placeholder="Вставьте или исправьте текст" onChange={(e) => { setText(e.target.value); setError(''); }} />
          {error && <p className="lc-rx-warning" role="alert">{error}</p>}
          {(rows.length || pages.length > 1) && <>
            <p>Повторный разбор заменит список и правки на этой странице.</p>
            <button disabled={parsing} className="lc-rx-link" onClick={() => { setError(''); setStage('review'); }}>Вернуться к списку</button>
          </>}
          {!rows.length && <button disabled={parsing} className="lc-rx-link" onClick={() => { replacePage({ photo, text, rows: [draftRow({ name: '', form: '', packageDose: '', source: '' })] }); }}>Заполнить вручную</button>}
          {pages.length <= 1 && <button className="lc-rx-link" onClick={reset}>Выбрать другое фото</button>}
        </>}
        {stage === 'review' && <>
          <p>{onPick ? 'Сверьте данные с назначением и выберите один препарат.' :
            'Отметьте сверенные препараты для аптечки «' + cabinet.name + '». Запас и график задаются отдельно.'}</p>
          {page.problem && <p className="lc-rx-warning">{page.problem}</p>}
          {!lookup && page.text && <p className="lc-rx-warning">Справочник недоступен. Проверьте названия вручную.</p>}
          {unassigned.length > 0 && <details className="lc-rx-leftover">
            <summary>Строки вне списка · {unassigned.length}</summary>
            <p>Здесь могут быть пропущенные препараты и другие указания. Сверьте с оригиналом.</p>
            <p className="lc-rx-source" translate="no">{unassigned.join('\n')}</p>
          </details>}
          <div className="lc-rx-tally" aria-live="polite"><span>Препараты · {rows.length}</span>
            <span>{pages.length > 1 ? 'Всего выбрано' : 'Выбрано'} · {selected.length}</span></div>
          <fieldset disabled={locked} className="lc-rx-rows">
            {rows.map((row, index) => <ReviewRow item={row} index={index} key={row.id} issue={issues.get(row.id)!}
              lookup={lookup} compact={rows.length > 3} single={!!onPick} change={(patch) => change(row.id, patch)}
              photo={photo} viewPhoto={photo ? () => viewPhoto(row.band) : undefined} check={() => toggle(row.id)}
              remove={() => replacePage({ ...page, rows: rows.filter((item) => item.id !== row.id) })} />)}
            <button type="button" className="lc-secondary-button" disabled={rows.length >= 30} onClick={() =>
              replacePage({ ...page, problem: undefined, rows: [...rows, draftRow({ name: '', form: '', packageDose: '', source: '' })] })}>
              <Icon name="plus" />Добавить строку
            </button>
            <button className="lc-rx-link" onClick={() => {
              setError(''); setText(page.text); setStage('text');
            }}>Исправить исходный текст</button>
            {pages.length < maxPages && <div className="lc-rx-append">
              <button type="button" onClick={() => gallery.current?.click()}><Icon name="photo" width={20} height={20} />Добавить страницу</button>
              <button type="button" aria-label="Снять страницу" onClick={() => camera.current?.click()}>
                <Icon name="camera" width={23} height={23} />
              </button>
            </div>}
            {pages.length > 1 ? <button className="lc-rx-link" onClick={() => setConfirmRemove(true)}>Убрать страницу</button>
              : <button className="lc-rx-link" onClick={reset}>Выбрать другое фото</button>}
          </fieldset>
        </>}
        {stage === 'done' && <div className="lc-rx-intro" role="status">
          <span className="lc-rx-symbol"><Icon name="check" width={32} height={32} /></span>
          <h3>Добавлено препаратов · {count}</h3>
          <p>Откройте карточки в аптечке «{cabinet.name}», чтобы указать фактический запас и настроить прием.</p>
        </div>}
      </div>
    </Sheet>
    <SheetPresence>{crop ? <PrescriptionCrop file={crop.files[0]} initial={crop.area} replacing={!!rows.length || !!text}
      onClose={() => setCrop(null)} onApply={(area) => void read({ ...crop, area })} /> : null}</SheetPresence>
    <SheetPresence>{confirmRemove ? <Sheet title="Убрать страницу?" onClose={() => setConfirmRemove(false)}>
      <div className="lc-rx">
        <p>Список и правки на странице {active + 1} будут удалены.</p>
        <button className="lc-primary-button" onClick={() => {
          const remaining = pages.filter((_, i) => active !== i);
          const index = Math.min(active, remaining.length - 1);
          setPages(remaining); setActive(index); setText(remaining[index].text); setConfirmRemove(false); setError('');
        }}>Убрать из списка</button>
        <button className="lc-secondary-button" onClick={() => setConfirmRemove(false)}>Отмена</button>
      </div>
    </Sheet> : null}</SheetPresence>
    <SheetPresence>{confirmRotate ? <Sheet title="Повернуть фото?" onClose={() => setConfirmRotate(false)}>
      <div className="lc-rx">
        <p>Распознавание начнется заново. Список и правки на этой странице будут заменены.</p>
        <button className="lc-primary-button" onClick={rotate}>Повернуть и распознать</button>
        <button className="lc-secondary-button" onClick={() => setConfirmRotate(false)}>Отмена</button>
      </div>
    </Sheet> : null}</SheetPresence>
    <SheetPresence>{viewer ? <Sheet title="Фото назначения" onClose={() => setViewer(false)}
      footer={<button className="lc-primary-button" onClick={() => setViewer(false)}>Вернуться к проверке</button>}>
      {fragment && photo && <div className="lc-rx">
        <h3>Фрагмент назначения</h3>
        <div className="lc-rx-fragment" tabIndex={0}>
          <span style={{ width: '190%', aspectRatio: String(photo.ratio / (fragment.bottom - fragment.top)) }}>
            <img src={photo.url} alt="Строка на фото" style={{ top: (-100 * fragment.top / (fragment.bottom - fragment.top)) + '%' }} />
          </span>
        </div>
        <p>Сдвигайте фрагмент вбок, чтобы прочитать всю строку. Ниже доступен весь снимок.</p>
      </div>}
      <button className="lc-rx-photo" aria-label={zoom ? 'Уменьшить фото' : 'Увеличить фото'} onClick={() => setZoom(!zoom)}>
        <img src={photo?.url} alt="Оригинал назначения" style={{ width: zoom ? '200%' : '100%' }} />
      </button>
    </Sheet> : null}</SheetPresence>
  </>;
}
