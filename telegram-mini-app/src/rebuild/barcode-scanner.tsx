import { useEffect, useRef, useState } from 'react';
import { readGtin } from './domain/medication-barcode';
import { cameraError, stopCamera, type requestCamera } from './scanner-camera';
import { loadReader, readPhoto } from './scanner-reader';
import { Sheet } from './ui/sheet';

type Props = {
  camera: ReturnType<typeof requestCamera>;
  retry: () => void;
  onClose: () => void;
  onDetected: (value: string) => void;
};

export function BarcodeScanner({ camera, retry, onClose, onDetected }: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const controlsRef = useRef<{ stop: () => void } | null>(null);
  const doneRef = useRef(false);
  const typingRef = useRef(false);
  const photoRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [cameraIssue, setCameraIssue] = useState('');
  const [readingPhoto, setReadingPhoto] = useState(false);
  const [manual, setManual] = useState('');
  const [error, setError] = useState('');

  const stop = () => {
    doneRef.current = true;
    controlsRef.current?.stop();
    controlsRef.current = null;
  };
  const confirm = (gtin: string | null) => {
    if (doneRef.current) return;
    if (!gtin) { setError('Проверьте код. Нужен штрихкод из 8, 12, 13 или 14 цифр или код маркировки Data Matrix.'); return; }
    stop();
    onDetected(gtin);
  };

  useEffect(() => {
    let disposed = false;
    doneRef.current = false;
    setReady(false);
    setCameraIssue('');
    const active = () => !disposed && !doneRef.current;
    void (async () => {
      const source = await camera;
      if (!active()) return;
      if ('error' in source) { setCameraIssue(source.error); return; }
      const decoder = await loadReader().catch(() => null);
      if (!active()) return;
      if (!decoder) {
        stopCamera(source);
        setCameraIssue('Не удалось загрузить сканер. Проверьте интернет или введите код вручную.');
        return;
      }
      try {
        const controls = await decoder.reader.decodeFromStream(source.stream, videoRef.current!, (result) => {
          if (!result || !active() || typingRef.current || photoRef.current) return;
          const gtin = decoder.gtin(result);
          if (gtin) confirm(gtin);
        });
        if (!active()) { controls.stop(); return; }
        controlsRef.current = controls;
        setReady(true);
      } catch (reason) {
        stopCamera(source);
        if (active()) setCameraIssue(cameraError(reason));
      }
    })();
    return () => { disposed = true; stop(); };
  }, [camera]);

  const fromPhoto = async (file: File) => {
    if (photoRef.current || doneRef.current) return;
    photoRef.current = true;
    setReadingPhoto(true);
    setError('');
    try {
      const code = await readPhoto(file);
      if (code) confirm(code);
      else setError('Код не распознан. Выберите четкое фото одного штрихкода или Data Matrix целиком.');
    } catch {
      setError('Не удалось прочитать фото. Выберите другое изображение или введите код вручную.');
    } finally {
      photoRef.current = false;
      setReadingPhoto(false);
    }
  };

  return <Sheet title="Сканировать штрихкод" onClose={() => { stop(); onClose(); }}>
    <div className="lc-scanner">
      <h2>{cameraIssue ? 'Как добавить код?' : 'Наведите камеру на штрихкод или Data Matrix'}</h2>
      {cameraIssue && <div className="lc-scanner__notice" role="status">
        <p>{cameraIssue}</p>
        <button className="lc-secondary-button" disabled={readingPhoto} onClick={retry}>Включить камеру</button>
      </div>}
      <div className="lc-scanner__camera" hidden={!!cameraIssue}>
        <video ref={videoRef} muted playsInline autoPlay aria-label="Камера для сканирования штрихкода" /><i />
        {!ready && <span>Открываем камеру…</span>}
      </div>
      <input ref={fileRef} type="file" accept="image/*" hidden aria-label="Фото кода" onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void fromPhoto(file);
      }} />
      <button className="lc-secondary-button" disabled={readingPhoto} onClick={() => fileRef.current?.click()}>
        {readingPhoto ? 'Читаем код…' : 'Выбрать фото кода'}
      </button>
      <p>Фото обрабатывается на устройстве. Сохраняем только код товара GTIN, без серийного номера.</p>
      <label className="lc-field">Код под штрихкодом
        <input disabled={readingPhoto} inputMode="numeric" autoComplete="off" value={manual} onChange={(event) => {
          typingRef.current = !!event.target.value.trim();
          setManual(event.target.value);
          setError('');
        }} placeholder="Например, 4601234567893" />
      </label>
      <button className="lc-primary-button" disabled={readingPhoto || !manual.trim()} onClick={() => confirm(readGtin(manual))}>Использовать введенный код</button>
      {error && <p className="lc-form-error" role="alert">{error}</p>}
    </div>
  </Sheet>;
}
