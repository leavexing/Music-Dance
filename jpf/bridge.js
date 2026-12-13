import { canvasFromFile } from './app/imaging.js';
import { recognizeCanvas } from './app/recognize.js';
import { importSamples } from './app/samples.js';
import { noteInfo } from './app/pitch-map.js';

const samplesReady = (async () => {
  try {
    const response = await fetch(new URL('./samples/training-pack.json', import.meta.url), { cache: 'no-store' });
    if (response.ok) importSamples(await response.json());
  } catch (error) {
    console.warn('内置样本包加载失败', error);
  }
})();

function acceptedToken(token, medH, medW) {
  if (token.type !== 'note' || token.pitch === 0) return false;
  const high = !!(token.circled || Number(token.octave) > 0);
  const highByDot = !!token.highByDot;
  const rawConfidence = Number.isFinite(token.rawConfidence) ? token.rawConfidence : token.confidence;
  const margin = Number.isFinite(token.margin) ? token.margin : 0;
  const distance = Number.isFinite(token.distance) ? token.distance : 0;
  const rowText = Number(token.rowText) || 0;
  const rowRing = Number(token.rowRing) || 0;
  const realRing = !!(token.circled && token.ringBbox);
  const sampleStrong = rawConfidence >= 0.62 && margin >= 0.3;
  const strong = sampleStrong && distance <= 0.14 && !token.rejected;
  const ringContext = rowRing >= 2 || Number(token.rowStrong) >= 4;

  let accepted = false;
  if (realRing) {
    accepted = rawConfidence >= 0.25 && distance <= 0.24;
  } else if (highByDot) {
    accepted = rawConfidence >= 0.3 && distance <= 0.22;
  } else if (ringContext) {
    accepted = rowText >= 3
      ? rawConfidence >= 0.28 && margin >= 0.03 && distance <= 0.28
      : rawConfidence >= 0.2 && distance <= 0.3;
  } else if (rowText >= 3) {
    accepted = strong && rawConfidence >= 0.65;
  } else {
    accepted = rawConfidence >= 0.55 && margin >= 0.28 && distance <= 0.14;
  }
  if (token.rejected) {
    if (ringContext) {
      if (rawConfidence < 0.2) accepted = false;
    } else if (!sampleStrong) {
      accepted = false;
    }
  }
  if (!accepted) return false;
  if (token.circled && !token.ringBbox) return false;

  const aspect = token.bbox.w / Math.max(1, token.bbox.h);
  if (aspect < (highByDot ? 0.08 : 0.2)) return false;
  const narrowHigh = !!(token.circled || highByDot);
  if (narrowHigh) {
    if (medH && (token.bbox.h < medH * 0.3 || token.bbox.h > medH * 1.7)) return false;
  } else if (medH && medW) {
    if (token.bbox.h < medH * 0.45 || token.bbox.h > medH * 1.7) return false;
    if (token.bbox.w < medW * 0.15 || token.bbox.w > medW * 2.0) return false;
    if (aspect < 0.2 || aspect > 0.95) return false;
  }
  return !!noteInfo(token.pitch, high);
}

function buildNoteEntries(tokens, result) {
  const medH = Number(result?.stats?.medH) || 0;
  const medW = Number(result?.stats?.medW) || 0;
  const entries = [];
  for (const token of tokens || []) {
    if (!acceptedToken(token, medH, medW)) continue;
    const high = !!(token.circled || Number(token.octave) > 0);
    const info = noteInfo(token.pitch, high);
    if (!info) continue;
    const visible = token.ringBbox || token.highDotBbox || token.bbox;
    entries.push({
      token,
      info,
      rowIndex: token.rowIndex || 0,
      center: visible.x + visible.w / 2,
    });
  }

  const chorus = result?.chorus;
  if (!chorus?.found || !entries.length) return entries;

  return entries.filter((entry) => {
    const box = entry.token.ringBbox || entry.token.highDotBbox || entry.token.bbox;
    const cy = box.y + box.h / 2;
    return !(cy > chorus.cy + chorus.h * 0.45
      || (Math.abs(cy - chorus.cy) <= chorus.h * 0.6 && box.x > chorus.x + chorus.w * 0.2));
  });
}

function buildCodeText(entries) {
  if (!entries.length) return '';
  const rows = new Map();
  for (const entry of entries) {
    if (!rows.has(entry.rowIndex)) rows.set(entry.rowIndex, []);
    rows.get(entry.rowIndex).push(entry);
  }
  return [...rows.keys()]
    .sort((a, b) => a - b)
    .map((key) => rows.get(key)
      .sort((a, b) => a.center - b.center)
      .map((entry) => entry.info.code)
      .join(' '))
    .filter(Boolean)
    .join('\n');
}

export function factoryReady() {
  return samplesReady;
}

function disposeResult(result, sourceCanvas) {
  if (!result) return;
  for (const canvas of [result.binaryCanvas, result.page]) {
    if (canvas && canvas !== sourceCanvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
  result.binary = null;
  if (result.tokens) result.tokens.length = 0;
  if (result.overlay) result.overlay.length = 0;
}

export async function recognizeFile(file, onProgress) {
  if (!file || !String(file.type || '').startsWith('image/')) {
    throw new Error('请选择图片文件');
  }
  await samplesReady;
  const loaded = await canvasFromFile(file);
  let result = null;
  try {
    result = await recognizeCanvas(loaded.canvas, { sensitivity: 55, mode: 'adaptive' }, onProgress);
    return buildCodeText(buildNoteEntries(result.tokens, result));
  } finally {
    disposeResult(result, loaded.canvas);
    loaded.canvas.width = 0;
    loaded.canvas.height = 0;
  }
}

export { buildCodeText, buildNoteEntries };
