import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { type CropArea, fullPage } from './domain/prescription-photo';
import { Sheet } from './ui/sheet';
import './prescription-crop.css';

type Props = { file: File; initial: CropArea; replacing?: boolean; onApply: (area: CropArea) => void; onClose: () => void };
const handles = [
  ['nw', 'Верхний левый угол'], ['ne', 'Верхний правый угол'],
  ['sw', 'Нижний левый угол'], ['se', 'Нижний правый угол'],
] as const;
type Handle = typeof handles[number][0] | 'move';
type Drag = { id: number; handle: Handle; start: CropArea; x: number; y: number; width: number; height: number };
const minimum = 0.1;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const percent = (n: number) => Math.round(n * 100) + '%';

function adjust(area: CropArea, handle: Handle, dx: number, dy: number): CropArea {
  const { top, right, bottom, left } = area;
  if (handle === 'move') {
    const x = clamp(dx, -left, 1 - right), y = clamp(dy, -top, 1 - bottom);
    return { left: left + x, right: right + x, top: top + y, bottom: bottom + y };
  }
  return {
    left: handle[1] === 'w' ? clamp(left + dx, 0, right - minimum) : left,
    right: handle[1] === 'e' ? clamp(right + dx, left + minimum, 1) : right,
    top: handle[0] === 'n' ? clamp(top + dy, 0, bottom - minimum) : top,
    bottom: handle[0] === 's' ? clamp(bottom + dy, top + minimum, 1) : bottom,
  };
}

export function PrescriptionCrop({ file, initial, replacing, onApply, onClose }: Props) {
  const [area, setArea] = useState(initial);
  const [url, setUrl] = useState('');
  const [aspect, setAspect] = useState(0);
  const [error, setError] = useState(false);
  const drag = useRef<Drag | null>(null);
  const help = useId();

  useEffect(() => {
    const src = URL.createObjectURL(file);
    setUrl(src);
    setAspect(0);
    setError(false);
    return () => URL.revokeObjectURL(src);
  }, [file]);

  const begin = (event: PointerEvent<HTMLDivElement>) => {
    if (!aspect || !event.isPrimary || event.button !== 0 || drag.current) return;
    const { width, height } = event.currentTarget.getBoundingClientRect();
    if (!width || !height) return;
    const handle = handles.find(([id]) => (event.target as HTMLElement).dataset.corner === id)?.[0] ?? 'move';
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, handle, start: area, x: event.clientX, y: event.clientY, width, height };
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    setArea(adjust(d.start, d.handle, (event.clientX - d.x) / d.width, (event.clientY - d.y) / d.height));
  };
  const finish = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    if (event.type === 'pointercancel') setArea(drag.current.start);
    else if (event.type === 'pointerup') move(event);
    drag.current = null;
  };
  const keyMove = (event: KeyboardEvent<HTMLButtonElement>, handle: Handle) => {
    const step = event.shiftKey ? .05 : .01;
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const dy = event.key === 'ArrowUp' ? step * -1 : event.key === 'ArrowDown' ? step : 0;
    if (!dx && !dy) return;
    event.preventDefault();
    setArea((current) => adjust(current, handle, dx, dy));
  };
  const rect = {
    left: area.left * 100 + '%', top: area.top * 100 + '%',
    width: (area.right - area.left) * 100 + '%', height: (area.bottom - area.top) * 100 + '%',
  };

  return <Sheet title="Область назначения" onClose={onClose} footer={
    <div className="lc-rx-crop__actions">
      <button type="button" className="lc-secondary-button" onClick={onClose}>Отмена</button>
      <button type="button" className="lc-primary-button" disabled={!aspect || error}
        onClick={() => onApply(area)}>Распознать область</button>
    </div>
  }>
    <div className="lc-rx-crop">
      <p>Оставьте в рамке весь список вместе с заголовками и пометками об отмене. Потяните за углы или сдвиньте рамку.</p>
      {replacing && <p>Повторный разбор заменит список и правки на этой странице.</p>}
      <div className="lc-rx-crop__mat">
        {error ? <p role="alert">Не удалось открыть фото. Выберите другой снимок.</p> : url &&
          <div className="lc-rx-crop__paper" style={{ width: `min(100%, calc(var(--crop-height) * ${aspect || 1}))` }}
            onPointerDown={begin} onPointerMove={move} onPointerUp={finish}
            onPointerCancel={finish} onLostPointerCapture={finish}>
            <img alt="Исходное назначение" src={url} draggable={false} onError={() => setError(true)}
              onLoad={({ currentTarget: image }) => setAspect(image.naturalWidth / image.naturalHeight)} />
            {aspect > 0 && <>
              <div className="lc-rx-crop__shade" aria-hidden="true"><span style={rect} /></div>
              <div className="lc-rx-crop__selection" style={rect}>
                <button type="button" className="lc-rx-crop__move" aria-label="Переместить область"
                  aria-describedby={help} onKeyDown={(event) => keyMove(event, 'move')} />
                {handles.map(([id, label]) => <button type="button" key={id} data-corner={id} aria-label={label}
                  aria-describedby={help} onKeyDown={(event) => keyMove(event, id)} />)}
              </div>
            </>}
          </div>}
      </div>
      <div className="lc-rx-crop__bar">
        <output aria-live="polite">
          {percent(area.right - area.left)} × {percent(area.bottom - area.top)}
          <span className="lc-rx-crop__sr">, слева {percent(area.left)}, сверху {percent(area.top)}</span>
        </output>
        <button type="button" onClick={() => setArea(fullPage)}>Весь лист</button>
      </div>
      <p id={help} className="lc-rx-crop__help">Стрелки сдвигают угол или рамку на 1%, с Shift на 5%.</p>
    </div>
  </Sheet>;
}
