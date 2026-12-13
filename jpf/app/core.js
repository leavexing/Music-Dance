export const DEFAULT_TEXT = "3 3 5 6 | 1' 6 5 - | 5 5 6 5 | 3 - - - | 2 3 5 6 | 5 3 2 1 | 1 - - -";

export const KEY_OPTIONS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
export const TIME_OPTIONS = ['2/4', '3/4', '4/4', '6/8', '3/8'];

const PROJECT_KEY = 'jianpu.project.v1';

export const project = {
  title: '茉莉花（示例）',
  key: 'C',
  time: '4/4',
  tempo: 88,
  text: DEFAULT_TEXT,
  sourceMode: 'standard',
  updatedAt: 0,
};

const DEFAULT_PROJECT = { ...project };

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function debounce(fn, wait = 180) {
  let timer = 0;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

export function storageGet(key, fallback = null) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (error) {
    console.warn('读取本地数据失败', key, error);
    return fallback;
  }
}

export function storageSet(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    console.warn('写入本地数据失败', key, error);
    return false;
  }
}

export function storageRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch (error) {
    console.warn('删除本地数据失败', key, error);
  }
}

export function loadProject() {
  const saved = storageGet(PROJECT_KEY, null);
  if (saved && typeof saved === 'object') {
    if (typeof saved.title === 'string') project.title = saved.title.slice(0, 80);
    if (KEY_OPTIONS.includes(saved.key)) project.key = saved.key;
    if (TIME_OPTIONS.includes(saved.time)) project.time = saved.time;
    if (Number.isFinite(Number(saved.tempo))) project.tempo = clamp(Math.round(Number(saved.tempo)), 40, 208);
    if (typeof saved.text === 'string') project.text = saved.text.slice(0, 20000);
    project.sourceMode = saved.sourceMode === 'sequence' ? 'sequence' : 'standard';
    project.updatedAt = Number(saved.updatedAt) || 0;
  }
  return project;
}

export function saveProject() {
  project.updatedAt = Date.now();
  storageSet(PROJECT_KEY, project);
}

export function resetProject() {
  Object.assign(project, DEFAULT_PROJECT, { updatedAt: Date.now() });
  storageSet(PROJECT_KEY, project);
}

let toastTimer = 0;
export function toast(message, type = 'info') {
  const el = $('#toast');
  if (!el) return;
  el.textContent = message;
  el.classList.toggle('is-error', type === 'error');
  el.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-visible'), type === 'error' ? 4200 : 2600);
}

export function formatPercent(value) {
  if (!Number.isFinite(value)) return '—';
  return `${Math.round(value * 100)}%`;
}

export function sanitizeFilename(name, fallback = 'jianpu') {
  const cleaned = String(name || '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);
  return cleaned || fallback;
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadJSON(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  downloadBlob(blob, filename);
}

export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (error) {
    console.warn('剪贴板 API 失败，尝试后备方案', error);
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;left:-9999px;top:0;';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch (error) {
    console.warn('复制失败', error);
    return false;
  }
}

export function showView(name) {
  const valid = ['recognize', 'edit', 'train', 'help'];
  const view = valid.includes(name) ? name : 'recognize';
  $$('.view').forEach((section) => {
    section.classList.toggle('is-active', section.id === `view-${view}`);
  });
  $$('.nav-link').forEach((link) => {
    link.classList.toggle('is-active', link.dataset.view === view);
  });
  if (location.hash !== `#${view}`) {
    history.replaceState(null, '', `#${view}`);
  }
  window.dispatchEvent(new CustomEvent('view-changed', { detail: { view } }));
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  return view;
}

export function initNavigation() {
  window.addEventListener('hashchange', () => {
    const name = location.hash.replace('#', '') || 'recognize';
    showView(name);
  });
  document.addEventListener('click', (event) => {
    const go = event.target.closest('[data-go-view]');
    if (go) {
      event.preventDefault();
      showView(go.dataset.goView);
    }
  });
  const initial = location.hash.replace('#', '') || 'recognize';
  showView(initial);
}

export function runDiagnostics() {
  let resources = [];
  try {
    resources = performance.getEntriesByType('resource');
  } catch (error) {
    resources = [];
  }
  const external = resources.filter((entry) => {
    try {
      const url = new URL(entry.name);
      return url.origin !== location.origin;
    } catch (error) {
      return false;
    }
  });
  const mode = location.protocol === 'file:' ? 'file://（受限）' : '本机 HTTP · 可离线';
  const countText = String(resources.length);
  const extText = external.length === 0 ? '0（纯本地）' : String(external.length);
  const diagResources = $('#diag-resources');
  const diagExternal = $('#diag-external');
  const diagMode = $('#diag-mode');
  if (diagResources) diagResources.textContent = countText;
  if (diagExternal) diagExternal.textContent = extText;
  if (diagMode) diagMode.textContent = mode;
  const badge = $('#net-badge-text');
  if (badge) badge.textContent = external.length === 0 ? '外部请求 0' : `外部请求 ${external.length}`;
  const foot = $('#footer-net');
  if (foot) foot.textContent = external.length === 0 ? '外部请求 0 · 已自检' : `外部请求 ${external.length}`;
  return { resources: resources.length, external: external.length, mode };
}

export function tick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function svgIcon(name) {
  const paths = {
    play: '<path d="M8 5.5v13l11-6.5-11-6.5Z"/>',
    stop: '<path d="M7 7h10v10H7z"/>',
  };
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name] || ''}</svg>`;
}