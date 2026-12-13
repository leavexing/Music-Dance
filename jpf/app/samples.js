const STORAGE_KEY = 'jianpu.samples.v1';
const VEC_SIZE = 24 * 24;
const MAX_SAMPLES = 1200;

let samples = [];
let loaded = false;

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function hashBytes(bytes) {
  let hash = 2166136261;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function quantize(density) {
  const bytes = new Uint8Array(VEC_SIZE);
  for (let i = 0; i < VEC_SIZE; i++) {
    const v = Math.max(0, Math.min(1, density[i] || 0));
    bytes[i] = Math.round(v * 255);
  }
  return bytes;
}

function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    const list = Array.isArray(data) ? data : data.samples;
    if (!Array.isArray(list)) return;
    samples = list
      .filter((item) => item && Number.isInteger(item.label) && item.label >= 0 && item.label <= 7 && typeof item.data === 'string')
      .map((item, index) => {
        let vec;
        try {
          vec = base64ToBytes(item.data);
        } catch (error) {
          return null;
        }
        if (!vec || vec.length !== VEC_SIZE) return null;
        return {
          id: item.id || `legacy-${index}`,
          label: item.label,
          vec,
          ts: Number(item.ts) || 0,
          hash: hashBytes(vec),
        };
      })
      .filter(Boolean)
      .slice(-MAX_SAMPLES);
  } catch (error) {
    console.warn('读取样本库失败', error);
    samples = [];
  }
}

function persist() {
  try {
    const payload = {
      app: 'jianpu-studio',
      version: 1,
      size: 24,
      updatedAt: Date.now(),
      samples: samples.map((sample) => ({
        id: sample.id,
        label: sample.label,
        data: bytesToBase64(sample.vec),
        ts: sample.ts,
      })),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch (error) {
    console.warn('保存样本库失败（可能超出 localStorage 配额）', error);
    return false;
  }
}

function notify() {
  window.dispatchEvent(new CustomEvent('samples-changed'));
}

export function getSamples() {
  ensureLoaded();
  return samples;
}

export function getSampleCounts() {
  ensureLoaded();
  const byLabel = Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7].map((label) => [label, 0]));
  for (const sample of samples) byLabel[sample.label] = (byLabel[sample.label] || 0) + 1;
  return { total: samples.length, byLabel };
}

export function addSamples(entries) {
  ensureLoaded();
  if (!Array.isArray(entries) || entries.length === 0) return { added: 0, duplicates: 0 };
  const existing = new Set(samples.map((sample) => `${sample.label}:${sample.hash}`));
  let added = 0;
  let duplicates = 0;
  const now = Date.now();
  entries.forEach((entry, index) => {
    if (!entry || !Number.isInteger(entry.label) || entry.label < 0 || entry.label > 7) return;
    if (!(entry.density instanceof Float32Array) && !Array.isArray(entry.density)) return;
    const vec = quantize(entry.density);
    const hash = hashBytes(vec);
    const key = `${entry.label}:${hash}`;
    if (existing.has(key)) {
      duplicates++;
      return;
    }
    existing.add(key);
    samples.push({
      id: `${now}-${index}-${Math.random().toString(36).slice(2, 7)}`,
      label: entry.label,
      vec,
      ts: now,
      hash,
    });
    added++;
  });
  if (added > 0) {
    if (samples.length > MAX_SAMPLES) samples = samples.slice(-MAX_SAMPLES);
    persist();
    notify();
  }
  return { added, duplicates };
}

export function addSample(label, density) {
  return addSamples([{ label, density }]).added > 0;
}

export function clearSamples() {
  ensureLoaded();
  samples = [];
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (error) {
    console.warn('清空样本失败', error);
  }
  notify();
}

export function exportSamples() {
  ensureLoaded();
  return {
    app: 'jianpu-studio',
    kind: 'glyph-samples',
    version: 1,
    size: 24,
    createdAt: new Date().toISOString(),
    samples: samples.map((sample) => ({
      label: sample.label,
      data: bytesToBase64(sample.vec),
      ts: sample.ts,
    })),
  };
}

export function importSamples(payload) {
  ensureLoaded();
  let list = null;
  if (Array.isArray(payload)) list = payload;
  else if (payload && Array.isArray(payload.samples)) list = payload.samples;
  if (!list) throw new Error('不是有效的样本集文件');
  const existing = new Set(samples.map((sample) => `${sample.label}:${sample.hash}`));
  let added = 0;
  let skipped = 0;
  for (const item of list.slice(0, 5000)) {
    if (!item || !Number.isInteger(item.label) || item.label < 0 || item.label > 7) {
      skipped++;
      continue;
    }
    if (typeof item.data !== 'string') {
      skipped++;
      continue;
    }
    let vec;
    try {
      vec = base64ToBytes(item.data);
    } catch (error) {
      skipped++;
      continue;
    }
    if (vec.length !== VEC_SIZE) {
      skipped++;
      continue;
    }
    const hash = hashBytes(vec);
    const key = `${item.label}:${hash}`;
    if (existing.has(key)) {
      skipped++;
      continue;
    }
    existing.add(key);
    samples.push({
      id: `import-${Date.now()}-${added}`,
      label: item.label,
      vec,
      ts: Number(item.ts) || Date.now(),
      hash,
    });
    added++;
  }
  if (samples.length > MAX_SAMPLES) samples = samples.slice(-MAX_SAMPLES);
  if (added > 0) {
    persist();
    notify();
  }
  return { added, skipped };
}

export function knnScores(density, limit = MAX_SAMPLES) {
  ensureLoaded();
  if (!samples.length) return { total: 0, labels: {} };
  const query = quantize(density);
  const list = samples.length > limit ? samples.slice(-limit) : samples;
  const labels = {};
  let total = 0;
  for (const sample of list) {
    let sum = 0;
    const vec = sample.vec;
    for (let i = 0; i < VEC_SIZE; i++) {
      const diff = (query[i] - vec[i]) / 255;
      sum += diff * diff;
    }
    const dist = sum / VEC_SIZE;
    const current = labels[sample.label];
    if (!current) {
      labels[sample.label] = { dist, count: 1 };
    } else {
      current.count++;
      if (dist < current.dist) current.dist = dist;
    }
    total++;
  }
  return { total, labels };
}

export function selfCheck(limit = 260) {
  ensureLoaded();
  const list = samples.length > limit ? samples.slice(-limit) : samples;
  if (list.length < 4) {
    return { accuracy: null, used: list.length, total: samples.length };
  }
  let correct = 0;
  let evaluated = 0;
  for (let i = 0; i < list.length; i++) {
    const sample = list[i];
    let bestLabel = -1;
    let bestDist = Infinity;
    for (let j = 0; j < list.length; j++) {
      if (i === j) continue;
      let sum = 0;
      const a = sample.vec;
      const b = list[j].vec;
      for (let k = 0; k < VEC_SIZE; k++) {
        const diff = (a[k] - b[k]) / 255;
        sum += diff * diff;
      }
      if (sum < bestDist) {
        bestDist = sum;
        bestLabel = list[j].label;
      }
    }
    if (bestLabel !== -1) {
      evaluated++;
      if (bestLabel === sample.label) correct++;
    }
  }
  return {
    accuracy: evaluated ? correct / evaluated : null,
    used: list.length,
    total: samples.length,
    correct,
    evaluated,
  };
}