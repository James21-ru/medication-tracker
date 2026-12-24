import type { Worker as Reader } from 'tesseract.js';
import { documentSlopes, localContrast, straightenLines } from './domain/document-lines';
import { fullPage, photoBand, photoQuality, type CropArea, type PageGeometry, type PhotoLine } from './domain/prescription-photo';

const MAX_PHOTO_BYTES = 20 * 1024 * 1024;
const MAX_EDGE = 2200;

function grayscale(context: CanvasRenderingContext2D) {
  const { width, height } = context.canvas;
  const pixels = context.getImageData(0, 0, width, height).data;
  const result = new Uint8Array(width * height);
  for (let i = 0; i < result.length; i++) {
    const k = i * 4;
    result[i] = Math.round((pixels[k] + 2 * pixels[k + 1] + pixels[k + 2]) / 4);
  }
  return result;
}

// Преобразования касаются только копии для чтения. Для сверки оставляем исходный вид листа.
async function readableCopy(source: HTMLCanvasElement, signal: AbortSignal) {
  const { width, height } = source;
  if (Math.min(width, height) < 84) return null;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  try {
    const scale = Math.min(1, 520 / width, 640 / height);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const map = localContrast(grayscale(context), canvas.width, canvas.height, 10);
    const slope = documentSlopes(map, canvas.width, canvas.height);
    if (!slope || signal.aborted) return null;
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (signal.aborted) return null;
    const ink = scale === 1 ? map : localContrast(grayscale(source.getContext('2d')!), width, height, Math.round(10 / scale));
    const straight = straightenLines(ink, width, height, scale, slope);
    const zoom = Math.min(3, MAX_EDGE / Math.max(width, height), Math.sqrt(3_200_000 / (width * height)));
    const margin = 30;
    canvas.width = Math.floor(width * zoom) + margin * 2;
    canvas.height = Math.floor(height * zoom) + margin * 2;
    const image = context.createImageData(canvas.width, canvas.height);
    image.data.fill(255);
    for (let row = margin; row < canvas.height - margin; row++) {
      const y = Math.min((row - margin) / zoom, height - 1.01), dy = y % 1;
      for (let col = margin; col < canvas.width - margin; col++) {
        const x = Math.min((col - margin) / zoom, width - 1.01), dx = x % 1;
        const k = Math.floor(x) + Math.floor(y) * width;
        const value = (straight[k] * (1 - dx) + straight[k + 1] * dx) * (1 - dy)
          + (straight[k + width] * (1 - dx) + straight[k + width + 1] * dx) * dy;
        const offset = (row * canvas.width + col) * 4;
        image.data[offset] = image.data[offset + 1] = image.data[offset + 2] = Math.max(0, Math.floor(value - 16));
      }
    }
    context.putImageData(image, 0, 0);
    const input = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    return input ? { input, geometry: { width, height, zoom, margin, scale, slope } } : null;
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export function validatePhoto(file: File) {
  if (!file.size || !/^image\/(?:jpeg|png|webp|heic|heif|avif)$/i.test(file.type)) {
    throw new Error('Выберите фото назначения в формате JPEG или PNG.');
  }
  if (file.size > MAX_PHOTO_BYTES) throw new Error('Фото больше 20 МБ. Обрежьте снимок до списка препаратов.');
}

export async function preparePrescriptionPhoto(file: File, turns: number, signal: AbortSignal, area: CropArea = fullPage) {
  validatePhoto(file);
  const url = URL.createObjectURL(file);
  const image = new Image();
  const canvas = document.createElement('canvas');
  try {
    image.src = url;
    await image.decode();
    if (signal.aborted) throw new Error();
    const left = Math.floor(image.naturalWidth * area.left), top = Math.floor(image.naturalHeight * area.top);
    const w = Math.ceil(image.naturalWidth * area.right) - left, h = Math.ceil(image.naturalHeight * area.bottom) - top;
    if (!w || !h || w < 0 || h < 0) throw new Error();
    // Ограничиваем память на телефоне. Повторное кодирование убирает метаданные файла.
    const scale = Math.min(1, MAX_EDGE / Math.max(w, h), Math.sqrt(3_200_000 / (w * h)));
    const width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale));
    canvas.width = turns % 2 ? height : width;
    canvas.height = turns % 2 ? width : height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error();
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.translate(canvas.width / 2, canvas.height / 2);
    context.rotate(turns * Math.PI / 2);
    context.drawImage(image, left, top, w, h, -width / 2, -height / 2, width, height);
    const quality = photoQuality(grayscale(context), canvas.width, canvas.height);
    const corrected = await readableCopy(canvas, signal).catch(() => null);
    if (signal.aborted) throw new Error();
    if (!corrected && Math.max(width, height) <= MAX_EDGE / 2 && width * height <= 800_000) {
      canvas.width *= 2;
      canvas.height *= 2;
      context.fillStyle = 'white';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.translate(canvas.width / 2, canvas.height / 2);
      context.rotate(turns * Math.PI / 2);
      context.drawImage(image, left, top, w, h, -width, -height, width * 2, height * 2);
    }
    const photo = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.96));
    if (!photo) throw new Error();
    const geometry: PageGeometry = corrected?.geometry ?? {
      width: canvas.width, height: canvas.height, zoom: 1, margin: 0, scale: 1,
    };
    return { preview: photo, input: corrected?.input ?? photo, quality, geometry };
  } catch {
    throw new Error('Не удалось открыть фото. Попробуйте другой снимок или скриншот назначения.');
  } finally {
    URL.revokeObjectURL(url);
    image.removeAttribute('src');
    canvas.width = canvas.height = 0;
  }
}

export async function readPrescription(photo: Blob, signal: AbortSignal, progress: (value: number) => void,
  latin: boolean, geometry: PageGeometry) {
  const base = new URL(`${import.meta.env.BASE_URL}ocr/`, document.baseURI);
  if (base.origin !== location.origin) throw new Error('Недоступны файлы распознавания.');
  let reader: Reader | undefined;
  let stop: () => void = () => {};
  const interrupted = new Promise<never>((_, reject) => {
    stop = () => reject(new Error('Распознавание прервано.'));
  });
  const timer = window.setTimeout(stop, 90_000);
  signal.addEventListener('abort', stop, { once: true });
  let active = true;
  const result = { text: '', variants: new Map<string, string>(), lines: [] as PhotoLine[], faint: false };
  let rereading = false;
  const scan = async () => {
    const { createWorker, OEM, PSM } = await import('tesseract.js');
    if (!active || signal.aborted) throw new Error();
    progress(10);
    reader = await createWorker(latin ? 'rus+eng' : 'rus', OEM.LSTM_ONLY, {
      workerPath: new URL('reader.js', base).href,
      workerBlobURL: false,
      corePath: base.href,
      langPath: base.href,
      cacheMethod: 'none',
      errorHandler: stop,
      logger: ({ status, progress: fraction }) => {
        if (!active || signal.aborted || rereading) return;
        if (status === 'loading language traineddata') progress(10 + Math.round(fraction * 20));
        if (status === 'initializing api') progress(30 + Math.round(fraction * 5));
        if (status === 'recognizing text') progress(35 + Math.round(fraction * 55));
      },
    });
    if (!active || signal.aborted) { await reader.terminate(); throw new Error(); }
    await reader.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, user_defined_dpi: '300' });
    if (!active || signal.aborted) throw new Error();
    const { data } = await reader.recognize(photo, { rotateAuto: true }, { text: true, blocks: true });
    result.text = data.text;
    result.faint = !data.text.trim() || data.confidence < 55;
    const extracted = data.blocks?.flatMap((block) => block.paragraphs.flatMap((p) => p.lines)) ?? [];
    for (const line of extracted.slice(0, 300)) {
      const area = photoBand(geometry, line.bbox.y0, line.bbox.y1, data.rotateRadians || 0);
      if (area) result.lines.push({
        text: line.text.trim(), ...area, uncertain: line.confidence < 75,
        uncertainDigits: line.words.some((word) => /\d/.test(word.text) && word.confidence < 60),
      });
    }
    // Одиночную цифру перед пояснением можно перепутать с латинской буквой.
    // Перечитываем только спорные строки. Цифры в дозировке не заменяем.
    const ambiguous = /(\p{L}{3,})\s+\d\s*\(([^()]+)\)/u;
    const lines = extracted.filter((line) => ambiguous.test(line.text)).slice(0, 3);
    if (latin || !lines?.length || !active || signal.aborted) return result;
    rereading = true;
    progress(92);
    await reader.reinitialize('rus+eng', OEM.LSTM_ONLY);
    await reader.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE, user_defined_dpi: '300' });
    for (const line of lines) {
      if (signal.aborted || !active) break;
      const { x0, x1, y0, y1 } = line.bbox;
      const pad = Math.min(x0, y0, 8);
      const { data: second } = await reader.recognize(photo, {
        rectangle: { left: x0 - pad, top: y0 - pad, width: x1 - x0 + 2 * pad, height: y1 - y0 + 2 * pad },
      }, { text: true });
      const first = ambiguous.exec(line.text);
      const found = /(\p{L}{3,})\s+([A-Z])\s*\(([^()]+)\)/u.exec(second.text);
      if (first && found && first[1] === found[1] && first[2] === found[3]
          && second.confidence >= Math.max(line.confidence, 60)) {
        result.variants.set(line.text.trim(), found[1] + ' ' + found[2]);
      }
    }
    return result;
  };
  try {
    return await Promise.race([scan(), interrupted]);
  } catch (error) {
    if (result.text && !signal.aborted) return result;
    throw error;
  } finally {
    active = false;
    window.clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    await reader?.terminate();
  }
}
