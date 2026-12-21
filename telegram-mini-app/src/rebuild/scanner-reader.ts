import { readGtin } from './domain/medication-barcode';

export async function loadReader() {
  const { BrowserMultiFormatReader, BarcodeFormat } = await import('@zxing/browser');
  const reader = new BrowserMultiFormatReader();
  reader.possibleFormats = [BarcodeFormat.EAN_8, BarcodeFormat.EAN_13, BarcodeFormat.UPC_A, BarcodeFormat.ITF, BarcodeFormat.DATA_MATRIX];
  function gtin(result: ReturnType<typeof reader.decodeFromCanvas>) {
    const text = result.getText();
    if (result.getBarcodeFormat() === BarcodeFormat.ITF && text.length !== 14) return null;
    return readGtin(text, result.getBarcodeFormat() === BarcodeFormat.DATA_MATRIX);
  }
  return { reader, gtin };
}

export async function readPhoto(file: File): Promise<string | null> {
  if (file.type && !/^image\/(jpeg|png|webp|heic|heif|avif)$/i.test(file.type)) return null;
  const image = new Image();
  const url = URL.createObjectURL(file);
  const canvas = document.createElement('canvas');
  try {
    image.src = url;
    await image.decode();
    const { reader, gtin } = await loadReader();
    const scale = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight));
    const w = Math.round(image.naturalWidth * scale);
    const h = Math.round(image.naturalHeight * scale);
    // Для линейных кодов пробуем также вертикальное расположение.
    for (const rotate of [false, true]) {
      canvas.width = rotate ? h : w;
      canvas.height = rotate ? w : h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      if (rotate) { ctx.translate(h, 0); ctx.rotate(Math.PI / 2); }
      ctx.drawImage(image, 0, 0, w, h);
      try {
        const code = gtin(reader.decodeFromCanvas(canvas));
        if (code) return code;
      } catch { /* На этом изображении код не прочитан. */ }
    }
    return null;
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0;
  }
}
