/* ============================================================
   开场前置动画 · 声波凝聚成环 → 非线性切换进应用页面
   时间轴（秒）：
     0.45 – 1.48   水平信号线展开
     1.43 – 2.05   环形主体揭示
     1.65 / 3.55   两次低频冲击（震波 + 闪白 + 抖动 + 扫描故障）
     3.52 – 4.75   粒子迸发
     4.25 – 5.10   最终推进（easeIn 加速冲向镜头）
     4.58          交棒：应用页面开始非线性入场（两层重叠播放）
     5.02 – 5.65   画布淡出，开场层移除
   ============================================================ */
(() => {
  'use strict';

  const root = document.getElementById('intro');
  if (!root) return;

  const canvas = document.getElementById('introStage');
  const ctx = canvas.getContext('2d');
  const flash = document.getElementById('introFlash');
  const ui = document.getElementById('introUi');
  const statusEl = document.getElementById('introStatus');
  const numberEl = document.getElementById('introNumber');
  const progressEl = document.getElementById('introProgress');
  const skipBtn = document.getElementById('introSkip');
  const soundBtn = document.getElementById('introSound');
  const soundLabel = document.getElementById('introSoundLabel');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  /* ---------- 与本站一致的霓虹配色 ---------- */
  const CYAN = '34,224,255';      // #22e0ff
  const PINK = '255,95,210';      // #ff5fd2
  const VIOLET = '168,107,255';   // #a86bff
  const BG = '#04060e';

  const DURATION = 5.65;
  const HANDOFF = 4.58;

  let width = 0, height = 0, dpr = 1;
  let startTime = 0, rafId = 0, removeTimer = 0, lastFrame = 0;
  let finished = false, handed = false;
  let firstHit = false, secondHit = false;
  let audioContext = null, soundOn = false;

  // 开场动画移动端与桌面端一致（用户要求暂不削弱）
  const PARTICLE_COUNT = 120;
  const particles = Array.from({ length: PARTICLE_COUNT }, (_, i) => ({
    angle: (i / PARTICLE_COUNT) * Math.PI * 2 + Math.random() * 0.16,
    velocity: 0.45 + Math.random() * 1.15,
    length: 4 + Math.random() * 42,
    size: 0.35 + Math.random() * 1.35,
    delay: Math.random() * 0.17,
    color: i % 7 === 0 ? PINK : (i % 11 === 0 ? VIOLET : CYAN),
  }));

  /* ---------- 缓动：全部非线性 ---------- */
  const clamp = (v, min = 0, max = 1) => Math.max(min, Math.min(max, v));
  const progress = (t, start, end) => clamp((t - start) / (end - start));
  const easeOut = (p) => 1 - Math.pow(1 - p, 4);
  const easeInOut = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
  const easeIn = (p) => p * p * p;

  const api = {
    pending: true,
    skip: () => finishIntro(),
  };
  window.NAL_INTRO = api;

  /* ============================================================
     画布尺寸
     ============================================================ */
  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /* ============================================================
     开场音效（仅在用户点开声音后创建，避免自动播放被拦截）
     ============================================================ */
  function ensureAudio() {
    if (!audioContext) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return;
      try { audioContext = new Ctor(); } catch { audioContext = null; return; }
    }
    if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
  }

  function bassHit(power = 1) {
    if (!soundOn || !audioContext) return;
    const now = audioContext.currentTime;
    const master = audioContext.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(0.5 * power, now + 0.012);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 1.15);
    master.connect(audioContext.destination);

    const osc = audioContext.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(105, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.75);
    osc.connect(master);
    osc.start(now);
    osc.stop(now + 1.2);

    const buffer = audioContext.createBuffer(1, Math.floor(audioContext.sampleRate * 0.32), audioContext.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 2);
    const noise = audioContext.createBufferSource();
    noise.buffer = buffer;
    const filter = audioContext.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1500, now);
    filter.frequency.exponentialRampToValueAtTime(90, now + 0.3);
    const noiseGain = audioContext.createGain();
    noiseGain.gain.setValueAtTime(0.2 * power, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);
    noise.connect(filter); filter.connect(noiseGain); noiseGain.connect(audioContext.destination);
    noise.start(now);
  }

  function blip() {
    if (!soundOn || !audioContext) return;
    const now = audioContext.currentTime;
    const osc = audioContext.createOscillator();
    const gain = audioContext.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(840, now + 0.08);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);
    osc.connect(gain); gain.connect(audioContext.destination);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  /* ============================================================
     绘制
     ============================================================ */
  function drawWave(cx, cy, radius, t, intensity, alpha = 1) {
    const span = Math.min(radius * 1.72, width * 0.37);
    const points = Math.max(100, Math.floor(span / 2));
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.beginPath();
    for (let i = 0; i <= points; i++) {
      const p = i / points;
      const x = cx - span / 2 + p * span;
      const envelope = Math.pow(Math.sin(p * Math.PI), 0.65);
      const signal = Math.sin(p * 77 + t * 6) * 0.46 + Math.sin(p * 149 - t * 9) * 0.26 + Math.sin(p * 241 + t * 4) * 0.13;
      const spike = Math.sin(p * 37 + t * 3) * Math.sin(p * 19) * 0.36;
      const y = cy + (signal + spike) * envelope * radius * 0.21 * intensity;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = `rgba(226,250,255,${0.85 * alpha})`;
    ctx.lineWidth = 1;
    ctx.shadowBlur = 6;
    ctx.shadowColor = `rgba(${CYAN},.8)`;
    ctx.stroke();
    ctx.restore();
  }

  function drawRing(cx, cy, baseRadius, t, reveal, finalZoom) {
    const ringScale = (0.12 + 0.88 * easeOut(reveal)) * finalZoom;
    const radius = baseRadius * ringScale;
    const alpha = clamp(reveal * 1.4) * clamp((5.25 - t) / 0.55);
    const rotation = t * 0.31;
    const beat = Math.max(0, 1 - (t - 3.55) * 3.5);
    const breathe = 1 + Math.sin(t * 3.2) * 0.008 + beat * 0.035;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(breathe, breathe);
    ctx.globalAlpha = alpha;

    const glass = ctx.createRadialGradient(-radius * 0.22, -radius * 0.28, radius * 0.03, 0, 0, radius);
    glass.addColorStop(0, `rgba(${CYAN},.05)`);
    glass.addColorStop(0.62, 'rgba(4,6,14,.04)');
    glass.addColorStop(0.9, `rgba(${VIOLET},.09)`);
    glass.addColorStop(1, 'rgba(214,240,255,.15)');
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.93, 0, Math.PI * 2);
    ctx.fillStyle = glass;
    ctx.fill();

    ctx.lineWidth = Math.max(1, radius * 0.009);
    ctx.strokeStyle = 'rgba(206,228,255,.26)';
    ctx.shadowBlur = 5;
    ctx.shadowColor = `rgba(${CYAN},.28)`;
    ctx.stroke();

    ctx.save();
    ctx.rotate(rotation);
    ctx.globalCompositeOperation = 'lighter';

    const arcs = [
      { start: -2.91, end: 0.74, color: CYAN, width: 0.019, blur: 14 },
      { start: 0.55, end: 1.46, color: PINK, width: 0.016, blur: 13 },
      { start: -2.2, end: -0.95, color: VIOLET, width: 0.006, blur: 8 },
    ];

    arcs.forEach((arc, index) => {
      const localReveal = clamp(reveal * 1.35 - index * 0.12);
      ctx.beginPath();
      ctx.arc(0, 0, radius * (1 + index * 0.006), arc.start, arc.start + (arc.end - arc.start) * localReveal);
      ctx.strokeStyle = `rgba(${arc.color},${index === 2 ? 0.6 : 0.92})`;
      ctx.lineWidth = Math.max(1, radius * arc.width);
      ctx.shadowBlur = arc.blur + beat * 16;
      ctx.shadowColor = `rgba(${arc.color},.95)`;
      ctx.stroke();
    });
    ctx.restore();

    // 冲击瞬间的色散双影
    const chroma = Math.max(0, 1 - Math.abs(t - 1.65) * 8) + Math.max(0, 1 - Math.abs(t - 3.55) * 6);
    if (chroma > 0) {
      ctx.globalCompositeOperation = 'lighter';
      [-1, 1].forEach((direction) => {
        ctx.beginPath();
        ctx.arc(direction * chroma * 9, 0, radius * 0.96, rotation, rotation + Math.PI * 1.65);
        ctx.strokeStyle = direction < 0 ? `rgba(${CYAN},${chroma * 0.55})` : `rgba(${PINK},${chroma * 0.55})`;
        ctx.lineWidth = 2;
        ctx.shadowBlur = 0;
        ctx.stroke();
      });
    }

    drawWave(0, 0, radius, t, 1 + beat * 1.6, alpha);
    ctx.restore();
  }

  function drawShockwave(cx, cy, baseRadius, t, hitTime, strength = 1) {
    const p = progress(t, hitTime, hitTime + 1.15);
    if (p <= 0 || p >= 1) return;
    const eased = easeOut(p);
    const radius = baseRadius * (0.18 + eased * 3.9);
    const alpha = Math.pow(1 - p, 2) * 0.68 * strength;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(214,246,255,${alpha})`;
    ctx.lineWidth = Math.max(0.5, 2.2 * (1 - p));
    ctx.shadowBlur = 12;
    ctx.shadowColor = `rgba(${CYAN},.65)`;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.84, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(${PINK},${alpha * 0.38})`;
    ctx.lineWidth = 0.7;
    ctx.stroke();
    ctx.restore();
  }

  function drawParticles(cx, cy, baseRadius, t) {
    const globalP = progress(t, 3.52, 4.75);
    if (globalP <= 0 || globalP >= 1) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    particles.forEach((particle) => {
      const p = progress(globalP, particle.delay, 1);
      if (p <= 0 || p >= 1) return;
      const distance = baseRadius * (0.77 + easeOut(p) * particle.velocity * 2.25);
      const x = cx + Math.cos(particle.angle) * distance;
      const y = cy + Math.sin(particle.angle) * distance;
      const tail = particle.length * (1 - p) * particle.velocity;
      const alpha = Math.sin(p * Math.PI) * 0.66;
      ctx.beginPath();
      ctx.moveTo(x - Math.cos(particle.angle) * tail, y - Math.sin(particle.angle) * tail);
      ctx.lineTo(x, y);
      ctx.strokeStyle = `rgba(${particle.color},${alpha})`;
      ctx.lineWidth = particle.size;
      ctx.stroke();
    });
    ctx.restore();
  }

  function drawScanGlitch(t) {
    const hit = Math.max(0, 1 - Math.abs(t - 1.65) * 7) + Math.max(0, 1 - Math.abs(t - 3.55) * 5);
    if (hit <= 0.02) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 13; i++) {
      const y = Math.random() * height;
      const w = (30 + Math.random() * width * 0.35) * hit;
      const x = Math.random() * Math.max(1, width - w);
      ctx.fillStyle = i % 4 === 0
        ? `rgba(${PINK},${Math.random() * 0.11 * hit})`
        : `rgba(${CYAN},${Math.random() * 0.13 * hit})`;
      ctx.fillRect(x, y, w, Math.random() > 0.8 ? 2 : 1);
    }
    ctx.restore();
  }

  /* 交棒瞬间从环心冲出的光圈，把视线交给下面的页面 */
  function drawHandoffBurst(cx, cy, t) {
    const p = progress(t, HANDOFF - 0.1, DURATION);
    if (p <= 0) return;
    const eased = easeOut(p);
    const radius = Math.min(width, height) * (0.1 + eased * 1.5);
    const alpha = Math.pow(1 - p, 1.6) * 0.5;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(${VIOLET},${alpha})`;
    ctx.lineWidth = Math.max(0.6, 3 * (1 - p));
    ctx.shadowBlur = 16;
    ctx.shadowColor = `rgba(${CYAN},.6)`;
    ctx.stroke();
    ctx.restore();
  }

  function updateInterface(t) {
    const p = clamp(t / 4.85);
    const number = String(Math.min(100, Math.floor(p * 100))).padStart(3, '0');
    if (numberEl.textContent !== number) numberEl.textContent = number;
    progressEl.style.transform = `scaleX(${p})`;
    let status = '进入音符实验室';
    if (t < 0.75) status = '正在聆听虚空';
    else if (t < 1.65) status = '捕捉频率信号';
    else if (t < 3.45) status = '生成视觉波形';
    else if (t < 4.35) status = '声音与画面同步';
    if (statusEl.textContent !== status) statusEl.textContent = status;
  }

  /* ============================================================
     主循环
     ============================================================ */
  function render(now) {
    if (finished) return;
    // 开场统一控制在 ~30fps：观感依然流畅，移动端与桌面端一致
    if (now - lastFrame < 30) {
      rafId = requestAnimationFrame(render);
      return;
    }
    lastFrame = now;
    const t = (now - startTime) / 1000;
    const cx = width * 0.5;
    const cy = height * 0.5;
    const baseRadius = Math.min(width, height) * 0.33;
    const reveal = progress(t, 1.43, 2.05);
    const finalZoom = 1 + easeIn(progress(t, 4.25, 5.1)) * 4.5;
    const hit1 = Math.max(0, 1 - Math.abs(t - 1.65) * 7);
    const hit2 = Math.max(0, 1 - Math.abs(t - 3.55) * 5);
    const shake = (hit1 * 5 + hit2 * 12) * (Math.random() - 0.5);

    if (t >= 1.65 && !firstHit) { firstHit = true; bassHit(0.62); }
    if (t >= 3.55 && !secondHit) { secondHit = true; bassHit(1); }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, width, height);
    ctx.save();
    ctx.translate(shake, shake * 0.55);

    const lineP = easeInOut(progress(t, 0.45, 1.48));
    if (lineP > 0 && t < 4.7) {
      const span = width * 1.05 * lineP;
      const x = cx - span / 2;
      const gradient = ctx.createLinearGradient(x, 0, x + span, 0);
      gradient.addColorStop(0, `rgba(${CYAN},0)`);
      gradient.addColorStop(0.28, `rgba(${CYAN},.35)`);
      gradient.addColorStop(0.5, 'rgba(255,255,255,.85)');
      gradient.addColorStop(0.72, `rgba(${PINK},.3)`);
      gradient.addColorStop(1, `rgba(${PINK},0)`);
      ctx.beginPath();
      ctx.moveTo(x, cy);
      ctx.lineTo(x + span, cy);
      ctx.strokeStyle = gradient;
      ctx.lineWidth = 0.7;
      ctx.globalAlpha = clamp((4.7 - t) / 0.5);
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (t > 0.85 && t < 1.65) drawWave(cx, cy, baseRadius * 1.4, t, progress(t, 0.85, 1.5) * 1.25, 0.8);
    }

    if (reveal > 0) drawRing(cx, cy, baseRadius, t, reveal, finalZoom);
    drawShockwave(cx, cy, baseRadius, t, 1.65, 0.7);
    drawShockwave(cx, cy, baseRadius, t, 3.55, 1);
    drawParticles(cx, cy, baseRadius, t);
    drawHandoffBurst(cx, cy, t);
    drawScanGlitch(t);
    ctx.restore();

    const flashPower = Math.max(hit1 * 0.24, hit2 * 0.62);
    flash.style.opacity = String(flashPower);
    updateInterface(t);

    // 交棒：应用页面在开场层淡出之前就开始入场（重叠式非线性切换）
    if (t >= HANDOFF) handoff();
    if (t >= 4.72) {
      ui.classList.add('is-hidden');
      skipBtn.classList.add('is-hidden');
    }
    if (t >= 5.02) canvas.style.opacity = String(1 - progress(t, 5.02, DURATION));

    if (t >= DURATION) finishIntro();
    else rafId = requestAnimationFrame(render);
  }

  /* ============================================================
     交棒 / 结束 / 重播
     ============================================================ */
  function handoff() {
    if (handed) return;
    handed = true;
    api.pending = false;
    document.body.classList.remove('intro-pending');
    document.body.classList.add('intro-out');
    document.dispatchEvent(new CustomEvent('nal:intro-handoff'));
  }

  function finishIntro() {
    if (finished && handed) return;
    finished = true;
    cancelAnimationFrame(rafId);
    handoff();
    ui.classList.add('is-hidden');
    skipBtn.classList.add('is-hidden');
    flash.style.opacity = '0';
    canvas.style.opacity = '0';
    root.classList.add('is-out');
    root.setAttribute('aria-hidden', 'true');
    clearTimeout(removeTimer);
    removeTimer = window.setTimeout(() => {
      root.classList.add('is-gone');
      // 开场是整屏画布（约 8~11MB）：退场后立刻释放 backing store，
      // 之后重播时 resize() 会重新分配，不影响再次播放。
      canvas.width = 0;
      canvas.height = 0;
      if (audioContext && audioContext.state !== 'closed') audioContext.close().catch(() => {});
      teardownIntro();
      // 退场后把开场层和遗留监听彻底移除，避免隐藏节点/闭包常驻
      if (root.isConnected) root.remove();
    }, 1200);
  }

  function startIntro() {
    cancelAnimationFrame(rafId);
    clearTimeout(removeTimer); // 上一次退场的移除定时器不能打断这次重播
    finished = false;
    handed = false;
    firstHit = false;
    secondHit = false;
    api.pending = true;

    document.body.classList.add('intro-pending');
    document.body.classList.remove('intro-out');
    window.scrollTo(0, 0); // 重播时回到顶部，入场动画才完整
    document.dispatchEvent(new CustomEvent('nal:intro-restart'));

    root.classList.remove('is-out', 'is-gone');
    root.removeAttribute('aria-hidden');
    ui.classList.remove('is-hidden');
    skipBtn.classList.remove('is-hidden');
    canvas.style.display = 'block';
    canvas.style.opacity = '1';
    flash.style.opacity = '0';
    progressEl.style.transform = 'scaleX(0)';
    numberEl.textContent = '000';
    statusEl.textContent = '正在聆听虚空';

    resize();
    void root.offsetWidth; // 强制回流，确保过渡从头开始
    startTime = performance.now();
    lastFrame = 0;
    rafId = requestAnimationFrame(render);
  }

  /* ============================================================
     交互
     ============================================================ */
  if (soundBtn) {
    soundBtn.addEventListener('click', () => {
      soundOn = !soundOn;
      if (soundOn) { ensureAudio(); blip(); }
      soundBtn.classList.toggle('is-on', soundOn);
      soundBtn.setAttribute('aria-pressed', String(soundOn));
      if (soundLabel) soundLabel.textContent = soundOn ? '声音 开' : '声音 关';
    });
  }

  if (skipBtn) {
    skipBtn.addEventListener('click', () => finishIntro());
  }

  // 空格 / 回车 / Esc 也能跳过
  function onIntroKey(e) {
    if (finished || !api.pending) return;
    if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') {
      if (document.activeElement === soundBtn) return;
      e.preventDefault();
      finishIntro();
    }
  }
  function onIntroResize() { if (!finished) resize(); }
  function onIntroVisibility() {
    if (!document.hidden && !finished && performance.now() - startTime > DURATION * 1000) finishIntro();
  }
  function teardownIntro() {
    window.removeEventListener('keydown', onIntroKey);
    window.removeEventListener('resize', onIntroResize);
    document.removeEventListener('visibilitychange', onIntroVisibility);
    if (window.NAL_INTRO === api) window.NAL_INTRO = null;
  }
  window.addEventListener('keydown', onIntroKey);
  window.addEventListener('resize', onIntroResize);
  document.addEventListener('visibilitychange', onIntroVisibility);

  /* ---------- 启动 ---------- */
  // 设置里开启「跳过开场动画」后，本机永久记住：直接进页面，连画布都不分配
  let skipIntroSetting = false;
  try { skipIntroSetting = localStorage.getItem('nal.skipIntro') === '1'; } catch { /* 存储不可用 */ }
  if (reduced.matches || skipIntroSetting) {
    // 尊重系统的「减少动态效果」，或用户主动跳过：直接进页面
    finished = true;
    api.pending = false;
    document.body.classList.remove('intro-pending');
    root.classList.add('is-out', 'is-gone');
    root.setAttribute('aria-hidden', 'true');
    document.dispatchEvent(new CustomEvent('nal:intro-handoff'));
    teardownIntro();
    if (root.isConnected) root.remove();
  } else {
    resize();
    startIntro();
  }
})();
