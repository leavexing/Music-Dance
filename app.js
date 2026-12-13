/* ============================================================
   Neon Audio Lab · 交互 / 音频合成 / 动画 / 文字编辑
   ============================================================ */
(() => {
  'use strict';

  /* ---------- 音节表：C4 → C7，共 22 个键（标准十二平均律） ----------
     编号规则（用户定义）：
       低音区 C4–B4 → 1 2 3 4 5 6 7      （Do=1 Re=2 Mi=3 Fa=4 Sol=5 La=6 Si=7）
       中音区 C5–B5 → A1 A2 A3 A4 A5 A6 A7（更高的 Do 用 A1，以此类推）
       高音区 C6–B6 → B1 B2 B3 B4 B5 B6 B7
       最高音 C7    → C1
     ------------------------------------------------------------------ */
  const SOL = [
    { sol: 'Do',  letter: 'C', semi: 0,  hue: 188 },
    { sol: 'Re',  letter: 'D', semi: 2,  hue: 172 },
    { sol: 'Mi',  letter: 'E', semi: 4,  hue: 200 },
    { sol: 'Fa',  letter: 'F', semi: 5,  hue: 218 },
    { sol: 'Sol', letter: 'G', semi: 7,  hue: 248 },
    { sol: 'La',  letter: 'A', semi: 9,  hue: 272 },
    { sol: 'Si',  letter: 'B', semi: 11, hue: 298 },
  ];
  // 图标配色（来自用户提供的 notes-icons 图标包）：颜色代表音级
  //   C 红 / D 橙 / E 黄 / F 绿 / G 蓝 / A 靛 / B 紫
  const ICON_HUE = { C: 4, D: 34, E: 62, F: 132, G: 208, A: 256, B: 292 };
  // 每个八度的编号前缀：4 组 → 纯数字 / A / B / C
  const CODE_PREFIX = { 4: '', 5: 'A', 6: 'B', 7: 'C' };
  // 键盘三排（按用户定义）：低音 = Q 排，中音 = A 排，高音 = Z 排
  const KEY_ROWS = ['qwertyu', 'asdfghj', 'zxcvbnm'];

  const PLAN = [
    { name: '低音区', range: 'C4 – B4', oct: 4, steps: 7 },
    { name: '中音区', range: 'C5 – B5', oct: 5, steps: 7 },
    { name: '高音区', range: 'C6 – C7', oct: 6, steps: 8 }, // 第 8 个键是最高音 Do（C7）
  ];

  const freqOf = (midi) => Math.round(440 * Math.pow(2, (midi - 69) / 12) * 100) / 100;

  const NOTES = [];
  const GROUPS = [];
  PLAN.forEach((g, gi) => {
    const start = NOTES.length;
    for (let s = 0; s < g.steps; s++) {
      const deg = s % 7;
      const oct = g.oct + Math.floor(s / 7);
      const base = SOL[deg];
      const summit = gi === PLAN.length - 1 && s === g.steps - 1;
      NOTES.push({
        sol: base.sol,
        note: base.letter + oct,
        freq: freqOf(12 * (oct + 1) + base.semi),
        hue: summit ? 324 : (base.hue + gi * 10) % 360,
        iconHue: summit ? 340 : ICON_HUE[base.letter],
        code: (CODE_PREFIX[oct] || '') + (deg + 1),
        group: gi,
        oct,
        summit,
      });
    }
    GROUPS.push({ name: g.name, range: g.range, start, end: NOTES.length - 1, count: g.steps });
  });

  // 键盘映射：低音区 Q W E R T Y U，中音区 A S D F G H J，高音区 Z X C V B N M。
  // 数字 1–7 固定为低音 Do–Si；第 22 个键（最高音 C7）默认用空格触发。
  // 键位可在「设置 → 键位设置」里改，覆盖项保存在 localStorage['nal.keymap']。
  const DEFAULT_BINDS = [];
  GROUPS.forEach((g, gi) => {
    const row = KEY_ROWS[gi] || '';
    for (let s = 0; s < g.count; s++) {
      const ch = row[s];
      if (ch) DEFAULT_BINDS.push([ch, g.start + s]);
    }
  });
  DEFAULT_BINDS.push([' ', GROUPS[GROUPS.length - 1].end]);

  const KEYMAP = new Map();
  const DIGIT_KEYS = new Set(['1', '2', '3', '4', '5', '6', '7']);
  const keyOverrides = {};
  try {
    const raw = localStorage.getItem('nal.keymap');
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object') {
      Object.keys(parsed).forEach((k) => {
        const idx = Number(k);
        const v = parsed[k];
        if (Number.isInteger(idx) && idx >= 0 && idx < NOTES.length && typeof v === 'string' && v.length === 1) {
          const ch = v.toLowerCase();
          if (!DIGIT_KEYS.has(ch)) keyOverrides[idx] = ch;
        }
      });
    }
  } catch { /* 存储不可用：用默认键位 */ }

  // 每个音只保留一个“主键”（字母/空格），数字 1–7 作为固定别名另行附加。
  // 从头重建而不是增量删改，覆盖项之间互相换键时不会乱。
  function buildKeymap() {
    KEYMAP.clear();
    const desired = new Array(NOTES.length).fill('');
    DEFAULT_BINDS.forEach(([ch, i]) => { if (!desired[i]) desired[i] = ch; });
    Object.keys(keyOverrides).forEach((k) => {
      const i = Number(k);
      const ch = keyOverrides[k];
      if (i >= 0 && i < NOTES.length && ch && !DIGIT_KEYS.has(ch)) desired[i] = ch;
    });
    for (let i = 0; i < NOTES.length; i++) {
      const ch = desired[i];
      if (!ch) continue;
      KEYMAP.delete(ch); // 冲突时后写入的生效，先前的音变为未绑定
      KEYMAP.set(ch, i);
    }
    for (let i = 0; i < 7; i++) KEYMAP.set(String(i + 1), i);
  }
  buildKeymap();

  // 某个音当前用于提示的键（字母/空格）；数字别名不参与展示
  function primaryKey(index) {
    for (const [ch, i] of KEYMAP) {
      if (i === index && !DIGIT_KEYS.has(ch)) return ch;
    }
    return '';
  }
  // 键盘提示文案：空格键显示「空格」，其余显示大写字母/数字
  const kbdLabel = (ch) => (ch === ' ' ? '空格' : ch.toUpperCase());

  const NOTE_GLYPHS = ['♪', '♫', '♬', '♩', '𝄞'];

  /* 7 个采样音色。大提琴 / 号子 / 二胡 / 笛子 / 口琴 各有 22 个白键单音样本，
     按需加载；鼓声（C2）与钟（C5）是单样本，用 playbackRate 变调铺满键盘。 */
  const SAMPLE_VOICES = {
    drum:      { label: '鼓声',   single: true, base: 'C2', rateRef: 130.81, rateMin: 1.2, rateMax: 3.1, gain: 0.78 },
    cello:     { label: '大提琴', gain: 0.78 },
    horn:      { label: '号子',   gain: 0.72 },
    erhu:      { label: '二胡',   gain: 0.75 },
    bell:      { label: '钟',     single: true, base: 'C5', rateRef: 523.25, rateMin: 0.5, rateMax: 4, gain: 0.45 },
    dizi:      { label: '笛子',   gain: 0.65 },
    harmonica: { label: '口琴',   gain: 0.72 },
  };
  const SAMPLE_NOTES = NOTES.map((n) => n.note); // 22 个白键：C4 D4 … B6 C7
  // 采样还没解码完时先用最接近的合成音顶上，切音色不会突然没声音
  const SAMPLE_FALLBACK = {
    drum: 'piano-lo', cello: 'violin', horn: 'organ', erhu: 'violin',
    bell: 'piano-hi', dizi: 'organ', harmonica: 'organ',
  };
  /* 采样缓存预算：按解码后的 PCM 字节计（length × channels × 4）。
     桌面 28MB、手机 10MB；超过时按 LRU 淘汰最久未播放的音色。 */
  const SAMPLE_BUDGET_BYTES = (window.matchMedia('(max-width: 900px)').matches ? 10 : 28) * 1024 * 1024;
  const SAMPLE_MAX_SECONDS = 3;          // 自定义采样单音最长播放/存储时长
  const SAMPLE_IDLE_MS = 5 * 60 * 1000;  // 5 分钟没有采样播放就整体释放
  const SAMPLE_EST_BYTES = 300 * 1024;   // 加载期间每个待解码音的预算占位
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const rand = (a, b) => a + Math.random() * (b - a);

  /* ---------- 本机采样库（IndexedDB）：保存用户上传的自定义音色 ---------- */
  const CUSTOM_DB = 'nal-custom-voices';
  let customDbPromise = null;

  function openCustomDb() {
    if (customDbPromise) return customDbPromise;
    customDbPromise = new Promise((resolve) => {
      if (!window.indexedDB) { resolve(null); return; }
      let req;
      try { req = indexedDB.open(CUSTOM_DB, 1); } catch { resolve(null); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('banks')) db.createObjectStore('banks', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: ['bankId', 'note'] });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    });
    return customDbPromise;
  }

  async function dbRun(store, mode, job) {
    const db = await openCustomDb();
    if (!db) throw new Error('IndexedDB unavailable');
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const st = tx.objectStore(store);
      let result;
      try { result = job(st); } catch (e) { reject(e); return; }
      tx.oncomplete = () => resolve(result && result.__req ? result.__req.result : result);
      tx.onerror = () => reject(tx.error || new Error('IndexedDB error'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB aborted'));
    });
  }
  const dbGet = (store, key) => dbRun(store, 'readonly', (st) => ({ __req: st.get(key) }));
  const dbPut = (store, value) => dbRun(store, 'readwrite', (st) => { st.put(value); return true; });
  const dbGetAll = (store) => dbRun(store, 'readonly', (st) => ({ __req: st.getAll() }));
  function dbDeleteBank(id) {
    return dbRun('files', 'readwrite', (st) => {
      if (IDBKeyRange && st.delete) {
        try {
          st.delete(IDBKeyRange.bound([id, ''], [id, '\uffff']));
        } catch { /* 忽略范围删除失败 */ }
      }
      return true;
    }).then(() => dbRun('banks', 'readwrite', (st) => { st.delete(id); return true; }));
  }

  /* ============================================================
     1. 音频引擎：加法合成 + 击弦噪声 + 卷积混响
     ============================================================ */
  const AudioEngine = {
    ctx: null, sum: null, master: null, analyser: null,
    noiseBuf: null, irBuf: null,
    volume: 0.7,
    ready: false,
    failed: false,
    unlocked: false,

    ensure() {
      if (this.ctx) {
        if (this.ctx.state !== 'running' && this.ctx.state !== 'closed') this.ctx.resume().catch(() => {});
        return this.ctx;
      }
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) { this.failed = true; return null; }
      try {
        const ctx = new Ctor();
        this.ctx = ctx;
        ctx.addEventListener('statechange', () => {
          const st = ctx.state;
          if (st === 'suspended' || st === 'closed' || st === 'interrupted') this.releaseVoices();
        });

        const sum = ctx.createGain(); sum.gain.value = 1;
        const master = ctx.createGain(); master.gain.value = this.volume;
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -18; comp.knee.value = 22; comp.ratio.value = 7;
        comp.attack.value = 0.004; comp.release.value = 0.22;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 2048; analyser.smoothingTimeConstant = 0.8;

        sum.connect(master); master.connect(comp); comp.connect(analyser);
        analyser.connect(ctx.destination);

        // 混响发送
        const conv = ctx.createConvolver();
        conv.buffer = this.makeIR(ctx, 2.4, 2.8);
        const wet = ctx.createGain(); wet.gain.value = 0.2;
        sum.connect(conv); conv.connect(wet); wet.connect(master);

        this.sum = sum; this.master = master; this.analyser = analyser;
        this.noiseBuf = this.makeNoise(ctx, 0.25);
        this.ready = true;
        return ctx;
      } catch {
        this.failed = true;
        return null;
      }
    },

    setVolume(v) {
      this.volume = clamp(v, 0, 1);
      if (this.master && this.ctx) {
        this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
      }
    },

    makeIR(ctx, seconds, decay) {
      const rate = ctx.sampleRate;
      const len = Math.max(1, Math.floor(rate * seconds));
      const buf = ctx.createBuffer(2, len, rate);
      for (let ch = 0; ch < 2; ch++) {
        const data = buf.getChannelData(ch);
        for (let i = 0; i < len; i++) {
          const t = i / len;
          // 早期反射 + 指数衰减噪声尾
          const early = i < rate * 0.06 && i % Math.floor(rate * 0.011) < 40 ? 0.5 : 0;
          data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * 0.6 + early * (Math.random() * 2 - 1) * 0.25;
        }
      }
      return buf;
    },

    makeNoise(ctx, seconds) {
      const len = Math.floor(ctx.sampleRate * seconds);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      return buf;
    },

    /* 音色分发：钢琴 / 风琴 / 小提琴 / 高音钢琴 / 低音钢琴 + 7 个采样音色 */
    voice: 'piano',
    setVoice(v) {
      const ok = ['piano', 'organ', 'violin', 'piano-hi', 'piano-lo'].concat(Object.keys(SAMPLE_VOICES));
      if (ok.indexOf(v) >= 0) this.voice = v;
    },
    play(freq, velocity = 1, note, voiceOverride) {
      const known = voiceOverride && (SAMPLE_VOICES[voiceOverride] ||
        ['piano', 'organ', 'violin', 'piano-hi', 'piano-lo'].indexOf(voiceOverride) >= 0);
      const voice = known ? voiceOverride : this.voice;
      if (SAMPLE_VOICES[voice]) {
        if (this.playSample(voice, note, velocity)) return true;
        const st = this.sampleState(voice);
        if (st === 'idle') this.loadSamples(voice);
        // 样本未就绪：先用接近的合成音顶上
        return this.playSynth(SAMPLE_FALLBACK[voice] || 'piano', freq, velocity);
      }
      return this.playSynth(voice, freq, velocity);
    },
    playSynth(voice, freq, velocity) {
      switch (voice) {
        case 'organ': return this.playOrgan(freq, velocity);
        case 'violin': return this.playViolin(freq, velocity);
        case 'piano-hi': return this.playPianoHi(freq, velocity);
        case 'piano-lo': return this.playPianoLo(freq, velocity);
        default: return this.playPiano(freq, velocity, 'normal');
      }
    },

    /* ---------- 采样音色：按需加载 + 变调播放 ---------- */
    sampleCache: new Map(),   // id → { state, loaded, total, buffers, promise, at }
    activeSamples: [],
    sampleStats: { plays: 0, last: '', lastRate: 1 },

    /* 每个合成音都会新建十几个振荡器/滤波器/增益节点。声音结束后如果不主动断开，
       这些节点会一直挂在总和总线上，连点越久原生内存越高（实测可涨到数 GB）。
       这里记录每条音的节点，等包络结束后统一 disconnect，只留正在发声的那一小段。 */
    _voices: [],
    _voicesTimer: 0,
    releaseVoices() {
      clearTimeout(this._voicesTimer);
      this._voicesTimer = 0;

      for (const { nodes } of this._voices) {
        for (const node of nodes) {
          if (typeof node.stop === 'function') {
            try { node.stop(); } catch { /* 已停止 */ }
          }
          try { node.disconnect(); } catch { /* 已断开 */ }
        }
      }

      this._voices.length = 0;
    },
    _reap(nodes, end) {
      this._voices.push({ nodes, end });
      // 极端连点/后台挂起时的兜底：最多留 48 条音，超出的立即断开。
      // 每条合成音有十几到二十个节点，48 条已够双手 + 自动演奏，避免原生音频图无限增长。
      const MAX_LIVE = 48;
      if (this._voices.length > MAX_LIVE) {
        const drop = this._voices.splice(0, this._voices.length - MAX_LIVE);
        drop.forEach((v) => v.nodes.forEach((n) => {
          if (typeof n.stop === 'function') {
            try { n.stop(); } catch { /* 已停止 */ }
          }
          try { n.disconnect(); } catch { /* 已断开 */ }
        }));
      }
      this._sweepVoices();
    },
    _sweepVoices() {
      const ctx = this.ctx;
      if (!ctx) return;
      if (this._voicesTimer) { clearTimeout(this._voicesTimer); this._voicesTimer = 0; }
      const now = ctx.currentTime;
      const keep = [];
      let next = Infinity;
      for (let i = 0; i < this._voices.length; i++) {
        const v = this._voices[i];
        if (v.end <= now + 0.02) {
          for (let j = 0; j < v.nodes.length; j++) {
            try { v.nodes[j].disconnect(); } catch { /* 已断开 */ }
          }
        } else {
          keep.push(v);
          if (v.end < next) next = v.end;
        }
      }
      this._voices = keep;
      if (next !== Infinity) {
        this._voicesTimer = setTimeout(() => {
          this._voicesTimer = 0;
          this._sweepVoices();
        }, Math.max(20, (next - now) * 1000 + 30));
      }
    },
    voiceStats() {
      let nodes = 0;
      this._voices.forEach((v) => { nodes += v.nodes.length; });
      return { voices: this._voices.length, nodes, samples: this.activeSamples.length };
    },

    sampleBudget: SAMPLE_BUDGET_BYTES,
    MAX_SAMPLE_SECONDS: SAMPLE_MAX_SECONDS,
    _sampleToken: 0,
    _sampleIdleTimer: 0,
    _sampleLastPlay: 0,
    _retiring: new Set(),

    sampleState(id) {
      const c = this.sampleCache.get(id);
      return c ? c.state : 'idle';
    },
    clearRetry(id) {
      const c = this.sampleCache.get(id);
      if (c && c.state === 'error') this.sampleCache.delete(id);
    },
    sampleProgress(id) {
      const c = this.sampleCache.get(id);
      return c
        ? { state: c.state, loaded: c.loaded, total: c.total }
        : { state: 'idle', loaded: 0, total: 0 };
    },
    emitSample(id) {
      try {
        document.dispatchEvent(new CustomEvent('nal:sample', { detail: Object.assign({ id }, this.sampleProgress(id)) }));
      } catch { /* 事件不可用 */ }
    },
    sampleUsedBytes(exceptId) {
      let n = 0;
      this.sampleCache.forEach((e) => {
        if (!exceptId || e.id !== exceptId) n += (e.bytes || 0) + (e.reserved || 0);
      });
      return n;
    },
    touchSample(entry) {
      if (!entry) return;
      entry.at = Date.now();
      this._sampleLastPlay = entry.at;
      clearTimeout(this._sampleIdleTimer);
      this._sampleIdleTimer = setTimeout(() => {
        if (Date.now() - this._sampleLastPlay >= SAMPLE_IDLE_MS - 100) this.releaseAll();
      }, SAMPLE_IDLE_MS + 50);
    },
    _stopEntrySources(id, fadeSec = 0.08) {
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const fade = clamp(fadeSec, 0.05, 0.2);
      const keep = [];
      this.activeSamples.forEach((it) => {
        if (it.voice === id) {
          try {
            it.g.gain.cancelScheduledValues(now);
            it.g.gain.setTargetAtTime(0.0001, now, fade / 3);
            it.src.stop(now + fade);
          } catch { /* 已停止 */ }
        } else keep.push(it);
      });
      this.activeSamples = keep;
    },
    _releaseEntry(entry, fadeSec = 0.08) {
      if (!entry) return;
      entry.token = -1;
      if (entry.controller) {
        try { entry.controller.abort(); } catch { /* ignore */ }
        entry.controller = null;
      }
      this._stopEntrySources(entry.id, fadeSec);
      if (entry.buffers) entry.buffers.clear();
      entry.bytes = 0;
      entry.reserved = 0;
      entry.state = 'released';
      this.sampleCache.delete(entry.id);
      this._retiring.delete(entry);
      this.emitSample(entry.id);
    },
    _retireEntry(entry) {
      if (!entry) return;
      entry.token = -1;
      if (entry.controller) {
        try { entry.controller.abort(); } catch { /* ignore */ }
        entry.controller = null;
      }
      this.sampleCache.delete(entry.id);
      entry.state = 'retiring';
      const stillPlaying = this.activeSamples.some((it) => it.entry === entry);
      if (!stillPlaying) {
        if (entry.buffers) entry.buffers.clear();
        entry.bytes = 0;
        entry.reserved = 0;
        return;
      }
      this._retiring.add(entry);
      this.emitSample(entry.id);
    },
    _maybeFinishRetire(entry) {
      if (!entry || entry.state !== 'retiring') return;
      const playing = this.activeSamples.some((it) => it.entry === entry);
      if (playing) return;
      if (entry.buffers) entry.buffers.clear();
      entry.bytes = 0;
      entry.reserved = 0;
      entry.state = 'retired';
      this._retiring.delete(entry);
    },
    release(id) {
      const e = this.sampleCache.get(id);
      if (e) this._releaseEntry(e);
    },
    releaseAll() {
      [...this.sampleCache.values()].forEach((e) => this._releaseEntry(e));
      [...this._retiring].forEach((e) => {
        this._stopEntrySources(e.id, 0.08);
        if (e.buffers) e.buffers.clear();
        e.bytes = 0;
        e.reserved = 0;
        e.state = 'retired';
      });
      this._retiring.clear();
      clearTimeout(this._sampleIdleTimer);
    },
    abortLoads(exceptId) {
      [...this.sampleCache.values()].forEach((e) => {
        if (e.id !== exceptId && e.state === 'loading') this._releaseEntry(e);
      });
    },
    enforceSampleBudget(protectId) {
      let protect = protectId ? this.sampleCache.get(protectId) : null;
      if (protect && (protect.bytes || 0) + (protect.reserved || 0) > this.sampleBudget) {
        // 被保护条目自身已超预算：不保护，释放后让播放回退到合成音
        this._releaseEntry(protect);
        protect = null;
        protectId = null;
      }
      let used = this.sampleUsedBytes();
      while (used > this.sampleBudget) {
        let victim = null;
        this.sampleCache.forEach((e) => {
          if (e.id === protectId) return;
          if (e.state !== 'ready' && e.state !== 'loading') return;
          if (!victim || e.at < victim.at) victim = e;
        });
        if (!victim) break;
        const before = (victim.bytes || 0) + (victim.reserved || 0);
        if (victim.state === 'ready') this._retireEntry(victim);
        else this._releaseEntry(victim);
        used -= before;
      }
    },
    adopt(id, buffers) {
      const cfg = SAMPLE_VOICES[id];
      if (!cfg || !buffers || !buffers.size) return false;
      const old = this.sampleCache.get(id);
      if (old) this._releaseEntry(old);
      const entry = {
        id, kind: cfg.custom ? 'custom' : 'builtin', state: 'ready',
        loaded: buffers.size, total: buffers.size, failed: 0,
        buffers: new Map(buffers), bytes: 0, reserved: 0,
        controller: null, token: ++this._sampleToken, at: Date.now(),
        promise: Promise.resolve(true),
      };
      entry.buffers.forEach((b) => { entry.bytes += b.length * b.numberOfChannels * 4; });
      this.sampleCache.set(id, entry);
      this.enforceSampleBudget(id);
      this.emitSample(id);
      return true;
    },
    decodeData(ctx, data) {
      return new Promise((resolve, reject) => {
        const p = ctx.decodeAudioData(data, resolve, reject);
        if (p && p.then) p.then(resolve, reject);
      });
    },
    loadSamples(id) {
      if (document.hidden) return Promise.resolve(false);
      const cfg = SAMPLE_VOICES[id];
      const ctx = this.ensure();
      if (!cfg || !ctx) return Promise.resolve(false);
      const old = this.sampleCache.get(id);
      if (old) {
        if (old.state === 'loading') return old.promise;
        if (old.state === 'ready') {
          this.touchSample(old);
          return Promise.resolve(true);
        }
        if (old.state === 'error') {
          // 失败退避：30 秒内不重试；连续失败 3 次永久失败，重选音色才清除
          if (old.permanent || (old.retryAt && Date.now() < old.retryAt)) return Promise.resolve(false);
        }
      }

      const kind = cfg.custom ? 'custom' : 'builtin';
      const loadingSame = [...this.sampleCache.values()].filter((e) => e.state === 'loading' && e.kind === kind);
      const maxBanks = cfg.custom ? 1 : 2;
      while (loadingSame.length >= maxBanks) {
        this._releaseEntry(loadingSame.shift());
      }

      const notes = cfg.single ? [cfg.base] : (cfg.custom ? cfg.notes : SAMPLE_NOTES);
      if (!notes || !notes.length) return Promise.resolve(false);
      const entry = {
        id, kind, state: 'loading', loaded: 0, total: notes.length, failed: 0,
        failCount: old && old.state === 'error' ? (old.failCount || 0) : 0,
        buffers: new Map(), bytes: 0, reserved: notes.length * SAMPLE_EST_BYTES,
        controller: new AbortController(),
        token: ++this._sampleToken,
        at: Date.now(), promise: null,
      };
      this.sampleCache.set(id, entry);
      this.emitSample(id);
      this.enforceSampleBudget(id);

      const dir = 'assets/voice/' + id + '/';
      const token = entry.token;
      const workers = cfg.custom ? 1 : Math.min(5, notes.length);
      let cursor = 0;

      const worker = async () => {
        while (cursor < notes.length) {
          if (entry.token !== token) return;
          const n = notes[cursor++];
          let ok = false;
          try {
            let audio;
            if (cfg.custom) {
              const rec = await dbGet('files', [id, n]);
              if (entry.token !== token) return;
              if (!rec) throw new Error('missing');
              if (rec.samples && rec.rate) {
                audio = ctx.createBuffer(1, rec.samples.length, rec.rate);
                audio.copyToChannel(rec.samples, 0);
              } else if (rec.data) {
                // 兼容旧版上传：解码后立即裁剪并回写 samples/rate，下次启动不再整段解码
                audio = await this.decodeData(ctx, rec.data);
                try {
                  const cv = window.NAL_CUSTOM_VOICES;
                  const trimmed = cv && cv.trimAudio ? await cv.trimAudio(audio) : null;
                  if (trimmed) {
                    const samples = new Float32Array(trimmed.length);
                    trimmed.copyFromChannel(samples, 0);
                    await dbPut('files', { bankId: id, note, rate: trimmed.sampleRate, samples });
                    audio = trimmed;
                  }
                } catch { /* 回写失败也继续用解码结果 */ }
              } else throw new Error('bad record');
            } else {
              const res = await fetch(dir + n + '.mp3', { cache: 'force-cache', signal: entry.controller.signal });
              if (!res.ok) throw new Error('HTTP ' + res.status);
              const data = await res.arrayBuffer();
              if (entry.token !== token) return;
              audio = await this.decodeData(ctx, data);
            }
            if (entry.token !== token) return; // 切走后丢弃解码结果
            entry.buffers.set(n, audio);
            entry.loaded++;
            ok = true;
            entry.bytes += audio.length * audio.numberOfChannels * 4;
            entry.at = Date.now();
            this.emitSample(id);
            this.enforceSampleBudget(id);
          } catch {
            if (entry.token !== token) return;
          } finally {
            if (entry.token === token) {
              entry.reserved = Math.max(0, entry.reserved - SAMPLE_EST_BYTES);
              if (!ok) entry.failed++;
            }
          }
        }
      };

      entry.promise = (async () => {
        await Promise.all(Array.from({ length: workers }, worker));
        if (entry.token !== token) return false;
        entry.reserved = 0;
        entry.state = entry.buffers.size ? 'ready' : 'error';
        if (entry.state === 'error') {
          entry.failCount = (entry.failCount || 0) + 1;
          entry.retryAt = Date.now() + 30000;
          entry.permanent = entry.failCount >= 3;
        } else {
          entry.failCount = 0;
          entry.retryAt = 0;
          entry.permanent = false;
        }
        entry.at = Date.now();
        this.emitSample(id);
        return entry.state === 'ready';
      })();
      return entry.promise;
    },
    playSample(id, note, velocity = 1) {
      const cfg = SAMPLE_VOICES[id];
      const entry = this.sampleCache.get(id);
      if (!cfg || !entry || entry.state !== 'ready' || !note) return false;
      const ctx = this.ensure();
      if (!ctx) return false;

      let buffer = null, rate = 1;
      if (cfg.single) {
        buffer = entry.buffers.get(cfg.base);
        if (!buffer) return false;
        rate = clamp(note.freq / cfg.rateRef, cfg.rateMin, cfg.rateMax);
      } else {
        buffer = entry.buffers.get(note.note);
        if (!buffer) return false;
      }

      this.touchSample(entry);
      const now = ctx.currentTime;
      this.activeSamples = this.activeSamples.filter((it) => it.end > now - 0.05);
      const cap = id === 'bell' ? 6 : 18;
      while (this.activeSamples.length >= cap) {
        const old = this.activeSamples.shift();
        try {
          old.g.gain.cancelScheduledValues(now);
          old.g.gain.setTargetAtTime(0.0001, now, 0.03);
          old.src.stop(now + 0.09);
        } catch { /* 已停止 */ }
      }

      // 自定义录音最长只放 3 秒，避免一个长采样占住并发槽位好几分钟
      const maxSec = cfg.custom ? Math.min(buffer.duration, SAMPLE_MAX_SECONDS) : buffer.duration;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = rate;
      const g = ctx.createGain();
      g.gain.value = clamp(velocity, 0.05, 1) * cfg.gain;
      src.connect(g); g.connect(this.sum);

      const item = { src, g, end: now + maxSec / rate, voice: id, entry };
      src.onended = () => {
        const idx = this.activeSamples.indexOf(item);
        if (idx >= 0) this.activeSamples.splice(idx, 1);
        try { src.disconnect(); } catch { /* 已断开 */ }
        try { g.disconnect(); } catch { /* 已断开 */ }
        this._maybeFinishRetire(entry);
      };
      src.start(0, 0, maxSec);
      this.activeSamples.push(item);
      this.sampleStats.plays++;
      this.sampleStats.last = id + ':' + note.note;
      this.sampleStats.lastRate = Math.round(rate * 100) / 100;
      return true;
    },

    /* 标准钢琴音色：基频 + 泛音列（含轻微非谐性）+ 亮度衰减 + 击弦瞬态
       tone: normal | bright（高音钢琴）| dark（低音钢琴） */
    playPiano(freq, velocity = 1, tone = 'normal') {
      const bright = tone === 'bright';
      const dark = tone === 'dark';
      const ctx = this.ensure();
      if (!ctx) return false;
      const t0 = ctx.currentTime + 0.002;
      const v = clamp(velocity, 0.15, 1);

      const bus = ctx.createGain();
      bus.gain.value = 1;
      bus.connect(this.sum);
      const nodes = [bus];

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.Q.value = 0.6;
      nodes.push(lp);
      const brightStart = bright
        ? Math.min(freq * 12 + 4200, 16000)
        : dark ? Math.min(freq * 4.5 + 900, 6500) : Math.min(freq * 9 + 2600, 13500);
      const brightEnd = bright
        ? Math.max(freq * 4, 900)
        : dark ? Math.max(freq * 1.8, 300) : Math.max(freq * 2.4, 480);
      // 音越高，琴弦越短，衰减越快（接近真实钢琴）
      let decScale = clamp(Math.pow(440 / freq, 0.42), 0.3, 1.12);
      if (bright) decScale *= 0.72;   // 高音钢琴：更脆更短
      if (dark) decScale *= 1.3;      // 低音钢琴：更厚更长
      lp.frequency.setValueAtTime(brightStart, t0);
      lp.frequency.exponentialRampToValueAtTime(brightEnd, t0 + 1.5 * decScale);
      lp.connect(bus);

      // [倍频比, 幅度, 衰减秒数]
      const hiMul = bright ? 1.6 : dark ? 0.45 : 1;
      const partials = [
        [1, 1.00, 3.10], [2, 0.40, 2.30], [3, 0.19 * hiMul, 1.75],
        [4, 0.10 * hiMul, 1.30], [5, 0.055 * hiMul, 1.00],
        [6, 0.032 * hiMul, 0.75], [7, 0.018 * hiMul, 0.55],
      ];
      if (dark) partials.push([0.5, 0.32, 3.6]);  // 低音钢琴补一个亚八度
      if (bright) partials.push([8, 0.012, 0.4]); // 高音钢琴补一点铃光
      const B = 0.00035; // 琴弦非谐性系数
      let maxEnd = t0 + 0.15;
      partials.forEach(([ratio, amp, dec0], idx) => {
        const dec = dec0 * decScale;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq * ratio * (1 + B * ratio * ratio), t0);
        // 击弦瞬间极轻微的音高下落，接近真实钢琴
        osc.detune.setValueAtTime(idx === 0 ? 6 : -3, t0);
        osc.detune.exponentialRampToValueAtTime(idx === 0 ? 0.4 : -0.2, t0 + 0.35);

        const g = ctx.createGain();
        const peak = amp * v * 0.3;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(peak, t0 + 0.005);
        g.gain.exponentialRampToValueAtTime(peak * 0.34, t0 + 0.13);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dec);

        osc.connect(g); g.connect(lp);
        osc.start(t0); osc.stop(t0 + dec + 0.06);
        nodes.push(osc, g);
        if (t0 + dec + 0.06 > maxEnd) maxEnd = t0 + dec + 0.06;
      });

      // 击弦噪声
      if (this.noiseBuf) {
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(
          bright ? clamp(freq * 4.5, 900, 7000) : dark ? clamp(freq * 2.2, 300, 2600) : clamp(freq * 3.2, 500, 5200),
          t0,
        );
        bp.Q.value = 0.9;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.0001, t0);
        ng.gain.linearRampToValueAtTime((bright ? 0.07 : dark ? 0.03 : 0.055) * v, t0 + 0.004);
        ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.07);
        src.connect(bp); bp.connect(ng); ng.connect(bus);
        src.start(t0); src.stop(t0 + 0.1);
        nodes.push(src, bp, ng);
      }

      this._reap(nodes, maxEnd + 0.06);
      return true;
    },

    /* 高音钢琴：琴弦短、泛音亮、衰减快；偏“清脆立式琴”，不再做成刺耳的亮钢琴 */
    playPianoHi(freq, velocity = 1) {
      const ctx = this.ensure();
      if (!ctx) return false;
      const t0 = ctx.currentTime + 0.002;
      const v = clamp(velocity, 0.15, 1);

      const bus = ctx.createGain();
      bus.gain.value = 0.9;
      bus.connect(this.sum);
      const nodes = [bus];

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.Q.value = 0.35;
      lp.frequency.setValueAtTime(Math.min(freq * 13 + 5200, 15000), t0);
      lp.frequency.exponentialRampToValueAtTime(Math.max(freq * 3, 1500), t0 + 1.2);
      lp.connect(bus);
      nodes.push(lp);

      const decScale = clamp(Math.pow(520 / freq, 0.3), 0.45, 1.05);
      const partials = [
        [1, 1.00, 2.7], [2, 0.42, 2.0], [3, 0.18, 1.4],
        [4, 0.085, 1.0], [5, 0.042, 0.78], [6, 0.02, 0.6], [8, 0.008, 0.42],
      ];
      let maxEnd = t0 + 0.15;
      partials.forEach(([ratio, amp, dec0], idx) => {
        const dec = dec0 * decScale;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        // 轻微非谐性：高音琴弦很短，泛音会比整数倍略高一点
        osc.frequency.setValueAtTime(freq * ratio * (1 + 0.00018 * ratio * ratio), t0);
        osc.detune.setValueAtTime(idx === 0 ? 2.6 : -1.8, t0);
        osc.detune.exponentialRampToValueAtTime(idx === 0 ? 0.3 : -0.2, t0 + 0.3);

        const g = ctx.createGain();
        const peak = amp * v * 0.26;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(peak, t0 + 0.003);
        g.gain.exponentialRampToValueAtTime(peak * 0.3, t0 + 0.085);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dec);

        osc.connect(g); g.connect(lp);
        osc.start(t0); osc.stop(t0 + dec + 0.05);
        nodes.push(osc, g);
        if (t0 + dec + 0.05 > maxEnd) maxEnd = t0 + dec + 0.05;
      });

      // 高音区特有的“槌头碰弦”细碎噪声
      if (this.noiseBuf) {
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = clamp(freq * 2.2, 1800, 6000);
        hp.Q.value = 0.7;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.0001, t0);
        ng.gain.linearRampToValueAtTime(0.028 * v, t0 + 0.003);
        ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.06);
        src.connect(hp); hp.connect(ng); ng.connect(bus);
        src.start(t0); src.stop(t0 + 0.08);
        nodes.push(src, hp, ng);
      }

      this._reap(nodes, maxEnd + 0.06);
      return true;
    },

    /* 低音钢琴：厚而不浑，强调基频与二次泛音；去掉过重的亚八度，避免“糊” */
    playPianoLo(freq, velocity = 1) {
      const ctx = this.ensure();
      if (!ctx) return false;
      const t0 = ctx.currentTime + 0.002;
      const v = clamp(velocity, 0.15, 1);

      const bus = ctx.createGain();
      bus.gain.value = 0.95;
      bus.connect(this.sum);
      const nodes = [bus];

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.Q.value = 0.5;
      lp.frequency.setValueAtTime(Math.min(freq * 5.5 + 900, 4600), t0);
      lp.frequency.exponentialRampToValueAtTime(Math.max(freq * 1.5, 260), t0 + 2.4);
      lp.connect(bus);
      nodes.push(lp);

      const decScale = clamp(Math.pow(240 / freq, 0.26), 0.9, 1.3);
      const partials = [
        [0.5, 0.10, 4.4], [1, 1.00, 3.9], [2, 0.46, 2.8],
        [3, 0.20, 2.0], [4, 0.085, 1.4], [5, 0.036, 1.0], [6, 0.016, 0.75],
      ];
      let maxEnd = t0 + 0.15;
      partials.forEach(([ratio, amp, dec0], idx) => {
        const dec = dec0 * decScale;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq * ratio * (1 + 0.00035 * ratio * ratio), t0);
        osc.detune.setValueAtTime(idx === 0 ? 3.2 : -2.2, t0);
        osc.detune.exponentialRampToValueAtTime(idx === 0 ? 0.5 : -0.3, t0 + 0.4);

        const g = ctx.createGain();
        const peak = amp * v * 0.3;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(peak, t0 + 0.006);
        g.gain.exponentialRampToValueAtTime(peak * 0.34, t0 + 0.12);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dec);

        osc.connect(g); g.connect(lp);
        osc.start(t0); osc.stop(t0 + dec + 0.06);
        nodes.push(osc, g);
        if (t0 + dec + 0.06 > maxEnd) maxEnd = t0 + dec + 0.06;
      });

      if (this.noiseBuf) {
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const lpn = ctx.createBiquadFilter();
        lpn.type = 'lowpass';
        lpn.frequency.value = clamp(freq * 2.4 + 380, 420, 1500);
        lpn.Q.value = 0.6;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.0001, t0);
        ng.gain.linearRampToValueAtTime(0.045 * v, t0 + 0.004);
        ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.085);
        src.connect(lpn); lpn.connect(ng); ng.connect(bus);
        src.start(t0); src.stop(t0 + 0.1);
        nodes.push(src, lpn, ng);
      }

      this._reap(nodes, maxEnd + 0.06);
      return true;
    },

    /* 风琴：持续谐波 + 亚八度 + 起音气声 + 风箱微颤 */
    playOrgan(freq, velocity = 1) {
      const ctx = this.ensure();
      if (!ctx) return false;
      const t0 = ctx.currentTime + 0.002;
      const v = clamp(velocity, 0.15, 1);
      const hold = 1.0, rel = 0.55;
      const tEnd = t0 + hold + rel;

      const bus = ctx.createGain();
      bus.gain.value = 1;
      bus.connect(this.sum);
      const nodes = [bus];

      const amp = ctx.createGain();
      amp.gain.setValueAtTime(0.0001, t0);
      amp.gain.linearRampToValueAtTime(0.2 * v, t0 + 0.04);
      amp.gain.setValueAtTime(0.2 * v, t0 + hold);
      amp.gain.exponentialRampToValueAtTime(0.0001, tEnd);
      amp.connect(bus);
      nodes.push(amp);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.Q.value = 0.5;
      lp.frequency.value = Math.min(freq * 6 + 1600, 9000);
      lp.connect(amp);
      nodes.push(lp);

      // [倍频比, 幅度]：含亚八度，接近管风琴音栓组合
      [[0.5, 0.3], [1, 1], [2, 0.55], [3, 0.3], [4, 0.18], [6, 0.07]].forEach(([ratio, a]) => {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = freq * ratio;
        const g = ctx.createGain();
        g.gain.value = a;
        osc.connect(g); g.connect(lp);
        osc.start(t0); osc.stop(tEnd + 0.08);
        nodes.push(osc, g);
      });

      // 起音气声（chiff）
      if (this.noiseBuf) {
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(clamp(freq * 4, 700, 6000), t0);
        bp.Q.value = 1.4;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.0001, t0);
        ng.gain.linearRampToValueAtTime(0.05 * v, t0 + 0.012);
        ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.09);
        src.connect(bp); bp.connect(ng); ng.connect(bus);
        src.start(t0); src.stop(t0 + 0.12);
        nodes.push(src, bp, ng);
      }

      // 风箱微颤
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 5.4;
      const lg = ctx.createGain();
      lg.gain.setValueAtTime(0, t0);
      lg.gain.linearRampToValueAtTime(0.014 * v, t0 + 0.25);
      lfo.connect(lg); lg.connect(amp.gain);
      lfo.start(t0); lfo.stop(tEnd);
      nodes.push(lfo, lg);

      this._reap(nodes, tEnd + 0.15);
      return true;
    },

    /* 小提琴：双锯齿微失谐 + 弓压亮度包络 + 延迟揉弦 + 弓噪 */
    playViolin(freq, velocity = 1) {
      const ctx = this.ensure();
      if (!ctx) return false;
      const t0 = ctx.currentTime + 0.002;
      const v = clamp(velocity, 0.15, 1);
      const atk = 0.11, hold = 1.15, rel = 0.5;
      const tEnd = t0 + atk + hold + rel;

      const bus = ctx.createGain();
      bus.gain.value = 1;
      bus.connect(this.sum);
      const nodes = [bus];

      const amp = ctx.createGain();
      amp.gain.setValueAtTime(0.0001, t0);
      amp.gain.linearRampToValueAtTime(0.24 * v, t0 + atk);
      amp.gain.setValueAtTime(0.24 * v, t0 + atk + hold);
      amp.gain.exponentialRampToValueAtTime(0.0001, tEnd);
      amp.connect(bus);
      nodes.push(amp);

      // 琴身亮度：起弓时打开，随后收回
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.Q.value = 1.2;
      lp.frequency.setValueAtTime(Math.max(freq * 2.5, 600), t0);
      lp.frequency.linearRampToValueAtTime(Math.min(freq * 7, 9500), t0 + atk + 0.18);
      lp.frequency.linearRampToValueAtTime(Math.max(freq * 3, 700), t0 + atk + hold);
      lp.connect(amp);
      nodes.push(lp);

      [-7, 7].forEach((det) => {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = freq;
        osc.detune.value = det;
        const g = ctx.createGain();
        g.gain.value = 0.5;
        osc.connect(g); g.connect(lp);

        // 揉弦：起音后渐入
        const vib = ctx.createOscillator();
        vib.frequency.value = 5.3;
        const vg = ctx.createGain();
        vg.gain.setValueAtTime(0, t0);
        vg.gain.linearRampToValueAtTime(13, t0 + 0.5);
        vib.connect(vg); vg.connect(osc.detune);

        osc.start(t0); osc.stop(tEnd + 0.08);
        vib.start(t0 + 0.14); vib.stop(tEnd);
        nodes.push(osc, g, vib, vg);
      });

      // 弓噪
      if (this.noiseBuf) {
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        src.loop = true;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(clamp(freq * 2.6, 600, 5200), t0);
        bp.Q.value = 1.1;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.0001, t0);
        ng.gain.linearRampToValueAtTime(0.035 * v, t0 + atk * 0.8);
        ng.gain.setValueAtTime(0.035 * v, t0 + atk + hold * 0.6);
        ng.gain.exponentialRampToValueAtTime(0.0001, tEnd);
        src.connect(bp); bp.connect(ng); ng.connect(bus);
        src.start(t0); src.stop(tEnd + 0.05);
        nodes.push(src, bp, ng);
      }

      this._reap(nodes, tEnd + 0.2);
      return true;
    },

    };
  window.NAL_AUDIO = AudioEngine;

  /* ============================================================
     2. 琴键渲染与演奏反馈
     ============================================================ */
  const keysEl = $('#keys');
  const lastNoteEl = $('#lastNote');
  const barsEl = $('#bars');
  const keyEls = [];

  const ROW_TAGS = ['低音', '中音', '高音'];
  GROUPS.forEach((g, gi) => {
    const group = document.createElement('section');
    group.className = 'key-row';
    group.style.setProperty('--h', String(NOTES[g.start].hue));
    group.setAttribute('aria-label', g.name + ' ' + g.range);

    // 左侧圈号：1 低音区 / 2 中音区 / 3 高音区
    const badge = document.createElement('span');
    badge.className = 'row-badge';
    badge.setAttribute('aria-hidden', 'true');
    badge.innerHTML =
      '<span class="badge-num mono">' + (gi + 1) + '</span>' +
      '<span class="badge-name">' + ROW_TAGS[gi] + '</span>';
    group.appendChild(badge);

    const row = document.createElement('div');
    row.className = 'row-keys';
    row.style.setProperty('--n', String(g.count));

    for (let i = g.start; i <= g.end; i++) {
      const n = NOTES[i];
      const kbdCh = primaryKey(i);
      const kbd = kbdCh ? [kbdCh, i] : null;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'key' + (n.summit ? ' summit' : '');
      btn.dataset.index = String(i);
      btn.dataset.code = n.code;
      btn.dataset.note = n.note;
      const kbdText = kbd ? kbdLabel(kbd[0]) : '';
      if (kbd) btn.dataset.kbd = kbdText;
      btn.style.setProperty('--h', String(n.iconHue));
      btn.style.setProperty('--i', String(i));
      btn.setAttribute('aria-label', `编号 ${n.code}，${n.sol}，${n.note}，${n.freq} 赫兹，点击发声` + (kbd ? `，电脑键盘 ${kbdText}` : ''));
      btn.title = `编号 ${n.code} · ${n.note} · ${n.freq} Hz` + (kbd ? ` · 键盘 ${kbdText}` : '');
      btn.innerHTML =
        '<span class="key-orb" aria-hidden="true">' +
          '<span class="key-glow"></span>' +
          '<span class="key-iconwrap">' +
            '<img class="key-icon" src="assets/notes/note-' + n.note + '.svg" alt="" draggable="false" decoding="async" />' +
          '</span>' +
        '</span>' +
        '<span class="key-code mono">' + n.code + '</span>' +
        '<span class="key-name mono">' + n.note + ' · ' + n.sol + '</span>' +
        (kbd ? '<span class="key-hint mono" aria-hidden="true">' + kbdText + '</span>' : '');
      row.appendChild(btn);
      keyEls[i] = btn;
    }

    group.appendChild(row);
    keysEl.appendChild(group);
  });

  // 可视化条
  const BAR_COUNT = 30;
  for (let i = 0; i < BAR_COUNT; i++) {
    const b = document.createElement('span');
    b.className = 'bar';
    b.style.setProperty('--i', String(i));
    b.style.setProperty('--h', String(185 + (i / BAR_COUNT) * 145));
    barsEl.appendChild(b);
  }
  const barEls = $$('.bar', barsEl);

  /* ---------- 点击霓虹爆发：全页共享一小池光环 + 火花 ----------
     旧实现每个琴键常驻一套爆发层（22 × 6 = 132 个动画节点），而且都挂在键里、
     各自带混合/大半径渐变。现在改成固定位置的共享层 + 8 套（手机 5 套）循环复用：
     连弹时最多只有 8 个爆发在动，图形完全一样，合成器常驻图层更少。 */
  const BURST_SPARKS = window.innerWidth <= 900 ? 3 : 4;
  const BURST_POOL = window.innerWidth <= 900 ? 5 : 8;

  const burstLayer = document.createElement('div');
  burstLayer.className = 'burst-layer';
  document.body.appendChild(burstLayer);
  const bursts = [];
  for (let i = 0; i < BURST_POOL; i++) {
    const burst = document.createElement('span');
    burst.className = 'burst';
    const flare = document.createElement('i');
    flare.className = 'burst-flare';
    burst.appendChild(flare);
    for (let s = 0; s < BURST_SPARKS; s++) {
      const sp = document.createElement('i');
      sp.className = 'burst-spark';
      burst.appendChild(sp);
    }
    burstLayer.appendChild(burst);
    bursts.push(burst);
  }
  let burstCursor = 0;

  function spawnBurst(btn, hue, power) {
    if (reduceMotion) return;
    const orb = btn.querySelector('.key-orb') || btn;
    const rect = orb.getBoundingClientRect();
    const w = rect.width || 84;
    const p = power == null ? 1 : power;
    // 优先用空闲槽；全部在播时按顺序复用最旧的，同时进行的爆发数始终封顶
    let burst = bursts.find((b) => !b.classList.contains('go'));
    if (!burst) {
      burst = bursts[burstCursor % bursts.length];
      burstCursor++;
    }
    clearTimeout(burst._endTimer);
    burst.classList.remove('go');
    burst.style.left = (rect.left + rect.width / 2).toFixed(1) + 'px';
    burst.style.top = (rect.top + rect.height / 2).toFixed(1) + 'px';
    burst.style.setProperty('--h', String(hue));
    burst.style.setProperty('--size', Math.max(w * 1.45, 72).toFixed(0) + 'px');
    const sparks = burst.querySelectorAll('.burst-spark');
    for (let s = 0; s < sparks.length; s++) {
      const el = sparks[s];
      el.style.setProperty('--a', ((360 / sparks.length) * s + rand(-10, 10)).toFixed(1) + 'deg');
      el.style.setProperty('--d', (rand(w * 0.66, w * 1.5) * p).toFixed(0) + 'px');
      el.style.setProperty('--s', rand(2, 4.6).toFixed(1) + 'px');
      el.style.setProperty('--t', rand(0, 0.1).toFixed(2) + 's');
    }
    void burst.offsetWidth; // 重启动画
    burst.classList.add('go');
    // 动画播完立刻去掉 go：否则 forwards 状态和大半径渐变会常驻合成器
    burst._endTimer = setTimeout(() => {
      burst._endTimer = 0;
      burst.classList.remove('go');
    }, 900);
  }

  /* ---------- 飞出的音符：固定元素池循环使用，最多 9 个 ----------
     旧实现每次点击往 body 追加 4 个固定定位 + 文字阴影的动画元素，
     快速连弹时同屏 180+ 个动画层，是内存暴涨的主要来源。 */
  const flyPool = [];
  {
    const total = window.innerWidth < 900 ? 5 : 9;
    for (let i = 0; i < total; i++) {
      const el = document.createElement('span');
      el.className = 'flynote';
      document.body.appendChild(el);
      flyPool.push({ el, busy: false, until: 0, timer: 0 });
    }
  }

  function spawnFlyNotes(btn, hue) {
    if (reduceMotion || !flyPool.length) return;
    const rect = (btn.querySelector('.key-orb') || btn).getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const want = window.innerWidth < 900 ? 1 : 2;
    const now = performance.now();
    for (let n = 0; n < want; n++) {
      let slot = flyPool.find((s) => !s.busy || s.until <= now);
      if (!slot) slot = flyPool.reduce((a, b) => (a.until < b.until ? a : b));
      const el = slot.el;
      clearTimeout(slot.timer);
      el.classList.remove('run');
      el.textContent = NOTE_GLYPHS[Math.floor(Math.random() * NOTE_GLYPHS.length)];
      el.style.setProperty('--h', String(hue + rand(-18, 18)));
      el.style.left = cx + 'px';
      el.style.top = cy + 'px';
      el.style.fontSize = rand(15, 28).toFixed(1) + 'px';
      el.style.setProperty('--dx', rand(-64, 64).toFixed(0) + 'px');
      el.style.setProperty('--dy', rand(-140, -70).toFixed(0) + 'px');
      el.style.setProperty('--rot', rand(-70, 70).toFixed(0) + 'deg');
      el.style.animationDelay = (n * 0.05).toFixed(2) + 's';
      void el.offsetWidth;
      el.classList.add('run');
      slot.busy = true;
      slot.until = now + 1150;
      slot.timer = setTimeout(() => {
        slot.busy = false;
        el.classList.remove('run');
        el.style.animationDelay = '';
      }, 1120);
    }
  }

  // 实验舞台里没有漩涡：飞音符与吸入动画都停掉，只保留按键本身的爆闪
  function labMode() {
    const app = document.querySelector('.app');
    return !!app && app.classList.contains('mode-2');
  }

  function strike(i, opts = {}) {
    const n = NOTES[i];
    if (!n) return;
    const btn = keyEls[i];
    const ok = AudioEngine.play(n.freq, opts.velocity == null ? 0.95 : opts.velocity, n, opts.voice);

    let cx = window.innerWidth / 2, cy = window.innerHeight * 0.62;
    if (btn) {
      const orb = btn.querySelector('.key-orb');
      const r = (orb || btn).getBoundingClientRect();
      cx = r.left + r.width / 2; cy = r.top + r.height / 2;
      btn.classList.remove('playing');
      void btn.offsetWidth; // 重启动画
      btn.classList.add('playing');
      clearTimeout(btn._hitTimer);
      btn._hitTimer = setTimeout(() => btn.classList.remove('playing'), 560);
      if (!opts.silentFx) spawnBurst(btn, n.iconHue, opts.velocity == null ? 1 : 0.7 + opts.velocity * 0.35);
      if (!labMode()) {
        spawnFlyNotes(btn, n.iconHue);
        // 律动时间线效果下没有漩涡，音符不再被吸入
        if (!(window.NAL_FX && window.NAL_FX.effect === 'timeline')) Vortex.suck(btn, n);
        // 手动点键与自动演奏都从这里收集音符，保证两种来源都能飞上时间线
        if (window.NAL_CAPTURE) window.NAL_CAPTURE.feed(btn);
        if (window.NAL_CORE) window.NAL_CORE.breath();
      } else {
        // 编曲界面：点一下琴键，音符闪动表示它已被拿起、可以拖进音轨
        btn.classList.add('is-armed');
        clearTimeout(btn._armTimer);
        btn._armTimer = setTimeout(() => btn.classList.remove('is-armed'), 1600);
        if (window.NAL_TIMELINE) window.NAL_TIMELINE.arm(i);
      }
    }

    // 右上角律动条：每次点击都先弹一下，随后交给频谱数据
    if (barsEl) {
      barsEl.classList.add('hit');
      clearTimeout(barsEl._hitTimer);
      barsEl._hitTimer = setTimeout(() => barsEl.classList.remove('hit'), 460);
    }
    if (lastNoteEl) {
      lastNoteEl.textContent = ok ? `${n.code} · ${n.note}` : '浏览器音频不可用';
      lastNoteEl.title = ok ? `${n.code} · ${n.sol} · ${n.note} · ${n.freq.toFixed(2)} Hz` : '';
      lastNoteEl.style.color = `hsl(${n.iconHue} 95% 72%)`;
    }
    if (ok) FX.burst(n.iconHue, cx, cy);
    return ok;
  }

  /* ============================================================
     3.5 漩涡：逆时针自转，并把点到的琴键吸进去
        - 琴键图标先飞出页面，从靠近自己的边缘钻进漩涡；
        - 进场后沿螺旋向中心旋转，屏幕尺寸随透视缩放（近大远小）；
        - 转到最底部（洞口中心）时淡出，并留下一圈吞没光环；
        - 正常点击保持基础转速，连点会把转速与吸入速度一起拉高。
     ============================================================ */
  const Vortex = (() => {
    const stageEl = $('#stage');
    const soonEl = $('.stage-soon');
    const vortexEl = $('.vortex');
    const swirlEl = $('.v-swirl');
    const cvs = $('#suckFx');
    if (!stageEl || !soonEl || !vortexEl || !swirlEl || !cvs) return { suck() {} };

    const g = cvs.getContext('2d');
    const PERSPECTIVE = 700;             // 与 .stage-soon 的 perspective 保持一致
    const TILT_COS = Math.cos(Math.PI / 3); // rotateX(60deg) 后的纵向压缩
    const TILT_SIN = Math.sin(Math.PI / 3); // 转成景深的那一份
    const BASE_DEG = 7;                  // 常态：约 51 秒一圈
    const TAU = Math.PI * 2;
    const MAX_KEYS = 48;                 // 只做兜底上限；连点时不提前删除还没转完的琴键

    let cx = 0, cy = 0, R = 0, S = 0;
    // 红框内部安全区：琴键落进漩涡后的轨迹和光环裁在这里面，不会越过红框
    let clip = { x: 0, y: 0, w: 0, h: 0 };
    let angle = 0;                       // 角度递减 = 逆时针
    let spin = 1, spinTarget = 1;
    const hits = [];                     // 最近点击时间，用来判断“连点”
    let keys = [];
    let pulses = [];
    let raf = 0, running = false, enabled = true, lastT = 0, lastSwirlT = 0;
    let measureTimer = 0;
    let prevBox = null;                  // 上一帧画过的区域，只清这一块
    let laneFlip = 1;
    let lastSpeedTxt = '';
    const icons = new Map();
    const sprites = new Map();
    // 最粗螺旋臂的采样点（viewBox 坐标，由外端 → 中心）
    let arm = [];
    // 给回归脚本读取的轻量状态，不参与渲染
    const dbg = { angle: 0, u: 0, x: 0, y: 0, size: 0, rad: 0, cx: 0, cy: 0, clip: null };
    window.__nalVortex = dbg;

    const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

    /* ---------- 画布与几何 ---------- */
    function resizeCanvas() {
      // 吸入层要覆盖“琴键 → 红框”的整段飞行，所以仍铺满视口；
      // 但固定 1x 像素比，且只在尺寸真的变化时才重设 backing store（省内存）
      const vw = window.innerWidth, vh = window.innerHeight;
      if (cvs.width !== vw || cvs.height !== vh) {
        cvs.width = vw;
        cvs.height = vh;
        cvs.style.width = vw + 'px';
        cvs.style.height = vh + 'px';
        g.setTransform(1, 0, 0, 1, 0, 0);
        prevBox = null;
      }
      measure();
    }

    // 漩涡中心就是红框中心；尺寸按红框的长宽取一个尽量大的正方平面
    function measure() {
      const r = stageEl.getBoundingClientRect();
      if (r.width < 40 || r.height < 40) return;
      // 平面向外倾斜后，下沿会被透视放大；按红框底边反推最大可用直径，
      // 保证漩涡最外侧的几圈完整落在框内，不被裁掉。
      const halfH = Math.max(50, r.height / 2 - 8);
      const fitH = (2 * halfH * PERSPECTIVE) / (TILT_COS * PERSPECTIVE + TILT_SIN * halfH);
      const next = Math.round(clamp(Math.min(r.width * 0.9, fitH), 130, 520));
      if (!S || Math.abs(next - S) > 1) {
        S = next;
        vortexEl.style.width = S + 'px';
        vortexEl.style.height = S + 'px';
      }
      cx = r.left + r.width / 2;
      cy = r.top + r.height / 2;
      R = S / 2;
      // 吸入轨迹/光环只在红框内部绘制（留 2px 给霓虹边框）
      clip = { x: r.left + 2, y: r.top + 2, w: Math.max(1, r.width - 4), h: Math.max(1, r.height - 4) };
      dbg.cx = cx;
      dbg.cy = cy;
      dbg.clip = clip;
      vortexEl.dataset.size = String(S);
    }

    // 倾斜平面坐标 → 屏幕坐标：y 越大越靠近眼睛，透视放大越明显
    function project(x, y, out) {
      const s = PERSPECTIVE / (PERSPECTIVE - TILT_SIN * y);
      out[0] = cx + x * s;
      out[1] = cy + y * TILT_COS * s;
      out[2] = s;
      return out;
    }

    /* ---------- 螺旋轨迹 ----------
       直接读取 SVG 里最粗那条螺旋臂的几何（getPointAtLength），
       琴键由外端沿这条线向内运动，和画面上的线完全重合，而不是随便绕圈。 */
    function buildArm() {
      const pathEl = swirlEl.querySelector('path');
      if (!pathEl || !pathEl.getTotalLength) return;
      const total = pathEl.getTotalLength();
      if (!total) return;
      const N = 260;
      const pts = new Array(N + 1);
      for (let i = 0; i <= N; i++) {
        const p = pathEl.getPointAtLength(total - (total * i) / N); // 外端 → 中心
        pts[i] = [p.x - 100, p.y - 100];
      }
      // 原线条在离中心 4 个单位处收笔。再补一小段旋进正中心 (0,0)，
      // 琴键的消失点才会正好落在漩涡核心，而不是最后一圈线头上。
      const last = pts[N];
      const innerR = Math.hypot(last[0], last[1]);
      if (innerR > 0.5) {
        const a0 = Math.atan2(last[1], last[0]);
        const EXTRA = 5;
        for (let j = 1; j <= EXTRA; j++) {
          const f = j / EXTRA;
          const a = a0 + f * 0.9;          // 顺势再转半圈，保持螺旋手感
          const rad = innerR * (1 - f);    // 半径收到 0 = 正中心
          pts.push([Math.cos(a) * rad, Math.sin(a) * rad]);
        }
      }
      arm = pts;
      dbg.armLen = pts.length - 1;
    }

    // 臂上 u∈[0,1] 的点（viewBox 坐标，相对中心）；lane 为沿法向的轻微错位
    function armLocal(u, lane, out) {
      const n = arm.length - 1;
      if (n < 2) return null;
      const f = clamp(u, 0, 1) * n;
      const i = Math.min(n - 1, Math.floor(f));
      const k = f - i;
      let x = arm[i][0] + (arm[i + 1][0] - arm[i][0]) * k;
      let y = arm[i][1] + (arm[i + 1][1] - arm[i][1]) * k;
      if (lane) {
        // 靠近核心时把左右错位收回到中心线，终点必须是正中心
        const fade = u > 0.86 ? Math.max(0, 1 - (u - 0.86) / 0.14) : 1;
        const off = lane * fade;
        if (off) {
          const j = Math.min(n, i + 2);
          const tx = arm[j][0] - arm[i][0], ty = arm[j][1] - arm[i][1];
          const tl = Math.hypot(tx, ty) || 1;
          x += (-ty / tl) * off;
          y += (tx / tl) * off;
        }
      }
      out[0] = x; out[1] = y;
      return out;
    }

    const tmpLocal = [0, 0];
    const tmpScreen = [0, 0, 1];
    const tmpScreen2 = [0, 0, 1];
    // 臂上的点：先按当前自转角旋转，再做倾斜透视
    function armScreen(u, lane, out) {
      if (!armLocal(u, lane, tmpLocal)) return null;
      const a = (angle * Math.PI) / 180;
      const ca = Math.cos(a), sa = Math.sin(a);
      const k = S / 200;
      const x = tmpLocal[0] * k, y = tmpLocal[1] * k;
      return project(x * ca - y * sa, x * sa + y * ca, out || tmpScreen);
    }

    function iconFor(src) {
      if (!src) return null;
      let im = icons.get(src);
      if (!im) {
        im = new Image();
        im.decoding = 'async';
        im.src = src;
        icons.set(src, im);
      }
      return im;
    }

    /* ---------- 生成一只被吸入的琴键 ---------- */
    function suck(btn, note) {
      if (!enabled || reduceMotion || !btn) return;
      // 点击前强制同步一次视口与红框几何：即使旋转、横屏对调后漏掉了 resize 事件，
      // 第一帧也会用正确尺寸的全屏画布，飞行段不会被裁成半截。
      resizeCanvas();
      if (!R) return;
      if (arm.length < 3) buildArm();
      if (arm.length < 3) return;                // 拿不到螺旋几何就不做假动画
      const orb = btn.querySelector('.key-orb') || btn;
      const img = btn.querySelector('img.key-icon');
      const src = img ? (img.currentSrc || img.src) : '';
      const ir = (img || orb).getBoundingClientRect();
      const x0 = ir.left + ir.width / 2;
      const y0 = ir.top + ir.height / 2;
      const size = clamp(ir.width || 30, 22, 46);
      const now = performance.now();

      laneFlip = -laneFlip;                      // 连点时左右轻微错开，避免完全重叠
      const lane = laneFlip * (1.1 + Math.random() * 0.7);
      hits.push(now);
      // 飞行时长按路程算：横屏对调、琴键在左侧时路程更长，也能看清它飞过去，
      // 不会因为固定 640ms 而一闪而过。
      const entry = armScreen(0, lane, tmpScreen);
      const dist = entry ? Math.hypot(entry[0] - x0, entry[1] - y0) : 260;
      keys.push({
        im: iconFor(src),
        hue: note.iconHue,
        x0, y0,
        lane,
        t0: now,
        fly: clamp(360 + dist * 1.15, 460, 1100),
        dur: 3600,                               // 基础轨道时长；连点只加速，不缩短这只琴键的动画
        u: 0,
        size,
        rot0: rand(-0.25, 0.25),
        trail: [],
        released: false,
        done: false,
      });
      if (keys.length > MAX_KEYS) keys.splice(0, keys.length - MAX_KEYS);
      wake();                                    // 空闲定时器切回逐帧循环，第一帧就能画出来
    }

    /* ---------- 画图标 / 光环 ---------- */
    // 每帧给 SVG 加 shadowBlur 太贵：按「图标 + 色相」预渲染一张带辉光的贴图，之后只做缩放绘制
    function spriteFor(im, hue) {
      if (!im || !im.complete || !im.naturalWidth) return null;
      const key = im.src + '|' + hue;
      let sp = sprites.get(key);
      if (!sp) {
        // 96px 足够覆盖最大 46px 的琴键（×1.5 绘制）；比 128px 省约 44% 贴图内存
        sp = document.createElement('canvas');
        sp.width = sp.height = 96;
        const c = sp.getContext('2d');
        c.shadowColor = 'hsla(' + hue + ', 100%, 68%, .95)';
        c.shadowBlur = 14;
        c.drawImage(im, 14, 14, 68, 68);
        c.shadowBlur = 0;
        sprites.set(key, sp);
      }
      return sp;
    }

    function drawIcon(im, x, y, size, rot, hue, alpha, grow) {
      const sp = spriteFor(im, hue);
      if (!sp) return;
      grow(x, y, size * 1.1);
      g.save();
      g.translate(x, y);
      g.rotate(rot);
      g.globalAlpha = alpha;
      g.drawImage(sp, -size * 0.75, -size * 0.75, size * 1.5, size * 1.5);
      g.restore();
    }

    function drawTrail(kp, alpha, grow) {
      const tr = kp.trail;
      for (let i = 0; i < tr.length; i += 2) {
        const f = (i / 2 + 1) / (tr.length / 2);
        const r = 1.2 + f * kp.size * 0.09;
        grow(tr[i], tr[i + 1], r + 1);
        g.globalAlpha = alpha * f * 0.22;
        g.fillStyle = 'hsl(' + kp.hue + ' 100% 70%)';
        g.beginPath();
        g.arc(tr[i], tr[i + 1], r, 0, TAU);
        g.fill();
      }
      g.globalAlpha = 1;
    }

    function drawPulses(now, grow) {
      pulses = pulses.filter((q) => now - q.t0 < q.life);
      // 手机横屏的小漩涡：光环同比缩小，否则会大到糊出红框
      const pulseK = clamp(R / 245, 0.55, 1);
      for (const q of pulses) {
        const t = (now - q.t0) / q.life;
        const a = 1 - t;
        const rr = q.core ? 3 + t * 26 : 10 * pulseK + t * 44 * pulseK;
        grow(q.x, q.y, rr + 4);
        g.save();
        g.translate(q.x, q.y);
        g.scale(1, TILT_COS);
        g.globalAlpha = a * (q.core ? 0.85 : 0.6);
        g.lineWidth = q.core ? 1.6 : 2;
        g.strokeStyle = 'hsl(' + q.hue + ' 100% 72%)';
        g.beginPath();
        g.arc(0, 0, rr, 0, TAU);
        g.stroke();
        g.restore();
      }
      g.globalAlpha = 1;
    }

    // 把掉落进漩涡的轨迹/光环裁进红框（飞行段仍在框外可见）
    function clipStage() {
      if (!clip.w) return false;
      g.save();
      g.beginPath();
      g.rect(clip.x, clip.y, clip.w, clip.h);
      g.clip();
      return true;
    }

    let lastDrawT = 0;
    function draw(now) {
      const dtDraw = lastDrawT ? clamp((now - lastDrawT) / 1000, 0, 0.1) : 0;
      lastDrawT = now;
      if (!keys.length && !pulses.length) {
        if (prevBox) {
          g.clearRect(prevBox.x, prevBox.y, prevBox.w, prevBox.h);
          prevBox = null;
        }
        if (cvs.dataset.active !== '0') cvs.dataset.active = '0';
        return;
      }
      // 只清上一帧真正画过的区域，避免每帧整屏 clearRect
      if (prevBox) {
        g.clearRect(prevBox.x, prevBox.y, prevBox.w, prevBox.h);
        prevBox = null;
      }
      let nextBox = null;
      const grow = (x, y, r) => {
        if (!nextBox) { nextBox = { x: x - r, y: y - r, w: r * 2, h: r * 2 }; return; }
        const x2 = nextBox.x + nextBox.w, y2 = nextBox.y + nextBox.h;
        if (x - r < nextBox.x) { nextBox.w += nextBox.x - (x - r); nextBox.x = x - r; }
        if (y - r < nextBox.y) { nextBox.h += nextBox.y - (y - r); nextBox.y = y - r; }
        if (x + r > x2) nextBox.w = x + r - nextBox.x;
        if (y + r > y2) nextBox.h = y + r - nextBox.y;
      };

      const moving = [];
      const flying = [];
      let newest = null;

      for (const kp of keys) {
        const age = now - kp.t0;
        if (age < 0) continue;

        // 第一段：从琴键飞向螺旋臂最外端（目标跟随漩涡一起转，落点始终在线头上）
        if (age < kp.fly) {
          const t = age / kp.fly;
          const e = easeInOut(t);
          const aim = armScreen(0, kp.lane, tmpScreen);
          const tx = aim ? aim[0] : kp.x0;
          const ty = aim ? aim[1] : kp.y0;
          const dx = tx - kp.x0, dy = ty - kp.y0;
          const len = Math.hypot(dx, dy) || 1;
          const bend = Math.min(96, len * 0.2) * (kp.lane < 0 ? -1 : 1);
          const mx = (kp.x0 + tx) / 2 - (dy / len) * bend;
          const my = (kp.y0 + ty) / 2 + (dx / len) * bend;
          const q = 1 - e;
          const x = q * q * kp.x0 + 2 * q * e * mx + e * e * tx;
          const y = q * q * kp.y0 + 2 * q * e * my + e * e * ty;
          const size = kp.size * (1 - 0.32 * e) * (1 + 0.16 * Math.sin(Math.PI * e));
          const alpha = t < 0.88 ? 1 : (1 - t) / 0.12;
          kp.trail.push(x, y);
          if (kp.trail.length > 12) kp.trail.splice(0, 2);
          flying.push({ kp, x, y, size, alpha, rot: kp.rot0 + e * 1.5 });
          continue;
        }

        // 第二段：吸附在最粗那条螺旋线上，被漩涡带着由外向内转到底。
        // 进度逐帧累加：连点越快，旋进越快；但每只琴键都沿完整轨迹转到中心，
        // 不会被提前删掉或提前结束——“快”体现在移动速度上，而不是更早消失。
        if (!kp.released) {
          kp.released = true;
          kp.u = 0;
          const e0 = armScreen(0, kp.lane, tmpScreen);
          if (e0) pulses.push({ x: e0[0], y: e0[1], hue: kp.hue, t0: now, life: 520, core: false });
        }
        const accel = 1 + (clamp(spin, 1, 2.6) - 1) * 0.7;
        kp.u = Math.min(1, kp.u + (dtDraw * accel) / (kp.dur / 1000));
        const t = kp.u;
        if (t >= 1) {
          if (!kp.done) {
            kp.done = true;
            pulses.push({ x: cx, y: cy, hue: kp.hue, t0: now, life: 420, core: true });
            // 消失这一帧的落点就是漩涡正中心；写入调试坐标，避免外部按帧采样时
            // 只看到上一帧 (u≈0.98) 的位置而误以为琴键没转到底。
            dbg.u = 1; dbg.x = cx; dbg.y = cy; dbg.size = 0; dbg.rad = 0;
          }
          continue;
        }
        const p = armScreen(t, kp.lane, tmpScreen);
        if (!p) continue;
        const p2 = armScreen(Math.min(1, t + 0.004), kp.lane, tmpScreen2);
        let rot = kp.rot0 + t * 1.2;
        if (p2) rot += Math.atan2(p2[1] - p[1], p2[0] - p[0]);
        // 前 90% 保持清晰，最后 10% 才收小、淡出；
        // 这样“消失”发生在一路旋进核心的那一刻，而不是半路的内圈。
        const tail = t < 0.9 ? 0 : (t - 0.9) / 0.1;
        const size = kp.size * p[2] * (0.62 + 0.38 * (1 - t)) * (1 - 0.6 * tail);
        const alpha = t < 0.9 ? 1 : 1 - tail;
        kp.trail.push(p[0], p[1]);
        if (kp.trail.length > 12) kp.trail.splice(0, 2);
        moving.push({ kp, x: p[0], y: p[1], size, alpha, rot, depth: p[1] });
        if (!newest) newest = { x: p[0], y: p[1], u: t, size };
      }

      keys = keys.filter((kp) => !kp.done);

      // 远（上）先画、近（下）后画，保证遮挡关系正确
      moving.sort((a, b) => a.depth - b.depth);
      // 吸附进漩涡后的轨迹与光环只画在红框内
      const clipped = clipStage();
      for (const it of moving) {
        drawTrail(it.kp, it.alpha, grow);
        drawIcon(it.kp.im, it.x, it.y, it.size, it.rot, it.kp.hue, it.alpha, grow);
      }
      if (clipped) g.restore();
      for (const it of flying) {
        drawTrail(it.kp, it.alpha, grow);
        drawIcon(it.kp.im, it.x, it.y, it.size, it.rot, it.kp.hue, it.alpha, grow);
      }
      const clipped2 = clipStage();
      drawPulses(now, grow);
      if (clipped2) g.restore();

      prevBox = nextBox
        ? { x: nextBox.x - 6, y: nextBox.y - 6, w: nextBox.w + 12, h: nextBox.h + 12 }
        : null;

      if (newest) {
        dbg.u = newest.u;
        dbg.x = newest.x;
        dbg.y = newest.y;
        dbg.size = newest.size;
        dbg.rad = Math.hypot(newest.x - cx, newest.y - cy);
      }
      cvs.dataset.active = String(keys.length);
    }

    /* ---------- 主循环 ---------- */
    // 待机时不开 60fps rAF，改用 ~25fps 的轻量定时器，只转一下漩涡；
    // 点击时立刻唤醒逐帧循环。这样待机几乎不占 CPU/GPU，点击后动画仍然顺滑。
    const IDLE_MS = 40;
    let idleTimer = 0;

    function tick(now) {
      const dt = clamp((now - lastT) / 1000, 0, 0.05);
      lastT = now;

      // 兜底自检：某些手机浏览器旋转/切分屏后不一定补发 resize，
      // 画布若还停在旧尺寸，横屏对调后飞行段会被旧画布裁掉。尺寸不对就立刻重设。
      if (cvs.width !== window.innerWidth || cvs.height !== window.innerHeight) resizeCanvas();

      // 最近 1.15 秒内点得越多，转速目标越高（3 下以内保持基础速度）
      while (hits.length && now - hits[0] > 1150) hits.shift();
      spinTarget = clamp(1 + Math.max(0, hits.length - 3) * 0.42, 1, 3.4);
      spin += (spinTarget - spin) * (1 - Math.exp(-dt * 4.2));

      // 空闲时漩涡按 ~25fps 更新（旋转很慢，肉眼无差）；有琴键在吸入时才逐帧更新。
      const sinceSwirl = now - lastSwirlT;
      if (keys.length || sinceSwirl >= 32) {
        const dts = clamp(sinceSwirl / 1000, 0, 0.12);
        lastSwirlT = now;
        angle -= BASE_DEG * spin * dts; // 角度递减 = 逆时针
        if (angle < -3600) angle += 3600;
        swirlEl.style.transform = 'rotate(' + angle.toFixed(2) + 'deg)';
        dbg.angle = angle;
      }
      const sp = spin.toFixed(2);
      if (sp !== lastSpeedTxt) { lastSpeedTxt = sp; vortexEl.dataset.speed = sp; }

      if (reduceMotion) { cvs.dataset.active = '0'; return false; }
      if (!keys.length && !pulses.length) return false;
      draw(now);
      return !!(keys.length || pulses.length);
    }

    function frame(now) {
      if (!running) return;
      raf = 0;
      const busy = tick(now);
      const mode = busy ? 'raf' : 'idle';
      if (vortexEl.dataset.loop !== mode) vortexEl.dataset.loop = mode;
      if (busy) {
        raf = requestAnimationFrame(frame);
      } else {
        idleTimer = setTimeout(() => {
          idleTimer = 0;
          if (running) frame(performance.now());
        }, IDLE_MS);
      }
    }

    function wake() {
      if (!running || raf) return;
      if (idleTimer) { clearTimeout(idleTimer); idleTimer = 0; }
      lastT = performance.now();
      raf = requestAnimationFrame(frame);
    }

    function start() {
      if (!enabled || running || document.hidden) return;
      running = true;
      lastT = lastSwirlT = performance.now();
      cancelAnimationFrame(raf);
      clearTimeout(idleTimer);
      raf = idleTimer = 0;
      raf = requestAnimationFrame(frame);
    }
    function stop() {
      running = false;
      cancelAnimationFrame(raf);
      clearTimeout(idleTimer);
      raf = idleTimer = 0;
      vortexEl.dataset.loop = 'off';
    }

    // 切到律动时间线时停掉漩涡与吸入（省 CPU）；切回时恢复自转
    function setEnabled(on) {
      enabled = !!on;
      if (!enabled) {
        stop();
        keys.length = 0;
        pulses.length = 0;
        prevBox = null;
        g.clearRect(0, 0, cvs.width, cvs.height);
        cvs.dataset.active = '0';
      } else if (!reduceMotion && !document.hidden) {
        start();
      }
    }

    resizeCanvas();
    buildArm();                              // 采样螺旋线，供吸入轨迹使用
    // 预载全部琴键图标，保证第一次点击就能画出来
    $$('.key img.key-icon').forEach((img) => iconFor(img.currentSrc || img.src));

    if (!reduceMotion) {
      start();
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) stop(); else start();
      });
      window.addEventListener('resize', () => {
        clearTimeout(measureTimer);
        measureTimer = setTimeout(() => { resizeCanvas(); }, 160);
      }, { passive: true });
      // 手机旋转时部分浏览器只发 orientationchange / visualViewport 变化，补两道保险
      window.addEventListener('orientationchange', () => {
        clearTimeout(measureTimer);
        measureTimer = setTimeout(() => { resizeCanvas(); }, 220);
      });
      if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', () => {
          clearTimeout(measureTimer);
          measureTimer = setTimeout(() => { resizeCanvas(); }, 160);
        }, { passive: true });
      }
      // 横屏左右对调（红框/琴键换位）：尺寸可能不变只是位置变了，
      // ResizeObserver 不会触发，这里主动重新量一次，正在吸入的琴键也跟着换轨道中心。
      document.addEventListener('nal:swap', () => {
        clearTimeout(measureTimer);
        measureTimer = setTimeout(() => { resizeCanvas(); }, 60);
      });
      if (window.ResizeObserver) {
        new ResizeObserver(() => {
          clearTimeout(measureTimer);
          measureTimer = setTimeout(measure, 140);
        }).observe(stageEl);
      }
      // 横屏进场等位移动画播完后红框位置才定型，再量一次，
      // 让漩涡中心与吸入裁剪区立刻对准（不用等下一次点击）。
      ['animationend', 'transitionend'].forEach((ev) => {
        stageEl.addEventListener(ev, () => {
          clearTimeout(measureTimer);
          measureTimer = setTimeout(measure, 40);
        });
      });
    } else {
      measure();
    }

    return { suck, setEnabled };
  })();

  /* ---------- 演奏效果：律动漩涡（默认） / 律动时间线 ----------
     切到时间线时漩涡渐渐退去，随后线条从中心冲出、画满整个红框，
     最终留下几根交错悬浮的霓虹线；切回漩涡则淡入恢复自转。 */
  (() => {
    const stageEl = $('#stage');
    const switchEl = $('#fxSwitch');
    const linesEl = $('#stageLines');
    const btnVortex = $('#fxVortex');
    const btnLines = $('#fxTimeline');
    if (!stageEl || !switchEl || !linesEl) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let effect = 'timeline';            // 首次打开红框内直接展示律动时间线
    let offTimer = 0;

    function paint(animate) {
      const lines = effect === 'timeline';
      stageEl.classList.toggle('fx-lines', lines);
      btnVortex.classList.toggle('is-on', !lines);
      btnLines.classList.toggle('is-on', lines);
      btnVortex.setAttribute('aria-pressed', String(!lines));
      btnLines.setAttribute('aria-pressed', String(lines));
      if (lines) {
        clearTimeout(offTimer);
        // 漩涡一边淡出一边继续转，淡完再停循环
        offTimer = setTimeout(() => Vortex.setEnabled(false), 460);
        linesEl.classList.remove('is-play');
        if (animate && !reduce) {
          void linesEl.offsetWidth;
          linesEl.classList.add('is-play');
        }
      } else {
        clearTimeout(offTimer);
        linesEl.classList.remove('is-play');
        Vortex.setEnabled(true);
      }
    }
    function choose(next) {
      if (next !== 'vortex' && next !== 'timeline') return;
      if (effect === next) return;
      effect = next;
      paint(true);
    }
    btnVortex.addEventListener('click', () => choose('vortex'));
    btnLines.addEventListener('click', () => choose('timeline'));
    paint(true);
    window.NAL_FX = { choose, get effect() { return effect; } };
  })();

  keysEl.addEventListener('pointerdown', (e) => {
    const btn = e.target.closest('.key');
    if (!btn) return;
    strike(Number(btn.dataset.index), { x: e.clientX, y: e.clientY });
  });

/* ---------- 律动时间线 · 点键收集：音符吸附在射线上一起滑动 ----------
     v3.50 方案：收集层挂在射线内部，音符天然随线移动、不靠逐帧追随；
     集满 5 个或 0.75 秒无输入后，整排音符沿射线方向滑出画面。 */
  (() => {
    const stageEl = $('#stage');
    const linesEl = $('#stageLines');
    const spaceEl = linesEl && linesEl.querySelector('.sl-space');
    const raysBox = linesEl && linesEl.querySelector('.sl-rays');
    const appEl = document.querySelector('.app');
    if (!stageEl || !linesEl || !spaceEl || !raysBox) return;

    const MAX_NOTES = 5;
    const IDLE_MS = 750;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let current = null;
    let lastHost = null;
    let csRaf = 0;
    const FLYER_LIMIT = 12;
    const flyerPool = [];

    const labOpen = () => !!appEl && appEl.classList.contains('mode-2');
    const effectOn = () => !!(window.NAL_FX && window.NAL_FX.effect === 'timeline') &&
      stageEl.classList.contains('fx-lines') && !labOpen();

    function acquireFlyer() {
      const free = flyerPool.find((el) => !el.classList.contains('sl-cap-fly'));
      if (free) return free;
      if (flyerPool.length >= FLYER_LIMIT) return null;
      const slot = document.createElement('span');
      slot.className = 'cap-fly-slot';
      slot.innerHTML = '<img alt="" draggable="false">';
      document.body.appendChild(slot);
      flyerPool.push(slot);
      return slot;
    }
    function releaseFlyer(el) {
      if (!el) return;
      el.getAnimations().forEach((a) => {
        a.onfinish = null;
        a.oncancel = null;
        try { a.cancel(); } catch { /* ignore */ }
      });
      el.classList.remove('sl-cap-fly');
      el.style.left = '';
      el.style.top = '';
      el.style.width = '';
      el.style.height = '';
      const img = el.querySelector('img');
      if (img) img.removeAttribute('src');
    }

    function cleanup() {
      document.querySelectorAll('.sl-capture').forEach((el) => el.remove());
      flyerPool.forEach((el) => { if (el.classList.contains('sl-cap-fly')) releaseFlyer(el); });
      document.querySelectorAll('.sl-ray.is-host, .sl-ray.is-departing').forEach((el) => {
        el.getAnimations().forEach((a) => { a.playbackRate = 1; });
        el.classList.remove('is-host', 'is-departing');
      });
      if (current) {
        clearTimeout(current.idleTimer);
        clearTimeout(current.flyTimer);
      }
      current = null;
      if (csRaf) { cancelAnimationFrame(csRaf); csRaf = 0; }
    }

    const val = (v) => {
      if (v && typeof v === 'object') v = v.value;
      const n = Number(v);
      return isFinite(n) ? n : NaN;
    };
    const progressOf = (el) => {
      const a = el.getAnimations()[0];
      if (!a || !a.effect) return NaN;
      const dur = val(a.effect.getTiming().duration);
      const ct = val(a.currentTime);
      if (!isFinite(dur) || dur <= 0 || !isFinite(ct)) return NaN;
      return ((ct % dur) + dur) % dur / dur;
    };
    const zOf = (el) => {
      const t = getComputedStyle(el).transform;
      if (!t || t === 'none') return 0;
      return new DOMMatrixReadOnly(t).m43 || 0;
    };
    function pickHosts() {
      const rays = [...raysBox.querySelectorAll('.sl-ray:not(.is-departing)')];
      const all = rays.map((el) => ({ el, prog: progressOf(el), z: zOf(el) }));
      const stable = all.filter((r) => !isFinite(r.z) || r.z <= 200);
      const pool = stable.length ? stable : all;
      pool.sort((a, b) => {
        const pa = isFinite(a.prog) ? a.prog : 1;
        const pb = isFinite(b.prog) ? b.prog : 1;
        const ea = pa <= 0.5 ? 0 : 1;
        const eb = pb <= 0.5 ? 0 : 1;
        if (ea !== eb) return ea - eb;
        if (ea === 0) return pa - pb;
        return (a.z || 0) - (b.z || 0);
      });
      return pool.filter((r) => r.el !== lastHost).concat(pool.filter((r) => r.el === lastHost));
    }

    function measureSegment(el) {
      const a = document.createElement('span');
      a.style.cssText = 'position:absolute;left:0;top:50%;width:1px;height:1px;margin-top:-.5px;opacity:0;pointer-events:none';
      const b = a.cloneNode(false);
      b.style.left = '100%';
      el.appendChild(a); el.appendChild(b);
      const ar = a.getBoundingClientRect(), br = b.getBoundingClientRect();
      a.remove(); b.remove();
      const ax = ar.left + ar.width / 2, ay = ar.top + ar.height / 2;
      const bx = br.left + br.width / 2, by = br.top + br.height / 2;
      const sr = stageEl.getBoundingClientRect();
      const m = 18;
      const dx = bx - ax, dy = by - ay;
      let t0 = 0, t1 = 1;
      const clip = (p, q) => {
        if (Math.abs(p) < 1e-6) return q >= 0;
        const r = q / p;
        if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
        else { if (r < t0) return false; if (r < t1) t1 = r; }
        return true;
      };
      if (!clip(-dx, ax - (sr.left + m))) return null;
      if (!clip(dx, (sr.right - m) - ax)) return null;
      if (!clip(-dy, ay - (sr.top + m))) return null;
      if (!clip(dy, (sr.bottom - m) - ay)) return null;
      if (t1 - t0 < 0.03) return null;
      const tm = (t0 + t1) / 2;
      const host = el.parentElement;
      let cs = 1;
      if (host) {
        const t = getComputedStyle(host).transform;
        if (t && t !== 'none') {
          const v = t.slice(7, -1).split(',').map(Number);
          cs = Math.hypot(v[0], v[1]) || 1;
        }
      }
      const len = host ? (host.offsetWidth || 220) : 220;
      const k = Math.max(0.3, Math.hypot(dx, dy) / (len * cs || 1));
      return { f0: t0, f1: t1, px: Math.hypot(dx, dy) * (t1 - t0), midX: ax + dx * tm, midY: ay + dy * tm, k };
    }

    function rowOutside(g) {
      const sr = stageEl.getBoundingClientRect();
      for (const n of g.notes) {
        const r = n.getBoundingClientRect();
        if (r.left < sr.left + 3 || r.right > sr.right - 3 || r.top < sr.top + 3 || r.bottom > sr.bottom - 3) return true;
      }
      return false;
    }
    function shiftRow(g, d) {
      const bases = g.notes.map((n) => parseFloat(n.dataset.baseF) || 0.5);
      const minBase = Math.min.apply(null, bases);
      g.offset = Math.max((g.f0 + 0.02) - minBase, (g.offset || 0) - d);
      for (const n of g.notes) {
        n.style.setProperty('--f', ((parseFloat(n.dataset.baseF) || 0.5) + g.offset).toFixed(3));
      }
    }
    function enforceInside(g) {
      for (let k = 0; k < 26; k++) {
        if (!rowOutside(g)) break;
        const before = g.offset;
        shiftRow(g, 0.015);
        if (g.offset === before) break;
      }
    }
    function trackCs(g) {
      if (csRaf) cancelAnimationFrame(csRaf);
      let last = 0;
      let frame = 0;
      const loop = () => {
        if (current !== g || !g.host.isConnected) { csRaf = 0; return; }
        frame++;
        if (frame % 2 === 0) {
          const m = getComputedStyle(g.host).transform;
          let s = 1;
          if (m && m !== 'none') {
            const v = m.slice(7, -1).split(',').map(Number);
            s = Math.hypot(v[0], v[1]) || 1;
          }
          if (Math.abs(s - last) > 0.015) {
            last = s;
            g.host.style.setProperty('--cs', s.toFixed(3));
          }
        } else if (!g.departing && g.notes.length) {
          enforceInside(g);
        }
        csRaf = requestAnimationFrame(loop);
      };
      csRaf = requestAnimationFrame(loop);
    }

    function createGroup() {
      const candidates = pickHosts();
      if (!candidates.length) return null;
      let pick = null;
      for (const cand of candidates.slice(0, 4)) {
        const host = cand.el;
        host.classList.add('is-host');
        const el = document.createElement('span');
        el.className = 'sl-capture';
        el.setAttribute('aria-hidden', 'true');
        host.appendChild(el);
        const seg = measureSegment(el);
        if (seg && (!pick || seg.px > pick.seg.px)) {
          if (pick) { pick.el.remove(); pick.host.classList.remove('is-host'); }
          pick = { host, el, seg };
        } else {
          el.remove();
          host.classList.remove('is-host');
        }
        if (pick && pick.seg.px >= 100) break;
      }
      if (!pick) return null;
      lastHost = pick.host;
      const host = pick.host;
      const el = pick.el;
      const seg = pick.seg;
      const glow = document.createElement('i');
      glow.className = 'sl-cap-glow';
      glow.setAttribute('aria-hidden', 'true');
      el.appendChild(glow);
      const target = stageEl.getBoundingClientRect().width < 700 ? 19 : 24;
      const size = Math.max(8, Math.min(target / (seg.k || 1), seg.px * 0.13, 26));
      host.style.setProperty('--cs', '1');
      requestAnimationFrame(() => el.classList.add('is-on'));
      const anim = host.getAnimations()[0];
      const rate = anim ? anim.playbackRate : 1;
      if (anim) anim.playbackRate = 0.22;
      const g = {
        el, glow, host, size, f0: seg.f0, f1: seg.f1, anim, rate, offset: 0,
        notes: [], pending: 0, full: false, wantDepart: false, departing: false,
        idleTimer: 0, flyTimer: 0,
      };
      current = g;
      trackCs(g);
      return g;
    }

    function depart(g) {
      if (!g || g.departing) return;
      g.departing = true;
      clearTimeout(g.idleTimer);
      clearTimeout(g.flyTimer);
      if (g.anim) g.anim.playbackRate = g.rate || 1;
      g.host.classList.add('is-departing');
      setTimeout(() => g.host.classList.remove('is-departing'), 700);
      if (reduceMotion) {
        g.el.remove();
        g.host.classList.remove('is-host');
        if (current === g) current = null;
        return;
      }
      g.el.classList.add('is-fly');
      g.flyTimer = setTimeout(() => {
        if (g.el.isConnected) g.el.remove();
        g.host.classList.remove('is-host');
        if (current === g) current = null;
      }, 1000);
    }

    function scheduleIdle(g) {
      clearTimeout(g.idleTimer);
      g.idleTimer = setTimeout(() => {
        if (current !== g || g.departing) return;
        if (!g.notes.length) {
          g.el.remove();
          g.host.classList.remove('is-host');
          current = null;
          return;
        }
        g.wantDepart = true;
        if (g.pending === 0) depart(g);
      }, IDLE_MS);
    }

    function addNote(g, btn) {
      const i = g.notes.length;
      const icon = btn.querySelector('.key-icon');
      const noteEl = document.createElement('span');
      noteEl.className = 'sl-cap-note';
      const span = Math.max(0.05, g.f1 - g.f0);
      const baseF = g.f0 + span * (0.10 + 0.70 * i / (MAX_NOTES - 1));
      noteEl.dataset.baseF = baseF.toFixed(3);
      noteEl.style.setProperty('--f', (baseF + (g.offset || 0)).toFixed(3));
      noteEl.style.setProperty('--sz', g.size.toFixed(1) + 'px');
      noteEl.style.setProperty('--sc', (1 + i * 0.03).toFixed(3));
      noteEl.style.setProperty('--nh', btn.style.getPropertyValue('--h') || '190');
      noteEl.innerHTML = '<span class="sl-cap-glyph"><img src="' +
        (icon ? icon.getAttribute('src') : '') + '" alt="" draggable="false"></span>';
      g.el.appendChild(noteEl);
      g.notes.push(noteEl);
      enforceInside(g);
      g.pending++;
      if (g.notes.length >= MAX_NOTES) g.full = true;

      const done = () => {
        if (g.pending > 0) g.pending--;
        const glyph = noteEl.querySelector('.sl-cap-glyph');
        if (glyph) glyph.classList.add('is-in');
        if ((g.full || g.wantDepart) && g.pending === 0) depart(g);
      };

      if (reduceMotion || !icon) { done(); return; }

      const target = noteEl.getBoundingClientRect();
      const src = icon.getBoundingClientRect();
      if (!target.width || !src.width) { done(); return; }

      const fly = acquireFlyer();
      if (!fly) { done(); return; }
      fly.classList.add('sl-cap-fly');
      fly.style.left = src.left + 'px';
      fly.style.top = src.top + 'px';
      fly.style.width = src.width + 'px';
      fly.style.height = src.height + 'px';
      const flyImg = fly.querySelector('img');
      if (flyImg) flyImg.src = icon.getAttribute('src');

      const sx = src.left + src.width / 2, sy = src.top + src.height / 2;
      const tx = target.left + target.width / 2, ty = target.top + target.height / 2;
      const dx = tx - sx, dy = ty - sy;
      const endScale = Math.max(0.2, target.width / src.width);
      const midScale = (1 + endScale) / 2;
      const anim = fly.animate([
        { transform: 'translate(0px, 0px) scale(1) rotate(0deg)', opacity: 1 },
        { transform: 'translate(' + (dx * 0.5).toFixed(1) + 'px, ' + (dy * 0.5 - 36).toFixed(1) +
          'px) scale(' + midScale.toFixed(3) + ') rotate(-10deg)', opacity: 1, offset: 0.55 },
        { transform: 'translate(' + dx.toFixed(1) + 'px, ' + dy.toFixed(1) +
          'px) scale(' + endScale.toFixed(3) + ') rotate(0deg)', opacity: 0.96 },
      ], { duration: g.full ? 240 : 520, easing: 'cubic-bezier(.22, .61, .3, 1)' });
      let flyDone = false;
      const finishFly = () => {
        if (flyDone) return;
        flyDone = true;
        clearTimeout(flyTimer);
        releaseFlyer(fly);
        done();
      };
      const flyTimer = setTimeout(finishFly, 900);
      anim.onfinish = finishFly;
      anim.oncancel = finishFly;
    }

    function feed(btn) {
      if (!effectOn()) { cleanup(); return; }
      if (!btn || !btn.querySelector('.key-icon')) return;
      if (document.body.classList.contains('settings-open')) return;
      let g = current;
      if (!g || g.departing || g.full) g = current = createGroup();
      if (!g) return;
      addNote(g, btn);
      if (!g.full) scheduleIdle(g);
    }

    const fxVortex = $('#fxVortex');
    if (fxVortex) fxVortex.addEventListener('click', cleanup);
    const modeHandle = $('#modeHandle');
    if (modeHandle) modeHandle.addEventListener('click', cleanup);
    const stageBack = $('#stageBack');
    if (stageBack) stageBack.addEventListener('click', cleanup);

    window.NAL_CAPTURE = { cleanup, feed };
  })();

  /* ---------- 中心粒子光球：全部由粒子组成，中心密、外围疏 ---------- */
  (() => {
    const core = document.querySelector('.sl-core-dots');
    const stageEl = $('#stage');
    if (!core || !stageEl) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let seed = 11;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

    function build() {
      const cvs = core.querySelector('canvas');
      if (!cvs) return;
      const sr = stageEl.getBoundingClientRect();
      const small = sr.width < 700;
      const css = Math.round(Math.max(150, Math.min(sr.width, sr.height) * 0.52));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      cvs.style.width = css + 'px';
      cvs.style.height = css + 'px';
      cvs.width = Math.round(css * dpr);
      cvs.height = Math.round(css * dpr);
      const ctx = cvs.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, css, css);
      const cx = css / 2, cy = css / 2, S = css;
      seed = 11;
      // 柔光底
      const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, S * 0.5);
      halo.addColorStop(0, 'rgba(240, 246, 255, .95)');
      halo.addColorStop(0.16, 'rgba(226, 235, 250, .62)');
      halo.addColorStop(0.38, 'rgba(190, 205, 228, .22)');
      halo.addColorStop(0.7, 'rgba(150, 165, 195, .07)');
      halo.addColorStop(1, 'rgba(120, 130, 160, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, S * 0.5, 0, Math.PI * 2);
      ctx.fill();

      const R = S * 0.36;
      ctx.globalCompositeOperation = 'lighter';
      const dot = (x, y, r, hue, a) => {
        ctx.fillStyle = 'hsla(' + Math.round(hue) + ', 7%, 88%, ' + a + ')';
        ctx.beginPath();
        ctx.arc(cx + x, cy + y, r, 0, Math.PI * 2);
        ctx.fill();
      };
      const N_DOT = small ? 340 : 460;
      for (let i = 0; i < N_DOT; i++) {
        const a = rnd() * Math.PI * 2;
        const rr = R * Math.pow(rnd(), 1.9);
        const size = Math.max(0.55, 2.2 - 1.4 * (rr / R) + rnd() * 0.7);
        dot(Math.cos(a) * rr, Math.sin(a) * rr * 0.94, size, 185 + rnd() * 130, 0.72 - 0.34 * (rr / R));
      }
      const N_GLOW = small ? 26 : 40;
      for (let i = 0; i < N_GLOW; i++) {
        const a = rnd() * Math.PI * 2;
        const rr = R * 0.42 * Math.pow(rnd(), 1.15);
        const gx = cx + Math.cos(a) * rr, gy = cy + Math.sin(a) * rr * 0.94, gr = 3 + rnd() * 8;
        const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
        const hue = Math.round(185 + rnd() * 130);
        g.addColorStop(0, 'hsla(' + hue + ', 7%, 90%, ' + (0.08 + rnd() * 0.08).toFixed(3) + ')');
        g.addColorStop(1, 'hsla(' + hue + ', 7%, 80%, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(gx, gy, gr, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.shadowColor = 'rgba(255, 255, 255, .9)';
      ctx.shadowBlur = 6;
      for (let i = 0; i < (small ? 18 : 26); i++) {
        const a = rnd() * Math.PI * 2;
        const rr = R * 0.2 * Math.pow(rnd(), 1.15);
        dot(Math.cos(a) * rr, Math.sin(a) * rr * 0.94, 0.55 + rnd() * 0.7, 200 + rnd() * 15, 0.95);
      }
      for (let i = 0; i < (small ? 10 : 14); i++) {
        const a = rnd() * Math.PI * 2;
        const rr = R * 0.09 * Math.pow(rnd(), 1.1);
        dot(Math.cos(a) * rr, Math.sin(a) * rr, 1.1 + rnd(), 200 + rnd() * 12, 1);
      }
      ctx.shadowBlur = 0;
      ctx.globalCompositeOperation = 'source-over';
    }
    build();

    let resizeT = 0;
    window.addEventListener('resize', () => {
      clearTimeout(resizeT);
      resizeT = setTimeout(build, 200);
    });

    let breathT = 0;
    function breath() {
      const host = core.closest('.sl-core');
      if (!host || reduceMotion) return;
      host.classList.remove('is-breath');
      void host.offsetWidth;
      host.classList.add('is-breath');
      clearTimeout(breathT);
      breathT = setTimeout(() => host.classList.remove('is-breath'), 900);
    }
    window.NAL_CORE = { breath, rebuild: build };
  })();

  /* ---------- 编曲界面：按住琴键拖进音轨 ----------
     单击只让音符闪动（进入可拖拽状态），按住移动才会生成浮标；
     松手落在某条音轨的 0.5 秒格子里，就写入这个音高。 */
  (() => {
    let drag = null;
    let ghost = null;
    const ghostFor = (hue, code) => {
      if (!ghost) {
        ghost = document.createElement('span');
        ghost.className = 'lab-ghost';
        document.body.appendChild(ghost);
      }
      ghost.style.setProperty('--h', String(hue));
      ghost.textContent = code;
      return ghost;
    };
    keysEl.addEventListener('pointerdown', (e) => {
      if (!labMode()) return;
      const btn = e.target.closest('.key');
      if (!btn) return;
      drag = { key: Number(btn.dataset.index), x: e.clientX, y: e.clientY, id: e.pointerId, moved: false,
        voice: (AudioEngine && AudioEngine.voice) || 'piano' };
      // 捕获指针：拖到页面外再松手也能收到 pointerup，不会留下卡住的浮标
      try { btn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    window.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8) return;
      drag.moved = true;
      const n = NOTES[drag.key];
      if (!n) return;
      const g = ghostFor(n.iconHue, n.code);
      g.style.left = e.clientX + 'px';
      g.style.top = e.clientY + 'px';
      g.classList.add('show');
    }, { passive: true });
    const endDrag = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag;
      drag = null;
      if (ghost) ghost.classList.remove('show');
      if (!d.moved || typeof e.clientX !== 'number') return;
      if (window.NAL_TIMELINE) window.NAL_TIMELINE.drop(e.clientX, e.clientY, d.key, d.voice);
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      if (ghost) ghost.classList.remove('show');
    });
  })();
  keysEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const btn = e.target.closest('.key');
    if (!btn) return;
    e.preventDefault();
    strike(Number(btn.dataset.index));
  });

  // 电脑键盘弹奏
  const HELD = new Set();
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const ae = document.activeElement;
    if (ae && (ae.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName))) return;
    const k = e.key.toLowerCase();
    const idx = KEYMAP.has(k) ? KEYMAP.get(k) : -1;
    if (idx < 0 || e.repeat || HELD.has(k)) return;
    // 空格是最高音 C7 的快捷键：拦掉页面滚动与聚焦按钮的默认激活
    if (k === ' ') e.preventDefault();
    HELD.add(k);
    strike(idx, { velocity: 0.9 });
    const btn = keyEls[idx];
    if (btn) { btn.focus({ preventScroll: true }); }
  });
  window.addEventListener('keyup', (e) => HELD.delete(e.key.toLowerCase()));
  window.addEventListener('blur', () => HELD.clear());

  /* ---------- 自动演奏：指定旋律（编号即页面上的键） ---------- */
  const MELODY_LINES = [
    'A3 A2 A1 A3 A3 A2 A1 A2 5',
    '5 A3 A2 A1 A2 6',
    'A1 7 6 5 A4 A4 A3',
    'A3 A3 A3 A4 A3 A2 A1 A3',
    'A2 A2 A2 A2 A2 A5 A1',
    'A2 A3 A4 A3 A1 6 A1',
    'A1 A2 A4 A3 A1 6 A1 A2',
    'A3 A2 A1 A3 A3 A2 A1 A2 5',
    '5 A3 A2 A1 A2 6',
    'A1 7 6 5 A4 A4 A3',
    'A3 A3 A3 A4 A3',
    'A3 A6 A3 A2 A3 A2 5',
    'A2 A1 A2 A3 6 A3',
    'A3 A2 A3 A2 A3 A6 A5',
    '5 6 A1 A2 A3 A5 A3 A2 A3',
    'A5 A3 A2 A3',
    'A5 A3 A2 A3',
    'A5 A3 A2 A3 A1 A1 6 A2',
    '5 6 A1 A2 A3',
    'A6 A3 A2 A3',
    'A5 A3 A2 A3 A3 A3 A4 A3 A2 A1',
    'A5 A3 A3 A3 A3 A2 A1 6 A2',
    '6 A5 A3 A3 A4 A3 A1 A1',
    'A5 A1 A2 A1',
    'A3 A2 A1 A3 A3 A2 A1 A2 5',
    '5 A3 A2 A1 A2 6',
    'A1 7 6 5 A4 A4 A3',
    'A3 A3 A3 A4 A3',
    'A3 A6 A3 A2 A3 A2 5',
    'A2 A1 A2 A2 A3 6 A3',
    'A3 A2 A3 A2 A3 A6 A5',
    '5 6 A1 A2 A3 A5 A3 A2 A3',
    'A5 A3 A2 A3',
    'A5 A3 A2 A3',
    'A5 A3 A2 A3 A1 A1 6 A2',
    '5 6 A1 A2 A3',
    'A6 A3 A2 A3',
    'A5 A3 A2 A3 A3 A3 A4 A3 A2 A1',
    'A5 A3 A3 A3 A3 A2 A1 6 A2',
    '6 A5 A3 A3 A4 A3 A1 A1',
    'A5 A1 A2 A1',
  ];
  const CODE_INDEX = new Map(NOTES.map((n, i) => [n.code, i]));
  const MELODY = (() => {
    const STEP = 300;    // 每个音符的间隔（放慢）
    const GAP = 1000;    // 每段（乐句）之间隔开约 1 秒
    const out = [];
    let t = 0;
    MELODY_LINES.forEach((line) => {
      line.trim().split(/\s+/).forEach((tok, ni) => {
        const idx = CODE_INDEX.get(tok);
        if (idx != null) out.push([idx, t, ni === 0]);
        t += STEP;
      });
      t += GAP;
    });
    return out;
  })();

  /* ---------- 自动演奏：三首曲目注册 + 气泡菜单 ----------
     默认「自动演奏一」；点主按钮播放 / 停止，点右侧箭头向上展开曲目气泡。 */
  const Auto = (() => {
    const btn = $('#autoPlay');
    const more = $('#autoMore');
    const menu = $('#autoMenu');
    const zone = $('#autoZone');
    const nameEl = $('#autoTrackName');
    const CUSTOM_KEY = 'nal.autoCustom';
    const MAX_CUSTOM_TRACKS = 100;
    const VISIBLE_KEY = 'nal.autoVisible';
    const TIMELINE_KEY = 'nal.autoTimeline';
    const JIANPU_KEY = 'nal.autoJianpu';

    function loadCustomDefs() {
      let out = [];
      try {
        const raw = JSON.parse(localStorage.getItem(CUSTOM_KEY) || '[]');
        if (Array.isArray(raw)) {
          out = raw.filter((d) => d && d.id && d.name && d.jianpu).map((d) => ({
            id: String(d.id),
            name: String(d.name),
            jianpu: String(d.jianpu),
            bpm: clamp(Number(d.bpm) || 96, 40, 200),
            step: !!d.step,
          })).slice(-MAX_CUSTOM_TRACKS);
        }
      } catch { /* 存储不可用 */ }
      return out;
    }

    function loadVisible() {
      try {
        const raw = localStorage.getItem(VISIBLE_KEY);
        if (raw == null) return null;
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? arr.map(String) : null;
      } catch { return null; }
    }

    function loadTimelineDef() {
      try {
        const raw = JSON.parse(localStorage.getItem(TIMELINE_KEY) || 'null');
        if (!raw || !Array.isArray(raw.cells) || raw.cells.length !== 5) return null;
        return raw;
      } catch { return null; }
    }

    function loadJianpuDef() {
      try {
        const raw = JSON.parse(localStorage.getItem(JIANPU_KEY) || 'null');
        if (!raw || !raw.jianpu || !raw.bpm) return null;
        return raw;
      } catch { return null; }
    }

    // 把编曲界面的五条音轨（cell → 键位）转成自动演奏事件
    function buildTimelineTrack(def) {
      const events = [];
      let last = 0;
      ((def && def.cells) || []).forEach((entries) => {
        (entries || []).forEach((pair) => {
          const cell = Number(pair && pair[0]);
          const raw = pair && pair[1];
          const key = Number(raw && typeof raw === 'object' ? raw.key : raw);
          const voice = raw && typeof raw === 'object' && raw.voice ? String(raw.voice) : '';
          if (!Number.isInteger(cell) || cell < 0 || cell > 119 ||
              !Number.isInteger(key) || key < 0 || key > 21) return;
          const t = 360 + cell * 500;
          events.push({ idx: key, t, vel: 0.88, voice });
          if (t > last) last = t;
        });
      });
      events.sort((a, b) => a.t - b.t);
      return { events, end: last ? Math.min(61600, last + 1600) : 0 };
    }

    const BUILTIN = [
      { id: 'demo', name: '特别的人', sub: '自动演奏 · 旋律', build: buildDemoTrack },
    ];
    const TRACKS = BUILTIN.concat(loadCustomDefs().map((def) => ({
      id: def.id,
      name: def.name,
      sub: (def.step ? '简谱工厂 · ' : '自定义 · ') + def.bpm + ' BPM',
      custom: true,
      score: !!def.step,
      step: !!def.step,
      jianpu: def.jianpu,
      bpm: def.bpm,
      build: () => (def.step ? buildStepTrack(def.jianpu, def.bpm) : buildJianpuTrack(def.jianpu, def.bpm)),
    })));
    // 编曲界面「载入自动演奏」：单槽曲目，用当前编曲的音符事件直接演奏
    let timelineDef = loadTimelineDef();
    if (timelineDef) {
      TRACKS.push({
        id: 'timeline', name: '我的编曲', sub: '编曲界面 · 载入',
        imported: true, visible: true,
        build: () => buildTimelineTrack(timelineDef),
      });
    }
    // 旧版单槽简谱工厂曲目：迁移成可删除、可重名的普通乐谱
    let jianpuDef = loadJianpuDef();
    const storedVisible = loadVisible();
    TRACKS.forEach((t) => { t.visible = storedVisible ? storedVisible.indexOf(t.id) >= 0 : true; });
    if (jianpuDef) {
      const legacy = jianpuDef;
      TRACKS.push({
        id: 's' + Date.now().toString(36),
        name: uniqueName('简谱工厂'),
        sub: '简谱工厂 · ' + (legacy.bpm || 96) + ' BPM',
        custom: true, score: true, step: true,
        jianpu: legacy.jianpu, bpm: legacy.bpm || 96,
        visible: true,
        build: () => buildStepTrack(legacy.jianpu, legacy.bpm || 96),
      });
      try { localStorage.removeItem(JIANPU_KEY); } catch { /* 存储不可用 */ }
      saveCustomDefs();
      saveVisible();
    }

    let firstVisible = TRACKS.find((t) => t.visible);
    let currentId = firstVisible ? firstVisible.id : '';
    let timers = [];
    let playing = false;
    let menuOpen = false;
    let openAt = 0;
    let closeTimer = 0;

    function buildDemoTrack() {
      const events = MELODY.map(([idx, t, lead]) => ({ idx, t, vel: lead ? 0.95 : 0.8 }));
      const end = MELODY.length ? MELODY[MELODY.length - 1][1] : 0;
      return { events, end: end + 3400 };
    }

    function buildJianpuTrack(src, bpm) {
      const api = window.NAL_SIMPLE_MUSIC;
      if (!api || typeof api.buildMeasures !== 'function') return null;
      const measures = api.buildMeasures(src, 0);
      if (!measures.length || !measures.some((ms) => ms.tokens.some((tk) => tk.idx >= 0))) return null;
      const beat = 60000 / bpm;
      const bar = beat * 4;
      const events = [];
      let t = 360;
      measures.forEach((ms) => {
        const scale = ms.sum > 4 ? 4 / ms.sum : 1;
        let local = 0;
        ms.tokens.forEach((tok, i) => {
          const when = t + local * beat;
          local += tok.beats * scale;
          if (tok.idx < 0) return;
          events.push({ idx: tok.idx, t: when, vel: i === 0 ? 0.92 : 0.8 });
        });
        t += bar;
      });
      return { events, end: t + 1500 };
    }

    /* 简谱工厂的节奏：代码文本就是演奏顺序。
       每个音符之间 0.4 秒，换行为段落、段落之间 0.7 秒（96 BPM 基准，随速度等比缩放）。 */
    function buildStepTrack(code, bpmArg) {
      const bpm = clamp(Math.round(Number(bpmArg) || 96), 40, 200);
      const scale = 96 / bpm;
      const step = 400 * scale;
      const gap = 1000 * scale;
      const lines = String(code == null ? '' : code).split(/\r?\n/);
      const events = [];
      let t = 420;
      let prevStart = null;
      let hasNote = false;
      for (const line of lines) {
        const tokens = line.trim().split(/\s+/).filter(Boolean);
        if (!tokens.length) continue;
        let firstInLine = true;
        for (const raw of tokens) {
          const token = raw.replace(/[|｜,，、]/g, '');
          if (!token) continue;
          if (prevStart != null) t = prevStart + (firstInLine ? gap : step);
          const idx = CODE_INDEX.has(token) ? CODE_INDEX.get(token) : -1;
          if (idx >= 0) {
            events.push({ idx, t: Math.round(t), vel: 0.9 });
            hasNote = true;
          }
          prevStart = t;
          firstInLine = false;
        }
      }
      return { events, end: prevStart != null ? Math.min(10 * 60000, Math.round(prevStart) + 1800) : 0, step, gap, hasNote };
    }

    function clearTimers() {
      timers.forEach(clearTimeout);
      timers = [];
    }

    function findTrack(id) { return TRACKS.find((t) => t.id === id) || null; }
    function visibleTracks() { return TRACKS.filter((t) => t.visible); }
    function currentTrack() { return findTrack(currentId) || visibleTracks()[0] || null; }
    function currentIndex() { return visibleTracks().findIndex((t) => t.id === currentId); }

    function saveVisible() {
      try {
        localStorage.setItem(VISIBLE_KEY, JSON.stringify(TRACKS.filter((t) => t.visible).map((t) => t.id)));
      } catch { /* 存储不可用 */ }
    }

    function saveCustomDefs() {
      const defs = TRACKS.filter((t) => t.custom).map((t) => ({
        id: t.id, name: t.name, jianpu: t.jianpu, bpm: t.bpm, step: t.step ? 1 : 0,
      }));
      try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(defs)); } catch { /* 存储不可用 */ }
    }

    /* 主页面 AUTO 气泡菜单：只渲染被勾选的曲目（设置 · 自动演奏里控制） */
    function renderMenu() {
      if (!menu) return;
      const list = visibleTracks();
      menu.innerHTML = '';
      if (!list.length) {
        const empty = document.createElement('p');
        empty.className = 'auto-empty';
        empty.textContent = '还没有可用曲目，去「设置 · 自动演奏」勾选或添加吧';
        menu.appendChild(empty);
        return;
      }
      list.forEach((t, i) => {
        const it = document.createElement('button');
        it.type = 'button';
        it.className = 'auto-item';
        it.setAttribute('role', 'menuitemradio');
        it.setAttribute('data-track', String(i));
        it.setAttribute('data-id', t.id);
        it.setAttribute('aria-checked', t.id === currentId ? 'true' : 'false');
        it.classList.toggle('is-on', t.id === currentId);
        const num = String(i + 1).padStart(2, '0');
        it.innerHTML = `<span class="ai-num mono">${num}</span>`
          + '<span class="ai-body"><b></b><small></small></span>'
          + '<span class="ai-check" aria-hidden="true"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 12.5 5 5 10-11"/></svg></span>';
        it.querySelector('b').textContent = t.name;
        it.querySelector('small').textContent = t.sub;
        menu.appendChild(it);
      });
    }

    function syncUI() {
      if (btn) {
        btn.classList.toggle('playing', playing);
        btn.setAttribute('aria-pressed', playing ? 'true' : 'false');
      }
      // 待机时给 AUTO 卡一层呼吸光晕，播放中收起，避免抢走琴键的注意力
      if (zone) zone.classList.toggle('is-idle', !playing);
      const track = currentTrack();
      if (nameEl) nameEl.textContent = (track ? track.name : '未选择曲目') + (playing ? ' · 播放中' : '');
      if (menu) {
        $$('.auto-item', menu).forEach((it) => {
          const on = it.getAttribute('data-id') === currentId;
          it.classList.toggle('is-on', on);
          it.setAttribute('aria-checked', on ? 'true' : 'false');
        });
      }
      document.dispatchEvent(new CustomEvent('nal:auto', {
        detail: {
          playing,
          current: currentIndex(),
          currentId,
          name: track ? track.name : '',
          tracks: TRACKS.map((t) => ({ id: t.id, name: t.name, custom: !!t.custom, visible: t.visible })),
        },
      }));
    }

    function stop() {
      clearTimers();
      if (!playing) return;
      playing = false;
      syncUI();
    }

    /* 支持传 id 或（可见列表中的）序号；默认播放当前曲目 */
    function play(target) {
      let track = null;
      if (typeof target === 'string') track = findTrack(target);
      else if (target != null) track = visibleTracks()[clamp(Number(target) || 0, 0, Math.max(0, visibleTracks().length - 1))] || null;
      else track = currentTrack();
      if (!track) { stop(); syncUI(); return false; }
      const built = track.build();
      if (!built || !built.events.length) { playing = false; syncUI(); return false; }
      clearTimers();
      currentId = track.id;
      if (window.NAL_SIMPLE_MUSIC) window.NAL_SIMPLE_MUSIC.stop();
      AudioEngine.ensure();
      playing = true;
      syncUI();
      built.events.forEach((ev) => {
        timers.push(setTimeout(() => {
          if (!playing) return;
          strike(ev.idx, { velocity: ev.vel, voice: ev.voice });
        }, ev.t));
      });
      timers.push(setTimeout(stop, built.end));
      return true;
    }

    function toggle() {
      if (playing) { stop(); return; }
      play();
    }

    /* 设置页勾选 / 取消：决定曲目是否出现在主页 AUTO 菜单 */
    function setVisible(id, on) {
      const track = findTrack(id);
      if (!track) return false;
      const next = !!on;
      if (track.visible === next) return true;
      track.visible = next;
      if (!next && currentId === id) {
        if (playing) stop();
        const first = visibleTracks()[0];
        currentId = first ? first.id : '';
      }
      saveVisible();
      renderMenu();
      syncUI();
      return true;
    }

    function addCustom(def) {
      if (TRACKS.filter((t) => t.custom).length >= MAX_CUSTOM_TRACKS) {
        return { ok: false, error: '曲目已达上限，请先删除旧曲目' };
      }
      const name = String((def && def.name) || '').trim().slice(0, 16);
      const jianpu = String((def && def.jianpu) || '').trim();
      const bpm = clamp(Math.round(Number(def && def.bpm) || 96), 40, 200);
      if (!name) return { ok: false, error: '先给曲目起个名字' };
      if (!jianpu) return { ok: false, error: '简谱不能为空' };
      const api = window.NAL_SIMPLE_MUSIC;
      const measures = api && typeof api.buildMeasures === 'function' ? api.buildMeasures(jianpu, 0) : [];
      if (!measures.length || !measures.some((ms) => ms.tokens.some((tk) => tk.idx >= 0))) {
        return { ok: false, error: '没认出可演奏的音符，检查一下简谱格式' };
      }
      const id = 'u' + Date.now().toString(36);
      const track = {
        id,
        name,
        sub: '自定义 · ' + bpm + ' BPM',
        custom: true,
        jianpu,
        bpm,
        visible: true,
        build: () => buildJianpuTrack(jianpu, bpm),
      };
      TRACKS.push(track);
      saveCustomDefs();
      saveVisible();
      renderMenu();
      syncUI();
      return { ok: true, id, track };
    }

    function removeCustom(id) {
      const i = TRACKS.findIndex((t) => t.id === id && t.custom);
      if (i < 0) return false;
      if (currentId === id) {
        if (playing) stop();
        const rest = TRACKS.filter((t) => t.id !== id && t.visible);
        currentId = rest[0] ? rest[0].id : '';
      }
      TRACKS.splice(i, 1);
      saveCustomDefs();
      saveVisible();
      renderMenu();
      syncUI();
      return true;
    }

    /* 编曲界面：把当前五条音轨载入成一首自动演奏曲目（单槽，重复载入会更新） */
    function importTimeline(entries) {
      let def;
      try {
        def = { v: 1, at: Date.now(), cells: entries || [] };
      } catch { return { ok: false, error: '编曲数据异常' }; }
      const built = buildTimelineTrack(def);
      if (!built.events.length) return { ok: false, error: '还没有音符' };
      timelineDef = def;
      try { localStorage.setItem(TIMELINE_KEY, JSON.stringify(def)); } catch { /* 存储不可用 */ }
      let track = findTrack('timeline');
      if (!track) {
        track = {
          id: 'timeline', name: '我的编曲', sub: '编曲界面 · 载入',
          imported: true, visible: true,
          build: () => buildTimelineTrack(timelineDef),
        };
        TRACKS.push(track);
      }
      track.visible = true;
      currentId = 'timeline';
      saveVisible();
      renderMenu();
      syncUI();
      return { ok: true, id: 'timeline', count: built.events.length };
    }

    /* 简谱工厂：把识别出的代码文本载入成一首自动演奏曲目（单槽，重复载入会更新） */
    function uniqueName(base) {
      const root = String(base || '').trim().slice(0, 16) || '简谱工厂';
      const used = new Set(TRACKS.map((t) => t.name));
      if (!used.has(root)) return root;
      let i = 1;
      while (used.has(root + i)) i++;
      return root + i;
    }

    /* 简谱工厂：每次载入都保存成一首乐谱，重名自动加 1/2/3，可在自动演奏里删除 */
    function addScore(name, code, bpmArg) {
      if (TRACKS.filter((t) => t.custom).length >= MAX_CUSTOM_TRACKS) {
        return { ok: false, error: '曲目已达上限，请先删除旧曲目' };
      }
      const src = String(code || '').trim();
      const bpm = clamp(Math.round(Number(bpmArg) || 96), 40, 200);
      if (!src) return { ok: false, error: '简谱代码不能为空' };
      const built = buildStepTrack(src, bpm);
      if (!built.events.length) return { ok: false, error: '没认出可演奏的音符，按对照表检查代码文本' };
      const id = 's' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
      const track = {
        id,
        name: uniqueName(name),
        sub: '简谱工厂 · ' + bpm + ' BPM',
        custom: true, score: true, step: true,
        jianpu: src, bpm, visible: true,
        build: () => buildStepTrack(src, bpm),
      };
      TRACKS.push(track);
      saveCustomDefs();
      currentId = id;
      saveVisible();
      renderMenu();
      syncUI();
      return { ok: true, id, name: track.name, count: built.events.length, stepMs: built.step, gapMs: built.gap };
    }

    function importJianpu(jianpu, bpmArg, name) {
      return addScore(name, jianpu, bpmArg);
    }

    function removeTimeline() {
      timelineDef = null;
      try { localStorage.removeItem(TIMELINE_KEY); } catch { /* 存储不可用 */ }
      const i = TRACKS.findIndex((t) => t.id === 'timeline');
      if (i >= 0) {
        if (currentId === 'timeline') {
          if (playing) stop();
          const rest = TRACKS.filter((t) => t.id !== 'timeline' && t.visible);
          currentId = rest[0] ? rest[0].id : '';
        }
        TRACKS.splice(i, 1);
        saveVisible();
        renderMenu();
        syncUI();
      }
      return true;
    }

    function openMenu() {
      if (!menu) return;
      clearTimeout(closeTimer);
      renderMenu();
      menu.classList.remove('closing');
      menuOpen = true;
      openAt = performance.now();
      menu.hidden = false;
      menu.classList.remove('open');
      void menu.offsetWidth;
      menu.classList.add('open');
      if (more) more.setAttribute('aria-expanded', 'true');
      if (zone) zone.classList.add('menu-open');
    }

    function closeMenu() {
      if (!menu || !menuOpen) return;
      menuOpen = false;
      menu.classList.remove('open');
      if (more) more.setAttribute('aria-expanded', 'false');
      if (zone) zone.classList.remove('menu-open');
      clearTimeout(closeTimer);
      if (reduceMotion) { menu.hidden = true; return; }
      // 关闭：气泡向箭头方向“吸回去”再隐藏
      menu.classList.add('closing');
      closeTimer = setTimeout(() => {
        if (!menuOpen) { menu.hidden = true; menu.classList.remove('closing'); }
      }, 300);
    }

    function choose(target) {
      const track = typeof target === 'string' ? findTrack(target)
        : visibleTracks()[clamp(Number(target) || 0, 0, Math.max(0, visibleTracks().length - 1))] || null;
      closeMenu();
      const ok = play(track ? track.id : target);
      if (ok && lastNoteEl) {
        const t = currentTrack();
        lastNoteEl.textContent = (t ? t.name : '曲目') + ' · 开始演奏';
        lastNoteEl.style.color = 'var(--cyan)';
      }
      return ok;
    }

    if (btn) btn.addEventListener('click', toggle);
    if (more) {
      // 轻点有时会被识别成双击：刚展开的 260ms 内忽略“收起”，
      // 但任何时刻点它都能正常展开，不会出现点不开。
      more.addEventListener('click', (e) => {
        e.stopPropagation();
        if (menuOpen) {
          if (performance.now() - openAt < 260) return;
          closeMenu();
        } else {
          openMenu();
        }
      });
    }
    if (menu) {
      menu.addEventListener('click', (e) => {
        const it = e.target.closest('.auto-item');
        if (it) choose(it.getAttribute('data-id'));
      });
    }
    document.addEventListener('pointerdown', (e) => {
      if (menuOpen && e.target && e.target.closest && !e.target.closest('.auto-zone')) closeMenu();
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && menuOpen) closeMenu();
    });

    let resumeAfterHidden = false;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (playing) {
          resumeAfterHidden = true;
          stop();
        }
      } else if (resumeAfterHidden) {
        resumeAfterHidden = false;
        play();
      }
    });

    renderMenu();
    syncUI();
    return {
      play, stop, toggle, choose, closeMenu, setVisible, addCustom, removeCustom, importTimeline, removeTimeline, importJianpu, addScore, stepTrack: buildStepTrack,
      list() {
        return TRACKS.map((t) => ({
          id: t.id, name: t.name, sub: t.sub, bpm: t.bpm || 0,
          custom: !!t.custom, visible: t.visible,
        }));
      },
      refresh() { renderMenu(); syncUI(); },
      get current() { return currentIndex(); },
      get currentId() { return currentId; },
      get currentName() { const t = currentTrack(); return t ? t.name : ''; },
      get playing() { return playing; },
      get tracks() { return visibleTracks().map((t) => t.name); },
    };
  })();
  window.NAL_AUTOPLAY = Auto;


  /* ---------- 音量（底栏滑块与设置面板双向同步） ---------- */
  const volEl = $('#volume');
  const volValEl = $('#volVal');
  function applyVolume(value, persist) {
    const v = clamp(Math.round(Number(value) || 0), 0, 100);
    AudioEngine.setVolume(v / 100);
    if (persist !== false) {
      try { localStorage.setItem('nal.vol', String(v)); } catch { /* 存储不可用 */ }
    }
    if (volEl) {
      volEl.value = String(v);
      volEl.style.setProperty('--fill', v + '%');
    }
    if (volValEl) volValEl.textContent = String(v);
    const s = $('#setVolume');
    if (s) s.value = String(v);
    const sv = $('#setVolVal');
    if (sv) sv.textContent = String(v);
  }
  {
    let saved = NaN;
    try { saved = Number(localStorage.getItem('nal.vol')); } catch { /* ignore */ }
    const start = Number.isFinite(saved) && saved > 0 ? saved : Number(volEl && volEl.value) || 70;
    applyVolume(start, false);
    if (volEl) volEl.addEventListener('input', () => applyVolume(volEl.value));
  }

  /* ---------- 音色切换 ---------- */
  const VOICE_LABEL = {
    piano: '钢琴', organ: '风琴', violin: '小提琴',
    'piano-hi': '高音钢琴', 'piano-lo': '低音钢琴',
  };
  Object.keys(SAMPLE_VOICES).forEach((id) => { VOICE_LABEL[id] = SAMPLE_VOICES[id].label; });
  const voiceBtns = $$('#voices .voice-btn');

  // 采样加载进度：按钮上显示转圈，加载完恢复；失败时静默退回合成音
  document.addEventListener('nal:sample', (e) => {
    const d = e.detail || {};
    const b = voiceBtns.find((x) => x.dataset.voice === d.id);
    if (!b) return;
    const name = VOICE_LABEL[d.id] || d.id;
    b.classList.toggle('is-loading', d.state === 'loading');
    b.classList.toggle('is-ready', d.state === 'ready');
    b.setAttribute('aria-busy', d.state === 'loading' ? 'true' : 'false');
    if (d.state === 'loading') b.title = `${name}（采样加载中 ${d.loaded}/${d.total}）`;
    else if (d.state === 'ready') b.title = `${name}（采样音色）`;
    else if (d.state === 'error') b.title = `${name}（采样不可用，已用合成音代替）`;
  });

  function applyVoice(id, preview) {
    AudioEngine.setVoice(id);
    voiceBtns.forEach((b) => {
      const on = b.dataset.voice === id;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    $$('#setVoices .set-voice').forEach((b) => {
      const on = b.dataset.voice === id;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (SAMPLE_VOICES[id]) {
      AudioEngine.abortLoads(id);
      AudioEngine.clearRetry(id);
      AudioEngine.loadSamples(id);
    } else {
      // 切回钢琴/风琴等合成音色：立刻释放所有采样 PCM 与正在发声的采样
      AudioEngine.releaseAll();
    }
    try { localStorage.setItem('nal.voice', id); } catch { /* 存储不可用 */ }
    if (preview) strike(5, { velocity: 0.6 }); // 用 A4 试听新音色
    if (lastNoteEl && preview) {
      lastNoteEl.textContent = `音色：${VOICE_LABEL[id] || id}`;
      lastNoteEl.style.color = 'var(--cyan)';
    }
  }

  voiceBtns.forEach((b) => {
    b.addEventListener('click', () => {
      if (b.dataset.voice !== AudioEngine.voice) applyVoice(b.dataset.voice, true);
    });
  });
  {
    let savedVoice = 'piano';
    try { savedVoice = localStorage.getItem('nal.voice') || 'piano'; } catch { /* ignore */ }
    if (savedVoice !== 'piano' && VOICE_LABEL[savedVoice]) applyVoice(savedVoice, false);
  }

  /* ---------- 自定义音色：上传 C4–C7 采样 → 加入音色栏与琴键 ---------- */
  const CustomVoices = (() => {
    const rail = $('#voices');
    const fileInput = $('#cvFiles');
    const pickBtn = $('#cvPick');
    const nameInput = $('#cvName');
    const stateEl = $('#cvState');
    const listEl = $('#cvList');
    const banks = [];
    const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 17V5l9-2v10"/><ellipse cx="6.5" cy="17.5" rx="2.5" ry="2"/><ellipse cx="15.5" cy="15.5" rx="2.5" ry="2"/><path d="M19.5 16.5v5M17 19h5"/></svg>';
    // 上传前先读时长：单音 ≤12 秒、单文件 ≤8MB、总计 ≤48MB，避免整段录音
    const MAX_FILE_BYTES = 8 * 1024 * 1024;
    const MAX_TOTAL_BYTES = 48 * 1024 * 1024;
    const MAX_UPLOAD_SECONDS = 12;
    const TRIM_RATE = 22050;
    let busy = false;

    const setState = (text, tone) => {
      if (!stateEl) return;
      stateEl.textContent = text;
      stateEl.dataset.tone = tone || '';
    };
    const noteOrder = (note) => SAMPLE_NOTES.indexOf(note);

    function noteFromFile(name) {
      const base = String(name || '').replace(/\.[^.]+$/, '');
      const m = base.match(/(?:^|[^A-Za-z0-9])([A-Ga-g])([#b♯♭]?)([0-7])(?![0-9])/);
      if (!m) return '';
      if (m[2]) return ''; // 黑键/变音不进入白键音色
      const note = m[1].toUpperCase() + m[3];
      return noteOrder(note) >= 0 ? note : '';
    }

    function addRailButton(meta) {
      if (!rail) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'voice-btn';
      btn.dataset.voice = meta.id;
      btn.dataset.custom = '1';
      btn.title = meta.label + '（自定义采样 · ' + meta.notes.length + '/22 键）';
      btn.setAttribute('aria-pressed', 'false');
      const icon = document.createElement('span');
      icon.className = 'voice-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.innerHTML = ICON;
      const label = document.createElement('span');
      label.className = 'voice-name';
      label.textContent = meta.label;
      btn.append(icon, label);
      btn.addEventListener('click', () => {
        if (AudioEngine.voice !== meta.id) applyVoice(meta.id, true);
      });
      rail.appendChild(btn);
      voiceBtns.push(btn);
      rail.setAttribute('aria-label', voiceBtns.length + ' 种音色');
    }

    function register(meta) {
      if (!meta || !meta.id || SAMPLE_VOICES[meta.id]) return;
      meta.notes = (meta.notes || []).filter((n) => noteOrder(n) >= 0)
        .sort((a, b) => noteOrder(a) - noteOrder(b));
      SAMPLE_VOICES[meta.id] = {
        label: meta.label, gain: 0.7, custom: true, notes: meta.notes.slice(),
      };
      VOICE_LABEL[meta.id] = meta.label;
      banks.push(meta);
      addRailButton(meta);
      document.dispatchEvent(new CustomEvent('nal:custom-voices', { detail: { id: meta.id } }));
    }

    function renderList() {
      if (!listEl) return;
      listEl.textContent = '';
      if (!banks.length) return;
      banks.forEach((meta) => {
        const row = document.createElement('div');
        row.className = 'cv-item';
        row.dataset.voice = meta.id;
        const body = document.createElement('span');
        body.className = 'cv-item-body';
        const name = document.createElement('b');
        name.textContent = meta.label;
        const small = document.createElement('small');
        small.textContent = meta.notes.length + '/22 键 · 本机采样';
        body.append(name, small);
        const use = document.createElement('button');
        use.type = 'button';
        use.className = 'btn btn-ghost cv-use';
        const active = AudioEngine.voice === meta.id;
        use.textContent = active ? '使用中' : '使用';
        use.disabled = active;
        use.addEventListener('click', () => { applyVoice(meta.id, true); renderList(); });
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'btn btn-ghost cv-del';
        del.textContent = '删除';
        del.setAttribute('aria-label', '删除自定义音色 ' + meta.label);
        del.addEventListener('click', () => remove(meta.id));
        row.append(body, use, del);
        listEl.appendChild(row);
      });
    }

    async function remove(id) {
      const meta = banks.find((b) => b.id === id);
      if (!meta) return;
      let yes = true;
      try { yes = window.confirm(`删除自定义音色「${meta.label}」？琴键会立即改用钢琴音色。`); } catch { /* 无弹窗环境 */ }
      if (!yes) return;
      try { await dbDeleteBank(id); } catch { /* 存储删除失败也继续清理界面 */ }
      const idx = banks.indexOf(meta);
      if (idx >= 0) banks.splice(idx, 1);
      delete SAMPLE_VOICES[id];
      delete VOICE_LABEL[id];
      AudioEngine.release(id);
      const bi = voiceBtns.findIndex((b) => b.dataset.voice === id);
      if (bi >= 0) {
        voiceBtns[bi].remove();
        voiceBtns.splice(bi, 1);
      }
      if (rail) rail.setAttribute('aria-label', voiceBtns.length + ' 种音色');
      if (AudioEngine.voice === id) applyVoice('piano', false);
      renderList();
      setState('已删除「' + meta.label + '」', 'ok');
      document.dispatchEvent(new CustomEvent('nal:custom-voices', { detail: { id } }));
    }

    // 把任意长度采样裁剪成 ≤3 秒、单声道 22.05kHz 并加短淡出；
    // 每音约 0.26MB，22 键约 5.8MB，手机 10MB 预算也能放下。
    async function trimAudio(audio) {
      const dur = Math.min(audio.duration || 0, AudioEngine.MAX_SAMPLE_SECONDS);
      if (!(dur > 0.04)) return null;
      const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (Offline) {
        try {
          const frames = Math.max(1, Math.round(dur * TRIM_RATE));
          const off = new Offline(1, frames, TRIM_RATE);
          const src = off.createBufferSource();
          src.buffer = audio;
          const g = off.createGain();
          const fade = Math.min(0.05, dur * 0.2);
          g.gain.setValueAtTime(1, 0);
          if (dur > fade) {
            g.gain.setValueAtTime(1, dur - fade);
            g.gain.linearRampToValueAtTime(0.0001, dur);
          }
          src.connect(g);
          g.connect(off.destination);
          src.start(0);
          return await off.startRendering();
        } catch { /* 落到手动混音 */ }
      }
      const ctx = AudioEngine.ensure();
      if (!ctx) return null;
      const cRate = ctx.sampleRate;
      const frames = Math.max(1, Math.round(dur * cRate));
      const out = ctx.createBuffer(1, frames, cRate);
      const ch0 = audio.getChannelData(0);
      const ch1 = audio.numberOfChannels > 1 ? audio.getChannelData(1) : null;
      const dst = out.getChannelData(0);
      const n = Math.min(frames, ch0.length);
      for (let i = 0; i < n; i++) dst[i] = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
      const fadeN = Math.min(Math.round(0.05 * cRate), n);
      for (let i = 0; i < fadeN; i++) dst[n - 1 - i] *= i / fadeN;
      return out;
    }

    function assignFiles(files) {
      const sorted = files.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
      const picked = new Map();
      const rest = [];
      sorted.forEach((file) => {
        const note = noteFromFile(file.name);
        if (note && !picked.has(note)) picked.set(note, file);
        else rest.push(file);
      });
      if (!picked.size) {
        sorted.slice(0, SAMPLE_NOTES.length).forEach((file, i) => picked.set(SAMPLE_NOTES[i], file));
        return picked;
      }
      let slot = 0;
      rest.forEach((file) => {
        while (slot < SAMPLE_NOTES.length && picked.has(SAMPLE_NOTES[slot])) slot++;
        if (slot < SAMPLE_NOTES.length) picked.set(SAMPLE_NOTES[slot++], file);
      });
      return picked;
    }

    // 解码前先用 <audio> 读元数据拿时长：长录音直接拒绝，不做 arrayBuffer/decode
    function probeDuration(file) {
      return new Promise((resolve) => {
        const url = URL.createObjectURL(file);
        const el = new Audio();
        let done = false;
        const finish = (v) => {
          if (done) return;
          done = true;
          el.onloadedmetadata = null;
          el.onerror = null;
          try { el.removeAttribute('src'); el.load(); } catch { /* ignore */ }
          URL.revokeObjectURL(url);
          resolve(v);
        };
        el.preload = 'metadata';
        el.onloadedmetadata = () => finish(isFinite(el.duration) ? el.duration : 0);
        el.onerror = () => finish(0);
        setTimeout(() => finish(0), 4000);
        el.src = url;
      });
    }

    async function handleFiles(fileList) {
      if (busy) return;
      const candidates = Array.from(fileList || []).filter((f) => {
        return (f.type && f.type.indexOf('audio/') === 0) ||
          /\.(mp3|wav|ogg|m4a|aac|flac|webm|opus)$/i.test(f.name || '');
      });
      if (!candidates.length) { setState('没有找到可用的音频文件（支持 mp3 / wav / ogg / m4a 等）', 'err'); return; }
      const files = [];
      let tooBig = 0;
      let totalBytes = 0;
      for (const f of candidates) {
        if (f.size > MAX_FILE_BYTES || totalBytes + f.size > MAX_TOTAL_BYTES) { tooBig++; continue; }
        totalBytes += f.size;
        files.push(f);
      }
      if (!files.length) {
        setState('文件太大：单个不超过 8MB、总计不超过 48MB，请换短一点的单音', 'err');
        return;
      }
      const ctx = AudioEngine.ensure();
      if (!ctx) { setState('当前浏览器无法解码音频', 'err'); return; }
      busy = true;
      if (pickBtn) pickBtn.disabled = true;
      try {
        const assigned = assignFiles(files);
        const id = 'custom-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
        const label = (nameInput && nameInput.value.trim()) || ('自定义 ' + (banks.length + 1));
        const meta = { id, label, createdAt: Date.now(), notes: [], pending: true };
        let dbOK = true;
        try { await dbPut('banks', meta); } catch { dbOK = false; }
        const decoded = new Map();
        const persisted = [];
        let done = 0;
        let failed = 0;
        let longSkip = 0;
        let persistFail = 0;
        // 一次只处理一个文件：读时长 → 读取 → 解码一次 → 裁剪 → 写入 → 释放原始数据
        for (const [note, file] of assigned) {
          done++;
          setState(`正在读取 ${done}/${assigned.size}：${file.name}`);
          const duration = await probeDuration(file);
          if (!(duration > 0) || duration > MAX_UPLOAD_SECONDS) { longSkip++; continue; }
          setState(`正在处理 ${done}/${assigned.size}：${file.name}（自动裁剪到 3 秒）`);
          try {
            const data = await file.arrayBuffer();
            const audio = await AudioEngine.decodeData(ctx, data);
            const trimmed = await trimAudio(audio);
            if (!trimmed) throw new Error('empty');
            const samples = new Float32Array(trimmed.length);
            trimmed.copyFromChannel(samples, 0);
            if (dbOK) {
              try {
                await dbPut('files', { bankId: id, note, rate: trimmed.sampleRate, samples });
                persisted.push(note);
              } catch {
                persistFail++;
                continue; // 本机保存失败：不加入本次库，避免半套数据
              }
            }
            decoded.set(note, trimmed);
          } catch {
            failed++;
          }
        }
        if (!decoded.size) {
          if (dbOK) { try { await dbDeleteBank(id); } catch { /* ignore */ } }
          setState(longSkip
            ? `有 ${longSkip} 个超过 12 秒（或读不到时长），请上传单个音，不要上传整段录音`
            : '这些文件都无法解码，请换 mp3 / wav 再试', 'err');
          return;
        }
        let bankBytes = 0;
        decoded.forEach((b) => { bankBytes += b.length * b.numberOfChannels * 4; });
        if (bankBytes > AudioEngine.sampleBudget * 0.85) {
          if (dbOK) { try { await dbDeleteBank(id); } catch { /* ignore */ } }
          setState(`这套采样解码后约 ${(bankBytes / 1048576).toFixed(1)}MB，超过本机预算，已取消`, 'err');
          return;
        }
        const notes = [...decoded.keys()].sort((a, b) => noteOrder(a) - noteOrder(b));
        meta.notes = (dbOK ? persisted.slice().sort((a, b) => noteOrder(a) - noteOrder(b)) : notes);
        meta.pending = false;
        if (dbOK) { try { await dbPut('banks', meta); } catch { /* 保持 pending，启动时清理 */ } }
        register(meta);
        AudioEngine.adopt(id, decoded);
        renderList();
        if (nameInput) nameInput.value = '';
        applyVoice(id, true);
        const parts = [`已添加「${label}」· ${notes.length}/22 键（每音≤3 秒、单声道 22kHz）`];
        if (longSkip) parts.push(longSkip + ' 个超过 12 秒已跳过');
        if (failed) parts.push(failed + ' 个无法解码已跳过');
        if (persistFail) parts.push(persistFail + ' 个本机保存失败已跳过');
        if (tooBig) parts.push(tooBig + ' 个超过大小限制已跳过');
        if (!dbOK) parts.push('本机存储不可用，仅本次会话有效');
        setState(parts.join('，'), 'ok');
      } catch {
        setState('保存失败：浏览器可能不允许本地存储', 'err');
      } finally {
        busy = false;
        if (pickBtn) pickBtn.disabled = false;
        if (fileInput) fileInput.value = '';
      }
    }

    if (pickBtn && fileInput) {
      pickBtn.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', () => handleFiles(fileInput.files));
    }

    const ready = (async () => {
      try {
        const metas = await dbGetAll('banks');
        const list = metas || [];
        for (const m of list) {
          if (m.pending) {
            try { await dbDeleteBank(m.id); } catch { /* ignore */ }
          } else {
            register(m);
          }
        }
      } catch { /* IndexedDB 不可用：只保留内置音色 */ }
      renderList();
      if (!banks.length) setState('还没有自定义音色。上传 C4–C7 的音节后会自动加入琴键音色。');
      let saved = '';
      try { saved = localStorage.getItem('nal.voice') || ''; } catch { /* ignore */ }
      if (saved && SAMPLE_VOICES[saved] && SAMPLE_VOICES[saved].custom) applyVoice(saved, false);
    })();

    return {
      ready,
      list: () => banks.map((b) => ({ id: b.id, label: b.label, notes: b.notes.slice() })),
      remove,
      trimAudio,
    };
  })();
  window.NAL_CUSTOM_VOICES = CustomVoices;

  /* ============================================================
     3. 粒子背景（30fps 低功耗绘制；点击只轻推粒子，不再画全屏圆环）
     ============================================================ */
  const FX = (() => {
    const cvs = $('#fx');
    const ctx2d = cvs.getContext('2d');
    const narrow = window.matchMedia('(max-width: 860px)');
    let w = 0, h = 0, dpr = 1;
    let parts = [];
    let raf = 0;
    let running = false;
    let lastT = 0;
    let resizeTimer = 0;
    let idleTimer = 0;
    const IDLE_MS = 12000; // 12 秒无交互后冻住背景粒子，避免合成器长时间持续绘制

    function resize() {
      // 背景粒子只是氛围层：统一 1x 绘制。高分屏少存近一半的整屏显存，
      // 观感几乎无差（粒子本身就是柔光小点）。
      dpr = 1;
      w = window.innerWidth; h = window.innerHeight;
      cvs.width = Math.floor(w * dpr); cvs.height = Math.floor(h * dpr);
      cvs.style.width = w + 'px'; cvs.style.height = h + 'px';
      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
      const target = narrow.matches
        ? clamp(Math.round((w * h) / 56000), 8, 16)
        : clamp(Math.round((w * h) / 34000), 24, 52);
      parts = Array.from({ length: target }, () => {
        const hue = Math.round(rand(180, 320));
        return {
          x: Math.random() * w, y: Math.random() * h,
          vx: rand(-0.16, 0.16), vy: rand(-0.22, 0.22),
          r: rand(0.7, 2.1),
          hue,
          color: 'hsl(' + hue + ', 95%, 70%)',
          a: rand(0.25, 0.75),
          ph: rand(0, Math.PI * 2),
        };
      });
      if (reduceMotion) drawStatic();
    }

    // 点击音键时：只给附近粒子一点推动力（不再画巨大的扩散圆环）
    function burst(hue, bx, by) {
      if (reduceMotion) return;
      if (!running) start();
      armIdle();
      const ox = typeof bx === 'number' ? bx : w / 2;
      const oy = typeof by === 'number' ? by : h * 0.62;
      for (const p of parts) {
        const dx = p.x - ox, dy = p.y - oy;
        const d2 = dx * dx + dy * dy;
        if (d2 > 460 * 460 || d2 < 1) continue;
        const d = Math.sqrt(d2);
        const f = clamp(190 / d, 0, 1.6);
        p.vx += (dx / d) * f * 0.6;
        p.vy += (dy / d) * f * 0.6;
        p.a = Math.min(1, p.a + 0.25);
      }
    }

    function drawStatic() {
      ctx2d.clearRect(0, 0, w, h);
      for (const p of parts) {
        ctx2d.globalAlpha = p.a * 0.7;
        ctx2d.fillStyle = p.color;
        ctx2d.beginPath(); ctx2d.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx2d.fill();
      }
      ctx2d.globalAlpha = 1;
    }

    function frame(now) {
      if (!running) return;
      raf = requestAnimationFrame(frame);
      // 背景是慢速氛围动画，桌面 30fps、手机 20fps 足够，省电也省 GPU
      if (now - lastT < (narrow.matches ? 50 : 32)) return;
      const step = clamp((now - lastT) / 16.7, 0.5, 2.5);
      lastT = now;

      ctx2d.clearRect(0, 0, w, h);
      const t = now / 1000;
      const linkLines = !narrow.matches && parts.length <= 40;

      // 连线（手机上省略：很细，几乎看不出，却最耗绘制）
      if (linkLines) {
        for (let i = 0; i < parts.length; i++) {
          const p = parts[i];
          for (let j = i + 1; j < parts.length; j++) {
            const q = parts[j];
            const dx = p.x - q.x, dy = p.y - q.y;
            const d2 = dx * dx + dy * dy;
            if (d2 < 11000) {
              ctx2d.strokeStyle = 'hsla(' + ((p.hue + q.hue) >> 1) + ', 92%, 66%, ' +
                ((1 - d2 / 11000) * 0.12).toFixed(3) + ')';
              ctx2d.lineWidth = 0.5;
              ctx2d.beginPath(); ctx2d.moveTo(p.x, p.y); ctx2d.lineTo(q.x, q.y); ctx2d.stroke();
            }
          }
        }
      }

      // 粒子（颜色字符串预先算好，逐帧不再创建）
      for (const p of parts) {
        p.x += (p.vx + Math.sin(t * 0.5 + p.y * 0.01) * 0.06) * step;
        p.y += (p.vy + Math.cos(t * 0.4 + p.x * 0.01) * 0.06) * step;
        p.vx *= 0.985; p.vy *= 0.985;
        if (p.x < -20) p.x = w + 20; else if (p.x > w + 20) p.x = -20;
        if (p.y < -20) p.y = h + 20; else if (p.y > h + 20) p.y = -20;
        const tw = 0.65 + Math.sin(t * 2.2 + p.ph) * 0.35;
        ctx2d.globalAlpha = p.a * tw;
        ctx2d.fillStyle = p.color;
        ctx2d.beginPath(); ctx2d.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx2d.fill();
      }
      ctx2d.globalAlpha = 1;
    }

    const introCovers = () => document.body.classList.contains('intro-pending');

    function armIdle() {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        idleTimer = 0;
        if (!document.hidden) stop();
      }, IDLE_MS);
    }
    function start() {
      if (running || reduceMotion || document.hidden || introCovers()) return;
      running = true;
      lastT = performance.now();
      raf = requestAnimationFrame(frame);
      armIdle();
    }
    function stop() {
      running = false;
      clearTimeout(idleTimer);
      idleTimer = 0;
      cancelAnimationFrame(raf);
    }

    resize();
    if (!reduceMotion) start();
    // 开场动画完全遮住页面时先停掉背景粒子，交棒后再启动
    document.addEventListener('nal:intro-handoff', () => start());
    document.addEventListener('nal:intro-restart', () => stop());
    // 切到后台就停，回来再继续（省电，也避免回前台时补帧卡顿）
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stop();
      else start();
    });
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        const wasRunning = running;
        stop();
        resize();
        if (wasRunning) start();
      }, 180);
    }, { passive: true });
    // 任意点击把冻住的粒子重新唤醒（设置面板、曲目按钮也算）
    window.addEventListener('pointerdown', () => { if (!running) start(); }, { passive: true });

    return { burst };
  })();

  /* ============================================================
     4. 频谱条：右上角律动条，有声音时逐帧跳动，空闲时交给 CSS 呼吸
     ============================================================ */
  (() => {
    if (!barsEl) return;
    const narrow = window.matchMedia('(max-width: 900px)');
    const freqData = new Uint8Array(1024);
    let raf = 0;
    let lastT = 0;
    let wasLive = false;
    let visible = true;
    let silentSince = 0;

    function clearBars() {
      barsEl.classList.remove('live');
      barEls.forEach((b) => { b.style.height = ''; });
    }

    function draw(now) {
      raf = 0;
      if (!visible || document.hidden) return;
      if (!reduceMotion) raf = requestAnimationFrame(draw);
      // 律动条：桌面 30fps，手机 20fps；手机上一半的柱子被 CSS 隐藏，也不再写高度
      if (!reduceMotion && now - lastT < (narrow.matches ? 48 : 33)) return;
      lastT = now;

      const an = AudioEngine.analyser;
      let live = false;
      if (an) {
        an.getByteFrequencyData(freqData);
        let peak = 0;
        for (let i = 0; i < 220; i++) if (freqData[i] > peak) peak = freqData[i];
        live = peak > 4;
      }

      if (live) {
        silentSince = 0;
        if (!wasLive) barsEl.classList.add('live');
        for (let i = 0; i < barEls.length; i++) {
          if (narrow.matches && (i % 2)) continue;
          const idx = Math.floor(Math.pow(i / barEls.length, 1.7) * 200) + 1;
          const v = (freqData[idx] || 0) / 255;
          barEls[i].style.height = (clamp(v, 0.08, 1) * 100).toFixed(1) + '%';
        }
      } else {
        if (wasLive) clearBars();
        if (!silentSince) silentSince = now;
        // 连续 1.4 秒没有声音就停掉这个 30fps 循环，交回 CSS 呼吸；下一次弹奏再唤醒
        if (now - silentSince > 1400) {
          wasLive = false;
          cancelAnimationFrame(raf);
          raf = 0;
          return;
        }
      }
      wasLive = live;
    }

    function start() {
      if (!visible || document.hidden || raf) return;
      if (document.body.classList.contains('intro-pending')) return;
      silentSince = 0;
      raf = requestAnimationFrame(draw);
    }

    function stop() {
      cancelAnimationFrame(raf);
      raf = 0;
      wasLive = false;
      clearBars();
    }

    if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => {
        visible = entries.some((en) => en.isIntersecting);
        if (visible) start(); else stop();
      }, { rootMargin: '120px 0px' }).observe(barsEl);
    }

    document.addEventListener('nal:intro-handoff', () => start());
    document.addEventListener('nal:intro-restart', () => stop());
    // 声音停 1.4 秒后循环会自行退出，这里负责下一次弹奏时把它唤醒
    window.addEventListener('pointerdown', start, { passive: true });
    window.addEventListener('keydown', start);
    document.addEventListener('nal:auto', (e) => { if (e.detail && e.detail.playing) start(); });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stop(); else start();
    });
  })();

  /* ============================================================
     5. 漂浮音符 / 光标光晕 / 启动动画 / 滚动揭示
     ============================================================ */
  (() => {
    const layer = $('#notesLayer');
    if (!layer) return;
    const count = window.innerWidth < 900 ? 6 : 18;
    for (let i = 0; i < count; i++) {
      const s = document.createElement('span');
      s.className = 'fnote';
      s.textContent = NOTE_GLYPHS[i % NOTE_GLYPHS.length];
      s.style.left = rand(1, 97).toFixed(2) + 'vw';
      s.style.fontSize = rand(13, 34).toFixed(1) + 'px';
      s.style.setProperty('--h', String(rand(180, 330).toFixed(0)));
      s.style.setProperty('--dur', rand(13, 27).toFixed(1) + 's');
      s.style.setProperty('--delay', (-rand(0, 24)).toFixed(1) + 's');
      s.style.setProperty('--sway', rand(-70, 70).toFixed(0) + 'px');
      layer.appendChild(s);
    }
  })();

  (() => {
    const glow = $('#cursorGlow');
    if (!glow || reduceMotion) return;
    if (!window.matchMedia('(pointer: fine)').matches) return;
    document.body.classList.add('pointer-fine');
    let tx = window.innerWidth / 2, ty = window.innerHeight / 2, cx = tx, cy = ty;
    let running = false;
    const move = () => {
      const dx = tx - cx, dy = ty - cy;
      cx += dx * 0.1; cy += dy * 0.1;
      glow.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0)`;
      if (Math.abs(dx) < 0.4 && Math.abs(dy) < 0.4) { cx = tx; cy = ty; running = false; return; }
      requestAnimationFrame(move);
    };
    glow.style.transform = `translate3d(${cx}px, ${cy}px, 0)`;
    // 只在鼠标真正移动时跑 rAF，停下来就休眠，空闲时不再占用 GPU
    window.addEventListener('pointermove', (e) => {
      tx = e.clientX; ty = e.clientY;
      if (!running) { running = true; requestAnimationFrame(move); }
    }, { passive: true });
  })();

  /* ============================================================
     5b. 开场前置动画 ↔ 应用页面入场
     开场层（intro.js）在 4.58s 交棒，页面用 --ease-intro 曲线分层落位
     ============================================================ */
  const introApi = window.NAL_INTRO;

  (() => {
    const items = $$('.reveal');

    const observe = () => {
      if (!('IntersectionObserver' in window) || reduceMotion) {
        items.forEach(el => el.classList.add('in'));
        return;
      }
      // 单屏布局里页面不滚动，底栏可能只露出一小截：直接按顺序交棒，避免永远停在视口外
      const step = document.body.classList.contains('intro-out') ? 130 : 90;
      items.forEach((el, i) => {
        if (el.classList.contains('in')) return;
        setTimeout(() => el.classList.add('in'), i * step);
      });
    };

    document.addEventListener('nal:intro-handoff', observe);
    if (!introApi || !introApi.pending) {
      // 没有开场层（脚本缺失、被拦截或设置了跳过开场）时，别让页面停在「等待入场」的状态
      document.body.classList.remove('intro-pending');
      document.dispatchEvent(new CustomEvent('nal:intro-handoff'));
    } else {
      // 保险：万一开场层没能交棒，9 秒后强制进入页面
      setTimeout(() => {
        if (!document.body.classList.contains('intro-pending')) return;
        document.body.classList.remove('intro-pending');
        document.body.classList.add('intro-out');
        const layer = $('#intro');
        if (layer) { layer.classList.add('is-out', 'is-gone'); layer.setAttribute('aria-hidden', 'true'); }
        document.dispatchEvent(new CustomEvent('nal:intro-handoff'));
      }, 9000);
    }
  })();

  /* ============================================================
     6. 可编辑文字 + 云端持久化
     ============================================================ */
  const TEXT_KEYS = ['title', 'subtitle', 'intro', 'hint', 'footer'];
  const LIMITS = { title: 60, subtitle: 120, intro: 400, hint: 120, footer: 160 };
  const MULTILINE = new Set(['intro']);
  const DEFAULTS = {
    title: '', subtitle: '', intro: '',
    hint: '点击任意音节听音 · 12 种音色可切换（含自定义） · 编号 1–7、A1–A7、B1–B7 与 C1',
    footer: '',
  };
  const DRAFT_KEY = 'nal.draft';
  const PASS_KEY = 'nal.pass';

  const editables = TEXT_KEYS.map(k => ({ key: k, el: $(`[data-text-key="${k}"]`) })).filter(x => x.el);

  const state = {
    texts: { ...DEFAULTS },
    cloudOk: false,
    claimed: false,
    unlocked: false,
    editing: false,
    dirty: false,
    saving: false,
  };

  const statusChip = $('#statusChip');
  const statusText = $('#statusText');
  const editBar = $('#editBar');
  const editState = $('#editState');
  const editToggle = $('#editToggle');
  const editToggleLabel = $('#editToggleLabel');
  const toastEl = $('#toast');
  let toastTimer = 0;

  function toast(msg, isErr) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.toggle('err', !!isErr);
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3200);
  }
  // 编曲界面等其它模块也用同一只提示
  window.NAL_TOAST = toast;

  function setStatus(text, kind) {
    if (!statusText || !statusChip) return;
    statusText.textContent = text;
    statusChip.classList.toggle('off', kind === 'off');
    statusChip.classList.toggle('local', kind === 'local');
  }

  function syncSaveLabel() {
    const btn = $('#saveTexts');
    if (btn) btn.textContent = state.cloudOk ? '保存到公网' : '保存到本机';
  }

  function normalize(key, raw) {
    let v = String(raw == null ? '' : raw).replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
    v = v.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
    if (!MULTILINE.has(key)) v = v.replace(/\s*\n\s*/g, ' ');
    v = v.trim();
    const max = LIMITS[key] || 200;
    return v.slice(0, max);
  }

  function render(texts) {
    editables.forEach(({ key, el }) => {
      const v = typeof texts[key] === 'string' ? texts[key] : (DEFAULTS[key] || '');
      el.textContent = v;
    });
  }

  function collect() {
    const out = {};
    editables.forEach(({ key, el }) => { out[key] = normalize(key, el.textContent); });
    TEXT_KEYS.forEach(k => { if (!(k in out)) out[k] = normalize(k, state.texts[k]); });
    return out;
  }

  /* ---------- 同源请求 ---------- */
  async function api(path, init) {
    const timeout = (typeof AbortSignal !== 'undefined' && AbortSignal.timeout)
      ? AbortSignal.timeout(15000) : undefined;
    const res = await fetch('/functions/v1/app' + path, {
      ...init,
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', ...(init && init.headers) },
      signal: (init && init.signal) || timeout,
    });
    let body = null;
    try { body = await res.json(); } catch { /* 保留状态码 */ }
    if (!res.ok) {
      const code = body && typeof body.error === 'string' ? body.error : 'request_failed';
      const err = new Error(code);
      err.code = code; err.status = res.status;
      throw err;
    }
    return body || {};
  }

  const ERROR_TEXT = {
    bad_passphrase: '编辑口令不对，请再试一次。',
    already_claimed: '这个站点已经设置过口令了，请输入原口令。',
    not_claimed: '还没有设置编辑口令，请先设置。',
    invalid_input: '内容格式有问题，请检查后重试。',
    payload_too_large: '内容太长了，请精简一些。',
    too_many_requests: '尝试太频繁了，请稍等片刻再试。',
    database_unavailable: '云端数据服务暂时不可用，请稍后重试。',
    network_error: '网络连接中断，本次修改只保存在这台设备上。',
  };
  const errText = (e) => ERROR_TEXT[e && e.code] || '暂时无法完成操作，请稍后重试。';

  /* ---------- 读取 ---------- */
  async function loadTexts() {
    try {
      const data = await api('/api/texts');
      if (!data || typeof data !== 'object' || !data.items || typeof data.items !== 'object') {
        throw Object.assign(new Error('invalid_response'), { code: 'invalid_response' });
      }
      state.texts = { ...DEFAULTS, ...data.items };
      state.claimed = data.claimed === true;
      state.cloudOk = true;
      render(state.texts);
      setStatus('在线', '');
      syncSaveLabel();
      return true;
    } catch (e) {
      state.cloudOk = false;
      // 云端不可用时，退回本机草稿，保证本地编辑不丢
      try {
        const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
        if (draft && typeof draft === 'object') state.texts = { ...DEFAULTS, ...draft };
      } catch { /* 忽略损坏草稿 */ }
      render(state.texts);
      setStatus('本机模式', 'local');
      syncSaveLabel();
      return false;
    }
  }

  function saveDraftLocal(texts) {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(texts)); } catch { /* 存储不可用 */ }
  }

  /* ---------- 保存 ---------- */
  async function saveTexts(passphrase) {
    if (state.saving) return;
    const texts = collect();
    state.saving = true;
    setEditState('正在保存到公网…', 'busy');
    const btn = $('#saveTexts');
    if (btn) btn.disabled = true;

    try {
      const out = await api('/api/save', {
        method: 'POST',
        body: JSON.stringify({ passphrase, texts }),
      });
      state.texts = { ...DEFAULTS, ...(out && out.items ? out.items : texts) };
      state.cloudOk = true;
      state.dirty = false;
      render(state.texts);
      saveDraftLocal(state.texts);
      setStatus('在线', '');
      syncSaveLabel();
      setEditState('已保存 · 所有访客刷新后都能看到新内容', '');
      toast('保存成功，内容已同步到公网。');
    } catch (e) {
      if (e && e.code === 'bad_passphrase') {
        state.unlocked = false;
        try { localStorage.removeItem(PASS_KEY); } catch { /* ignore */ }
        setEditState('口令不正确，请重新输入', 'err');
        toast(errText(e), true);
        openPassModal('unlock');
        return;
      }
      // 保存失败：先留在本机，避免丢字
      state.texts = texts;
      saveDraftLocal(texts);
      setEditState('云端保存失败 · 已暂存到这台设备', 'err');
      toast(errText(e), true);
    } finally {
      state.saving = false;
      if (btn) btn.disabled = false;
    }
  }

  function setEditState(msg, cls) {
    if (!editState) return;
    editState.textContent = msg;
    editState.className = 'editbar-state' + (cls ? ' ' + cls : '');
  }

  /* ---------- 编辑模式 ---------- */
  function setEditing(on) {
    state.editing = on;
    document.body.classList.toggle('editing', on);
    editables.forEach(({ key, el }) => {
      if (on) {
        el.setAttribute('contenteditable', 'true');
        el.setAttribute('spellcheck', 'false');
        el.setAttribute('role', 'textbox');
        el.setAttribute('aria-multiline', MULTILINE.has(key) ? 'true' : 'false');
      } else {
        el.removeAttribute('contenteditable');
        el.removeAttribute('role');
        el.removeAttribute('aria-multiline');
      }
    });
    if (editBar) editBar.hidden = !on;
    if (editToggleLabel) editToggleLabel.textContent = on ? '退出编辑' : '编辑文字';
    syncSaveLabel();
    if (on) {
      setEditState(state.cloudOk
        ? '编辑模式：点击带虚线的文字直接修改，改完点「保存到公网」'
        : '编辑模式：点击带虚线的文字直接修改 · 改动只保存在这台设备的浏览器里');
      state.dirty = false;
    }
  }

  editables.forEach(({ key, el }) => {
    el.addEventListener('input', () => {
      const max = LIMITS[key] || 200;
      const cur = normalize(key, el.textContent);
      if (cur.length > max) el.textContent = cur.slice(0, max);
      state.dirty = true;
      if (editState && !state.saving) setEditState('有未保存的修改', 'busy');
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !MULTILINE.has(key)) { e.preventDefault(); el.blur(); }
      if (e.key === 'Escape') { e.preventDefault(); exitEdit(); }
    });
    el.addEventListener('paste', (e) => {
      e.preventDefault();
      const text = (e.clipboardData || window.clipboardData).getData('text/plain');
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      sel.deleteFromDocument();
      sel.getRangeAt(0).insertNode(document.createTextNode(text));
      try { sel.collapseToEnd(); } catch { /* 老浏览器忽略 */ }
      el.dispatchEvent(new Event('input'));
    });
  });

  /* ---------- 口令弹窗 ---------- */
  const passModal = $('#passModal');
  const passForm = $('#passForm');
  const pass1 = $('#pass1');
  const pass2 = $('#pass2');
  const pass2Wrap = $('#pass2Wrap');
  const passError = $('#passError');
  const passTitle = $('#passTitle');
  const passDesc = $('#passDesc');
  const passSubmit = $('#passSubmit');
  let passMode = 'unlock';
  let afterUnlock = null;

  function openPassModal(mode) {
    passMode = mode;
    if (!passModal) return;
    const setup = mode === 'setup';
    if (passTitle) passTitle.textContent = setup ? '设置编辑口令' : '输入编辑口令';
    if (passDesc) passDesc.textContent = setup
      ? '这个口令用来保护你的文字修改权。设置之后，只有输入它的人才能改动页面内容，请记牢。'
      : '只有知道编辑口令的人才能修改页面文字。';
    if (pass2Wrap) pass2Wrap.hidden = !setup;
    if (pass2) { pass2.value = ''; pass2.required = setup; }
    if (pass1) pass1.value = '';
    if (passError) passError.textContent = '';
    if (passSubmit) passSubmit.textContent = setup ? '设置口令' : '进入编辑';
    passModal.hidden = false;
    setTimeout(() => pass1 && pass1.focus(), 60);
  }

  function closePassModal() {
    if (passModal) passModal.hidden = true;
  }

  if (passModal) {
    passModal.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) closePassModal();
    });
  }
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && passModal && !passModal.hidden) closePassModal();
  });

  if (passForm) {
    passForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const p1 = (pass1.value || '').trim();
      const p2 = (pass2.value || '').trim();
      if (passError) passError.textContent = '';
      if (p1.length < 6) { if (passError) passError.textContent = '口令至少 6 位。'; return; }
      if (passMode === 'setup' && p1 !== p2) { if (passError) passError.textContent = '两次输入不一致。'; return; }
      if (passSubmit) passSubmit.disabled = true;

      try {
        if (passMode === 'setup') {
          await api('/api/claim', { method: 'POST', body: JSON.stringify({ passphrase: p1 }) });
          state.claimed = true;
        } else {
          await api('/api/verify', { method: 'POST', body: JSON.stringify({ passphrase: p1 }) });
        }
        state.unlocked = true;
        try { localStorage.setItem(PASS_KEY, p1); } catch { /* ignore */ }
        closePassModal();
        if (typeof afterUnlock === 'function') { const fn = afterUnlock; afterUnlock = null; fn(); }
        else setEditing(true);
      } catch (err) {
        if (passError) passError.textContent = errText(err);
        if (err && err.code === 'already_claimed') { passMode = 'unlock'; openPassModal('unlock'); }
      } finally {
        if (passSubmit) passSubmit.disabled = false;
      }
    });
  }

  function requestEdit() {
    if (state.editing) { exitEdit(); return; }
    if (!state.cloudOk) {
      // 本机模式：允许直接改，但要说清楚改动只留在这台设备
      toast('本机模式：改动只保存在这台设备的浏览器里，其他访客看到的仍是原内容。');
      setEditing(true);
      return;
    }
    if (state.unlocked) { setEditing(true); return; }
    afterUnlock = () => setEditing(true);
    openPassModal(state.claimed ? 'unlock' : 'setup');
  }

  function exitEdit() {
    if (!state.editing) return;
    setEditing(false);
    render(state.texts); // 放弃未保存的改动
    state.dirty = false;
  }

  if (editToggle) editToggle.addEventListener('click', requestEdit);
  const exitBtn = $('#exitEdit');
  if (exitBtn) exitBtn.addEventListener('click', exitEdit);
  const saveBtn = $('#saveTexts');
  if (saveBtn) {
    saveBtn.addEventListener('click', async () => {
      const texts = collect();
      if (!state.cloudOk) {
        state.texts = texts;
        saveDraftLocal(texts);
        render(texts);
        state.dirty = false;
        setEditState('已保存到这台设备 · 刷新后依然在', '');
        toast('已保存在这台设备的浏览器里（其他访客看不到）。');
        return;
      }
      if (!state.unlocked) {
        afterUnlock = () => saveTexts(localStorage.getItem(PASS_KEY) || '');
        openPassModal(state.claimed ? 'unlock' : 'setup');
        return;
      }
      const stored = localStorage.getItem(PASS_KEY) || '';
      if (!stored) { afterUnlock = () => saveTexts(''); openPassModal('unlock'); return; }
      await saveTexts(stored);
    });
  }
  const resetBtn = $('#resetTexts');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      render(DEFAULTS);
      state.dirty = true;
      setEditState('已填回默认文字，点「保存」才会生效', 'busy');
    });
  }

  // 未保存提示
  window.addEventListener('beforeunload', (e) => {
    if (state.editing && state.dirty) { e.preventDefault(); e.returnValue = ''; }
  });

  /* ============================================================
     7. 简谱转换：简谱 → 22 键 → 自动演奏（设置面板的第 1 页）
     入口是左下角的「设置」；也支持 window.NAL_SIMPLE_MUSIC.open() / 地址后加 #simple-music。
     简谱约定：1–7 = Do–Si；' 高八度、, 低八度（可叠加）；
               - 延长一拍、/ 时值减半；0 休止；| 小节线；
               八度点对应页面编号：无点 = 1–7，一个点 = A1–A7，两个点 = B1–B7，三个点(1) = C1。
     ============================================================ */
  const SM_ENABLED = true;
  const SimpleMusic = (() => {
    const inputEl = $('#smInput');
    const outEl = null;
    const stateEl = $('#jfState');
    const tempoEl = $('#smTempo');
    const tempoValEl = $('#smTempoVal');
    const dropEl = $('#jfDrop');
    const pickEl = $('#jfPick');
    const fileEl = $('#jfFile');
    const filesEl = $('#jfFiles');
    const countEl = $('#jfCount');
    const loadBtn = $('#jfLoad');
    const timingEl = $('#jfTiming');
    const nameEl = $('#jfName');
    const legendShot = $('#jfLegendShot');
    const viewer = $('#jfViewer');
    const viewerClose = $('#jfViewerClose');

    const FULLWIDTH = { '０': '0', '１': '1', '２': '2', '３': '3', '４': '4', '５': '5', '６': '6', '７': '7' };
    const GROUP_START = GROUPS.map((g) => g.start);   // [0, 7, 14]，第 4 组只有 C1（下标 21）
    const C7_INDEX = NOTES.length - 1;
    const DEFAULT_IMAGE_LIMIT = 4;
    try {
      if (!window.NAL_JIANPU_LIMIT) {
        window.NAL_JIANPU_LIMIT = localStorage.getItem('nal.experimental') === '1' ? 10 : DEFAULT_IMAGE_LIMIT;
      }
    } catch { window.NAL_JIANPU_LIMIT = DEFAULT_IMAGE_LIMIT; }
    const maxImages = () => (window.NAL_JIANPU_LIMIT === 10 ? 10 : DEFAULT_IMAGE_LIMIT);

    let entries = [];
    let entryId = 0;
    let factoryPromise = null;
    let busy = false;

    /* ---------- 简谱分词 ---------- */
    function tokenize(src) {
      const text = String(src == null ? '' : src)
        .replace(/[０-７]/g, (c) => FULLWIDTH[c])
        .replace(/[’‘´＾^]/g, "'")
        .replace(/[，,。．.]/g, ',')
        .replace(/[—–−]/g, '-')
        .replace(/[｜|]/g, ' ')
        .replace(/[\r\n\t]+/g, ' ');
      const tokens = [];
      const re = /([0-7])((?:'|,)*)(-*)(\/*)|(-+)(\/*)|([A-C][1-7])/g;
      let m;
      while ((m = re.exec(text))) {
        if (m[7]) { tokens.push({ kind: 'code', raw: m[7] }); continue; }
        if (m[5]) {                       // 独立延长线：并到上一个音
          const prev = tokens[tokens.length - 1];
          if (prev && prev.kind !== 'code') {
            prev.beats += m[5].length;
            for (let i = 0; i < m[6].length; i++) prev.beats /= 2;
          }
          continue;
        }
        const deg = Number(m[1]);
        const dots = (m[2] || '').split('').reduce((a, c) => a + (c === "'" ? 1 : -1), 0);
        let beats = 1 + (m[3] || '').length;
        for (let i = 0; i < (m[4] || '').length; i++) beats /= 2;
        tokens.push(deg === 0
          ? { kind: 'rest', beats, raw: m[0] }
          : { kind: 'note', deg, dots, beats, raw: m[0] });
      }
      return tokens;
    }

    function toIndex(deg, dots, shift) {
      const g = dots + shift;
      if (g === 3) return deg === 1 ? C7_INDEX : -1;
      if (g < 0 || g > 2 || deg < 1 || deg > 7) return -1;
      return GROUP_START[g] + deg - 1;
    }

    /* 按小节切分：返回 [{ tokens: [{ idx, beats }], sum }]，供自动演奏使用 */
    function buildMeasures(src, shiftArg) {
      const shift = Number.isFinite(shiftArg) ? shiftArg : 0;
      return String(src == null ? '' : src).split('|').map((part) => {
        const tokens = tokenize(part)
          .filter((t) => t.kind === 'note' || t.kind === 'rest' || t.kind === 'code')
          .map((t) => {
            let idx = -1;
            if (t.kind === 'code') idx = CODE_INDEX.has(t.raw) ? CODE_INDEX.get(t.raw) : -1;
            else if (t.kind === 'note') {
              idx = toIndex(t.deg, t.dots, shift);
              // 低八度点超出 C4 下限时，整体抬高一个八度放进 22 键
              if (idx < 0 && t.dots < 0) idx = toIndex(t.deg, t.dots + 1, shift);
            }
            return { idx, beats: t.beats, rest: t.kind === 'rest' };
          });
        return { tokens, sum: tokens.reduce((a, t) => a + t.beats, 0) };
      }).filter((ms) => ms.tokens.length);
    }

    /* ---------- 简谱工厂：图片上传与本地识别 ---------- */
    function openViewer() {
      if (!viewer) return;
      viewer.hidden = false;
      document.body.classList.add('jf-viewing');
      if (viewerClose) viewerClose.focus({ preventScroll: true });
    }
    function closeViewer() {
      if (!viewer) return;
      viewer.hidden = true;
      document.body.classList.remove('jf-viewing');
      if (legendShot) legendShot.focus({ preventScroll: true });
    }
    if (legendShot) {
      legendShot.addEventListener('click', openViewer);
      legendShot.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          openViewer();
        }
      });
    }
    if (viewerClose) viewerClose.addEventListener('click', closeViewer);
    if (viewer) {
      viewer.addEventListener('click', (event) => {
        if (event.target === viewer) closeViewer();
      });
    }
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && viewer && !viewer.hidden) {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeViewer();
      }
    }, true);

    function setState(text) {
      if (stateEl) stateEl.textContent = text;
    }

    function syncLimit() {
      const limit = maxImages();
      const hint = $('#jfLimitText');
      if (hint) hint.textContent = String(limit);
      syncCount();
    }

    function syncCount() {
      if (countEl) countEl.textContent = entries.length + ' / ' + maxImages();
    }

    function statusText(entry) {
      if (entry.status === 'loading') return '识别中 · ' + Math.round(entry.progress || 0) + '%';
      if (entry.status === 'done') return '已识别 · ' + (entry.code.split('\n').length) + ' 行';
      if (entry.status === 'empty') return '未识别到音符';
      if (entry.status === 'error') return '识别失败';
      return '等待识别';
    }

    function renderFiles() {
      if (!filesEl) return;
      filesEl.innerHTML = '';
      if (!entries.length) {
        const empty = document.createElement('p');
        empty.className = 'jf-files-empty';
        empty.textContent = '上传的图片会出现在这里';
        filesEl.appendChild(empty);
        syncCount();
        return;
      }
      entries.forEach((entry) => {
        const chip = document.createElement('div');
        chip.className = 'jf-file'
          + (entry.status === 'loading' ? ' is-busy' : '')
          + (entry.status === 'done' ? ' is-done' : '')
          + (entry.status === 'error' ? ' is-error' : '');
        const img = document.createElement('img');
        img.src = entry.url;
        img.alt = entry.file.name;
        const meta = document.createElement('div');
        meta.className = 'jf-file-meta';
        const name = document.createElement('b');
        name.textContent = entry.file.name;
        const status = document.createElement('span');
        status.textContent = statusText(entry);
        entry.statusEl = status;
        meta.appendChild(name); meta.appendChild(status);
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'jf-file-x';
        remove.setAttribute('aria-label', '移除 ' + entry.file.name);
        remove.textContent = '✕';
        remove.addEventListener('click', (event) => {
          event.stopPropagation();
          removeEntry(entry);
        });
        chip.appendChild(img); chip.appendChild(meta); chip.appendChild(remove);
        filesEl.appendChild(chip);
      });
      syncCount();
    }

    function appendCode(code) {
      if (!inputEl) return;
      const clean = String(code || '').trim();
      if (!clean) return;
      const base = inputEl.value.trim();
      inputEl.value = base ? base + '\n' + clean : clean;
    }

    function removeEntry(entry) {
      const i = entries.indexOf(entry);
      if (i < 0) return;
      entries.splice(i, 1);
      try { URL.revokeObjectURL(entry.url); } catch { /* ignore */ }
      const code = String(entry.code || '').trim();
      if (code && inputEl && inputEl.value.includes(code)) {
        inputEl.value = inputEl.value.replace(code, '').replace(/\n{3,}/g, '\n\n').trim();
      }
      renderFiles();
      setState(entries.length ? '已移除 1 张图片' : '等待上传图片…');
    }

    function loadFactory() {
      if (!factoryPromise) {
        factoryPromise = new Promise((resolve, reject) => {
          if (window.NAL_JPF) { resolve(window.NAL_JPF); return; }
          const script = document.createElement('script');
          script.src = new URL('jpf/factory.bundle.js', document.baseURI).href;
          script.async = true;
          script.onload = () => {
            if (window.NAL_JPF) resolve(window.NAL_JPF);
            else reject(new Error('识别引擎未就绪'));
          };
          script.onerror = () => reject(new Error('识别引擎加载失败：找不到 jpf/factory.bundle.js'));
          document.head.appendChild(script);
        }).catch((error) => {
          factoryPromise = null;
          throw error;
        });
      }
      return factoryPromise;
    }

    async function recognizeEntry(entry) {
      try {
        const mod = await loadFactory();
        const code = await mod.recognizeFile(entry.file, (percent, title) => {
          entry.progress = percent;
          if (entry.statusEl) entry.statusEl.textContent = statusText(entry);
          setState('正在识别「' + entry.file.name + '」 · ' + Math.round(percent) + '%' + (title ? ' · ' + title : ''));
        });
        const clean = String(code || '').trim();
        entry.code = clean;
        entry.status = clean ? 'done' : 'empty';
        if (clean) {
          appendCode(clean);
          setState('已识别「' + entry.file.name + '」 · ' + clean.split('\n').length + ' 行代码，已叠加到简谱展示区');
        } else {
          setState('「' + entry.file.name + '」没有识别到音符，按下方对照表核对后可重试');
        }
      } catch (error) {
        entry.status = 'error';
        setState('识别失败：' + (error && error.message ? error.message : '请换一张图片'));
      }
      renderFiles();
    }

    function handleFiles(fileList) {
      if (busy) { setState('正在识别，请稍候再继续上传'); return; }
      const picked = [...(fileList || [])].filter((f) => f && String(f.type || '').startsWith('image/'));
      if (!picked.length) { setState('请选择图片文件（JPG / PNG）'); return; }
      const limit = maxImages();
      const room = limit - entries.length;
      if (room <= 0) { setState('最多 ' + maxImages() + ' 张图片，先移除一张再继续上传'); return; }
      const take = picked.slice(0, room);
      if (picked.length > take.length) setState('最多 ' + limit + ' 张图片，本次只处理前 ' + take.length + ' 张');
      busy = true;
      if (pickEl) pickEl.classList.add('is-busy');
      (async () => {
        for (const file of take) {
          const entry = {
            id: ++entryId, file, url: URL.createObjectURL(file),
            code: '', status: 'loading', progress: 0,
          };
          entries.push(entry);
          renderFiles();
          await recognizeEntry(entry);
        }
      })().catch((error) => {
        setState('识别失败：' + (error && error.message ? error.message : '请重试'));
      }).finally(() => {
        busy = false;
        if (pickEl) pickEl.classList.remove('is-busy');
      });
    }

    function openPicker() {
      if (fileEl) fileEl.click();
    }

    if (pickEl) {
      pickEl.addEventListener('click', openPicker);
      pickEl.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          openPicker();
        }
      });
      pickEl.addEventListener('dragover', (event) => {
        if (event.dataTransfer && [...event.dataTransfer.types].includes('Files')) {
          event.preventDefault();
          pickEl.classList.add('is-drag');
        }
      });
      pickEl.addEventListener('dragleave', () => pickEl.classList.remove('is-drag'));
      pickEl.addEventListener('drop', (event) => {
        if (!event.dataTransfer) return;
        event.preventDefault();
        pickEl.classList.remove('is-drag');
        handleFiles(event.dataTransfer.files);
      });
    }
    if (fileEl) {
      fileEl.addEventListener('change', () => {
        handleFiles(fileEl.files);
        fileEl.value = '';
      });
    }
    window.addEventListener('paste', (event) => {
      const modal = document.getElementById('jianpuModal');
      if (!modal || modal.hidden) return;
      const items = [...((event.clipboardData && event.clipboardData.items) || [])];
      const image = items.find((item) => item.type.startsWith('image/'));
      if (!image) return;
      const file = image.getAsFile();
      if (!file) return;
      event.preventDefault();
      handleFiles([file]);
    });

    function syncTiming() {
      if (!timingEl) return;
      const bpm = clamp(Number(tempoEl && tempoEl.value) || 96, 40, 200);
      const scale = 96 / bpm;
      timingEl.textContent = '每个音 ' + (0.4 * scale).toFixed(2) + ' 秒 · 段落 ' + (1.0 * scale).toFixed(2) + ' 秒';
    }
    if (nameEl) {
      nameEl.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          if (loadBtn) loadBtn.click();
        }
      });
    }
    if (tempoEl) {
      tempoEl.addEventListener('input', () => {
        if (tempoValEl) tempoValEl.textContent = tempoEl.value;
        syncTiming();
      });
    }
    syncTiming();
    if (loadBtn) {
      loadBtn.addEventListener('click', () => {
        const code = inputEl ? inputEl.value.trim() : '';
        if (!code) { setState('先上传图片，或在上方简谱展示区填写代码文本'); return; }
        const api = window.NAL_AUTOPLAY;
        if (!api || typeof api.importJianpu !== 'function') { setState('自动演奏暂不可用'); return; }
        const bpm = clamp(Number(tempoEl && tempoEl.value) || 96, 40, 200);
        const scoreName = nameEl ? nameEl.value : '';
        const res = api.addScore ? api.addScore(scoreName, code, bpm) : api.importJianpu(code, bpm, scoreName);
        if (!res || !res.ok) { setState((res && res.error) || '载入失败，请检查代码文本'); return; }
        setState('已载入「' + res.name + '」 · ' + res.count + ' 个音符 · 每音 ' + (res.stepMs / 1000).toFixed(2) + 's · 段落 ' + (res.gapMs / 1000).toFixed(2) + 's');
        if (window.NAL_TOAST) window.NAL_TOAST('已载入自动演奏 · 「' + res.name + '」（' + res.count + ' 个音符）');
        if (window.NAL_JIANPU_MODAL) window.NAL_JIANPU_MODAL.close();
        else if (window.NAL_SETTINGS) window.NAL_SETTINGS.close();
      });
    }

    function prepare() {
      renderFiles();
      syncLimit();
      if (!entries.length) setState('等待上传图片…');
    }
    function open() {
      if (window.NAL_JIANPU_MODAL) { window.NAL_JIANPU_MODAL.open(); return; }
      prepare();
    }
    function close() {
      if (window.NAL_JIANPU_MODAL) window.NAL_JIANPU_MODAL.close();
    }
    const openFromHash = () => open();
    if (window.location.hash === '#simple-music') setTimeout(openFromHash, 300);
    window.addEventListener('hashchange', () => {
      if (window.location.hash === '#simple-music') openFromHash();
    });

    document.addEventListener('nal:experimental-change', () => syncLimit());
    syncLimit();

    return {
      open, close, prepare, buildMeasures,
      play() {}, stop() {}, convert() { return []; },
      get enabled() { return SM_ENABLED; },
    };
  })();
  window.NAL_SIMPLE_MUSIC = SimpleMusic;

  /* ============================================================
     设置面板：简谱转换 / 键位 / 音量 / 音色 / 自动演奏 / 关于
     ============================================================ */
  const Settings = (() => {
    const modal = $('#settingsModal');
    if (!modal) {
      return { open() {}, close() {}, get isOpen() { return false; } };
    }
    const tabs = $$('#settingsModal .set-tab');
    const panes = $$('#settingsModal .set-pane');
    const panesBox = $('.set-panes', modal);
    const entryBtn = $('#openSettings');
    const listEl = $('#keymapList');
    const keymapStateEl = $('#keymapState');
    const voicesEl = $('#setVoices');
    const tracksEl = $('#setTracks');
    const autoStateEl = $('#setAutoState');
    const setVolEl = $('#setVolume');
    const PANES = ['keymap', 'volume', 'voice', 'auto', 'about'];
    const CAPTURE_MS = 5000;
    const expToggle = $('#expToggle');
    const expStateEl = $('#expToggleLabel');
    const EXP_KEY = 'nal.experimental';

    let openPane = 'keymap';
    let closeTimer = 0;
    let capturing = -1;
    let captureTimer = 0;
    let experimental = false;
    try { experimental = localStorage.getItem(EXP_KEY) === '1'; } catch { /* 存储不可用 */ }

    /* ---------- 实验性功能：默认收起，开启后放出「简谱转换」 ---------- */
    function applyExperimental(on) {
      const next = !!on;
      experimental = next;
      // 简谱转换不再依赖实验开关；开关现在只控制一次可排队的图片数量
      window.NAL_JIANPU_LIMIT = next ? 10 : 4;
      if (expToggle) expToggle.setAttribute('aria-checked', next ? 'true' : 'false');
      if (expStateEl) expStateEl.textContent = next ? '已开启' : '已关闭';
      try {
        if (next) localStorage.setItem(EXP_KEY, '1');
        else localStorage.removeItem(EXP_KEY);
      } catch { /* 存储不可用 */ }
      try {
        document.dispatchEvent(new CustomEvent('nal:experimental-change', { detail: { on: next, limit: window.NAL_JIANPU_LIMIT } }));
      } catch { /* 忽略 */ }
    }

    /* ---------- 键位 ---------- */
    function persistKeymap() {
      try {
        const raw = Object.keys(keyOverrides).length ? JSON.stringify(keyOverrides) : '';
        if (raw) localStorage.setItem('nal.keymap', raw);
        else localStorage.removeItem('nal.keymap');
      } catch { /* 存储不可用 */ }
    }

    function refreshKeyHints() {
      keyEls.forEach((btn, i) => {
        if (!btn) return;
        const ch = primaryKey(i);
        const txt = ch ? kbdLabel(ch) : '';
        let hint = btn.querySelector('.key-hint');
        if (txt) {
          if (!hint) {
            hint = document.createElement('span');
            hint.className = 'key-hint mono';
            hint.setAttribute('aria-hidden', 'true');
            btn.appendChild(hint);
          }
          hint.textContent = txt;
        } else if (hint) {
          hint.remove();
        }
        const n = NOTES[i];
        btn.setAttribute('aria-label', `编号 ${n.code}，${n.sol}，${n.note}，${n.freq} 赫兹，点击发声` + (txt ? `，电脑键盘 ${txt}` : ''));
        btn.title = `编号 ${n.code} · ${n.note} · ${n.freq} Hz` + (txt ? ` · 键盘 ${txt}` : '');
      });
    }

    function setKeybind(index, ch) {
      if (DIGIT_KEYS.has(ch)) return false;
      const from = primaryKey(index);
      let owner = -1;
      for (const [k, v] of KEYMAP) if (k === ch) owner = v;
      // 目标键原本属于别的音：和当前音换位，避免出现“未绑定”
      if (owner >= 0 && owner !== index) {
        if (from) keyOverrides[owner] = from;
        else delete keyOverrides[owner];
      }
      keyOverrides[index] = ch;
      buildKeymap();
      persistKeymap();
      refreshKeyHints();
      renderKeymap();
      keymapStateEl.textContent = `已把 ${NOTES[index].note} 设为 ${kbdLabel(ch)}`;
      return true;
    }

    function endCapture(msg) {
      capturing = -1;
      clearTimeout(captureTimer);
      captureTimer = 0;
      if (listEl) $$('.km-cell.is-capture', listEl).forEach((c) => c.classList.remove('is-capture'));
      if (msg && keymapStateEl) keymapStateEl.textContent = msg;
    }

    function startCapture(index) {
      if (!listEl) return;
      endCapture('');
      capturing = index;
      const cell = listEl.querySelector('.km-cell[data-index="' + index + '"]');
      if (cell) cell.classList.add('is-capture');
      keymapStateEl.textContent = `正在修改 ${NOTES[index].note}：在 5 秒内按下新的电脑按键（Esc 取消）`;
      strike(index, { velocity: 0.5 });
      captureTimer = setTimeout(() => {
        if (capturing === index) endCapture('闪动结束 · 已保留原键位');
      }, CAPTURE_MS);
    }

    /* 与演奏页一致的三排琴键：低音 / 中音 / 高音，点键闪动即可改键 */
    function renderKeymap() {
      if (!listEl) return;
      listEl.textContent = '';
      GROUPS.forEach((g, gi) => {
        const bank = document.createElement('div');
        bank.className = 'km-bank';
        const head = document.createElement('div');
        head.className = 'km-bank-head';
        const num = document.createElement('span');
        num.className = 'km-bank-num mono';
        num.textContent = '0' + (gi + 1);
        const name = document.createElement('span');
        name.className = 'km-bank-name';
        name.textContent = g.name;
        const range = document.createElement('span');
        range.className = 'km-bank-range mono';
        range.textContent = g.range;
        head.append(num, name, range);

        const grid = document.createElement('div');
        grid.className = 'km-grid';
        grid.style.setProperty('--n', String(g.count));
        for (let i = g.start; i <= g.end; i++) {
          const n = NOTES[i];
          const ch = primaryKey(i);
          const cell = document.createElement('button');
          cell.type = 'button';
          cell.className = 'km-cell' + (i === capturing ? ' is-capture' : '');
          cell.dataset.index = String(i);
          cell.setAttribute('aria-label', `${n.note} ${n.sol}，当前键位 ${ch ? kbdLabel(ch) : '未绑定'}，点击改键`);
          const noteEl = document.createElement('span');
          noteEl.className = 'km-note';
          noteEl.textContent = n.note;
          const codeEl = document.createElement('span');
          codeEl.className = 'km-code mono';
          codeEl.textContent = n.code;
          const keyEl = document.createElement('span');
          keyEl.className = 'km-key mono' + (ch ? '' : ' is-empty');
          keyEl.textContent = ch ? kbdLabel(ch) : '—';
          cell.append(noteEl, codeEl, keyEl);
          cell.addEventListener('click', () => startCapture(i));
          grid.appendChild(cell);
        }
        bank.append(head, grid);
        listEl.appendChild(bank);
      });
      if (keymapStateEl && capturing < 0) keymapStateEl.textContent = '点击任意琴键，闪动时按下新按键即可修改';
    }

    window.addEventListener('keydown', (e) => {
      if (capturing < 0) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') { e.__kmHandled = true; endCapture('已取消改键'); return; }
      if (e.key === 'Tab') { endCapture(); return; }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const ch = e.key.toLowerCase();
      if (DIGIT_KEYS.has(ch)) { keymapStateEl.textContent = '数字 1–7 固定为低音 Do–Si，请换一个字母'; return; }
      if (ch.length !== 1) { keymapStateEl.textContent = '请按一个字母或符号键'; return; }
      setKeybind(capturing, ch);
      endCapture();
    }, true);

    const resetBtn = $('#keymapReset');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        endCapture();
        Object.keys(keyOverrides).forEach((k) => { delete keyOverrides[k]; });
        buildKeymap();
        persistKeymap();
        refreshKeyHints();
        renderKeymap();
        keymapStateEl.textContent = '已恢复默认键位';
      });
    }

    /* ---------- 音量 ---------- */
    if (setVolEl) {
      setVolEl.addEventListener('input', () => applyVolume(setVolEl.value));
    }

    /* ---------- 声音与动画：跳过开场（永久保存在当前主机） ---------- */
    const skipToggle = $('#skipIntroToggle');
    const skipLabel = $('#skipIntroLabel');
    const SKIP_INTRO_KEY = 'nal.skipIntro';
    const paintSkipIntro = () => {
      let on = false;
      try { on = localStorage.getItem(SKIP_INTRO_KEY) === '1'; } catch { /* 存储不可用 */ }
      if (skipToggle) skipToggle.setAttribute('aria-checked', on ? 'true' : 'false');
      if (skipLabel) skipLabel.textContent = on ? '已开启' : '已关闭';
    };
    if (skipToggle) {
      skipToggle.addEventListener('click', () => {
        const next = skipToggle.getAttribute('aria-checked') !== 'true';
        try {
          if (next) localStorage.setItem(SKIP_INTRO_KEY, '1');
          else localStorage.removeItem(SKIP_INTRO_KEY);
        } catch { /* 存储不可用 */ }
        paintSkipIntro();
      });
    }
    paintSkipIntro();

    /* ---------- 音色 ---------- */
    function renderVoices() {
      if (!voicesEl) return;
      voicesEl.textContent = '';
      voiceBtns.forEach((b) => {
        const id = b.dataset.voice;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'set-voice' + (AudioEngine.voice === id ? ' is-on' : '');
        btn.dataset.voice = id;
        btn.setAttribute('aria-pressed', AudioEngine.voice === id ? 'true' : 'false');
        const icon = b.querySelector('.voice-icon');
        btn.innerHTML = (icon ? icon.outerHTML : '') +
          '<span class="set-voice-name">' + (VOICE_LABEL[id] || id) + '</span>' +
          '<small>' + (SAMPLE_VOICES[id] ? (SAMPLE_VOICES[id].custom ? '自定义' : '采样') : '合成') + '</small>';
        btn.addEventListener('click', () => {
          if (AudioEngine.voice !== id) applyVoice(id, true);
        });
        voicesEl.appendChild(btn);
      });
      voicesEl.setAttribute('aria-label', voiceBtns.length + ' 种音色');
    }

    /* ---------- 自动演奏 ---------- */
    function paintAuto() {
      if (!tracksEl) return;
      const list = Auto.list();
      $$('.set-track', tracksEl).forEach((row) => {
        const id = row.dataset.id;
        const info = list.find((t) => t.id === id);
        if (!info) return;
        const on = id === Auto.currentId;
        row.classList.toggle('is-on', on && Auto.playing);
        row.classList.toggle('is-current', on);
        const playBtn = row.querySelector('.st-play');
        if (playBtn) {
          playBtn.textContent = on && Auto.playing ? '播放中' : '播放';
          playBtn.disabled = !info.visible;
          playBtn.title = info.visible ? '' : '勾选后才会出现在主页';
        }
      });
      if (autoStateEl) {
        autoStateEl.textContent = Auto.playing
          ? '正在演奏 · ' + Auto.currentName
          : (list.some((t) => t.visible) ? '未在演奏' : '主页当前没有曲目，勾选后可演奏');
      }
    }

    function renderTracks() {
      if (!tracksEl) return;
      tracksEl.textContent = '';
      const list = Auto.list();
      if (!list.length) {
        const empty = document.createElement('p');
        empty.className = 'set-empty';
        empty.textContent = '还没有曲目，点上面的「自定义自动演奏」添加一首。';
        tracksEl.appendChild(empty);
      }
      list.forEach((info, i) => {
        const row = document.createElement('div');
        row.className = 'set-track' + (info.visible ? '' : ' is-off');
        row.dataset.track = String(i);
        row.dataset.id = info.id;

        const check = document.createElement('label');
        check.className = 'set-track-check';
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = info.visible;
        box.setAttribute('aria-label', '在主页面显示《' + info.name + '》');
        const boxUi = document.createElement('span');
        boxUi.className = 'st-check';
        boxUi.setAttribute('aria-hidden', 'true');
        boxUi.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 12.5 5 5 10-11"/></svg>';
        box.addEventListener('change', () => {
          Auto.setVisible(info.id, box.checked);
          renderTracks();
        });
        check.append(box, boxUi);

        const num = document.createElement('span');
        num.className = 'set-track-num mono';
        num.textContent = String(i + 1).padStart(2, '0');
        const body = document.createElement('span');
        body.className = 'set-track-body';
        const b = document.createElement('b');
        b.textContent = info.name;
        const small = document.createElement('small');
        small.textContent = info.sub + (info.visible ? '' : ' · 主页隐藏');
        body.append(b, small);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-ghost st-play';
        btn.textContent = '播放';
        btn.disabled = !info.visible;
        btn.addEventListener('click', () => {
          Auto.play(info.id);
          paintAuto();
        });
        row.append(check, num, body, btn);
        if (info.custom) {
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'btn btn-ghost st-del';
          del.textContent = '删除';
          del.setAttribute('aria-label', '删除自定义曲目《' + info.name + '》');
          del.addEventListener('click', () => {
            let yes = true;
            try { yes = window.confirm('删除自定义曲目「' + info.name + '」？'); } catch { /* 无弹窗环境 */ }
            if (!yes) return;
            Auto.removeCustom(info.id);
            renderTracks();
          });
          row.appendChild(del);
        }
        tracksEl.appendChild(row);
      });
      paintAuto();
    }

    const autoForm = $('#autoCustomForm');
    const autoAddBtn = $('#autoAdd');
    const autoFormState = $('#autoCustomState');
    const autoNameEl = $('#autoCustomName');
    const autoBpmEl = $('#autoCustomBpm');
    const autoJianpuEl = $('#autoCustomJianpu');

    function hideAutoForm() {
      if (!autoForm) return;
      autoForm.hidden = true;
      if (autoFormState) autoFormState.textContent = '';
    }

    if (autoAddBtn && autoForm) {
      autoAddBtn.addEventListener('click', () => {
        autoForm.hidden = !autoForm.hidden;
        if (!autoForm.hidden && autoNameEl) autoNameEl.focus({ preventScroll: true });
      });
    }
    if (autoForm) {
      autoForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const res = Auto.addCustom({
          name: autoNameEl ? autoNameEl.value : '',
          jianpu: autoJianpuEl ? autoJianpuEl.value : '',
          bpm: autoBpmEl ? autoBpmEl.value : 96,
        });
        if (!res.ok) {
          if (autoFormState) { autoFormState.textContent = res.error; autoFormState.dataset.tone = 'err'; }
          return;
        }
        if (autoFormState) { autoFormState.textContent = '已添加「' + res.track.name + '」并勾选到主页'; autoFormState.dataset.tone = 'ok'; }
        if (autoNameEl) autoNameEl.value = '';
        if (autoJianpuEl) autoJianpuEl.value = '';
        if (autoBpmEl) autoBpmEl.value = '96';
        autoForm.hidden = true;
        renderTracks();
        if (autoStateEl) autoStateEl.textContent = '已添加「' + res.track.name + '」· 已出现在主页 AUTO 菜单';
      });
      const cancel = $('#autoCustomCancel');
      if (cancel) cancel.addEventListener('click', hideAutoForm);
    }

    const setAutoStop = $('#setAutoStop');
    if (setAutoStop) setAutoStop.addEventListener('click', () => { Auto.stop(); paintAuto(); });

    document.addEventListener('nal:auto', paintAuto);
    document.addEventListener('nal:custom-voices', () => {
      if (voicesEl && openPane === 'voice') renderVoices();
    });

    /* ---------- 分类切换 ---------- */
    function activate(name, focus) {
      if (PANES.indexOf(name) < 0) name = 'keymap';
      openPane = name;
      tabs.forEach((t) => {
        const on = t.dataset.pane === name;
        t.classList.toggle('is-on', on);
        t.setAttribute('aria-selected', on ? 'true' : 'false');
        t.tabIndex = on ? 0 : -1;
        if (on && focus) t.focus({ preventScroll: true });
      });
      panes.forEach((p) => {
        const on = p.id === 'pane-' + name;
        p.hidden = !on;
        p.classList.toggle('is-on', on);
      });
      if (name === 'keymap') { endCapture(); renderKeymap(); }
      else endCapture();
      if (name === 'volume') applyVolume(Number(volEl && volEl.value) || 70, false);
      if (name === 'voice') renderVoices();
      if (name === 'auto') renderTracks();
      SimpleMusic.stop();
      if (panesBox) panesBox.scrollTop = 0;
    }

    function open(pane) {
      clearTimeout(closeTimer);
      const already = !modal.hidden && !modal.classList.contains('is-closing');
      modal.classList.remove('is-closing');
      modal.hidden = false;
      document.body.classList.add('settings-open');
      Auto.closeMenu();
      activate(pane || openPane || 'keymap', !already);
      if (!already) {
        // 焦点放到当前分类上，键盘用户不会落到隐藏的简谱输入框
        setTimeout(() => {
          const t = tabs.find((x) => x.dataset.pane === openPane);
          if (t) t.focus({ preventScroll: true });
        }, 30);
      }
    }

    function close() {
      if (modal.hidden || modal.classList.contains('is-closing')) return;
      endCapture();
      SimpleMusic.stop();
      document.body.classList.remove('settings-open');
      if (reduceMotion) { modal.hidden = true; return; }
      modal.classList.add('is-closing');
      clearTimeout(closeTimer);
      closeTimer = setTimeout(() => {
        modal.hidden = true;
        modal.classList.remove('is-closing');
      }, 360);
    }

    if (entryBtn) {
      entryBtn.hidden = false;
      entryBtn.addEventListener('click', () => open('keymap'));
    }
    modal.addEventListener('click', (e) => {
      if (e.target.closest('[data-set-close]')) { close(); return; }
      if (capturing >= 0 && !e.target.closest('#keymapList')) endCapture('已取消改键');
    });
    tabs.forEach((t) => {
      t.addEventListener('click', () => activate(t.dataset.pane, false));
    });
    if (expToggle) {
      expToggle.addEventListener('click', () => {
        const next = !experimental;
        applyExperimental(next);
      });
    }
    applyExperimental(experimental);
    $('.set-nav', modal).addEventListener('keydown', (e) => {
      const keys = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'];
      if (keys.indexOf(e.key) < 0) return;
      const navTabs = tabs.filter((t) => !t.hidden);
      if (!navTabs.length) return;
      e.preventDefault();
      const cur = navTabs.findIndex((t) => t.dataset.pane === openPane);
      let next = cur;
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (cur + 1) % navTabs.length;
      else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = (cur - 1 + navTabs.length) % navTabs.length;
      else if (e.key === 'Home') next = 0;
      else next = navTabs.length - 1;
      activate(navTabs[next].dataset.pane, true);
    });
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (e.__kmHandled) return;
      if (!modal.hidden) close();
    });

    return {
      open, close,
      get isOpen() { return !modal.hidden; },
      get pane() { return openPane; },
    };
  })();
  window.NAL_SETTINGS = Settings;

  /* 图片转简谱：独立窗口（不属于设置弹窗），带打开/关闭动画 */
  (() => {
    const modal = $('#jianpuModal');
    if (!modal) return;
    const viewer = $('#jfViewer');
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let closeTimer = 0;
    function open() {
      clearTimeout(closeTimer);
      modal.classList.remove('is-closing');
      modal.hidden = false;
      document.body.classList.add('jianpu-open');
      if (window.NAL_SIMPLE_MUSIC) window.NAL_SIMPLE_MUSIC.prepare();
      setTimeout(() => {
        const btn = modal.querySelector('.sm-x[data-jf-close]');
        if (btn) btn.focus({ preventScroll: true });
      }, 30);
    }
    function close() {
      if (modal.hidden || modal.classList.contains('is-closing')) return;
      document.body.classList.remove('jianpu-open');
      if (reduce) { modal.hidden = true; return; }
      modal.classList.add('is-closing');
      clearTimeout(closeTimer);
      closeTimer = setTimeout(() => {
        modal.hidden = true;
        modal.classList.remove('is-closing');
      }, 360);
    }
    modal.addEventListener('click', (event) => {
      if (event.target.closest('[data-jf-close]')) close();
    });
    window.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || modal.hidden) return;
      if (viewer && !viewer.hidden) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    }, true);
    window.NAL_JIANPU_MODAL = { open, close, get isOpen() { return !modal.hidden; } };
  })();

  /* 简谱入口：打开工厂；全屏琴键：横屏只保留琴键与音色 */
  (() => {
    const appEl = document.querySelector('.app');
    const jpBtn = $('#openJianpu');
    const koBtn = $('#keysOnly');
    if (jpBtn) {
      jpBtn.addEventListener('click', () => {
        if (window.NAL_JIANPU_MODAL) window.NAL_JIANPU_MODAL.open();
      });
    }
    if (!appEl || !koBtn) return;
    const mq = window.matchMedia('(orientation: landscape) and (max-width: 1000px) and (max-height: 560px)');
    let keysOnly = false;
    function paintKeysOnly() {
      appEl.classList.toggle('keys-only', keysOnly);
      koBtn.setAttribute('aria-pressed', keysOnly ? 'true' : 'false');
      const label = keysOnly ? '退出全屏琴键' : '全屏琴键：只保留琴键与音色';
      koBtn.title = label;
      koBtn.setAttribute('aria-label', label);
      const full = koBtn.querySelector('.entry-full');
      const short = koBtn.querySelector('.entry-short');
      if (full) full.textContent = keysOnly ? '退出' : '全屏';
      if (short) short.textContent = keysOnly ? '退出' : '全屏';
    }
    koBtn.addEventListener('click', () => {
      if (appEl.classList.contains('mode-2')) return;
      keysOnly = !keysOnly;
      paintKeysOnly();
    });
    const syncKeysOnly = () => {
      if (!mq.matches && keysOnly) { keysOnly = false; paintKeysOnly(); }
    };
    if (mq.addEventListener) mq.addEventListener('change', syncKeysOnly);
    else if (mq.addListener) mq.addListener(syncKeysOnly);
    paintKeysOnly();
  })();

  /* ---------- 横屏紧凑分档：按实际可用宽度（扣除左右安全区）切换，
     避免音量键与效果切换、律动条与右侧入口互相压住 ---------- */
  (() => {
    const app = document.querySelector('.app');
    if (!app) return;
    let raf = 0;
    const apply = () => {
      raf = 0;
      const cs = getComputedStyle(app);
      const usable = app.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const tier = usable <= 620 ? 4 : usable <= 735 ? 3 : usable <= 800 ? 2 : usable <= 860 ? 1 : 0;
      for (let i = 1; i <= 4; i++) app.classList.toggle('land-t' + i, tier >= i);
      app.dataset.landUsable = String(Math.round(usable));
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(apply); };
    window.addEventListener('resize', schedule, { passive: true });
    window.addEventListener('orientationchange', () => setTimeout(apply, 180));
    if (window.visualViewport) window.visualViewport.addEventListener('resize', schedule);
    apply();
  })();

  /* ---------- 手机竖屏引导：提示横屏，转横屏自动消失 ---------- */
  (() => {
    const guide = $('#rotateGuide');
    const closeBtn = $('#rotateClose');
    if (!guide) return;
    let dismissed = false;
    try { dismissed = sessionStorage.getItem('nal.rotateHint') === '1'; } catch { /* ignore */ }
    const touch = ('ontouchstart' in window) ||
      (window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    let lastShow = null;
    const update = () => {
      const portrait = window.innerHeight > window.innerWidth;
      const small = window.innerWidth <= 900;
      const show = !dismissed && portrait && small && (touch || window.innerWidth <= 600);
      if (show !== lastShow) {
        guide.classList.toggle('show', show);
        guide.setAttribute('aria-hidden', show ? 'false' : 'true');
        lastShow = show;
      }
    };
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        dismissed = true;
        try { sessionStorage.setItem('nal.rotateHint', '1'); } catch { /* ignore */ }
        update();
      });
    }
    window.addEventListener('resize', update, { passive: true });
    window.addEventListener('orientationchange', () => setTimeout(update, 150));
    update();
  })();

  /* ---------- 编曲界面：60 秒时间轴 + 五条音轨 + 底部音频条 ----------
     0.5 秒一格，每格五个槽位（五条音轨）；格子记录音高（键位索引）。
     拖琴键进音轨会带上音高；直接点音轨则用该轨默认音 / 上次点过的音。
     单次拖动最多生效 5 个音符（防误触），并支持撤销 / 重做 / 重置与整段回放。 */
  (() => {
    const root = $('#timeline');
    if (!root) return;
    const ruler = $('#tlRuler');
    const lanesEl = $('#tlLanes');
    const scrollEl = $('#tlScroll');
    const inner = $('#tlInner');
    const zin = $('#tlZoomIn');
    const zout = $('#tlZoomOut');
    const zval = $('#tlZoomVal');
    const seekEl = $('#tlSeek');
    const timeEl = $('#tlTime');
    const playBtn = $('#tlPlay');
    const rewindBtn = $('#tlRewind');
    const undoBtn = $('#labUndo');
    const redoBtn = $('#labRedo');
    const resetBtn = $('#labReset');
    const saveBtn = $('#labSave');
    const toAutoBtn = $('#labToAuto');
    const playheadEl = $('#tlPlayhead');
    if (!ruler || !lanesEl || !scrollEl || !inner) return;

    const DRAFT_KEY = 'nal.tlDraft';
    const toastMsg = (msg, err) => { if (window.NAL_TOAST) window.NAL_TOAST(msg, err); };
    // 当前选中的音色（放置音符时锁定到音符上）
    const currentVoice = () => {
      const id = (AudioEngine && AudioEngine.voice) || 'piano';
      return { voice: id, label: (typeof VOICE_LABEL !== 'undefined' && VOICE_LABEL[id]) || id };
    };

    const CELLS = 120;                // 60 秒 × 每 0.5 秒一格
    const CELL_SEC = 0.5;
    const TOTAL = CELLS * CELL_SEC;
    const MAX_PAINT = 5;              // 单次拖动 / 滑轨最多生效 5 个音符
    const LANE_HUES = [190, 268, 322, 45, 145];
    const LANE_DEFAULTS = [0, 2, 4, 7, 9]; // C4 E4 G4 C5 E5
    const ZOOMS = [
      { z: 1, label: '60s' },
      { z: 2, label: '30s' },
      { z: 4, label: '15s' },
      { z: 12, label: '5s' },
    ];
    const pct = (i) => (i / CELLS) * 100;
    const cells = LANE_HUES.map(() => new Map()); // cell -> key index
    const history = [];
    const future = [];
    let zi = 0;
    let armedKey = -1;
    let stroke = null;
    let position = 0;
    let playing = false;
    let rafId = 0;
    let anchorAt = 0;
    let nextCell = 0;
    let lastUi = 0;

    // 刻度：每 0.5 秒一小格，每 1 秒加长，每 5 秒一大格并写秒数
    for (let i = 0; i <= CELLS; i++) {
      const tick = document.createElement('span');
      tick.className = 'tl-tick' + (i % 10 === 0 ? ' big' : i % 2 === 0 ? ' major' : '');
      tick.style.left = pct(i) + '%';
      ruler.appendChild(tick);
      if (i % 10 === 0) {
        const label = document.createElement('span');
        label.className = 'tl-tick-label' + (i === 0 ? ' first' : i === CELLS ? ' last' : '');
        label.textContent = (i / 2) + 's';
        label.style.left = pct(i) + '%';
        ruler.appendChild(label);
      }
    }

    // 五条音轨：编号放在独立的左侧小栏里，不占用音轨格；点击 / 拖动画 0.5 秒方块
    const tagsEl = $('#tlTags');
    const tagEls = LANE_HUES.map((_, li) => {
      const tag = document.createElement('span');
      tag.className = 'tl-lane-tag';
      tag.textContent = String(li + 1);
      if (tagsEl) tagsEl.appendChild(tag);
      return tag;
    });
    const laneEls = LANE_HUES.map((hue, li) => {
      const lane = document.createElement('div');
      lane.className = 'tl-lane';
      lane.style.setProperty('--h', String(hue));
      lane.dataset.lane = String(li);
      lane.setAttribute('role', 'group');
      lane.setAttribute('aria-label', `音轨 ${li + 1}，点一下放置 0.5 秒音符，也可把琴键拖进来`);
      lanesEl.appendChild(lane);
      return lane;
    });
    // 左侧编号栏和音轨高度对齐（音轨高度受滚动条/布局影响，用实测位置对齐）
    const alignTags = () => {
      if (!tagsEl) return;
      const box = tagsEl.getBoundingClientRect();
      laneEls.forEach((lane, li) => {
        const r = lane.getBoundingClientRect();
        const tag = tagEls[li];
        if (tag) tag.style.top = ((r.top - box.top) + r.height / 2 - 7.5).toFixed(1) + 'px';
      });
    };

    const cellWidth = `calc(${pct(1)}% - 1px)`;
    const renderLane = (li) => {
      const lane = laneEls[li];
      lane.querySelectorAll('.tl-block').forEach((b) => b.remove());
      cells[li].forEach((note, cell) => {
        const block = document.createElement('span');
        block.className = 'tl-block';
        block.style.left = pct(cell) + '%';
        block.style.width = cellWidth;
        block.dataset.cell = String(cell);
        block.dataset.key = String(note.key);
        block.dataset.voice = String(note.voice || '');
        const n = NOTES[note.key];
        if (n) block.style.setProperty('--nh', String(n.iconHue));
        const label = note.label || (VOICE_LABEL && VOICE_LABEL[note.voice]) || '钢琴';
        const code = n ? n.code : '';
        block.title = label + (code ? ' · ' + code : '');
        block.setAttribute('aria-label', label + (code ? ' ' + code : ''));
        const info = document.createElement('span');
        info.className = 'tl-block-info';
        const voiceIcon = document.createElement('span');
        voiceIcon.className = 'tb-voice-icon';
        voiceIcon.setAttribute('aria-hidden', 'true');
        const srcBtn = note.voice
          ? document.querySelector('#voices .voice-btn[data-voice="' + String(note.voice).replace(/"/g, '') + '"]')
          : null;
        const srcIcon = srcBtn && srcBtn.querySelector('.voice-icon svg');
        if (srcIcon) {
          voiceIcon.appendChild(srcIcon.cloneNode(true));
        } else {
          voiceIcon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/></svg>';
        }
        const codeEl = document.createElement('span');
        codeEl.className = 'tb-code';
        codeEl.textContent = code;
        info.appendChild(voiceIcon);
        info.appendChild(codeEl);
        block.appendChild(info);
        lane.appendChild(block);
      });
    };
    const renderAll = () => { laneEls.forEach((_, li) => renderLane(li)); };

    /* ---------- 暂存：把当前的五条音轨保存到本机，下次打开自动恢复 ---------- */
    const snapDraft = () => cells.map((m) => Array.from(m.entries()));
    const saveDraft = () => {
      if (!cells.some((m) => m.size)) {
        toastMsg('还没有音符，先在音轨上放几个吧', true);
        return false;
      }
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ v: 1, at: Date.now(), cells: snapDraft() }));
      } catch { /* 存储不可用 */ }
      toastMsg('已暂存到本机 · 下次打开自动恢复');
      return true;
    };
    const loadDraft = () => {
      let raw = null;
      try { raw = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch { return false; }
      if (!raw || !Array.isArray(raw.cells) || raw.cells.length !== LANE_HUES.length) return false;
      let any = false;
      raw.cells.forEach((entries, li) => {
        if (!Array.isArray(entries)) return;
        entries.forEach((pair) => {
          const cell = Number(pair && pair[0]);
          const rawNote = pair && pair[1];
          const key = Number(rawNote && typeof rawNote === 'object' ? rawNote.key : rawNote);
          let voice = rawNote && typeof rawNote === 'object' && rawNote.voice ? String(rawNote.voice) : '';
          let label = rawNote && typeof rawNote === 'object' && rawNote.label ? String(rawNote.label) : '';
          if (!Number.isInteger(cell) || cell < 0 || cell >= CELLS ||
              !Number.isInteger(key) || key < 0 || key >= NOTES.length) return;
          if (!voice) {
            const cv = currentVoice();
            voice = cv.voice;
            label = label || cv.label;
          }
          if (!label) label = (VOICE_LABEL[voice] || voice);
          cells[li].set(cell, { key, voice, label });
          any = true;
        });
      });
      return any;
    };

    const cellAt = (lane, clientX) => {
      const r = lane.getBoundingClientRect();
      const x = Math.max(0, Math.min(r.width - 0.01, clientX - r.left));
      return Math.min(CELLS - 1, Math.floor((x / r.width) * CELLS));
    };

    /* ---------- 撤销 / 重做（快照式，最多 40 步） ---------- */
    const syncUndo = () => {
      if (undoBtn) undoBtn.disabled = history.length === 0;
      if (redoBtn) redoBtn.disabled = future.length === 0;
    };
    const snap = () => cells.map((m) => Array.from(m.entries()));
    const record = () => {
      history.push(snap());
      if (history.length > 40) history.shift();
      future.length = 0;
      syncUndo();
    };
    const restore = (state) => {
      state.forEach((entries, li) => {
        cells[li].clear();
        entries.forEach(([cell, note]) => cells[li].set(cell, note));
      });
      renderAll();
    };
    const undo = () => {
      if (!history.length) return;
      future.push(snap());
      restore(history.pop());
      syncUndo();
    };
    const redo = () => {
      if (!future.length) return;
      history.push(snap());
      restore(future.pop());
      syncUndo();
    };

    const noteKeyFor = (li) => (armedKey >= 0 ? armedKey : LANE_DEFAULTS[li]);
    const place = (li, cell, key, recordIt, voiceId) => {
      if (!cells[li] || cell < 0 || cell >= CELLS) return false;
      const k = Number.isFinite(key) && key >= 0 ? key : noteKeyFor(li);
      const cv = voiceId
        ? { voice: voiceId, label: (VOICE_LABEL && VOICE_LABEL[voiceId]) || voiceId }
        : currentVoice();
      const prev = cells[li].get(cell);
      if (prev && prev.key === k && prev.voice === cv.voice) return false;
      if (recordIt !== false) record();
      cells[li].set(cell, { key: k, voice: cv.voice, label: cv.label });
      renderLane(li);
      return true;
    };
    const toggleCell = (li, cell, key) => {
      if (!cells[li] || cell < 0 || cell >= CELLS) return;
      if (cells[li].has(cell)) {
        record();
        cells[li].delete(cell);
      } else {
        record();
        const cv = currentVoice();
        cells[li].set(cell, {
          key: Number.isFinite(key) && key >= 0 ? key : noteKeyFor(li),
          voice: cv.voice, label: cv.label,
        });
      }
      renderLane(li);
    };

    /* ---------- 音轨点按 / 拖动（单次最多 5 个音符） ---------- */
    const paintAt = (lane, clientX) => {
      if (!stroke || stroke.count >= MAX_PAINT) return;
      const li = Number(lane.dataset.lane);
      const cell = cellAt(lane, clientX);
      const has = cells[li].has(cell);
      if (has === stroke.value) return;
      if (!stroke.recorded) { record(); stroke.recorded = true; }
      if (stroke.value) {
        const cv = currentVoice();
        cells[li].set(cell, { key: noteKeyFor(li), voice: cv.voice, label: cv.label });
      } else {
        cells[li].delete(cell);
      }
      stroke.count++;
      renderLane(li);
    };

    laneEls.forEach((lane) => {
      lane.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        const li = Number(lane.dataset.lane);
        stroke = { value: !cells[li].has(cellAt(lane, e.clientX)), count: 0, recorded: false };
        paintAt(lane, e.clientX);
        try { lane.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      });
      lane.addEventListener('pointermove', (e) => {
        if (stroke) paintAt(lane, e.clientX);
      });
      const endPaint = () => { stroke = null; };
      lane.addEventListener('pointerup', endPaint);
      lane.addEventListener('pointercancel', endPaint);
      lane.addEventListener('lostpointercapture', endPaint);
    });

    /* ---------- 底部音频条：回起点 / 拖动进度 / 播放暂停 ---------- */
    const fmt = (s) => {
      const m = Math.floor(s / 60);
      const r = Math.floor(s % 60);
      return m + ':' + String(r).padStart(2, '0');
    };
    const paintPlay = () => {
      if (!playBtn) return;
      playBtn.classList.toggle('is-playing', playing);
      playBtn.setAttribute('aria-pressed', playing ? 'true' : 'false');
      playBtn.title = playing ? '暂停编曲' : '播放编曲';
      playBtn.setAttribute('aria-label', playBtn.title);
    };
    const setPositionUI = () => {
      const p = (position / TOTAL) * 100;
      if (playheadEl) playheadEl.style.left = p.toFixed(3) + '%';
      inner.classList.toggle('has-position', position > 0 || playing);
      if (seekEl) {
        seekEl.value = String(position);
        seekEl.style.setProperty('--p', p.toFixed(2) + '%');
      }
      if (timeEl) timeEl.textContent = fmt(position);
    };
    const ensureVisible = (p) => {
      const x = (p / TOTAL) * scrollEl.scrollWidth;
      const view = scrollEl.clientWidth;
      const left = scrollEl.scrollLeft;
      if (x < left + 14 || x > left + view - 14) {
        scrollEl.scrollLeft = Math.max(0, Math.min(scrollEl.scrollWidth - view, x - view * 0.4));
      }
    };
    const playCell = (c) => {
      for (let li = 0; li < LANE_HUES.length; li++) {
        const note = cells[li].get(c);
        if (!note) continue;
        const n = NOTES[note.key];
        if (!n) continue;
        AudioEngine.play(n.freq, 0.82, n, note.voice);
        const btn = keyEls[note.key];
        if (btn) {
          btn.classList.add('playing');
          clearTimeout(btn._labTimer);
          btn._labTimer = setTimeout(() => btn.classList.remove('playing'), 300);
        }
      }
    };
    const step = (now) => {
      if (!playing) return;
      const p = Math.min(TOTAL, (now - anchorAt) / 1000);
      position = p;
      const cellNow = Math.floor(p / CELL_SEC);
      for (let c = nextCell; c <= cellNow && c < CELLS; c++) playCell(c);
      if (cellNow + 1 > nextCell) nextCell = cellNow + 1;
      if (now - lastUi >= 50) {
        lastUi = now;
        setPositionUI();
        ensureVisible(p);
      }
      if (p >= TOTAL) { pause(); return; }
      rafId = requestAnimationFrame(step);
    };
    function play() {
      if (playing) return;
      AudioEngine.ensure();
      if (position >= TOTAL - 0.01) position = 0;
      playing = true;
      anchorAt = performance.now() - position * 1000;
      nextCell = Math.floor(position / CELL_SEC);
      if (nextCell < CELLS) { playCell(nextCell); nextCell++; }
      lastUi = 0;
      paintPlay();
      rafId = requestAnimationFrame(step);
    }
    function pause() {
      if (!playing) return;
      position = Math.min(TOTAL, (performance.now() - anchorAt) / 1000);
      position = Math.floor(position / CELL_SEC) * CELL_SEC;
      playing = false;
      cancelAnimationFrame(rafId);
      rafId = 0;
      setPositionUI();
      paintPlay();
    }
    const stop = () => { if (playing) pause(); };
    const rewind = () => {
      stop();
      position = 0;
      nextCell = 0;
      setPositionUI();
      scrollEl.scrollLeft = 0;
    };

    if (playBtn) playBtn.addEventListener('click', () => { if (playing) pause(); else play(); });
    if (rewindBtn) rewindBtn.addEventListener('click', rewind);
    if (seekEl) {
      seekEl.addEventListener('input', () => {
        position = Math.max(0, Math.min(TOTAL, Number(seekEl.value) || 0));
        if (playing) anchorAt = performance.now() - position * 1000;
        nextCell = Math.ceil(position / CELL_SEC);
        setPositionUI();
        ensureVisible(position);
      });
    }
    /* 定位针本身也可以拖动：拖到哪就定位到哪（按 0.5 秒对齐） */
    if (playheadEl) {
      let phId = null;
      const seekFromX = (clientX) => {
        const r = inner.getBoundingClientRect();
        const x = Math.max(0, Math.min(r.width, clientX - r.left));
        const sec = Math.round(((x / r.width) * TOTAL) / CELL_SEC) * CELL_SEC;
        position = Math.max(0, Math.min(TOTAL, sec));
        if (playing) anchorAt = performance.now() - position * 1000;
        nextCell = Math.ceil(position / CELL_SEC);
        setPositionUI();
        ensureVisible(position);
      };
      playheadEl.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        phId = e.pointerId;
        try { playheadEl.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        document.body.classList.add('tl-dragging');
        seekFromX(e.clientX);
      });
      playheadEl.addEventListener('pointermove', (e) => {
        if (phId !== e.pointerId) return;
        seekFromX(e.clientX);
      });
      const endPh = (e) => {
        if (phId !== e.pointerId) return;
        phId = null;
        document.body.classList.remove('tl-dragging');
      };
      playheadEl.addEventListener('pointerup', endPh);
      playheadEl.addEventListener('pointercancel', endPh);
    }
    if (undoBtn) undoBtn.addEventListener('click', undo);
    if (redoBtn) redoBtn.addEventListener('click', redo);
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        if (!cells.some((m) => m.size)) return;
        record();
        cells.forEach((m) => m.clear());
        renderAll();
        try { localStorage.removeItem(DRAFT_KEY); } catch { /* 存储不可用 */ }
        stop();
        position = 0;
        nextCell = 0;
        setPositionUI();
        scrollEl.scrollLeft = 0;
      });
    }
    if (saveBtn) saveBtn.addEventListener('click', saveDraft);
    if (toAutoBtn) {
      toAutoBtn.addEventListener('click', () => {
        if (!cells.some((m) => m.size)) {
          toastMsg('还没有音符，先在音轨上放几个吧', true);
          return;
        }
        const api = window.NAL_AUTOPLAY;
        const res = api && typeof api.importTimeline === 'function'
          ? api.importTimeline(cells.map((m) => Array.from(m.entries())))
          : null;
        if (res && res.ok) toastMsg('已载入自动演奏 · 我的编曲（' + res.count + ' 个音符）');
        else toastMsg((res && res.error) || '载入失败，稍后再试', true);
      });
    }
    document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });

    // 缩放：60s → 30s → 15s → 5s，放大时以当前视野中心为准
    const applyZoom = (next) => {
      zi = Math.max(0, Math.min(ZOOMS.length - 1, next));
      const before = scrollEl.scrollWidth
        ? (scrollEl.scrollLeft + scrollEl.clientWidth / 2) / scrollEl.scrollWidth
        : 0;
      inner.style.setProperty('--z', String(ZOOMS[zi].z));
      if (zval) zval.textContent = ZOOMS[zi].label;
      if (zin) zin.disabled = zi === ZOOMS.length - 1;
      if (zout) zout.disabled = zi === 0;
      requestAnimationFrame(() => {
        const max = scrollEl.scrollWidth - scrollEl.clientWidth;
        scrollEl.scrollLeft = Math.max(0, Math.min(max, before * scrollEl.scrollWidth - scrollEl.clientWidth / 2));
        alignTags();
      });
    };
    if (zin) zin.addEventListener('click', () => applyZoom(zi + 1));
    if (zout) zout.addEventListener('click', () => applyZoom(zi - 1));

    const drop = (clientX, clientY, keyIdx, voiceId) => {
      if (!document.querySelector('.app.mode-2')) return false;
      const el = document.elementFromPoint(clientX, clientY);
      const lane = el && el.closest ? el.closest('.tl-lane') : null;
      if (!lane) return false;
      const li = Number(lane.dataset.lane);
      const cell = cellAt(lane, clientX);
      const key = Number.isFinite(keyIdx) && keyIdx >= 0 ? keyIdx : noteKeyFor(li);
      armedKey = key;
      place(li, cell, key, true, voiceId);
      return true;
    };

    if (loadDraft()) renderAll();
    setPositionUI();
    syncUndo();
    // 编号栏对齐：编曲界面显示/尺寸变化后都重新量一次
    if (window.ResizeObserver) {
      try { new ResizeObserver(() => alignTags()).observe(lanesEl); } catch { /* ignore */ }
    }
    window.addEventListener('resize', () => alignTags(), { passive: true });
    requestAnimationFrame(alignTags);
    setTimeout(alignTags, 180);

    window.NAL_TIMELINE = {
      cells: () => cells.map((m) => Array.from(m.keys()).sort((a, b) => a - b)),
      notes: () => cells.map((m) => Array.from(m.keys()).sort((a, b) => a - b).map((cell) => {
        const note = m.get(cell);
        return { cell, key: note.key, voice: note.voice, label: note.label };
      })),
      count: () => cells.reduce((sum, m) => sum + m.size, 0),
      zoom: () => ZOOMS[zi].z,
      zoomLabel: () => ZOOMS[zi].label,
      setZoom: (z) => applyZoom(ZOOMS.findIndex((v) => v.z === z)),
      arm: (i) => { armedKey = Number.isFinite(i) && i >= 0 ? i : -1; },
      drop,
      toggle: (li, cell, key) => toggleCell(li, cell, key),
      undo,
      redo,
      reset: () => { if (resetBtn) resetBtn.click(); },
      play,
      pause,
      stop,
      rewind,
      position: () => position,
      align: () => alignTags(),
      isPlaying: () => playing,
      clear: () => { cells.forEach((m) => m.clear()); renderAll(); },
    };
  })();

  /* ---------- 双舞台：红框右侧长条按钮，整页向左滑进编曲界面 ----------
     同一套 DOM，只切换 .mode-2：红框换蓝框、舞台通栏、时间轴 + 音色条 + 琴键。
     进入时当前页向左滑出，编曲界面从右侧滑入；返回时方向相反。 */
  (() => {
    const app = document.querySelector('.app');
    const handle = $('#modeHandle');
    const textEl = $('#modeHandleText');
    const switchBtn = $('#modeSwitch');
    const switchText = $('#modeSwitchText');
    const backBtn = $('#stageBack');
    const backText = $('#stageBackText');
    if (!app || !handle) return;
    const OUT_MS = 340;
    const IN_MS = 470;
    let mode2 = false;
    let busy = false;

    const paint = () => {
      app.classList.toggle('mode-2', mode2);
      // 编曲界面开启时暂停背景循环动画（blob / 网格 / 扫描线），退出即恢复
      document.body.classList.toggle('lab-open', mode2);
      const label = mode2 ? '回到演奏页面' : '进入编曲界面';
      [handle, switchBtn].forEach((btn) => {
        if (!btn) return;
        btn.setAttribute('aria-pressed', mode2 ? 'true' : 'false');
        btn.title = label;
        btn.setAttribute('aria-label', label);
      });
      if (backBtn) {
        backBtn.setAttribute('aria-pressed', mode2 ? 'true' : 'false');
        backBtn.title = '回到演奏页面';
        backBtn.setAttribute('aria-label', '回到演奏页面');
      }
      if (textEl) textEl.textContent = mode2 ? '回到演奏页面' : '编曲界面';
      if (switchText) switchText.textContent = mode2 ? '回到演奏页面' : '编曲界面';
      if (backText) backText.textContent = '回到演奏页面';
    };

    const clearMotion = () => {
      app.classList.remove('view-out-right', 'view-out-left', 'view-in-left', 'view-in-right',
        'view-out-up', 'view-in-down', 'view-out-down', 'view-in-up');
    };

    const announce = () => {
      const mode = mode2 ? 2 : 1;
      document.dispatchEvent(new CustomEvent('nal:mode', { detail: { mode } }));
      // 舞台宽度和左右位置都变了，让吸入/漩涡模块重新量一次
      document.dispatchEvent(new CustomEvent('nal:swap'));
    };

    const go = (next) => {
      if (busy || next === mode2) return;
      // 切去编曲界面：把还在漩涡里飞/转的音符强制清掉，避免残影串到编曲页面
      if (next) {
        if (typeof Vortex !== 'undefined' && Vortex && typeof Vortex.setEnabled === 'function') {
          try { Vortex.setEnabled(false); } catch { /* ignore */ }
        }
        document.querySelectorAll('.flynote.run').forEach((el) => el.classList.remove('run'));
      } else {
        // 回到演奏页面：只有当前效果是「律动漩涡」时才恢复漩涡
        const fxTimeline = !!(window.NAL_FX && window.NAL_FX.effect === 'timeline');
        if (typeof Vortex !== 'undefined' && Vortex && typeof Vortex.setEnabled === 'function') {
          try { Vortex.setEnabled(!fxTimeline); } catch { /* ignore */ }
        }
      }
      // 编曲界面里没有自动演奏按钮，进入前先停下正在播放的曲目
      if (next && window.NAL_AUTOPLAY) {
        try {
          window.NAL_AUTOPLAY.stop();
          window.NAL_AUTOPLAY.closeMenu();
        } catch { /* ignore */ }
      }
      // 离开 / 进入编曲界面都先停掉音轨回放，避免切页后还有声音
      if (window.NAL_TIMELINE) {
        try { window.NAL_TIMELINE.stop(); } catch { /* ignore */ }
      }
      if (reduceMotion) {
        clearMotion();
        mode2 = next;
        paint();
        announce();
        return;
      }
      busy = true;
      clearMotion();
      // 横屏手机上按“上移进入编曲 / 下移回到演奏”的纵向转场，其它布局仍用左右滑动
      const land = window.matchMedia('(orientation: landscape) and (max-width: 1000px) and (max-height: 560px)').matches;
      const outCls = land ? (next ? 'view-out-up' : 'view-out-down') : (next ? 'view-out-left' : 'view-out-right');
      const inCls = land ? (next ? 'view-in-down' : 'view-in-up') : (next ? 'view-in-right' : 'view-in-left');
      app.classList.add(outCls);
      setTimeout(() => {
        mode2 = next;
        paint();
        app.classList.remove(outCls);
        void app.offsetWidth;
        app.classList.add(inCls);
        announce();
        setTimeout(() => {
          app.classList.remove(inCls);
          busy = false;
        }, IN_MS);
      }, OUT_MS);
    };

    handle.addEventListener('click', () => go(!mode2));
    if (backBtn) backBtn.addEventListener('click', () => go(false));
    if (switchBtn) switchBtn.addEventListener('click', () => go(!mode2));
  })();

  /* ---------- 横屏音量：只留一个小喇叭，点开后弹出滑块气泡 ---------- */
  (() => {
    const wrap = document.querySelector('.vol');
    const input = $('#volume');
    if (!wrap || !input) return;
    const LAND = window.matchMedia('(orientation: landscape) and (max-width: 1000px) and (max-height: 560px)');
    wrap.addEventListener('click', (e) => {
      if (!LAND.matches) return;
      if (e.target === input) return;
      e.preventDefault();
      wrap.classList.toggle('is-open');
    });
    document.addEventListener('pointerdown', (e) => {
      if (wrap.classList.contains('is-open') && !wrap.contains(e.target)) wrap.classList.remove('is-open');
    }, true);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') wrap.classList.remove('is-open');
    });
    const close = () => wrap.classList.remove('is-open');
    if (LAND.addEventListener) LAND.addEventListener('change', close);
    document.addEventListener('nal:mode', close);
  })();

  /* ---------- 横屏演奏页：音量键移到右上入口组（图片转简谱左侧），
     与入口按钮同风格；编曲页和竖屏放回 AUTO 右侧 ---------- */
  (() => {
    const wrap = document.querySelector('.vol');
    const cluster = document.querySelector('.auto-cluster');
    const tools = document.querySelector('.entry-tools');
    const app = document.querySelector('.app');
    if (!wrap || !cluster || !tools || !app) return;
    const mq = window.matchMedia('(orientation: landscape) and (max-width: 1000px) and (max-height: 560px)');
    const place = () => {
      const toTools = mq.matches && !app.classList.contains('mode-2');
      if (toTools) {
        if (wrap.parentElement !== tools) tools.insertBefore(wrap, tools.firstElementChild);
        wrap.classList.add('in-tools');
      } else {
        if (wrap.parentElement !== cluster) cluster.appendChild(wrap);
        wrap.classList.remove('in-tools');
      }
    };
    place();
    if (mq.addEventListener) mq.addEventListener('change', place);
    else if (mq.addListener) mq.addListener(place);
    document.addEventListener('nal:mode', place);
  })();

  /* ---------- 手机横屏：左右页对调 / 重演进场动画 ---------- */
  (() => {
    const app = document.querySelector('.app');
    const swapBtn = $('#splitSwap');
    const divider = $('#splitDivider');
    const replayBtn = $('#replayIntro');
    const LANDSCAPE = '(orientation: landscape) and (max-width: 1000px) and (max-height: 560px)';

    if (app && swapBtn) {
      const swap = () => {
        const swapped = app.classList.toggle('land-swap');
        swapBtn.setAttribute('aria-pressed', swapped ? 'true' : 'false');
        if (divider) {
          divider.classList.remove('is-pulse');
          void divider.offsetWidth;
          divider.classList.add('is-pulse');
        }
        // 让吸入模块知道页面左右换位了：重新量红框中心和裁剪区，
        // 已经在轨道上的琴键也会立刻跟着新位置转，而不是停留在旧的一侧。
        document.dispatchEvent(new CustomEvent('nal:swap'));
      };
      swapBtn.addEventListener('click', swap);
    }

    // 点左上角重演：开场动画由原按钮负责，这里再重跑横屏各功能块的进场动画
    if (replayBtn) {
      replayBtn.addEventListener('click', () => {
        if (!app || !window.matchMedia(LANDSCAPE).matches) return;
        app.classList.add('land-anim-off');
        void app.offsetWidth;
        app.classList.remove('land-anim-off');
      });
    }
  })();

  /* ---------- 锁定双击放大：连点空白区域不再缩放页面 ----------
     琴键本身是按钮，连续快速弹奏照常发声，不受影响。 */
  (() => {
    let lastTap = 0;
    document.addEventListener('touchend', (e) => {
      const now = performance.now();
      const t = e.target;
      const onControl = t && t.closest && t.closest('button, a, input, select, textarea, label, [role="button"]');
      if (!onControl && now - lastTap < 300) e.preventDefault();
      lastTap = now;
    }, { passive: false });
  })();

  /* ---------- 页面隐藏/关闭：释放采样 PCM，回来时按需重新加载 ---------- */
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      try { AudioEngine.releaseVoices(); } catch { /* ignore */ }
      try { AudioEngine.releaseAll(); } catch { /* ignore */ }
    }
  });
  window.addEventListener('pagehide', () => {
    try { AudioEngine.releaseVoices(); } catch { /* ignore */ }
    try { AudioEngine.releaseAll(); } catch { /* ignore */ }
  });

  /* ---------- 音频解锁：每次交互都确保上下文在运行 ----------
     浏览器可能因自动播放策略、切后台、来电等把 AudioContext 挂起；
     这里在 pointerdown / touchstart / keydown / click 上都尝试恢复，
     并用一次静音 buffer 完成 iOS 的解锁。 */
  const unlockAudio = () => {
    const eng = AudioEngine;
    if (eng.failed) { setStatus('音频不可用', 'off'); return; }
    if (eng.ctx && eng.ctx.state === 'running' && eng.unlocked) return;
    const ctx = eng.ensure();
    if (!ctx) { if (eng.failed) setStatus('音频不可用', 'off'); return; }
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    if (!eng.unlocked) {
      try {
        const buf = ctx.createBuffer(1, 1, ctx.sampleRate);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        src.start(0);
        eng.unlocked = true;
      } catch { /* 解锁失败则等下个手势 */ }
    }
  };
  window.addEventListener('pointerdown', unlockAudio, { capture: true, passive: true });
  window.addEventListener('touchstart', unlockAudio, { capture: true, passive: true });
  window.addEventListener('keydown', unlockAudio, { capture: true });
  window.addEventListener('click', unlockAudio, { capture: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) unlockAudio(); });

  /* ---------- 启动 ---------- */
  render(state.texts);
  (async () => {
    const ok = await loadTexts();
    // 本机已有口令时静默验证，回来就能直接编辑
    const stored = localStorage.getItem(PASS_KEY);
    if (ok && stored) {
      try {
        await api('/api/verify', { method: 'POST', body: JSON.stringify({ passphrase: stored }) });
        state.unlocked = true;
      } catch {
        state.unlocked = false;
        try { localStorage.removeItem(PASS_KEY); } catch { /* ignore */ }
      }
    }
  })();
})();
