const BASE = {
  1: { syllable: 'Do', name: 'C4', freq: 261.63, keys: 'Z / 1' },
  2: { syllable: 'Re', name: 'D4', freq: 293.66, keys: 'X / 2' },
  3: { syllable: 'Mi', name: 'E4', freq: 329.63, keys: 'C / 3' },
  4: { syllable: 'Fa', name: 'F4', freq: 349.23, keys: 'V / 4' },
  5: { syllable: 'Sol', name: 'G4', freq: 392.00, keys: 'B / 5' },
  6: { syllable: 'La', name: 'A4', freq: 440.00, keys: 'N / 6' },
  7: { syllable: 'Si', name: 'B4', freq: 493.88, keys: 'M / 7' },
};

const HIGH = {
  1: { code: 'A1', name: 'C5', freq: 523.25, keys: 'A / 8' },
  2: { code: 'A2', name: 'D5', freq: 587.33, keys: 'S' },
  3: { code: 'A3', name: 'E5', freq: 659.26, keys: 'D' },
  4: { code: 'A4', name: 'F5', freq: 698.46, keys: 'F' },
  5: { code: 'A5', name: 'G5', freq: 783.99, keys: 'G' },
  6: { code: 'A6', name: 'A5', freq: 880.00, keys: 'H' },
  7: { code: 'A7', name: 'B5', freq: 987.77, keys: 'J' },
  8: { code: 'B1', name: 'C6', freq: 1046.50, keys: 'Q' },
};

export function noteInfo(pitch, circled) {
  if (!Number.isInteger(pitch)) return null;
  if (!circled && pitch >= 1 && pitch <= 7) {
    const info = BASE[pitch];
    return {
      code: String(pitch),
      syllable: info.syllable,
      name: info.name,
      freq: info.freq,
      keys: info.keys,
      pitch,
      octave: 0,
    };
  }
  if (circled && pitch >= 1 && pitch <= 8) {
    const info = HIGH[pitch];
    if (!info) return null;
    return {
      code: info.code,
      syllable: pitch === 8 ? 'Do' : BASE[pitch].syllable,
      name: info.name,
      freq: info.freq,
      keys: info.keys,
      pitch,
      octave: pitch === 8 ? 2 : 1,
    };
  }
  return null;
}

export function formatInterval(kind) {
  if (kind === 'continuous') return '0.25s';
  if (kind === 'space') return '0.5s';
  if (kind === 'line') return '0.5s';
  if (kind === 'chorus') return '3.0s';
  return '—';
}

export function intervalKindLabel(kind) {
  if (kind === 'continuous') return '连续';
  if (kind === 'space') return '空格';
  if (kind === 'line') return '换行';
  if (kind === 'chorus') return '副歌';
  return '';
}