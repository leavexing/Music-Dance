import { createCanvas, ctx2d, normalizeBitmap } from './imaging.js';

const FONT_FAMILIES = [
  'Times New Roman',
  'Georgia',
  'Baskerville',
  'Songti SC',
  'STSong',
  'Arial',
  'Helvetica Neue',
  'PingFang SC',
  'Courier New',
  'Andale Mono',
];
const FONT_WEIGHTS = ['400', '500', '700'];
const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8];
const NEGATIVE_FONTS = ['PingFang SC', 'Songti SC', 'Arial', 'Helvetica Neue'];
const NEGATIVE_CHARS = 'DFHKMNP RUVWXY的一是不了在人有我他这为之大来以个中上到说国和地也子时道出而要于就下得可你年生自会那后能对着事其里所去行过家十用发天如然作方成者多日都三小二无同么经法当起与好看学进种将还分此心前面又定见只主没公从。，、！？：；（）《》“”‘’…—'.replace(/\s+/g, '');

let templates = [];
let negativeTemplates = [];
let keywordTemplates = [];
let buildPromise = null;
let buildError = null;

function renderGlyph(family, weight, digit, size = 96, fontSize = 72) {
  const canvas = createCanvas(size, size);
  const ctx = ctx2d(canvas);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#000000';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `${weight} ${fontSize}px "${family}"`;
  ctx.fillText(String(digit), size / 2, size / 2 + 1);

  const image = ctx.getImageData(0, 0, size, size);
  const ink = new Float32Array(size * size);
  let minX = size;
  let minY = size;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = (y * size + x) * 4;
      const v = 1 - (image.data[p] + image.data[p + 1] + image.data[p + 2]) / (3 * 255);
      const a = v > 0.08 ? v : 0;
      ink[y * size + x] = a;
      if (a > 0.08) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  const cw = maxX - minX + 1;
  const ch = maxY - minY + 1;
  const cropped = new Float32Array(cw * ch);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      cropped[y * cw + x] = ink[(minY + y) * size + minX + x];
    }
  }
  const normalized = normalizeBitmap(cropped, cw, ch, 24, 2);
  return {
    label: digit,
    family,
    weight,
    data: normalized.data,
    aspect: normalized.aspect,
  };
}

export async function ensureTemplates() {
  if (templates.length) return templates;
  if (buildPromise) return buildPromise;
  buildPromise = (async () => {
    try {
      if (document.fonts && document.fonts.ready) {
        await Promise.race([
          document.fonts.ready,
          new Promise((resolve) => setTimeout(resolve, 1200)),
        ]);
      }
    } catch (error) {
      console.warn('字体就绪检查失败，继续使用系统字体', error);
    }
    const seen = new Set();
    const built = [];
    for (const family of FONT_FAMILIES) {
      for (const weight of FONT_WEIGHTS) {
        for (const digit of DIGITS) {
          const item = renderGlyph(family, weight, digit);
          if (!item) continue;
          let hash = `${digit}:`;
          for (let i = 0; i < item.data.length; i += 3) {
            hash += Math.round(item.data[i] * 24).toString(36);
          }
          hash += `:${Math.round(item.aspect * 20)}`;
          if (seen.has(hash)) continue;
          seen.add(hash);
          built.push(item);
        }
      }
    }
    templates = built;
    if (!templates.length) throw new Error('无法生成字体模板');

    const negativeSeen = new Set();
    const negatives = [];
    for (const family of NEGATIVE_FONTS) {
      for (const char of NEGATIVE_CHARS) {
        const item = renderGlyph(family, '400', char);
        if (!item) continue;
        let hash = `n:${char}:`;
        for (let i = 0; i < item.data.length; i += 3) {
          hash += Math.round(item.data[i] * 24).toString(36);
        }
        hash += `:${Math.round(item.aspect * 20)}`;
        if (negativeSeen.has(hash)) continue;
        negativeSeen.add(hash);
        negatives.push({ ...item, char });
      }
    }
    negativeTemplates = negatives;

    const keywords = [];
    for (const family of FONT_FAMILIES) {
      for (const weight of ['400', '700']) {
        for (const char of ['副', '歌']) {
          const item = renderGlyph(family, weight, char);
          if (item) keywords.push({ ...item, char });
        }
      }
    }
    keywordTemplates = keywords;
    return templates;
  })().catch((error) => {
    buildError = error;
    buildPromise = null;
    throw error;
  });
  return buildPromise;
}

export function getTemplates() {
  return templates;
}

export function getTemplateError() {
  return buildError;
}

export function matchKeywordGlyph(density, aspect) {
  const result = {
    副: { distance: Infinity, family: '' },
    歌: { distance: Infinity, family: '' },
  };
  for (const template of keywordTemplates) {
    const dist = mse(density, template.data)
      + 0.01 * Math.abs(Math.log((aspect + 0.001) / (template.aspect + 0.001)));
    if (dist < result[template.char].distance) {
      result[template.char].distance = dist;
      result[template.char].family = template.family;
    }
  }
  return result;
}

function mse(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return sum / a.length;
}

export function templateScores(density, aspect) {
  if (!templates.length) return null;
  const byLabel = new Map();
  for (const template of templates) {
    const dist = mse(density, template.data)
      + 0.015 * Math.abs(Math.log((aspect + 0.001) / (template.aspect + 0.001)));
    const current = byLabel.get(template.label);
    if (!current || dist < current.dist) {
      byLabel.set(template.label, { dist, family: template.family, weight: template.weight });
    }
  }
  return byLabel;
}

function softmaxWeights(byLabel, tau) {
  let max = -Infinity;
  for (const value of byLabel.values()) {
    if (value.dist > max) max = value.dist;
  }
  let total = 0;
  const weights = new Map();
  for (const [label, value] of byLabel.entries()) {
    const w = Math.exp(-(value.dist - max) / tau);
    weights.set(label, w);
    total += w;
  }
  if (total > 0) {
    for (const [label, w] of weights.entries()) weights.set(label, w / total);
  }
  return weights;
}

export function classifyGlyph(density, aspect, options = {}) {
  const { sampleScores = null, sensitivity = 55 } = options;
  const templateMap = templateScores(density, aspect);
  if (!templateMap) {
    return { label: null, confidence: 0, distance: Infinity, accepted: false, scores: [], source: 'none' };
  }

  const templateWeights = softmaxWeights(templateMap, 0.028);
  const sampleMap = new Map();
  if (sampleScores && sampleScores.total > 0) {
    for (const [label, value] of Object.entries(sampleScores.labels || {})) {
      if (value && value.count > 0) {
        sampleMap.set(Number(label), { dist: value.dist, count: value.count });
      }
    }
  }

  let sampleWeight = 0;
  if (sampleMap.size > 0) {
    let bestSampleDist = Infinity;
    for (const value of sampleMap.values()) {
      if (value.dist < bestSampleDist) bestSampleDist = value.dist;
    }
    const reliability = Math.exp(-bestSampleDist / 0.022);
    sampleWeight = Math.min(0.64, 0.16 + (sampleScores.total / 140) * 0.48) * reliability;
  }
  const templateWeight = 1 - sampleWeight;
  const sampleWeights = sampleMap.size ? softmaxWeights(sampleMap, 0.032) : new Map();

  let total = 0;
  const combined = new Map();
  for (const label of DIGITS) {
    const w = templateWeight * (templateWeights.get(label) || 0)
      + sampleWeight * (sampleWeights.get(label) || 0);
    combined.set(label, w);
    total += w;
  }
  if (total <= 0) total = 1;
  for (const [label, w] of combined.entries()) combined.set(label, w / total);

  const ranked = [...combined.entries()].sort((a, b) => b[1] - a[1]);
  const [bestLabel, bestProb] = ranked[0] || [null, 0];
  const secondProb = ranked[1] ? ranked[1][1] : 0;
  const margin = Math.max(0, bestProb - secondProb);
  const confidence = Math.min(0.995, bestProb * 0.7 + margin * 0.3 + 0.06);
  const templateInfo = templateMap.get(bestLabel);
  const acceptanceThreshold = 0.69 - (sensitivity / 100) * 0.39;
  let templateBestDistance = Infinity;
  for (const value of templateMap.values()) {
    if (value.dist < templateBestDistance) templateBestDistance = value.dist;
  }
  let negativeDistance = Infinity;
  if (negativeTemplates.length) {
    for (const template of negativeTemplates) {
      const dist = mse(density, template.data)
        + 0.012 * Math.abs(Math.log((aspect + 0.001) / (template.aspect + 0.001)));
      if (dist < negativeDistance) negativeDistance = dist;
    }
  }
  const rejected = negativeTemplates.length > 0
    && Number.isFinite(negativeDistance)
    && negativeDistance < templateBestDistance * 0.86
    && (confidence < 0.6 || margin < 0.3);

  return {
    label: bestLabel,
    confidence,
    rawConfidence: confidence,
    distance: templateInfo ? templateInfo.dist : Infinity,
    templateBestDistance,
    negativeDistance,
    rejected,
    margin,
    accepted: confidence >= acceptanceThreshold && !rejected,
    threshold: acceptanceThreshold,
    scores: ranked.slice(0, 3).map(([label, prob]) => ({ label, prob })),
    source: sampleMap.size ? 'sample+template' : 'template',
    family: templateInfo ? templateInfo.family : '',
  };
}