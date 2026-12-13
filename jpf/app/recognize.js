import {
  binaryToCanvas,
  binarize,
  connectedComponents,
  cropToDensity,
  densityThumbnail,
  grayFromCanvas,
  normalizeBitmap,
  rotateCanvas,
} from './imaging.js';
import { classifyGlyph, ensureTemplates, matchKeywordGlyph } from './templates.js';
import { knnScores } from './samples.js';
import { noteTokens } from './notation.js';
import { median } from './core.js';

const LOW_CONFIDENCE = 0.55;

function tick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function report(onProgress, percent, title, detail) {
  try {
    onProgress?.(percent, title, detail);
  } catch (error) {
    console.warn('进度回调失败', error);
  }
}

function geometricRole(comp, medH) {
  const aspect = comp.w / comp.h;
  if (comp.h >= medH * 1.45 && comp.w <= medH * 0.6 && aspect <= 0.5) return 'bar';
  if (comp.h <= medH * 0.35 && comp.w >= medH * 0.38 && aspect >= 2.0) return 'line';
  if (
    comp.w <= medH * 0.44
    && comp.h <= medH * 0.44
    && comp.area <= medH * medH * 0.3
    && aspect >= 0.35
    && aspect <= 2.8
    && comp.w >= 2
    && comp.h >= 2
  ) return 'dot';
  return 'unknown';
}

function ringHoleFraction(comp, labels, width) {
  if (comp._ringHole != null) return comp._ringHole;
  const W = comp.w;
  const H = comp.h;
  if (!W || !H) return 0;
  const ink = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const src = (comp.y + y) * width + comp.x;
    for (let x = 0; x < W; x++) ink[y * W + x] = labels[src + x] === comp.label ? 1 : 0;
  }
  const seen = new Uint8Array(W * H);
  const queue = new Int32Array(W * H);
  const push = (x, y, top) => {
    const idx = y * W + x;
    if (seen[idx] || ink[idx]) return top;
    seen[idx] = 1;
    queue[top++] = idx;
    return top;
  };
  let top = 0;
  for (let x = 0; x < W; x++) {
    top = push(x, 0, top);
    top = push(x, H - 1, top);
  }
  for (let y = 0; y < H; y++) {
    top = push(0, y, top);
    top = push(W - 1, y, top);
  }
  while (top > 0) {
    const idx = queue[--top];
    const x = idx % W;
    const y = (idx / W) | 0;
    if (x > 0) top = push(x - 1, y, top);
    if (x < W - 1) top = push(x + 1, y, top);
    if (y > 0) top = push(x, y - 1, top);
    if (y < H - 1) top = push(x, y + 1, top);
  }
  let largest = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      if (ink[idx] || seen[idx]) continue;
      let count = 0;
      seen[idx] = 2;
      queue[count++] = idx;
      for (let head = 0; head < count; head++) {
        const cell = queue[head];
        const cx = cell % W;
        const cy = (cell / W) | 0;
        for (const [nx, ny] of [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]]) {
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const nidx = ny * W + nx;
          if (ink[nidx] || seen[nidx]) continue;
          seen[nidx] = 2;
          queue[count++] = nidx;
        }
      }
      if (count > largest) largest = count;
    }
  }
  comp._ringHole = largest / (W * H);
  return comp._ringHole;
}

function isCircleRing(comp, medH, labels = null, width = 0) {
  if (!comp.h || !comp.w) return false;
  const aspect = comp.w / comp.h;
  if (aspect < 0.65 || aspect > 1.45) return false;
  if (comp.h < medH * 0.7 || comp.h > medH * 2.2) return false;
  if (comp.w < medH * 0.7 || comp.w > medH * 2.2) return false;
  if (comp.area / (comp.w * comp.h) >= 0.46) return false;
  if (labels && width && ringHoleFraction(comp, labels, width) < 0.3) return false;
  return true;
}

function findCircledDigits(components, medH, labels, width) {
  const rings = components.filter((comp) => isCircleRing(comp, medH, labels, width));
  const pairs = [];
  const claimed = new Set();
  for (const ring of rings) {
    let best = null;
    let bestScore = Infinity;
    for (const comp of components) {
      if (comp === ring || claimed.has(comp.label)) continue;
      if (comp.h < medH * 0.3 || comp.h > medH * 1.35) continue;
      if (comp.w < 2) continue;
      const aspect = comp.w / comp.h;
      if (aspect < 0.12 || aspect > 1.05) continue;
      if (comp.area < 8) continue;
      const centerDist = Math.hypot(comp.cx - ring.cx, comp.cy - ring.cy);
      if (centerDist > ring.w * 0.38) continue;
      const inside = comp.x >= ring.x - 2
        && comp.y >= ring.y - 2
        && comp.x + comp.w <= ring.x + ring.w + 2
        && comp.y + comp.h <= ring.y + ring.h + 2;
      if (!inside) continue;
      const score = centerDist + Math.abs(comp.h - medH * 0.7);
      if (score < bestScore) {
        bestScore = score;
        best = comp;
      }
    }
    if (best) {
      claimed.add(best.label);
      pairs.push({ ring, digit: best });
    }
  }
  return pairs;
}

function circleCoverage(binary, width, height, cx, cy, medH) {
  const minR = Math.max(3, Math.round(medH * 0.45));
  const maxR = Math.max(minR + 1, Math.round(medH * 1.5));
  const angles = 32;
  let best = 0;
  let bestRadius = 0;
  for (let r = minR; r <= maxR; r++) {
    let hits = 0;
    for (let a = 0; a < angles; a++) {
      const angle = (a / angles) * Math.PI * 2;
      const x = Math.round(cx + Math.cos(angle) * r);
      const y = Math.round(cy + Math.sin(angle) * r);
      if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) continue;
      let ink = false;
      for (let dy = -1; dy <= 1 && !ink; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (binary[(y + dy) * width + x + dx]) {
            ink = true;
            break;
          }
        }
      }
      if (ink) hits++;
    }
    const score = hits / angles;
    if (score > best) {
      best = score;
      bestRadius = r;
    }
  }
  return { score: best, radius: bestRadius };
}

function normalizeBinaryRegion(binary, width, height, bx, by, bw, bh) {
  const x0 = Math.max(0, Math.round(bx));
  const y0 = Math.max(0, Math.round(by));
  const x1 = Math.min(width, Math.round(bx + bw));
  const y1 = Math.min(height, Math.round(by + bh));
  let minX = x1;
  let minY = y1;
  let maxX = -1;
  let maxY = -1;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (!binary[y * width + x]) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) return null;
  const cw = maxX - minX + 1;
  const ch = maxY - minY + 1;
  const mask = new Uint8Array(cw * ch);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      mask[y * cw + x] = binary[(minY + y) * width + minX + x];
    }
  }
  const normalized = normalizeBitmap(mask, cw, ch, 24, 2);
  return { density: normalized.data, aspect: normalized.aspect, x: minX, y: minY, w: cw, h: ch };
}

function detectChorus(components, labels, binary, width, height, medH) {
  const candidates = components.filter((comp) => {
    if (isCircleRing(comp, medH, labels, width)) return false;
    const aspect = comp.w / comp.h;
    return comp.h >= medH * 0.6
      && comp.h <= medH * 4
      && aspect >= 0.25
      && aspect <= 3
      && comp.area >= medH * medH * 0.1;
  });
  const matches = [];
  for (const comp of candidates) {
    const normalized = cropToDensity(labels, width, comp, 24, 2);
    const result = matchKeywordGlyph(normalized.data, normalized.aspect);
    const fu = result['副'];
    const ge = result['歌'];
    if (fu.distance <= ge.distance && fu.distance < 0.09) {
      matches.push({ comp, char: '副', dist: fu.distance });
    } else if (ge.distance < fu.distance && ge.distance < 0.09) {
      matches.push({ comp, char: '歌', dist: ge.distance });
    }
  }

  let best = null;
  for (const left of matches) {
    if (left.char !== '副') continue;
    for (const right of matches) {
      if (right.char !== '歌') continue;
      if (right.comp.cx <= left.comp.cx) continue;
      const maxH = Math.max(left.comp.h, right.comp.h);
      const minH = Math.min(left.comp.h, right.comp.h);
      if (maxH / Math.max(1, minH) > 2) continue;
      if (Math.abs(left.comp.cy - right.comp.cy) > maxH * 0.35) continue;
      const gap = right.comp.x - (left.comp.x + left.comp.w);
      if (gap < -maxH * 0.2 || gap > maxH * 0.9) continue;
      const score = left.dist + right.dist;
      if (!best || score < best.score) {
        best = {
          score,
          x: left.comp.x,
          y: Math.min(left.comp.y, right.comp.y),
          w: right.comp.x + right.comp.w - left.comp.x,
          h: Math.max(left.comp.h, right.comp.h),
          cy: (left.comp.cy + right.comp.cy) / 2,
        };
      }
    }
  }

  // 汉字在宋体等字体中会拆成多个连通域；用文本行窗口再匹配一次。
  const textComps = candidates
    .slice()
    .sort((a, b) => (a.y - b.y) || (a.x - b.x));
  const lines = [];
  for (const comp of textComps) {
    let line = lines.find((item) => (
      comp.y < item.bottom + medH * 0.2
      && comp.y + comp.h > item.top - medH * 0.2
    ));
    if (!line) {
      line = { comps: [], top: comp.y, bottom: comp.y + comp.h };
      lines.push(line);
    }
    line.comps.push(comp);
    line.top = Math.min(line.top, comp.y);
    line.bottom = Math.max(line.bottom, comp.y + comp.h);
  }
  for (const line of lines) {
    const textHeight = line.bottom - line.top;
    if (textHeight < medH * 0.7 || textHeight > medH * 3.2) continue;
    const ordered = line.comps.sort((a, b) => a.x - b.x);
    for (const start of ordered) {
      for (const factor of [1.85, 2.0, 2.15, 2.3, 2.45]) {
        const winW = Math.round(textHeight * factor);
        if (start.x + winW > width + textHeight * 0.2) continue;
        const half = Math.round(winW / 2);
        const left = normalizeBinaryRegion(binary, width, height, start.x, line.top, half, textHeight);
        const right = normalizeBinaryRegion(binary, width, height, start.x + half, line.top, winW - half, textHeight);
        if (!left || !right) continue;
        const leftMatch = matchKeywordGlyph(left.density, left.aspect);
        const rightMatch = matchKeywordGlyph(right.density, right.aspect);
        const leftFu = leftMatch['副'].distance;
        const leftGe = leftMatch['歌'].distance;
        const rightFu = rightMatch['副'].distance;
        const rightGe = rightMatch['歌'].distance;
        if (leftFu >= leftGe || rightGe >= rightFu) continue;
        if (leftFu > 0.11 || rightGe > 0.11) continue;
        const score = leftFu + rightGe;
        if (!best || score < best.score) {
          best = {
            score,
            x: Math.min(left.x, right.x),
            y: line.top,
            w: right.x + right.w - Math.min(left.x, right.x),
            h: textHeight,
            cy: line.top + textHeight / 2,
          };
        }
      }
    }
  }

  if (!best || best.score > 0.13) return { found: false };
  return {
    found: true,
    x: best.x,
    y: best.y,
    w: best.w,
    h: best.h,
    cy: best.cy,
    confidence: Math.max(0, 1 - best.score * 5),
  };
}

function estimateMetrics(components, pageW, pageH) {
  const pool = components.filter((comp) => {
    if (comp.area < 30 || comp.h < 8 || comp.h > pageH * 0.3 || comp.w < 2) return false;
    const edgeX = pageW * 0.04;
    const edgeY = pageH * 0.04;
    const touchesEdge = comp.x < edgeX
      || comp.y < edgeY
      || comp.x + comp.w > pageW - edgeX
      || comp.y + comp.h > pageH - edgeY;
    if (touchesEdge && comp.area > pageW * pageH * 0.002) return false;
    return true;
  });
  if (!pool.length) return null;

  const narrow = pool.filter((comp) => {
    const aspect = comp.w / comp.h;
    return aspect >= 0.18 && aspect <= 0.85;
  });
  const source = narrow.length >= 4 ? narrow : pool;

  // 谱面数字会以相同字高、相似字宽大量重复；歌词与笔画的尺寸更分散。
  // 用二维尺寸直方图（带邻域平滑）找最密集的簇，比直接取中位数稳得多。
  const buckets = new Map();
  for (const comp of source) {
    const hb = Math.floor(comp.h / 2);
    const wb = Math.floor(comp.w / 2);
    for (let dh = -1; dh <= 1; dh++) {
      for (let dw = -1; dw <= 1; dw++) {
        const key = `${hb + dh}:${wb + dw}`;
        const weight = dh === 0 && dw === 0 ? 1 : dh === 0 || dw === 0 ? 0.5 : 0.28;
        buckets.set(key, (buckets.get(key) || 0) + weight);
      }
    }
  }
  let bestKey = null;
  let bestScore = -Infinity;
  for (const [key, score] of buckets.entries()) {
    if (score > bestScore) {
      bestScore = score;
      bestKey = key;
    }
  }
  let medH = 0;
  let medW = 0;
  if (bestKey) {
    const [hb, wb] = bestKey.split(':').map(Number);
    const centerH = (hb + 0.5) * 2;
    const centerW = (wb + 0.5) * 2;
    const members = source.filter((comp) => Math.abs(comp.h - centerH) <= 3 && Math.abs(comp.w - centerW) <= 3);
    if (members.length >= 3) {
      medH = median(members.map((comp) => comp.h));
      medW = median(members.map((comp) => comp.w));
    }
  }

  if (!medH) {
    const h0 = median(source.map((comp) => comp.h)) || 16;
    const close = source.filter((comp) => comp.h >= h0 * 0.62 && comp.h <= h0 * 1.65);
    medH = median(close.map((comp) => comp.h)) || h0;
    medW = median(close.map((comp) => comp.w)) || medH * 0.55;
  }

  // 圈音符页面常被歌词/标题拉大字号；用大量重复圆圈的尺寸校正基准字高。
  const ringCandidates = pool.filter((comp) => {
    const aspect = comp.w / comp.h;
    const fill = comp.area / (comp.w * comp.h);
    return aspect >= 0.66 && aspect <= 1.4
      && fill < 0.48
      && comp.h >= 10
      && comp.h <= pageH * 0.25;
  });
  if (ringCandidates.length >= 12) {
    const heightCounts = new Map();
    for (const comp of ringCandidates) {
      const key = Math.round(comp.h);
      heightCounts.set(key, (heightCounts.get(key) || 0) + 1);
    }
    let ringKey = 0;
    let ringCount = 0;
    for (const [key, count] of heightCounts.entries()) {
      if (count < 12) continue;
      if (key >= medH * 0.85 || key < medH * 0.3) continue;
      if (count > ringCount) {
        ringCount = count;
        ringKey = key;
      }
    }
    if (ringCount >= 12) {
      const members = ringCandidates.filter((comp) => Math.abs(comp.h - ringKey) <= 2);
      const ringH = median(members.map((comp) => comp.h));
      const ringW = median(members.map((comp) => comp.w));
      if (ringH < medH * 0.85 && ringH > medH * 0.35) {
        medH = ringH;
        medW = Math.max(2, ringW * 0.5);
      }
    }
  }

  return { medH: Math.max(6, medH), medW: Math.max(2, medW) };
}

function groupRows(candidates, medH) {
  const sorted = [...candidates].sort((a, b) => a.cy - b.cy);
  const groups = [];
  for (const comp of sorted) {
    let row = groups[groups.length - 1];
    if (!row || comp.cy - row.maxCy > medH * 0.95) {
      row = { items: [], maxCy: comp.cy };
      groups.push(row);
    }
    row.items.push(comp);
    row.maxCy = Math.max(row.maxCy, comp.cy);
  }
  return groups.map((group) => {
    const items = group.items.sort((a, b) => a.cx - b.cx);
    const left = Math.min(...items.map((comp) => comp.x));
    const right = Math.max(...items.map((comp) => comp.x + comp.w));
    const top = Math.min(...items.map((comp) => comp.y));
    const bottom = Math.max(...items.map((comp) => comp.y + comp.h));
    const spread = right - left;
    return {
      items,
      left,
      right,
      top,
      bottom,
      spread,
      cy: (top + bottom) / 2,
      dots: [],
      lines: [],
      bars: [],
      rowIndex: 0,
    };
  }).filter((row) => row.items.length >= 2 && row.spread >= medH * 0.65);
}

function rowDistance(comp, row) {
  return Math.max(row.top - comp.cy, comp.cy - row.bottom, 0);
}

function assignToRow(comp, rows, medW, maxDistance, pads = {}) {
  const leftPad = pads.left ?? medW * 2.2;
  const rightPad = pads.right ?? medW * 2.2;
  let best = null;
  let bestDist = Infinity;
  for (const row of rows) {
    if (comp.cx < row.left - leftPad || comp.cx > row.right + rightPad) continue;
    const dist = rowDistance(comp, row);
    if (dist < bestDist) {
      bestDist = dist;
      best = row;
    }
  }
  if (best && bestDist <= maxDistance) return best;
  return null;
}

function assignDots(row, medH) {
  const notes = row.items;
  for (const dot of row.dots) {
    let bestNote = null;
    let bestScore = Infinity;
    for (const note of notes) {
      const hdist = Math.abs(dot.cx - note.cx);
      if (hdist > Math.max(note.w * 1.5, medH * 0.85)) continue;
      let verticalOk = false;
      if (dot.cy < note.y - medH * 0.06) {
        if (hdist > Math.max(2, note.w * 0.85)) continue;
        verticalOk = dot.cy >= note.y - medH * 1.15;
      } else if (dot.cy > note.y + note.h + medH * 0.04) {
        if (hdist > Math.max(2, note.w * 0.85)) continue;
        verticalOk = dot.cy <= note.y + note.h + medH * 1.05;
      } else {
        verticalOk = dot.cx > note.cx;
      }
      if (!verticalOk) continue;
      const score = hdist + Math.abs(dot.cy - (note.y + note.h / 2)) * 0.2;
      if (score < bestScore) {
        bestScore = score;
        bestNote = note;
      }
    }
    if (!bestNote) continue;
    if (dot.cy < bestNote.y - medH * 0.06) {
      bestNote._upDots = (bestNote._upDots || 0) + 1;
      dot.assigned = 'octave-up';
    } else if (dot.cy > bestNote.y + bestNote.h + medH * 0.04) {
      bestNote._downDots = (bestNote._downDots || 0) + 1;
      dot.assigned = 'octave-down';
    } else {
      bestNote._dotted = true;
      dot.assigned = 'rhythm-dot';
    }
    dot.assignedTo = bestNote;
  }
}

function assignUnderlines(row, medH) {
  for (const line of row.lines) {
    const below = line.cy > row.bottom - medH * 0.08;
    if (!below) continue;
    if (line.cy > row.bottom + medH * 1.0) continue;
    for (const note of row.items) {
      const overlap = Math.max(0, Math.min(line.x + line.w, note.x + note.w) - Math.max(line.x, note.x));
      const spansCenter = line.x - note.w * 0.25 <= note.cx && line.x + line.w + note.w * 0.25 >= note.cx;
      if (overlap < Math.min(note.w, line.w) * 0.35 && !spansCenter) continue;
      if (line.cy < note.y + note.h * 0.5) continue;
      if (line.cy > note.y + note.h + medH * 1.0) continue;
      note._lineYs = note._lineYs || [];
      note._lineYs.push(line.cy);
      line.assignedTo = line.assignedTo || [];
      line.assignedTo.push(note);
    }
  }
  for (const note of row.items) {
    if (!note._lineYs || !note._lineYs.length) {
      note._underlines = 0;
      continue;
    }
    const sorted = [...note._lineYs].sort((a, b) => a - b);
    let clusters = 1;
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i] - sorted[i - 1] > Math.max(2.5, medH * 0.06)) clusters++;
    }
    note._underlines = Math.min(4, clusters);
  }
}

function makeBarToken(state, bbox = null) {
  return {
    id: `t${state.tokenCounter++}`,
    type: 'bar',
    bbox,
    confidence: 1,
    rowIndex: state.rowIndex,
    low: false,
    source: 'geometry',
  };
}

function makeNoteToken(note, state, overrides = {}) {
  const token = {
    id: `t${state.tokenCounter++}`,
    type: 'note',
    pitch: note._label,
    octave: Math.max(-2, Math.min(2, overrides.octave ?? 0)),
    underlines: overrides.underlines ?? 0,
    dotted: !!overrides.dotted,
    extend: overrides.extend ?? 0,
    confidence: note._confidence,
    rawConfidence: note._classification?.rawConfidence ?? note._confidence,
    source: note._source,
    distance: note._distance,
    negativeDistance: note._negativeDistance,
    rejected: note._rejected,
    margin: note._margin,
    accepted: note._accepted,
    rowText: note._rowText || 0,
    rowStrong: note._rowStrong || 0,
    rowRing: note._rowRing || 0,
    circleCoverage: note._circleCoverage ?? null,
    bbox: { x: note.x, y: note.y, w: note.w, h: note.h },
    ringBbox: note._ringBbox || null,
    density: note._density,
    thumb: note._thumb,
    rowIndex: state.rowIndex,
    low: note._confidence < LOW_CONFIDENCE,
    circled: !!note._circled,
    highByDot: !!note._highByDot,
    highDotBbox: note._highDotBbox || null,
    original: null,
  };
  token.original = {
    pitch: token.pitch,
    octave: token.octave,
    underlines: token.underlines,
    dotted: token.dotted,
    extend: token.extend,
  };
  return token;
}

function assignSequenceHighDots(rows, components, medH) {
  const dotComps = components.filter((comp) => geometricRole(comp, medH) === 'dot');
  const notes = rows.flatMap((row) => row.items);
  for (const dot of dotComps) {
    if (dot.w > medH * 0.34 || dot.h > medH * 0.34) continue;
    let best = null;
    let bestScore = Infinity;
    for (const note of notes) {
      if (note._circled) continue;
      if (dot.cy >= note.y - medH * 0.02) continue;
      const vdist = note.y - dot.cy;
      if (vdist > Math.max(4, Math.min(medH * 0.8, note.h * 1.1))) continue;
      const hdist = Math.abs(dot.cx - note.cx);
      if (hdist > Math.max(2, note.w * 0.6)) continue;
      if (dot.cx < note.x - note.w * 0.15 || dot.cx > note.x + note.w * 1.15) continue;
      const score = hdist * 2 + vdist;
      if (score < bestScore) {
        bestScore = score;
        best = note;
      }
    }
    if (best) {
      best._upDots = (best._upDots || 0) + 1;
      best._highByDot = true;
      const prev = best._highDotBbox;
      best._highDotBbox = prev
        ? {
          x: Math.min(prev.x, dot.x),
          y: Math.min(prev.y, dot.y),
          w: Math.max(prev.x + prev.w, dot.x + dot.w) - Math.min(prev.x, dot.x),
          h: Math.max(prev.y + prev.h, dot.y + dot.h) - Math.min(prev.y, dot.y),
        }
        : { x: dot.x, y: dot.y, w: dot.w, h: dot.h };
      dot._assignedHighDot = best;
    }
  }
}

function buildRowTokens(row, state) {
  const items = [];
  for (const note of row.items) {
    items.push({ kind: 'note', x: note.cx, comp: note });
  }
  for (const bar of row.bars) {
    items.push({ kind: 'bar', x: bar.cx, comp: bar });
  }
  for (const line of row.lines) {
    const below = line.cy > row.bottom - state.medH * 0.08;
    if (below) continue;
    if (line.cy < row.top - state.medH * 0.45) continue;
    if (line.cy > row.bottom - state.medH * 0.08) continue;
    if (line.w > state.medW * 2.4) continue;
    items.push({ kind: 'dash', x: line.cx, comp: line });
  }
  items.sort((a, b) => a.x - b.x);

  const tokens = [];
  let lastNote = null;
  for (const item of items) {
    if (item.kind === 'dash') {
      if (lastNote) lastNote.extend = (lastNote.extend || 0) + 1;
      continue;
    }
    if (item.kind === 'bar') {
      tokens.push(makeBarToken(state, { x: item.comp.x, y: item.comp.y, w: item.comp.w, h: item.comp.h }));
      lastNote = null;
      continue;
    }
    const note = item.comp;
    let octave = (note._upDots || 0) - (note._downDots || 0);
    if (note._circled && octave <= 0) octave = 1;
    const token = makeNoteToken(note, state, {
      octave,
      underlines: note._underlines || 0,
      dotted: !!note._dotted,
      extend: note.extend || 0,
    });
    tokens.push(token);
    lastNote = token;
  }
  return tokens;
}

function buildSequenceTokens(row, state, notesPerBar = 4) {
  const tokens = [];
  let count = 0;
  for (const note of row.items) {
    const high = !!(note._circled || (note._upDots || 0) > 0);
    const token = makeNoteToken(note, state, {
      octave: high ? 1 : 0,
      underlines: 0,
      dotted: false,
      extend: 0,
    });
    tokens.push(token);
    count++;
    if (notesPerBar > 0 && count % notesPerBar === 0) {
      tokens.push(makeBarToken(state));
    }
  }
  if (count > 0 && (notesPerBar <= 0 || count % notesPerBar !== 0)) {
    tokens.push(makeBarToken(state));
  }
  return tokens;
}

export function tokensToText(tokens) {
  if (!tokens || !tokens.length) return '';
  const maxRow = Math.max(...tokens.map((token) => token.rowIndex || 0));
  const rows = Array.from({ length: maxRow + 1 }, () => []);
  for (const token of tokens) {
    const idx = Math.max(0, token.rowIndex || 0);
    if (!rows[idx]) rows[idx] = [];
    rows[idx].push(token);
  }
  return rows
    .map((rowTokens) => {
      const parts = [];
      for (const token of rowTokens) {
        if (token.type === 'bar') parts.push('|');
        else parts.push(...noteTokens(token));
      }
      return parts.join(' ').trim();
    })
    .filter(Boolean)
    .join('\n');
}

function strongDigitComp(comp) {
  if (comp._label == null || comp._label < 1 || comp._label > 8) return false;
  const confidence = comp._classification?.rawConfidence ?? comp._confidence ?? 0;
  const margin = comp._margin ?? 0;
  const distance = comp._distance ?? Infinity;
  if (comp._circled && comp._ringBbox) {
    return confidence >= 0.32 && distance <= 0.18;
  }
  if (comp._highByDot) {
    return confidence >= 0.45 && distance <= 0.15;
  }
  if (comp._rejected) {
    return confidence >= 0.65 && margin >= 0.4 && distance <= 0.12;
  }
  const ringedRow = (comp._ringRowCount || 0) >= 2;
  return confidence >= (ringedRow ? 0.5 : 0.56)
    && margin >= (ringedRow ? 0.16 : 0.28)
    && distance <= 0.14;
}

function rowTextEvidence(row, components, ringLabels, medH, medW) {
  const strongLabels = new Set();
  const heights = [];
  for (const comp of row.items) {
    if (strongDigitComp(comp)) strongLabels.add(comp.label);
    heights.push(comp.h);
  }
  heights.sort((a, b) => a - b);
  const noteH = heights.length ? heights[Math.floor(heights.length / 2)] : medH;
  const bandPad = Math.max(3, Math.min(medH * 0.35, noteH * 0.55));
  let count = 0;
  for (const comp of components) {
    if (ringLabels.has(comp.label) || strongLabels.has(comp.label)) continue;
    if (comp._circled && comp._ringBbox) continue;
    if (comp.meanGray > 215) continue;
    if (comp.h > medH * 2.6 || comp.w > medH * 5) continue;
    const role = geometricRole(comp, medH);
    if (role !== 'unknown') continue;
    const aspect = comp.w / Math.max(1, comp.h);
    if (aspect < 0.3 || aspect > 2.4) continue;
    if (comp.h < medH * 0.38 || comp.h > medH * 2.2) continue;
    if (comp.cy < row.top - bandPad || comp.cy > row.bottom + bandPad) continue;
    if (comp.cx < row.left - medW * 3 || comp.cx > row.right + medW * 3) continue;
    if (comp.area < medH * medH * 0.05) continue;
    count++;
  }
  return { count, strong: strongLabels.size };
}

function validRowItems(row) {
  return row.items.filter((comp) => {
    if (comp._label < 1 || comp._label > 8) return false;
    const confidence = comp._classification?.rawConfidence ?? comp._confidence ?? 0;
    const margin = comp._margin ?? 0;
    const distance = comp._distance ?? Infinity;
    if (comp._circled && comp._ringBbox) {
      return confidence >= 0.3 && distance <= 0.2;
    }
    if (distance > 0.14) return false;
    if (margin < 0.15) return false;
    if (confidence < 0.4) return false;
    if (comp._rejected && !(confidence >= 0.65 && margin >= 0.4)) return false;
    return true;
  });
}

function hanEvidence(row, components, ringLabels, medH, medW) {
  let count = 0;
  for (const comp of components) {
    if (ringLabels.has(comp.label)) continue;
    if (comp._label != null && strongDigitComp(comp)) continue;
    if (comp.meanGray > 215) continue;
    const aspect = comp.w / comp.h;
    if (aspect < 0.55 || aspect > 1.8) continue;
    if (comp.h < medH * 0.7 || comp.h > medH * 2.2) continue;
    if (comp.cy < row.top - medH * 0.1 || comp.cy > row.bottom + medH * 0.2) continue;
    if (comp.cx < row.left - medW * 2 || comp.cx > row.right + medW * 2) continue;
    if (comp.area < medH * medH * 0.12) continue;
    count++;
  }
  return count;
}

export async function recognizeCanvas(sourceCanvas, options = {}, onProgress = null) {
  const started = performance.now();
  const sensitivity = Number.isFinite(options.sensitivity) ? options.sensitivity : 55;
  const mode = options.mode === 'otsu' ? 'otsu' : 'adaptive';
  const rotate = Number(options.rotate) || 0;
  const fast = !!options.fast;
  const wait = fast ? () => Promise.resolve() : tick;

  report(onProgress, 2, '准备本机模型', '加载字体模板与样本…');
  await ensureTemplates();
  await wait();

  const page = rotateCanvas(sourceCanvas, rotate);
  const width = page.width;
  const height = page.height;

  report(onProgress, 10, '图像预处理', '灰度化与对比度拉伸…');
  const gray = grayFromCanvas(page);
  await wait();

  report(onProgress, 20, '二值化', mode === 'otsu' ? '全局阈值…' : '自适应阈值…');
  const { binary } = binarize(gray.data, width, height, { mode, sensitivity });
  const binaryCanvas = fast ? null : binaryToCanvas(binary, width, height);
  await wait();

  report(onProgress, 30, '版面切分', '连通域分析…');
  const cc = connectedComponents(binary, width, height);
  const components = cc.components;
  if (!components.length) {
    report(onProgress, 100, '完成', '没有检测到墨迹');
    return emptyResult(page, binaryCanvas, started, { components: 0 });
  }
  for (const comp of components) {
    let sum = 0;
    for (let y = 0; y < comp.h; y++) {
      const row = (comp.y + y) * width + comp.x;
      for (let x = 0; x < comp.w; x++) {
        if (cc.labels[row + x] === comp.label) sum += gray.data[row + x];
      }
    }
    comp.meanGray = sum / Math.max(1, comp.area);
  }

  const metrics = estimateMetrics(components, width, height);
  if (!metrics) {
    report(onProgress, 100, '完成', '没有找到可识别的字形');
    return emptyResult(page, binaryCanvas, started, { components: components.length });
  }
  const { medH, medW } = metrics;
  const chorus = detectChorus(components, cc.labels, binary, width, height, medH);
  const ringLabels = new Set(
    components.filter((comp) => isCircleRing(comp, medH, cc.labels, width)).map((comp) => comp.label),
  );

  const candidates = components.filter((comp) => {
    if (ringLabels.has(comp.label)) return false;
    if (comp.meanGray > 215) return false;
    const aspect = comp.w / comp.h;
    return comp.h >= medH * 0.55
      && comp.h <= medH * 1.75
      && comp.w >= Math.max(2, medH * 0.08)
      && aspect >= 0.1
      && aspect <= 0.94
      && comp.area >= medH * medH * 0.015
      && comp.area <= medH * medH * 2.4;
  });

  const circledPairs = findCircledDigits(components, medH, cc.labels, width);
  const circledLabels = new Set(circledPairs.map((pair) => pair.digit.label));
  for (const pair of circledPairs) {
    if (!candidates.some((comp) => comp.label === pair.digit.label)) {
      candidates.push(pair.digit);
    }
    pair.digit._ringBbox = {
      x: pair.ring.x,
      y: pair.ring.y,
      w: pair.ring.w,
      h: pair.ring.h,
    };
  }
  for (const comp of candidates) comp._circled = circledLabels.has(comp.label);

  const requestedLayout = ['standard', 'sequence'].includes(options.format) ? options.format : 'auto';
  let layout = requestedLayout;
  if (requestedLayout === 'auto') {
    const barComps = components.filter((comp) => geometricRole(comp, medH) === 'bar').length;
    const lineComps = components.filter((comp) => geometricRole(comp, medH) === 'line').length;
    if (circledPairs.length > 0) {
      layout = 'sequence';
    } else if (barComps === 0 && lineComps <= Math.max(4, candidates.length * 0.15)) {
      layout = 'sequence';
    } else {
      layout = 'standard';
    }
  }

  report(onProgress, 40, '字形分类', `比对 ${candidates.length} 个候选字形…（${layout === 'sequence' ? '数字串模式' : '标准简谱模式'}）`);
  for (let i = 0; i < candidates.length; i++) {
    const comp = candidates[i];
    const normalized = cropToDensity(cc.labels, width, comp, 24, 2);
    const density = normalized.data;
    const samples = knnScores(density);
    const classification = classifyGlyph(density, normalized.aspect, { sampleScores: samples, sensitivity });
    comp._density = density;
    comp._aspect = normalized.aspect;
    comp._label = classification.label;
    comp._confidence = classification.confidence;
    comp._source = classification.source;
    comp._classification = classification;
    comp._accepted = classification.accepted;
    comp._distance = classification.distance;
    comp._negativeDistance = classification.negativeDistance;
    comp._rejected = classification.rejected;
    comp._margin = classification.scores.length > 1
      ? classification.scores[0].prob - classification.scores[1].prob
      : 1;
    if (classification.rejected) {
      comp._confidence = Math.min(comp._confidence, 0.2);
    }
    if (!comp._circled) {
      const coverage = circleCoverage(binary, width, height, comp.cx, comp.cy, medH);
      comp._circleCoverage = coverage.score;
      comp._circleRadius = coverage.radius;
    }
    if (!fast) comp._thumb = densityThumbnail(density, 24, 40);
    if (i % 40 === 0) {
      report(onProgress, 40 + Math.round((i / Math.max(1, candidates.length)) * 22), '字形分类', `已比对 ${i + 1}/${candidates.length}`);
    }
  }

  report(onProgress, 65, '乐谱行聚类', '归组音符、附点与减时线…');
  let rows = groupRows(candidates, medH).sort((a, b) => a.top - b.top);
  const rawRowCount = rows.length;
  for (const row of rows) {
    const hasRealRing = row.items.some((comp) => comp._circled && comp._ringBbox);
    if (hasRealRing) {
      for (const comp of row.items) {
        if (comp._circled) continue;
        const radius = comp._circleRadius || 0;
        if ((comp._circleCoverage || 0) >= 0.8
          && radius >= Math.max(medH * 0.55, comp.h * 0.6)
          && radius <= medH * 1.55) {
          comp._circled = true;
          comp._ringBbox = {
            x: Math.max(0, Math.round(comp.cx - radius)),
            y: Math.max(0, Math.round(comp.cy - radius)),
            w: Math.round(radius * 2),
            h: Math.round(radius * 2),
          };
        }
      }
    }
    const ringCount = row.items.filter((comp) => comp._circled && comp._ringBbox).length;
    row.ringCount = ringCount;
    for (const comp of row.items) comp._ringRowCount = ringCount;
  }
  if (layout === 'sequence') {
    assignSequenceHighDots(rows, components, medH);
  }
  for (const row of rows) {
    const evidence = rowTextEvidence(row, components, ringLabels, medH, medW);
    row.textEvidence = evidence.count;
    row.strongCount = evidence.strong;
  }
  if (layout === 'sequence') {
    const seqThreshold = 0.7 - (sensitivity / 100) * 0.28;
    const ringRich = circledPairs.length >= 8;
    const effectiveThreshold = ringRich ? Math.min(seqThreshold, 0.4) : seqThreshold;
    rows = rows.filter((row) => {
      const valid = validRowItems(row);
      if (valid.length < 4) return false;
      const confs = valid.map((comp) => comp._confidence || 0);
      const avgConf = confs.reduce((sum, value) => sum + value, 0) / confs.length;
      const highConf = confs.filter((value) => value >= LOW_CONFIDENCE).length;
      const ringedRow = row.ringCount >= 3;
      if (!ringedRow) {
        if (avgConf < effectiveThreshold) return false;
        const requiredHigh = ringRich ? 2 : Math.max(2, Math.ceil(valid.length * 0.45));
        if (highConf < requiredHigh) return false;
      }
      const spread = Math.max(...valid.map((comp) => comp.x + comp.w))
        - Math.min(...valid.map((comp) => comp.x));
      if (spread < medH * 3.5) return false;
      if (row.textEvidence >= 4 && row.textEvidence >= Math.max(2, row.strongCount)) return false;
      const han = hanEvidence(row, components, ringLabels, medH, medW);
      if (han >= 3 && han >= valid.length * 0.75) return false;
      return true;
    });
  } else {
    const rowThreshold = 0.56 - (sensitivity / 100) * 0.3;
    rows = rows.filter((row) => {
      const valid = validRowItems(row);
      if (!valid.length) return false;
      if (row.textEvidence >= 4 && row.textEvidence >= Math.max(2, row.strongCount)) return false;
      const han = hanEvidence(row, components, ringLabels, medH, medW);
      if (han >= 4 && han >= valid.length * 1.2) return false;
      const maxConf = Math.max(...valid.map((comp) => comp._confidence));
      const avgConf = valid.reduce((sum, comp) => sum + comp._confidence, 0) / valid.length;
      return maxConf >= rowThreshold || avgConf >= rowThreshold * 0.82;
    });
  }
  for (const row of rows) {
    for (const comp of row.items) {
      comp._rowText = row.textEvidence || 0;
      comp._rowStrong = row.strongCount || 0;
      comp._rowRing = row.ringCount || 0;
    }
  }
  rows.forEach((row, index) => { row.rowIndex = index; });

  if (layout === 'standard') {
    const candidateSet = new Set(candidates.map((comp) => comp.label));
    for (const comp of components) {
      if (candidateSet.has(comp.label)) {
        comp._role = 'note';
        continue;
      }
      const role = geometricRole(comp, medH);
      comp._role = role;
      if (role === 'unknown') continue;
      const maxDistance = role === 'bar' ? medH * 1.8 : role === 'line' ? medH * 1.0 : medH * 1.2;
      const pads = role === 'bar'
        ? { left: medW * 4, right: medW * 16 }
        : role === 'line'
          ? { left: medW * 3, right: medW * 12 }
          : { left: medW * 2.2, right: medW * 2.2 };
      const row = assignToRow(comp, rows, medW, maxDistance, pads);
      if (!row) continue;
      comp._row = row;
      if (role === 'bar') row.bars.push(comp);
      else if (role === 'line') row.lines.push(comp);
      else if (role === 'dot') row.dots.push(comp);
    }

    report(onProgress, 76, '结构还原', '分配八度点、减时线与延长线…');
    for (const row of rows) {
      assignDots(row, medH);
      assignUnderlines(row, medH);
      row.bars.sort((a, b) => a.cx - b.cx);
      row.lines.sort((a, b) => a.cx - b.cx);
      row.dots.sort((a, b) => a.cx - b.cx);
    }
  }
  await wait();

  const state = { medH, medW, tokenCounter: 0, rowIndex: 0 };
  const tokens = [];
  const overlay = [];
  for (const row of rows) {
    state.rowIndex = row.rowIndex;
    const rowTokens = layout === 'sequence'
      ? buildSequenceTokens(row, state, 4)
      : buildRowTokens(row, state);
    tokens.push(...rowTokens);
    for (const token of rowTokens) {
      const box = token.type === 'note'
        ? (token.ringBbox || token.highDotBbox || token.bbox)
        : token.bbox;
      if (!box) continue;
      overlay.push({
        kind: token.type === 'bar' ? 'bar' : 'note',
        bbox: box,
        tokenId: token.id,
        low: token.low,
      });
    }
  }

  if (layout === 'standard') {
    for (const row of rows) {
      for (const line of row.lines) {
        const below = line.cy > row.bottom - medH * 0.08;
        overlay.push({
          kind: below ? 'dot' : 'dash',
          bbox: { x: line.x, y: line.y, w: line.w, h: line.h },
          tokenId: null,
          low: false,
        });
      }
      for (const dot of row.dots) {
        overlay.push({
          kind: 'dot',
          bbox: { x: dot.x, y: dot.y, w: dot.w, h: dot.h },
          tokenId: null,
          low: false,
        });
      }
    }
  } else {
    const accepted = new Set(rows.flatMap((row) => row.items.map((comp) => comp.label)));
    for (const pair of circledPairs) {
      if (!accepted.has(pair.digit.label)) continue;
      overlay.push({
        kind: 'dot',
        bbox: { x: pair.ring.x, y: pair.ring.y, w: pair.ring.w, h: pair.ring.h },
        tokenId: null,
        low: false,
      });
    }
  }

  report(onProgress, 90, '生成简谱', '整理小节与文本…');
  const text = tokensToText(tokens);
  const noteTokensList = tokens.filter((token) => token.type === 'note');
  const avgConfidence = noteTokensList.length
    ? noteTokensList.reduce((sum, token) => sum + token.confidence, 0) / noteTokensList.length
    : 0;
  const lowCount = noteTokensList.filter((token) => token.low).length;
  const barCount = tokens.filter((token) => token.type === 'bar').length;
  const dashCount = noteTokensList.reduce((sum, token) => sum + (token.extend || 0), 0);
  const elapsed = performance.now() - started;
  report(onProgress, 100, '完成', `识别 ${noteTokensList.length} 个音符`);

  return {
    page,
    binaryCanvas,
    binary,
    text,
    tokens,
    overlay,
    rows: rows.length,
    layout,
    chorus,
    stats: {
      rows: rows.length,
      notes: noteTokensList.length,
      bars: barCount,
      dashes: dashCount,
      symbols: noteTokensList.length + barCount + dashCount,
      avgConfidence,
      lowCount,
      candidates: candidates.length,
      components: components.length,
      ringPairs: circledPairs.length,
      rawRows: rawRowCount,
      elapsed,
      medH,
      medW,
      mode: layout,
    },
    errors: [],
  };
}

function emptyResult(page, binaryCanvas, started, extra = {}) {
  return {
    page,
    binaryCanvas,
    binary: null,
    text: '',
    tokens: [],
    overlay: [],
    rows: 0,
    chorus: { found: false },
    stats: {
      rows: 0,
      notes: 0,
      bars: 0,
      dashes: 0,
      symbols: 0,
      avgConfidence: 0,
      lowCount: 0,
      candidates: 0,
      components: extra.components || 0,
      elapsed: performance.now() - started,
      medH: 0,
      medW: 0,
    },
    errors: [],
  };
}