export const KEY_SEMITONES = {
  C: 0, Db: 1, D: 2, Eb: 3, E: 4, F: 5, 'F#': 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11,
};

export const KEY_DISPLAY = {
  C: 'C', Db: 'D♭', D: 'D', Eb: 'E♭', E: 'E', F: 'F', 'F#': 'F♯', G: 'G', Ab: 'A♭', A: 'A', Bb: 'B♭', B: 'B',
};

export const KEY_SIGNATURE = {
  C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6,
  F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5,
};

export const SCALE_INTERVALS = [0, 2, 4, 5, 7, 9, 11];

export const DEFAULT_META = { key: 'C', time: '4/4', tempo: 88, title: '未命名简谱' };

export function prettyKey(key) {
  return KEY_DISPLAY[key] || key || 'C';
}

export function expectedBeats(timeSignature = '4/4') {
  const match = String(timeSignature).match(/^(\d+)\s*\/\s*(\d+)$/);
  if (!match) return 4;
  const num = Number(match[1]);
  const den = Number(match[2]);
  if (!num || !den) return 4;
  return (num * 4) / den;
}

export function noteBaseBeats(note) {
  const underlines = Math.max(0, Math.min(4, Number(note.underlines) || 0));
  const base = 1 / 2 ** underlines;
  return base * (note.dotted ? 1.5 : 1);
}

export function recomputeNote(note) {
  note.extend = Math.max(0, Math.round(Number(note.extend) || 0));
  note.underlines = Math.max(0, Math.min(4, Math.round(Number(note.underlines) || 0)));
  note.octave = Math.max(-3, Math.min(3, Math.round(Number(note.octave) || 0)));
  note.pitch = Math.max(0, Math.min(7, Math.round(Number(note.pitch) || 0)));
  note.beats = noteBaseBeats(note) + note.extend;
  return note;
}

export function measureBeats(measure) {
  if (!measure || !measure.notes) return 0;
  return measure.notes.reduce((sum, note) => sum + (Number(note.beats) || 0), 0);
}

export function parseText(text, meta = {}) {
  const mergedMeta = { ...DEFAULT_META, ...meta };
  const errors = [];
  const measures = [];
  let current = { notes: [] };
  let noteCounter = 0;
  let measureCounter = 0;

  const finishMeasure = (force = false) => {
    if (current.notes.length > 0 || force) {
      current.id = `m${measureCounter++}`;
      current.beats = measureBeats(current);
      measures.push(current);
    }
    current = { notes: [] };
  };

  let normalized = String(text || '')
    .replace(/[，]/g, ',')
    .replace(/[’‘]/g, "'")
    .replace(/[｜]/g, '|')
    .replace(/[–—−]/g, '-')
    .replace(/[．]/g, '.')
    .replace(/[＿]/g, '_')
    .replace(/\|:/g, '|')
    .replace(/:\|/g, '|')
    .replace(/\|+/g, ' | ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) {
    return { meta: mergedMeta, measures: [], errors };
  }

  const tokens = normalized.split(' ').filter(Boolean);
  for (const token of tokens) {
    if (token === '|') {
      finishMeasure(false);
      continue;
    }
    if (/^-+$/.test(token)) {
      const count = token.length;
      const target = current.notes.length > 0
        ? current.notes[current.notes.length - 1]
        : (measures.length > 0 ? measures[measures.length - 1].notes[measures.length - 1] : null);
      if (!target) {
        errors.push(`“${token}”前面没有可延长的音符`);
        continue;
      }
      target.extend = (target.extend || 0) + count;
      recomputeNote(target);
      if (measures.length && current.notes.length === 0) {
        const last = measures[measures.length - 1];
        last.beats = measureBeats(last);
      }
      continue;
    }

    const match = token.match(/^([0-7])([',_.]*)(-*)$/);
    if (!match) {
      errors.push(`无法识别“${token}”`);
      continue;
    }

    const pitch = Number(match[1]);
    const modifiers = match[2] || '';
    let octave = 0;
    let underlines = 0;
    let dotted = false;
    for (const char of modifiers) {
      if (char === "'") octave++;
      else if (char === ',') octave--;
      else if (char === '_') underlines++;
      else if (char === '.') dotted = true;
    }
    const extend = match[3] ? match[3].length : 0;
    const note = {
      id: `n${noteCounter++}`,
      pitch,
      octave: pitch === 0 ? 0 : Math.max(-3, Math.min(3, octave)),
      underlines: Math.min(4, underlines),
      dotted,
      extend,
    };
    recomputeNote(note);
    current.notes.push(note);
  }
  finishMeasure(false);

  return { meta: mergedMeta, measures, errors };
}

export function noteTokens(note) {
  const tokens = [];
  let text = String(note.pitch);
  if (note.pitch !== 0) {
    if (note.octave > 0) text += "'".repeat(note.octave);
    else if (note.octave < 0) text += ','.repeat(-note.octave);
  }
  text += '_'.repeat(Math.max(0, Math.min(4, note.underlines || 0)));
  if (note.dotted) text += '.';
  tokens.push(text);
  const extend = Math.max(0, Math.round(note.extend || 0));
  for (let i = 0; i < extend; i++) tokens.push('-');
  return tokens;
}

export function serializeModel(model, { trailingBar = false } = {}) {
  if (!model || !model.measures || model.measures.length === 0) return '';
  const parts = model.measures.map((measure) => {
    const tokens = [];
    for (const note of measure.notes) tokens.push(...noteTokens(note));
    return tokens.join(' ');
  });
  let text = parts.join(' | ');
  if (trailingBar && text) text += ' |';
  return text;
}

export function serializeModelWithMeta(model) {
  const body = serializeModel(model);
  const meta = model?.meta || DEFAULT_META;
  return `title=${meta.title || ''}\nkey=${meta.key}\ntime=${meta.time}\ntempo=${meta.tempo}\n\n${body}`;
}

export function noteToMidi(note, key = 'C') {
  if (!note || note.pitch === 0) return null;
  const root = KEY_SEMITONES[key] ?? 0;
  const interval = SCALE_INTERVALS[(note.pitch - 1) % 7];
  const midi = 60 + root + (note.octave || 0) * 12 + interval;
  return Math.max(0, Math.min(127, midi));
}

export function noteName(pitch) {
  if (pitch === 0) return '休止';
  return String(pitch);
}

export function octaveLabel(octave) {
  if (octave > 0) return `高${octave > 1 ? octave : ''}八度`;
  if (octave < 0) return `低${octave < -1 ? -octave : ''}八度`;
  return '中音区';
}

export function durationLabel(note) {
  if (!note) return '';
  if (note.underlines === 0) {
    if (note.extend > 0) return `延长 ${note.extend} 拍`;
    return note.dotted ? '附点四分' : '四分';
  }
  const names = ['四分', '八分', '十六分', '三十二分', '六十四分'];
  return names[Math.min(4, note.underlines)] || '短音符';
}

export function formatBeats(value) {
  const rounded = Math.round(value * 100) / 100;
  if (Number.isInteger(rounded)) return String(rounded);
  return rounded.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

export function modelStats(model) {
  if (!model) return { measures: 0, notes: 0, incomplete: 0, totalBeats: 0 };
  const expected = expectedBeats(model.meta?.time);
  let notes = 0;
  let incomplete = 0;
  let totalBeats = 0;
  for (const measure of model.measures) {
    if (!measure.notes.length) continue;
    notes += measure.notes.length;
    const beats = measureBeats(measure);
    totalBeats += beats;
    if (Math.abs(beats - expected) > 0.011) incomplete++;
  }
  return { measures: model.measures.filter((m) => m.notes.length > 0).length, notes, incomplete, totalBeats };
}

export function cloneNote(note) {
  return recomputeNote({
    id: note.id,
    pitch: note.pitch,
    octave: note.octave,
    underlines: note.underlines,
    dotted: !!note.dotted,
    extend: note.extend || 0,
  });
}

export function nextNoteId(model) {
  let max = -1;
  for (const measure of model.measures || []) {
    for (const note of measure.notes || []) {
      const match = String(note.id || '').match(/^n(\d+)$/);
      if (match) max = Math.max(max, Number(match[1]));
    }
  }
  return `n${max + 1}`;
}