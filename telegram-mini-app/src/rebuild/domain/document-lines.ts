// По яркости ближайшего участка отделяем штрихи букв от фона и тени на бумаге.
export function localContrast(gray: Uint8Array, width: number, height: number, radius: number) {
  const stride = width + 1;
  const sum = new Uint32Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += gray[y * width + x];
      sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1] + row;
    }
  }
  const ink = new Uint8Array(gray.length);
  for (let y = 0; y < height; y++) {
    const top = Math.max(y - radius, 0), bottom = Math.min(y + radius + 1, height);
    for (let x = 0; x < width; x++) {
      const left = Math.max(x - radius, 0), right = Math.min(x + radius + 1, width);
      const area = sum[bottom * stride + right] - sum[bottom * stride + left]
        - sum[top * stride + right] + sum[top * stride + left];
      const background = area / ((bottom - top) * (right - left));
      const i = y * width + x;
      ink[i] = Math.min(255, Math.max(0, 128 + (50 + gray[i] - background) * 2.2));
    }
  }
  return ink;
}

const radius = 29;
const step = 19;

// На уменьшенной копии ищем наклон в каждом перекрывающемся окне.
// При верном наклоне темные штрихи концентрируются в меньшем числе строк.
function lineSlope(ink: Uint8Array, width: number, height: number, cx: number, cy: number) {
  const x0 = Math.max(0, cx - radius), x1 = Math.min(width, cx + radius);
  const y0 = Math.max(0, cy - 2 * radius), y1 = Math.min(height, cy + 2 * radius);
  const rows = new Float64Array(6 * radius + 4);
  let best = 0, slope = 0;
  for (let i = -14; i <= 14; i++) {
    const tilt = i / 40;
    let mass = 0;
    rows.fill(0);
    for (let x = x0; x < x1; x++) {
      const offset = radius + 1 - y0 - (x - cx) * tilt;
      const shift = Math.floor(offset), fraction = offset - shift;
      for (let y = y0; y < y1; y++) {
        const value = 180 - ink[y * width + x];
        if (value <= 0) continue;
        rows[y + shift] += value * (1 - fraction);
        rows[y + shift + 1] += value * fraction;
        mass += value;
      }
    }
    if (mass < radius * radius * 5) return 0;
    let score = 0;
    for (const weight of rows) score += weight * weight;
    score *= 1 - .14 * Math.abs(tilt);
    if (score > best) { best = score; slope = tilt; }
  }
  return slope;
}

export function documentSlopes(ink: Uint8Array, width: number, height: number) {
  const nx = Math.ceil(width / step) + 1, ny = Math.ceil(height / (step * 2)) + 1;
  const field = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) field[j * nx + i] = lineSlope(ink, width, height, i * step, j * step * 2);
  }
  const at = (x: number, y: number) => field[Math.min(nx - 1, Math.max(0, x)) + Math.min(ny - 1, Math.max(0, y)) * nx];
  const smooth = Array.from(field, (value, k) => {
    const x = k % nx, y = Math.floor(k / nx);
    const adjacent = at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1);
    const diagonal = at(x - 1, y - 1) + at(x + 1, y + 1) + at(x + 1, y - 1) + at(x - 1, y + 1);
    return (value * 4 + adjacent * 2 + diagonal) / 16;
  });
  // Не меняем ровные листы и короткие фрагменты без надежной оценки наклона.
  if (smooth.filter((v) => Math.abs(v) > .052).length < Math.max(6, smooth.length * .06)) return null;
  return (x: number, y: number) => {
    const u = Math.min(nx - 1.001, Math.max(0, x / step));
    const v = Math.min(ny - 1.001, Math.max(0, y / (2 * step)));
    const i = Math.floor(u) + Math.floor(v) * nx, dx = u % 1, dy = v % 1;
    return (smooth[i] * (1 - dx) + smooth[i + 1] * dx) * (1 - dy)
      + (smooth[i + nx] * (1 - dx) + smooth[i + nx + 1] * dx) * dy;
  };
}

// Идем от середины страницы к краям, следуя изгибу строки.
export function straightenLines(ink: Uint8Array, width: number, height: number, scale: number,
  slope: (x: number, y: number) => number) {
  const center = Math.floor(width / 2);
  const result = new Uint8Array(ink.length).fill(255);
  for (let row = 0; row < height; row++) {
    for (const direction of [-1, 1]) {
      let y = row;
      for (let x = center; x >= 0 && x < width; x += direction) {
        if (y >= 0 && y < height - 1) {
          const i = Math.floor(y) * width + x;
          result[row * width + x] = ink[i] * (1 - y % 1) + ink[i + width] * (y % 1);
        }
        y += direction * slope(x * scale, y * scale);
      }
    }
  }
  return result;
}
