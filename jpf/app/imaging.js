export const RECOGNITION_MAX_SIDE = 3000;

export function createCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

export function ctx2d(canvas, options = {}) {
  return canvas.getContext('2d', options);
}

export async function canvasFromFile(file, maxSide = RECOGNITION_MAX_SIDE) {
  if (!file || !file.type || !file.type.startsWith('image/')) {
    throw new Error('请选择图片文件');
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const originalWidth = img.naturalWidth || img.width;
    const originalHeight = img.naturalHeight || img.height;
    if (!originalWidth || !originalHeight) throw new Error('图片尺寸无效');
    const scale = Math.min(1, maxSide / Math.max(originalWidth, originalHeight));
    const width = Math.max(1, Math.round(originalWidth * scale));
    const height = Math.max(1, Math.round(originalHeight * scale));
    const canvas = createCanvas(width, height);
    const ctx = ctx2d(canvas, { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);
    return {
      canvas,
      name: file.name || '简谱图片',
      originalWidth,
      originalHeight,
      width,
      height,
      scale,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('无法解码这张图片，请换用 JPG 或 PNG'));
    img.src = url;
  });
}

export function cloneCanvas(source) {
  const canvas = createCanvas(source.width, source.height);
  const ctx = ctx2d(canvas, { willReadFrequently: true });
  ctx.drawImage(source, 0, 0);
  return canvas;
}

export function rotateCanvas(source, degrees) {
  const angle = Number(degrees) || 0;
  if (Math.abs(angle) < 0.01) return source;
  const rad = (angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const w = source.width;
  const h = source.height;
  const outW = Math.ceil(Math.abs(w * cos) + Math.abs(h * sin));
  const outH = Math.ceil(Math.abs(w * sin) + Math.abs(h * cos));
  const canvas = createCanvas(outW, outH);
  const ctx = ctx2d(canvas, { willReadFrequently: true });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.translate(outW / 2, outH / 2);
  ctx.rotate(rad);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, -w / 2, -h / 2);
  return canvas;
}

export function grayFromCanvas(canvas, { stretch = true } = {}) {
  const ctx = ctx2d(canvas, { willReadFrequently: true });
  const { width, height } = canvas;
  const image = ctx.getImageData(0, 0, width, height);
  const src = image.data;
  const total = width * height;
  const gray = new Uint8ClampedArray(total);
  const hist = new Uint32Array(256);

  for (let i = 0, p = 0; i < total; i++, p += 4) {
    const g = (src[p] * 299 + src[p + 1] * 587 + src[p + 2] * 114 + 500) / 1000;
    const v = g < 0 ? 0 : g > 255 ? 255 : g | 0;
    gray[i] = v;
    hist[v]++;
  }

  if (stretch) {
    const lowTarget = total * 0.004;
    const highTarget = total * 0.996;
    let acc = 0;
    let low = 0;
    let high = 255;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= lowTarget) { low = i; break; }
    }
    acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= highTarget) { high = i; break; }
    }
    if (high - low >= 24 && high > 32) {
      const scale = 255 / (high - low);
      for (let i = 0; i < total; i++) {
        const v = (gray[i] - low) * scale;
        gray[i] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
  }

  return { data: gray, width, height };
}

export function otsuThreshold(gray) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let bestVar = -1;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > bestVar) {
      bestVar = between;
      best = t;
    }
  }
  return best;
}

export function adaptiveThreshold(gray, width, height, sensitivity = 55) {
  const stride = width + 1;
  const sumIntegral = new Uint32Array((width + 1) * (height + 1));
  const sqIntegral = new Float64Array((width + 1) * (height + 1));

  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    let rowSq = 0;
    const rowOffset = (y + 1) * stride + 1;
    const prevOffset = y * stride + 1;
    const grayRow = y * width;
    for (let x = 0; x < width; x++) {
      const v = gray[grayRow + x];
      rowSum += v;
      rowSq += v * v;
      const idx = rowOffset + x;
      sumIntegral[idx] = sumIntegral[prevOffset + x] + rowSum;
      sqIntegral[idx] = sqIntegral[prevOffset + x] + rowSq;
    }
  }

  const k = 0.02 + (sensitivity / 100) * 0.24;
  const win = Math.max(15, Math.round(Math.min(width, height) / 42));
  const rad = win >> 1;
  const out = new Uint8Array(width * height);

  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - rad);
    const y1 = Math.min(height - 1, y + rad);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - rad);
      const x1 = Math.min(width - 1, x + rad);
      const count = (x1 - x0 + 1) * (y1 - y0 + 1);
      const a = (y0) * stride + x0;
      const b = (y0) * stride + (x1 + 1);
      const c = (y1 + 1) * stride + x0;
      const d = (y1 + 1) * stride + (x1 + 1);
      const sum = sumIntegral[d] - sumIntegral[b] - sumIntegral[c] + sumIntegral[a];
      const sq = sqIntegral[d] - sqIntegral[b] - sqIntegral[c] + sqIntegral[a];
      const mean = sum / count;
      const variance = Math.max(0, sq / count - mean * mean);
      const std = Math.sqrt(variance);
      const threshold = mean * (1 + k * (std / 128 - 1));
      const g = gray[y * width + x];
      out[y * width + x] = g < threshold ? 1 : 0;
    }
  }
  return out;
}

export function binarize(gray, width, height, { mode = 'adaptive', sensitivity = 55 } = {}) {
  if (mode === 'otsu') {
    const base = otsuThreshold(gray);
    const threshold = Math.min(245, Math.max(20, base + (sensitivity - 50) * 0.35));
    const out = new Uint8Array(width * height);
    for (let i = 0; i < gray.length; i++) out[i] = gray[i] < threshold ? 1 : 0;
    return { binary: out, threshold, mode };
  }
  return { binary: adaptiveThreshold(gray, width, height, sensitivity), threshold: null, mode: 'adaptive' };
}

export function connectedComponents(binary, width, height) {
  const total = width * height;
  const labels = new Int32Array(total);
  const stack = new Int32Array(total);
  const components = [];
  let nextLabel = 0;

  for (let start = 0; start < total; start++) {
    if (!binary[start] || labels[start]) continue;
    nextLabel++;
    let top = 0;
    stack[top++] = start;
    labels[start] = nextLabel;
    let minX = width;
    let maxX = -1;
    let minY = height;
    let maxY = -1;
    let area = 0;
    let sumX = 0;
    let sumY = 0;

    while (top > 0) {
      const idx = stack[--top];
      const x = idx % width;
      const y = (idx / width) | 0;
      area++;
      sumX += x;
      sumY += y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x < width - 1 ? x + 1 : width - 1;
      const y0 = y > 0 ? y - 1 : 0;
      const y1 = y < height - 1 ? y + 1 : height - 1;
      for (let ny = y0; ny <= y1; ny++) {
        const row = ny * width;
        for (let nx = x0; nx <= x1; nx++) {
          const nidx = row + nx;
          if (binary[nidx] && !labels[nidx]) {
            labels[nidx] = nextLabel;
            stack[top++] = nidx;
          }
        }
      }
    }

    components.push({
      label: nextLabel,
      x: minX,
      y: minY,
      w: maxX - minX + 1,
      h: maxY - minY + 1,
      area,
      cx: sumX / area,
      cy: sumY / area,
    });
  }

  return { labels, components, width, height, count: components.length };
}

export function extractMask(labels, width, comp) {
  const mask = new Uint8Array(comp.w * comp.h);
  const label = comp.label;
  for (let y = 0; y < comp.h; y++) {
    const srcRow = (comp.y + y) * width + comp.x;
    const dstRow = y * comp.w;
    for (let x = 0; x < comp.w; x++) {
      if (labels[srcRow + x] === label) mask[dstRow + x] = 1;
    }
  }
  return mask;
}

export function normalizeBitmap(data, bw, bh, size = 24, pad = 2) {
  if (!bw || !bh) {
    return { data: new Float32Array(size * size), aspect: 1, outW: 0, outH: 0 };
  }
  const content = size - pad * 2;
  const scale = Math.min(content / bw, content / bh);
  const outW = Math.max(1, Math.round(bw * scale));
  const outH = Math.max(1, Math.round(bh * scale));
  const offsetX = Math.floor((size - outW) / 2);
  const offsetY = Math.floor((size - outH) / 2);

  const stride = bw + 1;
  const integral = new Float64Array((bw + 1) * (bh + 1));
  for (let y = 0; y < bh; y++) {
    let row = 0;
    const srcRow = y * bw;
    const outRow = (y + 1) * stride;
    const prevRow = y * stride;
    for (let x = 0; x < bw; x++) {
      row += data[srcRow + x];
      integral[outRow + x + 1] = integral[prevRow + x + 1] + row;
    }
  }

  const vec = new Float32Array(size * size);
  for (let oy = 0; oy < outH; oy++) {
    const sy0 = (oy * bh) / outH;
    const sy1 = ((oy + 1) * bh) / outH;
    const y0 = Math.floor(sy0);
    const y1 = Math.min(bh, Math.max(y0 + 1, Math.ceil(sy1)));
    for (let ox = 0; ox < outW; ox++) {
      const sx0 = (ox * bw) / outW;
      const sx1 = ((ox + 1) * bw) / outW;
      const x0 = Math.floor(sx0);
      const x1 = Math.min(bw, Math.max(x0 + 1, Math.ceil(sx1)));
      const a = integral[y0 * stride + x0];
      const b = integral[y0 * stride + x1];
      const c = integral[y1 * stride + x0];
      const d = integral[y1 * stride + x1];
      const area = (x1 - x0) * (y1 - y0);
      const value = (d - b - c + a) / area;
      vec[(offsetY + oy) * size + offsetX + ox] = Math.max(0, Math.min(1, value));
    }
  }

  return { data: vec, aspect: bw / bh, outW, outH, offsetX, offsetY };
}

export function cropToDensity(labels, width, comp, size = 24, pad = 2) {
  const mask = extractMask(labels, width, comp);
  return normalizeBitmap(mask, comp.w, comp.h, size, pad);
}

export function densityToCanvasData(vec, size = 24) {
  const canvas = createCanvas(size, size);
  const ctx = ctx2d(canvas);
  const image = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const ink = Math.max(0, Math.min(1, vec[i] ?? 0));
    const v = Math.round(255 * (1 - ink));
    image.data[i * 4] = v;
    image.data[i * 4 + 1] = v;
    image.data[i * 4 + 2] = v;
    image.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

export function densityThumbnail(vec, size = 24, px = 36) {
  const source = densityToCanvasData(vec, size);
  const canvas = createCanvas(px, px);
  const ctx = ctx2d(canvas);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, px, px);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(source, 0, 0, px, px);
  return canvas.toDataURL('image/png');
}

export function binaryToCanvas(binary, width, height) {
  const canvas = createCanvas(width, height);
  const ctx = ctx2d(canvas);
  const image = ctx.createImageData(width, height);
  for (let i = 0; i < binary.length; i++) {
    const v = binary[i] ? 0 : 255;
    image.data[i * 4] = v;
    image.data[i * 4 + 1] = v;
    image.data[i * 4 + 2] = v;
    image.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

export function resizeCanvasForDisplay(source, maxWidth, maxHeight) {
  const ratio = Math.min(1, maxWidth / source.width, maxHeight / source.height);
  const canvas = createCanvas(source.width * ratio, source.height * ratio);
  const ctx = ctx2d(canvas);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}