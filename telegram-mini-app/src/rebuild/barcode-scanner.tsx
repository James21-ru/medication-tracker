import { useEffect, useRef, useState } from 'react';
import { readGtin } from './domain/medication-barcode';
import { Sheet } from './ui/sheet';

export function BarcodeScanner({ onClose, onDetected }: { onClose: () => void; onDetected: (value: string) => void }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<{ stop: () => void } | null>(null);
  const doneRef = useRef(false);
  const typingRef = useRef(false);
  const [status, setStatus] = useState<'starting' | 'ready' | 'error'>('starting');
  const [manual, setManual] = useState('');
  const [error, setError] = useState('');
  const stop = () => {
    doneRef.current = true;
    controlsRef.current?.stop();
  };
  const confirm = (value: string, dataMatrixOnly = false) => {
    if (doneRef.current) return;
    const gtin = readGtin(value, dataMatrixOnly);
    if (!gtin) { setError('Проверьте код. Нужен штрихкод из 8, 12, 13 или 14 цифр или код маркировки Data Matrix.'); return; }
    stop();
    onDetected(gtin);
  };
  useEffect(() => {
    let disposed = false;
    doneRef.current = false;
    void (async () => {
      try {
        const { BrowserMultiFormatReader, BarcodeFormat } = await import('@zxing/browser');
        if (disposed || doneRef.current) return;
        const reader = new BrowserMultiFormatReader();
        reader.possibleFormats = [BarcodeFormat.EAN_8, BarcodeFormat.EAN_13, BarcodeFormat.UPC_A, BarcodeFormat.ITF, BarcodeFormat.DATA_MATRIX];
        const controls = await reader.decodeFromConstraints(
          { audio: false, video: { facingMode: { ideal: 'environment' } } },
          videoRef.current ?? undefined,
          (result) => {
            if (!result || disposed || doneRef.current || typingRef.current) return;
            if (result.getBarcodeFormat() === BarcodeFormat.ITF && result.getText().length !== 14) return;
            confirm(result.getText(), result.getBarcodeFormat() === BarcodeFormat.DATA_MATRIX);
          },
        );
        if (disposed || doneRef.current) controls.stop(); else { controlsRef.current = controls; setStatus('ready'); }
      } catch { if (!disposed && !doneRef.current) { setStatus('error'); setError('Не удалось открыть камеру. Разрешите доступ к камере или введите код вручную.'); } }
    })();
    return () => { disposed = true; doneRef.current = true; controlsRef.current?.stop(); };
  }, []);
  return <Sheet title="Сканировать штрихкод" onClose={() => { stop(); onClose(); }}>
    <div className="lc-scanner">
      <h2>Наведите камеру на штрихкод или Data Matrix</h2>
      <p>Для поиска в справочнике и карточки препарата используем только код товара GTIN. Серийный номер не сохраняем.</p>
      <div className="lc-scanner__camera">
        <video ref={videoRef} muted playsInline aria-label="Камера для сканирования штрихкода" /><i />
        {status === 'starting' ? <span>Открываем камеру…</span> : null}
        {status === 'error' ? <span>Камера недоступна</span> : null}
      </div>
      <label className="lc-field">Код под штрихкодом
        <input inputMode="numeric" autoComplete="off" value={manual} onChange={(event) => {
          typingRef.current = !!event.target.value.trim();
          setManual(event.target.value);
          setError('');
        }} placeholder="Например, 4601234567893" />
      </label>
      <button className="lc-secondary-button" onClick={() => confirm(manual)}>Использовать введенный код</button>
      {error ? <p className="lc-form-error" role="alert">{error}</p> : null}
    </div>
  </Sheet>;
}
