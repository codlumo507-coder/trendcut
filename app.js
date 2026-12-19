/* TrendCut — browser-only AI + manual trend editor */
(() => {
'use strict';

const QS = new URLSearchParams(location.search);
window.addEventListener('error', (e) => {
  if (!QS.get('debug')) return;
  const d = document.getElementById('jserr') || document.body.appendChild(Object.assign(document.createElement('div'), { id: 'jserr' }));
  d.style.cssText = 'position:fixed;bottom:0;left:0;right:0;background:#c00;color:#fff;font:12px monospace;padding:6px;z-index:9999;white-space:pre-wrap';
  d.textContent = 'JS: ' + e.message + ' @' + (e.lineno || '');
});
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const cv = $('#cv');
const ctx = cv.getContext('2d');
const W = cv.width, H = cv.height;

const CAP_STYLES = {
  yellow: { accent: '#FFD54A', text: '#FFFFFF', bg: 'rgba(0,0,0,.58)', glow: '#FFD54A' },
  white:  { accent: '#FFFFFF', text: '#FFFFFF', bg: 'rgba(0,0,0,.42)', glow: '#FFFFFF' },
  red:    { accent: '#FF4B3E', text: '#FFFFFF', bg: 'rgba(10,0,0,.62)', glow: '#FF4B3E' },
  lime:   { accent: '#B8FF3C', text: '#FFFFFF', bg: 'rgba(0,8,0,.58)', glow: '#B8FF3C' }
};
const FILTERS = {
  none: { label: 'بدون', css: 'none', tint: null },
  warm: { label: 'ساخن', css: 'saturate(1.18) contrast(1.06) sepia(.12) brightness(1.03)', tint: 'rgba(255,150,40,.10)' },
  cool: { label: 'بارد', css: 'saturate(1.05) contrast(1.10) hue-rotate(-8deg) brightness(.98)', tint: 'rgba(40,120,255,.12)' },
  film: { label: 'فيلم', css: 'saturate(.86) contrast(1.20) sepia(.16)', tint: 'rgba(255,200,120,.10)' },
  bw:   { label: 'أبيض وأسود', css: 'grayscale(1) contrast(1.14)', tint: null },
  neon: { label: 'نيون', css: 'saturate(1.55) contrast(1.12) hue-rotate(14deg)', tint: 'rgba(255,0,170,.10)' }
};
const TRANS = { none: 'بدون', flash: 'فلاش', slide: 'سلايد', zoom: 'زوم', dip: 'ديب' };
const SPEEDS = [0.5, 1, 1.5, 2];

const state = {
  medias: [], clips: [], effects: [], texts: [],
  captions: [], hook: '', hookUntil: 2.8,
  preset: 'yellow', grade: 'warm', sizeMult: 1, zoom: true,
  sel: null, outTime: 0, outDur: 0, playing: false,
  exporting: false, recorder: null, chunks: [],
  lastPlan: null, lastPlanKey: '', lastPlanAt: 0,
  textPos: 'mid', textAnim: 'pop',
  audio: { muted: false, volume: 1 },
  crop: 'native', adjust: { b: 1, c: 1 }, capPos: 'bottom',
  fadeIn: 0, fadeOut: 0
};

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fmt = (t) => { t = Math.max(0, t || 0); const m = Math.floor(t / 60), s = Math.floor(t % 60); return `${m}:${String(s).padStart(2, '0')}`; };
const setStatus = (el, text, kind) => { if (!el) return; el.textContent = text || ''; el.className = 'status' + (kind ? ' ' + kind : ''); };

/* ---------------- media ---------------- */
let mid = 0, cid = 0;

async function addFiles(files, opts = {}) {
  const list = [...files];
  for (const f of list) {
    const el = document.createElement('video');
    el.playsInline = true; el.preload = 'auto'; el.muted = false; el.crossOrigin = 'anonymous';
    el.src = URL.createObjectURL(f);
    el.style.cssText = 'position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;left:-9px;top:-9px';
    document.body.appendChild(el);
    await new Promise((res) => { el.onloadedmetadata = res; el.onerror = res; setTimeout(res, 8000); });
    const dur = isFinite(el.duration) ? el.duration : 0;
    if (!dur) continue;
    const m = { id: 'm' + (++mid), el, name: f.name, dur, thumb: null };
    state.medias.push(m);
    state.clips.push({ id: 'c' + (++cid), mediaId: m.id, start: tlEnd(), in: 0, out: dur, speed: 1, filter: 'none', transition: 'none' });
    makeThumb(m);
    computePeaks(m);
  }
  if (!state.clips.length) return;
  state.sel = state.clips[state.clips.length - 1].id;
  if (audioCtx) wireMedia(state.medias[state.medias.length - 1]);
  recompute(); renderAll(); showStudio();
}

function makeThumb(m) {
  const el = m.el;
  let tries = 0;
  const grab = () => {
    try {
      const c = document.createElement('canvas'); c.width = 108; c.height = 192;
      const x = c.getContext('2d');
      const s = Math.max(c.width / el.videoWidth, c.height / el.videoHeight);
      x.drawImage(el, (c.width - el.videoWidth * s) / 2, (c.height - el.videoHeight * s) / 2, el.videoWidth * s, el.videoHeight * s);
      m.thumb = c.toDataURL('image/jpeg', 0.6);
      renderTimeline();
    } catch (e) {}
  };
  const t = Math.min(0.4, (m.dur || 1) / 3);
  try { el.currentTime = t; } catch (e) {}
  const wait = () => {
    if (el.readyState >= 2 && el.videoWidth) return grab();
    if (tries++ > 40) return;
    setTimeout(wait, 150);
  };
  wait();
}

function mediaOf(clip) { return state.medias.find((m) => m.id === clip.mediaId); }
const clipDur = (c) => (c.freeze ? Math.max(0.2, c.dur || 1) : Math.max(0.1, (c.out - c.in) / c.speed));
const clipById = (id) => state.clips.find((c) => c.id === id);

function tlEnd() {
  let m = 0;
  for (const c of state.clips) m = Math.max(m, (c.start || 0) + clipDur(c));
  return m;
}
function tlDur() {
  let m = tlEnd();
  for (const t of state.texts) m = Math.max(m, t.t + t.dur);
  for (const e of state.effects) m = Math.max(m, e.t + e.dur);
  return Math.max(1, m);
}
function recompute() {
  state.outDur = tlDur();
  const t = $('#tAll'); if (t) t.textContent = fmt(state.outDur);
  if (typeof tlRender === 'function') tlRender();
}

function clipAt(t) {
  for (const c of state.clips) {
    const d = clipDur(c);
    if (t >= c.start && t < c.start + d) {
      const local = t - c.start;
      const srcT = c.freeze ? (c.srcT || c.in) : (c.reverse ? Math.max(c.in, c.out - local * c.speed) : c.in + local * c.speed);
      return { clip: c, local, srcT, dur: d };
    }
  }
  return null;
}

/* ---------------- audio graph ---------------- */
let audioCtx = null, audioDest = null;
function ensureAudio() {
  if (audioCtx) { if (audioCtx.state === 'suspended') audioCtx.resume(); return; }
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    audioDest = audioCtx.createMediaStreamDestination();
    state.medias.forEach(wireMedia);
  } catch (e) {}
}
function wireMedia(m) {
  if (!audioCtx || m.wired) return;
  try {
    m.node = audioCtx.createMediaElementSource(m.el);
    m.gain = audioCtx.createGain();
    m.gain.gain.value = 0;
    m.node.connect(m.gain);
    m.gain.connect(audioDest);
    m.gain.connect(audioCtx.destination);
    m.wired = true;
  } catch (e) {}
}

/* ---------------- playback ---------------- */
function clipGain(c) {
  if (state.audio.muted) return 0;
  if (!c) return state.audio.volume;
  if (c.muted) return 0;
  const v = (c.volume == null ? 1 : c.volume) * state.audio.volume;
  return clamp(v, 0, 2);
}

function ensureActive(m, srcT, playing, speed, clip) {
  state.medias.forEach((x) => {
    if (x !== m) {
      if (!x.el.paused) x.el.pause();
      if (x.gain) x.gain.gain.value = 0;
    }
  });
  if (m.gain) m.gain.gain.value = clipGain(clip);
  const el = m.el;
  el.playbackRate = clamp(speed || 1, 0.25, 4);
  const drift = Math.abs(el.currentTime - srcT);
  if (!playing) {
    if (!el.paused) el.pause();
    if (drift > 0.06) el.currentTime = srcT;
    return;
  }
  if (drift > 0.28) el.currentTime = srcT;
  if (el.paused) { const p = el.play(); if (p && p.catch) p.catch(() => { el.muted = true; el.play().catch(() => {}); }); }
}

function play() {
  if (!state.clips.length || state.exporting) return;
  ensureAudio();
  if (state.outTime >= state.outDur - 0.05) state.outTime = 0;
  state.playing = true;
  $('#playBtn').textContent = '❚❚';
  const e = $('#stageEmpty'); if (e) e.style.display = 'none';
}
function pause() {
  state.playing = false;
  state.medias.forEach((m) => { if (!m.el.paused) m.el.pause(); });
  $('#playBtn').textContent = '▶';
}
$('#playBtn').addEventListener('click', () => (state.playing ? pause() : play()));

const scrub = $('#scrub');
scrub.addEventListener('input', () => {
  const t = (scrub.value / 1000) * state.outDur;
  state.outTime = t;
  if (!state.playing) draw(t);
});

let lastTs = 0;
function tick(ts) {
  requestAnimationFrame(tick);
  const dt = lastTs ? Math.min(0.12, (ts - lastTs) / 1000) : 0;
  lastTs = ts;
  if (state.playing) {
    state.outTime += dt;
    if (state.outTime >= state.outDur) {
      state.outTime = state.outDur;
      pause();
      if (state.recorder && state.recorder.state === 'recording') setTimeout(() => state.recorder.stop(), 250);
    }
    if (typeof tlFollow === 'function') tlFollow();
    scrub.value = Math.round((state.outTime / (state.outDur || 1)) * 1000);
    scrub.style.setProperty('--p', (state.outTime / (state.outDur || 1)) * 100 + '%');
    $('#tNow').textContent = fmt(state.outTime);
  }
  draw(state.outTime);
}

/* ---------------- drawing ---------------- */
const supportsFilter = (() => {
  try { const c = document.createElement('canvas').getContext('2d'); c.filter = 'blur(1px)'; return c.filter !== 'none'; }
  catch (e) { return false; }
})();

function zoomAt(t, hit) {
  if (!state.zoom) return 1;
  const cap = activeCaption(t);
  if (!cap) return 1;
  const p = (t - cap.start) / Math.max(0.2, cap.end - cap.start);
  return 1 + 0.07 * Math.sin(clamp(p, 0, 1) * Math.PI);
}
function activeCaption(t) {
  for (const c of state.captions) if (t >= c.start && t < c.end) return c;
  return null;
}
function activeEffect(t, type) {
  return state.effects.find((e) => e.type === type && t >= e.t && t < e.t + e.dur);
}

function draw(t) {
  const hit = clipAt(t);
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#141416'); bg.addColorStop(1, '#0B0B0C');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

  if (hit) {
    const m = mediaOf(hit.clip);
    if (m) {
      ensureActive(m, hit.srcT, hit.clip.freeze ? false : state.playing, hit.clip.speed, hit.clip);
      drawFrame(m, hit, t);
    }
  }

  drawEffects(t);
  drawTransition(hit, t);
  drawHook(t);
  drawTexts(t);
  drawCaption(t);
  drawFade(t);
  drawProgress(t);
  drawMark();
  ctx.restore();
}

/* fade in / fade out over black, burned into the export too */
function drawFade(t) {
  const fin = state.fadeIn || 0, fout = state.fadeOut || 0;
  if (fin > 0 && t < fin) {
    ctx.save(); ctx.globalAlpha = clamp(1 - t / fin, 0, 1); ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H); ctx.restore();
  }
  const d = state.outDur || 0;
  if (fout > 0 && t > d - fout) {
    ctx.save(); ctx.globalAlpha = clamp((t - (d - fout)) / fout, 0, 1); ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H); ctx.restore();
  }
}

function cropRect() {
  const c = state.crop || 'native';
  if (c === 'native') return { x: 0, y: 0, w: W, h: H };
  const [aw, ah] = c.split(':').map(Number);
  const target = (aw || 9) / (ah || 16);
  let w = W, h = H;
  if (W / H > target) w = H * target; else h = W / target;
  return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}

function drawFrame(m, hit, t) {
  const el = m.el;
  if (!el.videoWidth) return;
  const shake = activeEffect(t, 'shake');
  const z = zoomAt(t, hit);
  const R = cropRect();
  const rot = ((hit.clip.rotate || 0) % 360 + 360) % 360;
  ctx.save();
  if (R.w !== W || R.h !== H) { ctx.beginPath(); ctx.rect(R.x, R.y, R.w, R.h); ctx.clip(); }
  ctx.translate(R.x + R.w / 2, R.y + R.h / 2);
  if (rot) ctx.rotate((rot * Math.PI) / 180);
  const swap = rot % 180 !== 0;
  const boxW = swap ? R.h : R.w, boxH = swap ? R.w : R.h;
  let scale = Math.max(boxW / el.videoWidth, boxH / el.videoHeight) * z;
  if (shake) {
    const p = (t - shake.t) / shake.dur;
    const amp = 22 * (1 - p);
    ctx.translate((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp);
    scale *= 1.06;
  }
  const dw = el.videoWidth * scale, dh = el.videoHeight * scale;
  const f = FILTERS[hit.clip.filter] || FILTERS.none;
  const adj = state.adjust || { b: 1, c: 1 };
  const extra = (adj.b !== 1 ? ` brightness(${adj.b})` : '') + (adj.c !== 1 ? ` contrast(${adj.c})` : '');
  if (supportsFilter) ctx.filter = (f.css === 'none' ? 'none' : f.css) + extra;
  try { ctx.drawImage(el, -dw / 2, -dh / 2, dw, dh); } catch (e) {}
  if (supportsFilter) ctx.filter = 'none';
  if (f.tint) {
    ctx.globalCompositeOperation = 'soft-light';
    ctx.fillStyle = f.tint; ctx.fillRect(-W, -H, W * 2, H * 2);
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.restore();

  const vig = ctx.createRadialGradient(W / 2, H / 2, H * 0.32, W / 2, H / 2, H * 0.72);
  vig.addColorStop(0, 'rgba(0,0,0,0)'); vig.addColorStop(1, 'rgba(0,0,0,.40)');
  ctx.fillStyle = vig; ctx.fillRect(0, 0, W, H);
}

function drawEffects(t) {
  const fl = activeEffect(t, 'flash');
  if (fl) {
    const p = (t - fl.t) / fl.dur;
    ctx.save(); ctx.globalAlpha = Math.max(0, 1 - p) * 0.85;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); ctx.restore();
  }
  const gl = activeEffect(t, 'glitch');
  if (gl) {
    const p = (t - gl.t) / gl.dur;
    const amp = 40 * (1 - p);
    ctx.save();
    for (let i = 0; i < 4; i++) {
      const y = Math.random() * H, h = 30 + Math.random() * 90;
      ctx.globalAlpha = 0.55;
      ctx.drawImage(cv, 0, y, W, h, (Math.random() - 0.5) * amp, y, W, h);
    }
    ctx.globalAlpha = 0.18; ctx.fillStyle = '#FF2D55';
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
}

function drawTransition(hit, t) {
  if (!hit || hit.clip.transition === 'none') return;
  const d = 0.42;
  if (hit.local > d) return;
  const p = clamp(hit.local / d, 0, 1);
  ctx.save();
  if (hit.clip.transition === 'flash') {
    ctx.globalAlpha = (1 - p) * 0.9; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  } else if (hit.clip.transition === 'dip') {
    ctx.globalAlpha = 1 - p; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  } else if (hit.clip.transition === 'slide') {
    ctx.globalAlpha = 1 - p;
    ctx.fillStyle = '#0B0B0C';
    ctx.fillRect((1 - p) * W, 0, W, H);
  } else if (hit.clip.transition === 'zoom') {
    ctx.globalAlpha = (1 - p) * 0.65; ctx.fillStyle = '#0B0B0C';
    const s = 1 - p;
    ctx.fillRect(W * (1 - s) / 2, H * (1 - s) / 2, W * s, H * s);
  }
  ctx.restore();
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrap(text, maxW, c) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = []; let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (c.measureText(test).width > maxW && line) { lines.push(line); line = w; } else line = test;
  }
  if (line) lines.push(line);
  return lines.slice(0, 4);
}

function drawHook(t) {
  if (!state.hook || t > state.hookUntil) return;
  const p = clamp(t / 0.35, 0, 1);
  const size = Math.round(52 * (state.sizeMult * 0.9 + 0.1));
  ctx.save();
  ctx.globalAlpha = p;
  ctx.font = `${size}px Lalezar, Cairo, sans-serif`;
  const lines = wrap(state.hook, W * 0.78, ctx);
  const lh = size * 1.25;
  const boxW = Math.min(W * 0.86, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 56);
  const boxH = lines.length * lh + 34;
  const x = (W - boxW) / 2, y = H * 0.115;
  ctx.translate(W / 2, y + boxH / 2); ctx.rotate(-0.025); ctx.translate(-W / 2, -(y + boxH / 2));
  ctx.fillStyle = '#F5F1E6'; roundRect(x, y, boxW, boxH, 16); ctx.fill();
  ctx.strokeStyle = '#000'; ctx.lineWidth = 4; ctx.stroke();
  ctx.fillStyle = '#0B0B0C'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  lines.forEach((l, i) => ctx.fillText(l, W / 2, y + 17 + lh * (i + 0.5)));
  ctx.restore();
}

function drawTexts(t) {
  for (const tx of state.texts) {
    if (t < tx.t || t > tx.t + tx.dur) continue;
    const p = (t - tx.t) / tx.dur;
    const inP = clamp((t - tx.t) / 0.35, 0, 1);
    const size = Math.round(56 * state.sizeMult);
    ctx.save();
    ctx.font = `900 ${size}px Cairo, sans-serif`;
    const lines = wrap(tx.text, W * 0.8, ctx);
    const lh = size * 1.25;
    const boxW = Math.min(W - 60, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 44);
    const boxH = lines.length * lh + 26;
    const y = tx.pos === 'top' ? H * 0.2 : tx.pos === 'bottom' ? H * 0.8 : H * 0.5;
    const x = (W - boxW) / 2;
    let dy = 0, alpha = 1;
    if (tx.anim === 'pop') { const s = 0.85 + 0.15 * inP; ctx.translate(W / 2, y); ctx.scale(s, s); ctx.translate(-W / 2, -y); }
    if (tx.anim === 'slide') dy = (1 - inP) * 60;
    if (tx.anim === 'fade') alpha = inP;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    roundRect(x, y - boxH / 2 + dy, boxW, boxH, 16); ctx.fill();
    ctx.fillStyle = '#F5F1E6'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    lines.forEach((l, i) => ctx.fillText(l, W / 2, y + dy - boxH / 2 + 13 + lh * (i + 0.5)));
    ctx.restore();
  }
}

function drawCaption(t) {
  const cap = activeCaption(t);
  if (!cap || !cap.text.trim()) return;
  const P = CAP_STYLES[state.preset] || CAP_STYLES.yellow;
  const size = Math.round(62 * state.sizeMult);
  ctx.save();
  ctx.font = `900 ${size}px Cairo, sans-serif`;
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  const maxW = W * 0.82;
  const words = cap.text.trim().split(/\s+/);
  const space = ctx.measureText(' ').width;
  const lines = []; let line = [], lineW = 0;
  for (const w of words) {
    const ww = ctx.measureText(w).width;
    if (line.length && lineW + space + ww > maxW) { lines.push({ words: line, width: lineW }); line = [w]; lineW = ww; }
    else { lineW += (line.length ? space : 0) + ww; line.push(w); }
  }
  if (line.length) lines.push({ words: line, width: lineW });
  const lh = size * 1.22, padX = 30, padY = 20;
  const boxW = Math.min(W - 40, Math.max(...lines.map((l) => l.width)) + padX * 2);
  const boxH = lines.length * lh + padY * 2;
  const cy = state.capPos === 'top' ? H * 0.24 : state.capPos === 'mid' ? H * 0.5 : H * 0.735;
  const boxX = (W - boxW) / 2, boxY = cy - boxH / 2;
  ctx.fillStyle = P.bg; roundRect(boxX, boxY, boxW, boxH, 20); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.10)'; ctx.lineWidth = 2; ctx.stroke();
  const total = words.length;
  const p = clamp((t - cap.start) / Math.max(0.2, cap.end - cap.start), 0, 0.999);
  const activeIdx = Math.floor(p * total);
  let idx = 0;
  lines.forEach((ln, li) => {
    let x = (W + ln.width) / 2;
    const y = boxY + padY + lh * (li + 0.5);
    ln.words.forEach((w) => {
      const ww = ctx.measureText(w).width;
      const wx = x - ww;
      const isActive = idx === activeIdx;
      ctx.save();
      if (isActive) {
        ctx.translate(wx + ww / 2, y); ctx.scale(1.06, 1.06); ctx.translate(-(wx + ww / 2), -y);
        ctx.shadowColor = P.glow; ctx.shadowBlur = 26; ctx.fillStyle = P.accent;
      } else ctx.fillStyle = idx < activeIdx ? P.text : 'rgba(255,255,255,.78)';
      ctx.fillText(w, wx, y);
      ctx.restore();
      x -= ww + space; idx++;
    });
  });
  ctx.restore();
}

function drawProgress(t) {
  const p = clamp(t / (state.outDur || 1), 0, 1);
  const P = CAP_STYLES[state.preset] || CAP_STYLES.yellow;
  ctx.fillStyle = 'rgba(255,255,255,.16)'; ctx.fillRect(0, H - 8, W, 8);
  ctx.fillStyle = P.accent; ctx.fillRect(0, H - 8, W * p, 8);
}
function drawMark() {
  ctx.save(); ctx.globalAlpha = 0.5;
  ctx.font = '700 22px Cairo, sans-serif'; ctx.fillStyle = '#fff'; ctx.textAlign = 'left';
  ctx.fillText('TrendCut', 26, H - 34); ctx.restore();
}

/* ---------------- studio ui ---------------- */
function showStudio() {
  $('#hero').classList.add('hidden');
  ['stageWrap', 'agentPanel', 'toolsPanel', 'analysisPanel', 'aiPanel', 'capsPanel', 'stylePanel', 'exportPanel', 'howPanel']
    .forEach((id) => { const el = $('#' + id); if (el) el.classList.remove('hidden'); });
  const e = $('#stageEmpty'); if (e) e.style.display = 'none';
  $('#tAll').textContent = fmt(state.outDur);
  tlInit(); tlRender();
}

function renderAll() {
  renderTimeline(); renderClipTools(); renderStats(); renderCaps(); renderPresets(); renderFx(); renderTextsList();
}

function renderTimeline() { if (typeof tlRender === 'function') tlRender(); }

function selClip() { return clipById(state.sel) || state.clips[0]; }

function renderClipTools() {
  setTimeout(() => { try { renderAudioUI(); } catch (e) {} }, 0);
  const c = selClip();
  if (!c) return;
  $$('#speedChips .chip').forEach((b) => b.classList.toggle('on', Number(b.dataset.speed) === c.speed));
  $$('#filterChips .chip').forEach((b) => b.classList.toggle('on', b.dataset.filter === c.filter));
  $$('#transChips .chip').forEach((b) => b.classList.toggle('on', b.dataset.trans === c.transition));
}

function renderFx() {
  const box = $('#fxList');
  if (!box) return;
  box.innerHTML = '';
  state.effects.slice().sort((a, b) => a.t - b.t).forEach((e) => {
    const b = document.createElement('button');
    b.className = 'chip on';
    b.innerHTML = `${e.type === 'flash' ? '⚡' : e.type === 'glitch' ? '📺' : '💥'} ${e.t.toFixed(1)}s ✕`;
    b.addEventListener('click', () => { state.effects = state.effects.filter((x) => x !== e); renderFx(); });
    box.append(b);
  });
}

function renderTextsList() {
  const box = $('#textList');
  if (!box) return;
  box.innerHTML = '';
  state.texts.slice().sort((a, b) => a.t - b.t).forEach((tx) => {
    const b = document.createElement('button');
    b.className = 'chip on';
    b.textContent = `${tx.text.slice(0, 14)} ${tx.t.toFixed(1)}s ✕`;
    b.addEventListener('click', () => { state.texts = state.texts.filter((x) => x !== tx); renderTextsList(); });
    box.append(b);
  });
}

function renderStats() {
  const el = $('#stats');
  if (!el) return;
  const total = state.medias.reduce((a, m) => a + m.dur, 0);
  el.innerHTML = `
    <div class="stat"><span class="dot"></span>كليبات <b>${state.clips.length}</b></div>
    <div class="stat"><span class="dot"></span>مدة <b>${fmt(state.outDur)}</b></div>
    <div class="stat"><span class="dot"></span>مؤثرات <b>${state.effects.length}</b></div>
    <div class="stat"><span class="dot"></span>نصوص <b>${state.texts.length}</b></div>`;
}

/* ---------------- clip operations ---------------- */
function setIn() {
  const c = selClip(); const h = clipAt(state.outTime);
  if (!c) return;
  const src = h && h.clip === c ? h.srcT : c.in;
  c.in = clamp(src, 0, c.out - 0.3);
  recompute(); renderAll(); draw(state.outTime);
}
function setOut() {
  const c = selClip(); const h = clipAt(state.outTime);
  if (!c) return;
  const src = h && h.clip === c ? h.srcT : c.out;
  c.out = clamp(src, c.in + 0.3, mediaOf(c).dur);
  recompute(); renderAll(); draw(state.outTime);
}
function splitClip() {
  const h = clipAt(state.outTime);
  if (!h) return;
  const c = h.clip;
  const cutSrc = clamp(h.srcT, c.in + 0.2, c.out - 0.2);
  if (cutSrc <= c.in + 0.15 || cutSrc >= c.out - 0.15) return;
  const cutAt = c.start + (cutSrc - c.in) / c.speed;
  const right = { ...c, id: 'c' + (++cid), start: cutAt, in: cutSrc };
  c.out = cutSrc;
  state.clips.splice(state.clips.indexOf(c) + 1, 0, right);
  recompute(); renderAll(); draw(state.outTime);
}
function dupClip() {
  const c = selClip(); if (!c) return;
  const d = clipDur(c);
  const copy = { ...c, id: 'c' + (++cid), start: c.start + d };
  for (const x of state.clips) if (x !== c && x.start >= copy.start - 0.001) x.start += d;
  state.clips.push(copy);
  state.sel = copy.id;
  recompute(); renderAll();
}
function delClip() {
  if (state.clips.length <= 1) return;
  const i = state.clips.findIndex((c) => c.id === state.sel);
  state.clips.splice(i, 1);
  state.sel = state.clips[Math.max(0, i - 1)].id;
  recompute(); renderAll(); draw(state.outTime);
}
function moveClip(dir) {
  const c = selClip(); if (!c) return;
  c.start = Math.max(0, c.start + dir * 0.5);
  recompute(); renderAll(); draw(state.outTime);
}

$$('#clipActions .tbtn').forEach((b) => b.addEventListener('click', () => {
  const a = b.dataset.act;
  if (a === 'in') setIn();
  if (a === 'out') setOut();
  if (a === 'split') splitClip();
  if (a === 'dup') dupClip();
  if (a === 'del') delClip();
  if (a === 'left') moveClip(-1);
  if (a === 'right') moveClip(1);
}));

$$('#speedChips .chip').forEach((b) => b.addEventListener('click', () => {
  const c = selClip(); if (!c) return;
  c.speed = Number(b.dataset.speed);
  recompute(); renderAll(); draw(state.outTime);
}));
$$('#filterChips .chip').forEach((b) => b.addEventListener('click', () => {
  const c = selClip(); if (!c) return;
  c.filter = b.dataset.filter;
  renderClipTools(); draw(state.outTime);
}));
$$('#transChips .chip').forEach((b) => b.addEventListener('click', () => {
  const c = selClip(); if (!c) return;
  c.transition = b.dataset.trans;
  renderClipTools(); draw(state.outTime);
}));
$$('[data-fx]').forEach((b) => b.addEventListener('click', () => {
  state.effects.push({ id: 'e' + Date.now(), type: b.dataset.fx, t: state.outTime, dur: 0.5 });
  recompute(); renderAll(); draw(state.outTime);
}));
$$('#textOpts [data-pos]').forEach((b) => b.addEventListener('click', () => {
  state.textPos = b.dataset.pos;
  $$('#textOpts [data-pos]').forEach((x) => x.classList.toggle('on', x === b));
}));
$$('#textOpts [data-anim]').forEach((b) => b.addEventListener('click', () => {
  state.textAnim = b.dataset.anim;
  $$('#textOpts [data-anim]').forEach((x) => x.classList.toggle('on', x === b));
}));
$('#addText') && $('#addText').addEventListener('click', () => {
  const v = $('#textInput').value.trim();
  if (!v) return;
  state.texts.push({ id: 't' + Date.now(), text: v, t: state.outTime, dur: 3, pos: state.textPos, anim: state.textAnim });
  $('#textInput').value = '';
  recompute(); renderAll(); draw(state.outTime);
});

/* ---------------- plans / AI (unchanged) ---------------- */
function splitLines(text, max = 6) {
  const words = String(text || '').replace(/[.,،]/g, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const per = Math.ceil(words.length / Math.min(max, Math.max(2, Math.ceil(words.length / 3))));
  const out = [];
  for (let i = 0; i < words.length; i += per) out.push(words.slice(i, i + per).join(' '));
  return out.slice(0, 8);
}
function localPlan(brief) {
  const b = (brief || '').trim();
  const caps = b ? splitLines(b) : ['مونتاج تريند', 'كلمة بكلمة', 'على الشاشة'];
  let preset = 'yellow', grade = 'warm';
  if (/سينمائي|هادي|هدوء/.test(b)) { preset = 'white'; grade = 'cool'; }
  if (/تعليمي|شرح/.test(b)) { preset = 'white'; grade = 'none'; }
  if (/رياض|جيم|طاقة|حماس/.test(b)) { preset = 'red'; grade = 'warm'; }
  return { hook: b ? b.split(/[،,.]/)[0].slice(0, 48) : 'خد بالك من الحتة دي', captions: caps, preset, grade, source: 'local' };
}
function applyPlan(plan, opts = {}) {
  if (!plan) return;
  state.hook = (plan.hook || '').trim();
  state.preset = CAP_STYLES[plan.preset] ? plan.preset : state.preset;
  state.grade = ['warm', 'cool', 'none'].includes(plan.grade) ? plan.grade : state.grade;
  if (plan.zoom === false) state.zoom = false;
  const lines = (plan.captions || []).map((c) => (typeof c === 'string' ? c : c.text)).filter(Boolean);
  retime(lines);
  renderCaps(); renderPresets(); renderStats();
  if (!opts.silent) draw(state.outTime);
}
function retime(lines) {
  const total = state.outDur || 1;
  const start = Math.min(1.2, total * 0.08);
  const span = Math.max(0.5, total - start - 0.2);
  const each = span / Math.max(1, lines.length);
  state.captions = lines.map((text, i) => ({ text, start: start + i * each, end: start + (i + 1) * each - 0.02 }));
}

function cfg() { try { return JSON.parse(localStorage.getItem('tc_cfg') || '{}'); } catch (e) { return {}; } }

function updateKeyHint() {
  const el = $('#keyHint');
  if (!el) return;
  const c = cfg();
  if (c.key && (c.provider === 'groq' || c.provider === 'custom')) {
    el.innerHTML = 'المفتاح متسجل ✓ — المخرج الذكي جاهز.';
    el.className = 'status ok';
  } else {
    el.innerHTML = 'المخرج الذكي محتاج مفتاح مجاني: <a href="https://console.groq.com/keys" target="_blank" rel="noopener">console.groq.com/keys</a> (Groq، من غير كارت) — بعدين الصقه في ⚙. من غير مفتاح بيشتغل المخرج المحلي بس.';
    el.className = 'status err';
  }
}
async function post(url, body, headers) {
  const res = await fetch(url, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}), body: JSON.stringify(body) });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch (e) {}
  if (!res.ok) {
    const err = new Error((json && (json.error?.message || json.message)) || text.slice(0, 160) || ('HTTP ' + res.status));
    err.status = res.status;
    throw err;
  }
  if (!json) throw new Error('رد غريب من الموديل');
  return json;
}
const GROQ_BASE = 'https://api.groq.com/openai/v1';
const GROQ_MODEL = 'qwen/qwen3.8-27b';
const GROQ_ALT = 'llama-3.3-70b-versatile';

async function groqCall(key, model, messages, jsonMode) {
  const body = { model, messages, temperature: jsonMode === false ? 0.3 : 0.6, max_tokens: 900 };
  if (jsonMode !== false) body.response_format = { type: 'json_object' };
  return post(GROQ_BASE + '/chat/completions', body, { Authorization: 'Bearer ' + String(key || '').trim() });
}

async function callModel(system, user) {
  const c = cfg();
  const messages = [{ role: 'system', content: system }, { role: 'user', content: user }];
  const provider = c.provider || (c.key ? 'groq' : 'free');

  if (provider === 'groq' && c.key) {
    const first = c.model || GROQ_MODEL;
    let err = null;
    for (const [model, jsonMode] of [[first, true], [GROQ_ALT, true], [first, false], [GROQ_ALT, false]]) {
      try {
        const j = await groqCall(c.key, model, messages, jsonMode);
        MODEL_LAST = { model, jsonMode, ok: true };
        return j.choices[0].message.content;
      } catch (e) {
        err = e;
        MODEL_LAST = { model, jsonMode, ok: false, status: e.status || 0, message: e.message || '' };
        if (e.status === 401 || e.status === 403 || e.status === 429 || e.status === 402) throw e;
      }
    }
    throw err;
  }
  if (provider === 'custom' && c.baseUrl && c.key) {
    const j = await post(c.baseUrl.replace(/\/$/, '') + '/chat/completions', { model: c.model || GROQ_MODEL, messages, max_tokens: 800 }, { Authorization: 'Bearer ' + c.key });
    return j.choices[0].message.content;
  }
  let lastErr = null;
  for (const model of ['openai-fast', 'openai']) {
    try {
      const j = await post('https://text.pollinations.ai/openai', { model, messages, max_tokens: 800 });
      return j.choices[0].message.content;
    } catch (e) { lastErr = e; if (e.status !== 400) throw e; }
  }
  throw lastErr;
}

function explain(err) {
  if (!err) return 'حصلت مشكلة غير متوقعة.';
  if (err.status === 401 || err.status === 403) return 'المفتاح مرفوض. افتح ⚙ والصق مفتاح Groq صحيح من console.groq.com/keys.';
  if (err.status === 429) return 'وصلت لحد الطلبات المجاني دلوقتي. استنى دقيقة وجرب تاني.';
  if (err.status === 404) return 'الموديل مش متاح على حسابك — من ⚙ غيّر الموديل.';
  if (err.status === 400 && /model|alias/i.test(err.message || '')) return 'الموديل المجاني مش شغال دلوقتي. حط مفتاح Groq من ⚙ (مجاني، دقيقة واحدة) والمخرج بيشتغل على طول.';
  if (err.status === 400) return 'الطلب اترفض (' + (err.message || '') + '). جرب موديل تاني من ⚙.';
  if (err.status === 402) return 'الموديل المجاني من غير مفتاح مشغول. حط مفتاح Groq من ⚙ وبيشتغل على طول.';
  if (err.status === 503) return 'خدمة الموديل المجاني واقعة دلوقتي. حط مفتاح Groq من ⚙.';
  if (err.name === 'TypeError') return 'مفيش اتصال بالموديل. اتأكد من النت أو حط مفتاح Groq من ⚙.';
  return 'مش عارف أوصل للموديل (' + (err.message || '') + ').';
}

const planCache = {};
const planBusy = {};

async function fetchPlan(brief, onWait) {
  const key = brief + '|' + Math.round(state.outDur);
  if (planCache[key]) return planCache[key];
  if (planBusy[key]) return planBusy[key];
  const job = (async () => {
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const raw = await callModel(SYSTEM, `فيديو مدته ${state.outDur.toFixed(1)} ثانية، ${state.clips.length} كليب.\nفكرة صاحب الفيديو: ${brief}\nافتكر: كابشنز 2-4 كلمات للسطر، هوك 3-5 كلمات، مفاتيح JSON بس.`);
        const plan = parsePlan(raw);
        if (plan && plan.captions && plan.captions.length) { planCache[key] = plan; return plan; }
        lastErr = new Error('رد مش مفهوم');
      } catch (e) {
        lastErr = e;
        const wait = Number(e.retryAfter) || (e.status === 402 ? 45 : 0);
        if (attempt === 0 && (e.status === 402 || e.status === 503 || e.status === 429)) {
          for (let left = Math.min(wait || 45, 50); left > 0; left -= 5) {
            if (onWait) onWait(left);
            await new Promise((r) => setTimeout(r, 5000));
          }
          continue;
        }
        break;
      }
    }
    throw lastErr || new Error('مش رادّ');
  })();
  planBusy[key] = job;
  try { return await job; } finally { delete planBusy[key]; }
}

function parsePlan(raw) {
  if (!raw) return null;
  let s = String(raw).trim().replace(/^```(json)?/i, '').replace(/```$/, '').trim();
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a === -1 || b === -1) return null;
  let obj = null;
  const body = s.slice(a, b + 1);
  try { obj = JSON.parse(body); }
  catch (e) {
    try { obj = JSON.parse(body.replace(/[\u0000-\u001F]+/g, ' ')); } catch (e2) { return null; }
  }
  return normalisePlan(obj);
}

function mapPreset(v) {
  const t = String(v == null ? '' : (typeof v === 'object' ? JSON.stringify(v) : v)).toLowerCase();
  if (/yellow|أصفر|اصفر|gold|amber/.test(t)) return 'yellow';
  if (/white|أبيض|ابيض|clean|neutral/.test(t)) return 'white';
  if (/red|أحمر|احمر|bold/.test(t)) return 'red';
  if (/lime|green|أخضر|اخضر/.test(t)) return 'lime';
  return null;
}
function mapGrade(v) {
  if (v == null) return null;
  if (typeof v === 'number') return v > 0.15 ? 'warm' : v < -0.15 ? 'cool' : 'none';
  if (typeof v === 'object') {
    const flat = JSON.stringify(v).toLowerCase();
    const num = ['temperature', 'warmth', 'tone', 'temp', 'warm', 'cool'].map((k) => v[k]).find((x) => typeof x === 'number');
    if (typeof num === 'number') return num > 0.15 ? 'warm' : num < -0.15 ? 'cool' : 'none';
    if (/warm|دافي|دافئ/.test(flat)) return 'warm';
    if (/cool|بارد/.test(flat)) return 'cool';
    if (/none|neutral|أصلي|اصلي/.test(flat)) return 'none';
    return null;
  }
  const t = String(v).toLowerCase();
  if (/warm|دافي|دافئ|orange|gold/.test(t)) return 'warm';
  if (/cool|بارد|blue/.test(t)) return 'cool';
  if (/none|neutral|أصلي|اصلي|natural/.test(t)) return 'none';
  return null;
}
function splitLong(line) {
  const words = String(line).replace(/[.!؟?؛;]+$/g, '').split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  if (words.length <= 5) return [words.join(' ')];
  const out = [];
  for (let i = 0; i < words.length; i += 4) out.push(words.slice(i, i + 4).join(' '));
  return out;
}
function normalisePlan(o) {
  if (!o || typeof o !== 'object') return null;
  let caps = o.captions || o.caption || o.lines || o.texts || o.subtitles || [];
  if (typeof caps === 'string') caps = caps.split(/\n|[.؟?،,]+/);
  if (!Array.isArray(caps)) caps = [];
  const texts = caps.map((c) => (typeof c === 'string' ? c : (c && (c.text || c.caption || c.line || c.content)) || '')).filter((x) => String(x).trim());
  const short = texts.flatMap(splitLong).filter(Boolean).slice(0, 7);
  if (!short.length) return null;
  const hookWords = String(o.hook || o.title || o.headline || '').trim().replace(/[.]+$/, '').split(/\s+/).filter(Boolean);
  return {
    hook: hookWords.slice(0, 6).join(' '),
    captions: short,
    preset: mapPreset(o.preset != null ? o.preset : (o.style != null ? o.style : o.captionStyle)),
    grade: mapGrade(o.grade != null ? o.grade : (o.color != null ? o.color : o.look)),
    zoom: o.zoom !== false,
    trim: o.trim !== false
  };
}

const SYSTEM = `انت مونتير ريلز مصري محترف. شغلك: تحول فكرة الفيديو لكابشنز قصيرة تظهر كلمة كلمة على الشاشة.
ترجع JSON فقط، بالمفاتيح دي بالظبط ومن غير أي مفاتيح زيادة:
{"hook":"...","captions":["...","..."],"preset":"yellow","grade":"warm"}
قواعد صارمة:
- hook: سطر واحد من 3 لـ 5 كلمات، عامية مصرية، من غير نقطة في الآخر.
- captions: من 4 لـ 6 سطور. كل سطر من 2 لـ 4 كلمات بس. ممنوع جمل كاملة، ممنوع فواصل كتير، ممنوع شرح. كل سطر فكرة واحدة سريعة تتنطق في نص ثانية.
- preset: قيمة واحدة بالحرف من: yellow أو white أو red أو lime.
- grade: قيمة واحدة بالحرف من: warm أو cool أو none.
- مفيش أي كلام قبل الـ JSON أو بعده، ومفيش علامات كود.`;

$('#aiBtn') && $('#aiBtn').addEventListener('click', async () => {
  const brief = $('#brief').value.trim();
  const status = $('#aiStatus'), btn = $('#aiBtn');
  if (!brief) { setStatus(status, 'اكتب فكرتك الأول (سطر واحد يكفي).', 'err'); return; }
  const key = brief + '|' + Math.round(state.outDur);
  if (state.lastPlan && state.lastPlanKey === key && Date.now() - state.lastPlanAt < 5 * 60 * 1000) {
    applyPlan(state.lastPlan); setStatus(status, 'نفس الفكرة — استخدمت الخطة اللي عملتها قبل كده.', 'ok'); return;
  }
  btn.disabled = true;
  setStatus(status, 'المخرج الذكي بيكتب الخطة…');
  let plan = null, err = null;
  try {
    plan = await fetchPlan(brief, (left) => setStatus(status, `الموديل المجاني مشغول — بيحاول تاني بعد ${left} ثانية…`));
  } catch (e) { err = e; }
  if (plan && plan.captions && plan.captions.length) {
    state.lastPlan = plan; state.lastPlanKey = key; state.lastPlanAt = Date.now();
    applyPlan(plan);
    setStatus(status, `الخطة جاهزة (${plan.captions.length} كابشن). اتطبقت على المعاينة.`, 'ok');
  } else {
    applyPlan(localPlan(brief));
    setStatus(status, explain(err) + ' عملتلك خطة محلية من كلامك لحد ما تظبط المفتاح.', 'err');
  }
  btn.disabled = false;
});

let preTimer = null;
$('#brief') && $('#brief').addEventListener('input', () => {
  clearTimeout(preTimer);
  const v = $('#brief').value.trim();
  if (v.length < 8) return;
  preTimer = setTimeout(() => { fetchPlan(v).then(() => setStatus($('#aiStatus'), 'الخطة جاهزة قبل ما تدوس — دوس الزرار.')).catch(() => {}); }, 1200);
});

$$('#chips .chip[data-fill]').forEach((c) => c.addEventListener('click', () => {
  $('#brief').value = c.dataset.fill;
  $$('#chips .chip').forEach((x) => x.classList.remove('on'));
  c.classList.add('on');
}));

/* ---------------- captions editor ---------------- */
function renderCaps() {
  const box = $('#caps');
  if (!box) return;
  box.innerHTML = '';
  if (!state.captions.length) {
    box.innerHTML = '<div class="sub" style="margin:0">مفيش كابشنز لسه. اكتب فكرتك فوق ودوس «اعمل خطة المونتاج».</div>';
    return;
  }
  state.captions.forEach((c, i) => {
    const row = document.createElement('div');
    row.className = 'cap';
    row.innerHTML = `<time>${fmt(c.start)}</time>`;
    const inp = document.createElement('input');
    inp.value = c.text;
    inp.addEventListener('input', () => { c.text = inp.value; draw(state.outTime); });
    inp.addEventListener('focus', () => { state.outTime = c.start; draw(c.start); });
    const del = document.createElement('button');
    del.textContent = '✕';
    del.addEventListener('click', () => { state.captions.splice(i, 1); retime(state.captions.map((x) => x.text)); renderCaps(); draw(state.outTime); });
    row.append(inp, del);
    box.append(row);
  });
}
$('#addCapBtn') && $('#addCapBtn').addEventListener('click', () => {
  retime([...state.captions.map((c) => c.text), 'سطر جديد']);
  renderCaps();
});

/* ---------------- style controls ---------------- */
function renderPresets() { $$('#presets .preset').forEach((p) => p.classList.toggle('on', p.dataset.preset === state.preset)); }
$$('#presets .preset').forEach((p) => p.addEventListener('click', () => { state.preset = p.dataset.preset; renderPresets(); draw(state.outTime); }));
$('#sizeRange') && $('#sizeRange').addEventListener('input', (e) => { state.sizeMult = Number(e.target.value) / 100; draw(state.outTime); });
$('#zoomSw') && $('#zoomSw').addEventListener('click', (e) => { state.zoom = !state.zoom; e.currentTarget.classList.toggle('on', state.zoom); draw(state.outTime); });
$$('#gradeChips .chip').forEach((c) => c.addEventListener('click', () => {
  state.grade = c.dataset.grade;
  $$('#gradeChips .chip').forEach((x) => x.classList.toggle('on', x === c));
  draw(state.outTime);
}));

/* ---------------- export ---------------- */
function pickMime() {
  const list = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  for (const m of list) if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return m;
  return '';
}
$('#exportBtn') && $('#exportBtn').addEventListener('click', async () => {
  const status = $('#exportStatus');
  if (!window.MediaRecorder || !cv.captureStream) { setStatus(status, 'التصدير محتاج Chrome أو Edge أو Safari حديث.', 'err'); return; }
  state.exporting = true;
  $('#exportOut').classList.remove('show');
  $('#progress').classList.add('show');
  $('#progress i').style.width = '0%';
  setStatus(status, 'بيسجّل… سيب الصفحة مفتوحة لحد ما يخلص.');

  const stream = cv.captureStream(30);
  ensureAudio();
  if (!state.audio.muted) { try { if (audioDest) audioDest.stream.getAudioTracks().forEach((t) => stream.addTrack(t)); } catch (e) {} }

  const mime = pickMime();
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 4500000 } : { videoBitsPerSecond: 4500000 });
  state.recorder = rec; state.chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) state.chunks.push(e.data); };
  rec.onstop = () => {
    const type = rec.mimeType || 'video/webm';
    const blob = new Blob(state.chunks, { type });
    const url = URL.createObjectURL(blob);
    $('#outVideo').src = url;
    const ext = type.includes('mp4') ? 'mp4' : 'webm';
    $('#dlBtn').href = url; $('#dlBtn').download = 'trendcut.' + ext;
    $('#exportOut').classList.add('show');
    $('#progress i').style.width = '100%';
    setStatus(status, `خلص — ${(blob.size / 1048576).toFixed(1)} ميجا. نزّله من تحت.`, 'ok');
    state.exporting = false; state.recorder = null;
    $('#playBtn').textContent = '▶';
  };
  state.outTime = 0;
  draw(0);
  rec.start(120);
  play();
  const timer = setInterval(() => {
    $('#progress i').style.width = (clamp(state.outTime / (state.outDur || 1), 0, 1) * 100).toFixed(0) + '%';
    if (!state.exporting) clearInterval(timer);
  }, 250);
});

/* ---------------- settings ---------------- */
const dlg = $('#settingsDlg');
function syncDialog() {
  const p = $('#providerSel').value;
  $('#customBox').classList.toggle('hidden', p !== 'custom');
  $('#modelBox').classList.toggle('hidden', p !== 'groq');
  $('#keyLbl').textContent = p === 'groq' ? 'مفتاح Groq' : p === 'custom' ? 'API Key' : 'مش مطلوب — سيبها فاضية';
  $('#dlgHint').textContent = p === 'groq'
    ? 'مفتاح مجاني من console.groq.com/keys — 1000 طلب في اليوم. لو الموديل مش متاح بيجرب llama-3.3-70b-versatile لوحده.'
    : p === 'free' ? 'بدون مفتاح، بس الطلبات محدودة (طلب كل 45 ثانية) وممكن تكون مشغولة.' : 'أي مزود متوافق مع OpenAI.';
}
$('#settingsBtn') && $('#settingsBtn').addEventListener('click', () => {
  const c = cfg();
  $('#providerSel').value = c.provider || (c.key ? 'groq' : 'groq');
  if (c.baseUrl) $('#baseUrl').value = c.baseUrl;
  if (c.model) { $('#groqModel').value = c.model; $('#modelName').value = c.model; }
  if (c.key) $('#apiKey').value = c.key;
  syncDialog();
  dlg.showModal();
});
$('#providerSel') && $('#providerSel').addEventListener('change', syncDialog);
$('#dlgCancel') && $('#dlgCancel').addEventListener('click', () => dlg.close());
$('#dlgSave') && $('#dlgSave').addEventListener('click', () => {
  const provider = $('#providerSel').value;
  const key = $('#apiKey').value.trim();
  try {
    localStorage.setItem('tc_cfg', JSON.stringify({
      provider,
      key,
      baseUrl: provider === 'custom' ? $('#baseUrl').value.trim() : '',
      model: provider === 'custom' ? $('#modelName').value.trim() : $('#groqModel').value.trim()
    }));
  } catch (e) {}
  dlg.close();
  updateKeyHint();
  setStatus($('#aiStatus'), key ? 'المفتاح اتحفظ. المخرج الذكي جاهز.' : 'اتحفظ. من غير مفتاح، الموديل المجاني بس.', key ? 'ok' : '');
});

/* ---------------- in-app agent ---------------- */
const AG = { running: false, stop: false, undo: [], cursor: null, pending: null };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let MODEL_LAST = null;

function agDbg(text) {
  const d = $('#agentDebug');
  if (!d) return;
  d.textContent = text || '';
  d.classList.toggle('show', !!text);
}
function agModelWho() {
  const c = cfg();
  return (c.provider === 'custom' ? 'custom' : 'groq') + ' / ' + (c.model || GROQ_MODEL);
}

function agLog(text, cls) {
  const box = $('#agentLog');
  if (!box) return;
  const d = document.createElement('div');
  d.className = 'agent-msg' + (cls ? ' ' + cls : '');
  d.textContent = text;
  box.append(d);
  box.scrollTop = box.scrollHeight;
}

function agSnapshot() {
  return JSON.stringify({
    clips: state.clips, texts: state.texts, effects: state.effects, captions: state.captions,
    hook: state.hook, preset: state.preset, grade: state.grade, audio: state.audio,
    crop: state.crop, adjust: state.adjust, capPos: state.capPos, fadeIn: state.fadeIn, fadeOut: state.fadeOut
  });
}
function agRestore(s) {
  const o = JSON.parse(s);
  state.clips = o.clips; state.texts = o.texts; state.effects = o.effects;
  state.captions = o.captions; state.hook = o.hook; state.preset = o.preset; state.grade = o.grade;
  if (o.audio) state.audio = o.audio;
  if (o.crop) state.crop = o.crop;
  if (o.adjust) state.adjust = o.adjust;
  if (o.capPos) state.capPos = o.capPos;
  state.fadeIn = o.fadeIn || 0; state.fadeOut = o.fadeOut || 0;
  state.sel = state.clips[0] ? state.clips[0].id : null;
  refreshAudio(); renderCaps(); renderAudioUI(); recompute(); renderAll(); draw(state.outTime);
}

function agCursor() {
  if (AG.cursor) return AG.cursor;
  const c = document.createElement('div');
  c.className = 'agent-cursor';
  c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2 L20 12 L12.5 13.6 L16 21 L13 22.3 L9.6 14.8 L4 19 Z" fill="#FFD54A" stroke="#000" stroke-width="1.2"/></svg>';
  document.body.appendChild(c);
  AG.cursor = c;
  return c;
}
async function agMoveTo(el) {
  const c = agCursor();
  const r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
  const x = r ? r.left + Math.min(r.width / 2, 60) : window.innerWidth / 2;
  const y = r ? r.top + r.height / 2 : window.innerHeight / 2;
  c.classList.add('on');
  c.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  await sleep(430);
}
async function agTap() {
  const c = agCursor();
  c.classList.remove('tap');
  void c.offsetWidth;
  c.classList.add('tap');
  await sleep(240);
}
function agHideCursor() { if (AG.cursor) AG.cursor.classList.remove('on'); }

/* ---- silence detection from the stored peaks ---- */
function silenceRanges(m) {
  if (!m || !m.peaks) return [];
  const N = m.peaks.length, dt = m.dur / N;
  const out = [];
  let run = 0, st = 0;
  for (let i = 0; i < N; i++) {
    if (m.peaks[i] < 0.09) { if (!run) st = i; run++; }
    else { if (run * dt >= 0.4) out.push([st * dt, i * dt]); run = 0; }
  }
  if (run * dt >= 0.4) out.push([st * dt, N * dt]);
  return out.filter(([a, b]) => b - a >= 0.4 && a > 0.08 && b < m.dur - 0.08);
}

function keptSegments(c, silences) {
  const segs = [];
  let cur = c.in;
  for (const [a, b] of silences) {
    if (b <= c.in || a >= c.out) continue;
    const s = Math.max(a, c.in), e = Math.min(b, c.out);
    if (s > cur + 0.12) segs.push([cur, s]);
    cur = Math.max(cur, e);
  }
  if (cur < c.out - 0.12) segs.push([cur, c.out]);
  return segs;
}

/* ---- action registry: every action validates against the timeline, then runs real steps ---- */
const agS = (label, target, run) => ({ label, target, run, el: null, state: '' });
const num = (v, d) => { const n = Number(String(v == null ? '' : v).replace(',', '.')); return Number.isFinite(n) ? n : d; };
const round2 = (v) => Math.round(v * 100) / 100;

function reflow() {
  let cursor = 0;
  for (const c of state.clips) { c.start = round2(cursor); cursor += clipDur(c); }
}
function refreshAudio() {
  const hit = clipAt(state.outTime);
  for (const m of state.medias) {
    if (!m.gain) continue;
    const on = hit && hit.clip && hit.clip.mediaId === m.id;
    m.gain.gain.value = on ? clipGain(hit.clip) : 0;
  }
}
function agClip(p) {
  /* an explicit index must resolve or fail — never silently fall back to the selected clip */
  if (p && p.index !== undefined && p.index !== null) {
    const i = Number(p.index);
    return Number.isInteger(i) ? (state.clips[i] || null) : null;
  }
  return selClip() || state.clips[0] || null;
}
const needClips = () => (state.clips.length ? null : 'مفيش كليب على التايم لاين');

const AG_ACTIONS = {
  trimSilences: {
    say: 'اقص السكتات',
    check: needClips,
    steps: () => [
      agS('بقرأ الصوت وأطلع الموجة', '#laneAudio', async () => {
        for (const m of state.medias) if (!m.peaks) await computePeaks(m);
        return 'الموجة اتقرأت';
      }),
      agS('بدوّر على السكتات', '.blk.v', async () => {
        let total = 0;
        for (const m of state.medias) total += silenceRanges(m).length;
        return total ? `لقيت ${total} سكتة` : 'مفيش سكتات واضحة';
      }),
      agS('بقص السكتات وأرتب الكليبات', '#laneVideo', async () => {
        let removed = 0;
        const out = [];
        for (const c of state.clips) {
          const m = mediaOf(c);
          const sil = m ? silenceRanges(m) : [];
          const segs = sil.length ? keptSegments(c, sil) : [[c.in, c.out]];
          let cursor = c.start;
          for (const [a, b] of segs) {
            const d = (b - a) / c.speed;
            out.push({ ...c, id: 'c' + (++cid), start: round2(cursor), in: a, out: b });
            cursor += d;
          }
          if (segs.length > 1) removed += (c.out - c.in) - segs.reduce((x, [a, b]) => x + (b - a), 0);
        }
        if (out.length) { state.clips = out; state.sel = out[0].id; }
        reflow(); recompute(); renderAll();
        return removed > 0.1 ? `شلت ${removed.toFixed(1)} ثانية سكتات، بقى عندك ${out.length} كليب` : 'مفيش سكتات تتشال';
      })
    ]
  },

  captions: {
    say: 'كابشن',
    check: (p) => (String((p && p.text) || '').trim() ? null : 'محتاج الكلام اللي يتكتب'),
    steps: (p) => {
      const text = String(p.text).trim();
      return [
        agS('بقسم الكلام لسطور قصيرة', '#caps', async () => { AG.lines = splitLines(text, 6); return `${AG.lines.length} سطر`; }),
        agS('بحط الكابشنز على التايم لاين', '.blk.v', async () => {
          retime(AG.lines); renderCaps(); renderAll(); draw(state.outTime);
          return `الكابشنز اتحطت: ${state.captions.length} سطر`;
        })
      ];
    }
  },

  filter: {
    say: 'فلتر',
    check: needClips,
    steps: (p) => {
      const key = FILTERS[p.key] ? p.key : 'film';
      return [agS(`بغير فلتر الصورة لـ ${FILTERS[key].label}`, '.blk.v', async () => {
        state.clips.forEach((c) => { c.filter = key; });
        renderClipTools(); draw(state.outTime);
        return `الفلتر بقى ${FILTERS[key].label} على ${state.clips.length} كليب`;
      })];
    }
  },

  speed: {
    say: 'سرعة',
    check: needClips,
    steps: (p) => {
      const v = clamp(num(p.value, 1.5), 0.25, 4);
      return [agS(`بظبط السرعة على ${v}×`, '.blk.v', async () => {
        const before = state.outDur;
        state.clips.forEach((c) => { c.speed = v; });
        reflow(); recompute(); renderAll(); draw(state.outTime);
        return `السرعة ${v}× — المدة من ${fmt(before)} لـ ${fmt(state.outDur)}`;
      })];
    }
  },

  split: {
    say: 'تقسيم عند المؤشر',
    check: needClips,
    steps: () => [agS('بقطع عند المؤشر', '#nlePlayhead', async () => {
      const n = state.clips.length;
      splitClip();
      return state.clips.length > n ? 'الكليب اتقسم اتنين' : 'المؤشر مش جوه كليب';
    })]
  },

  effect: {
    say: 'مؤثر',
    check: needClips,
    steps: (p) => {
      const type = ['flash', 'glitch', 'shake'].includes(p.type) ? p.type : 'flash';
      const nm = type === 'flash' ? 'فلاش' : type === 'glitch' ? 'جليتش' : 'اهتزاز';
      return [agS(`بحط مؤثر ${nm} عند المؤشر`, '#laneOverlay', async () => {
        state.effects.push({ id: 'e' + Date.now() + Math.random(), type, t: state.outTime, dur: 0.5 });
        recompute(); renderAll(); draw(state.outTime);
        return `مؤثر ${nm} اتحط عند ${fmt(state.outTime)}`;
      })];
    }
  },

  text: {
    say: 'نص على الشاشة',
    check: () => null,
    steps: (p) => {
      const txt = String((p && p.text) || '').trim() || 'نص جديد';
      return [agS('بكتب النص على الشاشة', '#laneOverlay', async () => {
        state.texts.push({ id: 't' + Date.now() + Math.random(), text: txt, t: state.outTime, dur: 3, pos: state.textPos || 'mid', anim: state.textAnim || 'pop' });
        recompute(); renderAll(); draw(state.outTime);
        return `نص "${txt.slice(0, 20)}" من ${fmt(state.outTime)}`;
      })];
    }
  },

  transition: {
    say: 'انتقال',
    check: needClips,
    steps: (p) => {
      const key = TRANS[p.key] ? p.key : 'flash';
      return [agS(`بحط انتقال ${TRANS[key]}`, '.blk.v', async () => {
        const c = agClip(p); if (!c) return 'مفيش كليب';
        c.transition = key; renderClipTools(); draw(state.outTime);
        return `الانتقال بقى ${TRANS[key]}`;
      })];
    }
  },

  /* ---------------- audio ---------------- */
  muteAll: {
    say: 'كتم صوت التايم لاين',
    check: needClips,
    steps: (p) => {
      const on = p.on !== false;
      return [agS(on ? 'بكتم صوت الفيديو كله' : 'برجّع صوت الفيديو', '#laneAudio', async () => {
        state.audio.muted = on;
        refreshAudio(); draw(state.outTime); renderAudioUI();
        return on ? 'الصوت مقفول — التصدير هيكون من غير صوت' : 'الصوت رجع شغال';
      })];
    }
  },

  muteClip: {
    say: 'كتم كليب',
    check: needClips,
    steps: (p) => {
      const on = p.on !== false;
      return [agS(on ? 'بكتم صوت الكليب' : 'برجّع صوت الكليب', '#laneAudio', async () => {
        const c = agClip(p); if (!c) return 'مفيش كليب';
        c.muted = on;
        refreshAudio(); draw(state.outTime); renderAudioUI(); renderClipTools();
        return `${on ? 'الكليب مكتوم' : 'صوت الكليب رجع'} (كليب ${state.clips.indexOf(c) + 1})`;
      })];
    }
  },

  volume: {
    say: 'مستوى الصوت',
    check: needClips,
    steps: (p) => {
      const scope = p.scope === 'clip' ? 'clip' : 'all';
      const target = scope === 'all' ? clamp(num(p.value, 1), 0, 2) : clamp(num(p.value, 1), 0, 2);
      return [agS(scope === 'all' ? `بظبط صوت التايم لاين على ${Math.round(target * 100)}%` : `بظبط صوت الكليب على ${Math.round(target * 100)}%`, '#laneAudio', async () => {
        if (scope === 'all') state.audio.volume = target;
        else { const c = agClip(p); if (!c) return 'مفيش كليب'; c.volume = target; }
        refreshAudio(); draw(state.outTime); renderAudioUI(); renderClipTools();
        return `الصوت بقى ${Math.round(target * 100)}%${target === 0 ? ' (صامت)' : ''}`;
      })];
    }
  },

  /* ---------------- clip edits ---------------- */
  deleteClip: {
    say: 'حذف كليب',
    check: (p) => (state.clips.length ? (agClip(p) ? null : 'الكليب مش موجود') : 'مفيش كليب على التايم لاين'),
    steps: (p) => [agS('بمسح الكليب من التايم لاين', '.blk.v', async () => {
      const c = agClip(p); if (!c) return 'مفيش كليب';
      const i = state.clips.indexOf(c);
      state.clips.splice(i, 1);
      state.sel = state.clips[0] ? state.clips[0].id : null;
      reflow(); recompute(); renderAll(); draw(state.outTime);
      return `مسحت كليب ${i + 1} — فاضل ${state.clips.length} كليب`;
    })]
  },

  deleteAll: {
    say: 'مسح التايم لاين كله',
    check: needClips,
    steps: () => [agS('بفضّي التايم لاين', '#laneVideo', async () => {
      state.clips = []; state.texts = []; state.effects = []; state.captions = [];
      state.hook = ''; state.sel = null; state.outTime = 0;
      recompute(); renderAll(); renderCaps(); draw(0);
      return 'التايم لاين فضى — الفيديوهات لسه في المكتبة تحت';
    })]
  },

  duplicate: {
    say: 'نسخ كليب',
    check: needClips,
    steps: (p) => [agS('بنسخ الكليب', '.blk.v', async () => {
      const c = agClip(p); if (!c) return 'مفيش كليب';
      const i = state.clips.indexOf(c);
      const copy = { ...c, id: 'c' + (++cid) };
      state.clips.splice(i + 1, 0, copy);
      state.sel = copy.id;
      reflow(); recompute(); renderAll(); draw(state.outTime);
      return `بقى عندك ${state.clips.length} كليب`;
    })]
  },

  crop: {
    say: 'مقاس الصورة',
    check: () => null,
    steps: (p) => {
      const r = ['9:16', '1:1', '4:5', '16:9'].includes(p.ratio) ? p.ratio : '9:16';
      return [agS(`بقص المقاس على ${r}`, '#cv', async () => {
        state.crop = r; draw(state.outTime);
        return `المقاس ${r}`;
      })];
    }
  },

  rotate: {
    say: 'لف الصورة',
    check: needClips,
    steps: (p) => {
      const deg = [90, 180, 270].includes(Number(p.deg)) ? Number(p.deg) : 90;
      return [agS(`بلف الصورة ${deg}°`, '.blk.v', async () => {
        const c = agClip(p); if (!c) return 'مفيش كليب';
        c.rotate = (((c.rotate || 0) + deg) % 360 + 360) % 360;
        renderAll(); draw(state.outTime);
        return `الكليب اتلف ${deg}° (بقى ${c.rotate}°)`;
      })];
    }
  },

  reverse: {
    say: 'عكس الكليب',
    check: needClips,
    steps: (p) => [agS('بعكس اتجاه الكليب', '.blk.v', async () => {
      const c = agClip(p); if (!c) return 'مفيش كليب';
      c.reverse = !c.reverse;
      draw(state.outTime);
      return c.reverse ? 'الكليب بقى بالعكس (أول الكليب في الآخر)' : 'الكليب رجع طبيعي';
    })]
  },

  freeze: {
    say: 'تجميد فريم',
    check: needClips,
    steps: (p) => [agS('بجمّد الفريم اللي عند المؤشر', '#nlePlayhead', async () => {
      const hit = clipAt(state.outTime);
      if (!hit) return 'المؤشر مش جوه كليب';
      const d = clamp(num(p.dur, 2), 0.3, 8);
      const at = round2(state.outTime);
      for (const c of state.clips) if (c.start >= at) c.start = round2(c.start + d);
      const fz = { id: 'c' + (++cid), mediaId: hit.clip.mediaId, freeze: true, srcT: hit.srcT, dur: d, start: at, in: hit.clip.in, out: hit.clip.out, speed: 1, filter: hit.clip.filter, transition: 'none' };
      state.clips.push(fz);
      state.clips.sort((a, b) => a.start - b.start);
      state.sel = fz.id;
      recompute(); renderAll(); draw(state.outTime);
      return `جمّدت الفريم ${d} ثانية عند ${fmt(at)}`;
    })]
  },

  fade: {
    say: 'فيد',
    check: needClips,
    steps: (p) => {
      const side = p.side === 'out' ? 'out' : 'in';
      const d = clamp(num(p.dur, 1), 0.2, 5);
      return [agS(side === 'in' ? 'بحط فيد إن' : 'بحط فيد أوت', '#cv', async () => {
        if (side === 'in') state.fadeIn = d; else state.fadeOut = d;
        draw(state.outTime);
        return `${side === 'in' ? 'فيد إن' : 'فيد أوت'} ${d} ثانية`;
      })];
    }
  },

  brightness: {
    say: 'سطوع',
    check: needClips,
    steps: (p) => {
      const dir = p.dir === 'down' ? 'down' : 'up';
      return [agS(dir === 'up' ? 'بزوّد السطوع' : 'بوطّي السطوع', '#cv', async () => {
        state.adjust.b = clamp(round2((state.adjust.b || 1) + (dir === 'up' ? 0.15 : -0.15)), 0.5, 1.8);
        draw(state.outTime);
        return `السطوع ${Math.round(state.adjust.b * 100)}%`;
      })];
    }
  },

  contrast: {
    say: 'تباين',
    check: needClips,
    steps: (p) => {
      const dir = p.dir === 'down' ? 'down' : 'up';
      return [agS(dir === 'up' ? 'بزوّد التباين' : 'بوطّي التباين', '#cv', async () => {
        state.adjust.c = clamp(round2((state.adjust.c || 1) + (dir === 'up' ? 0.15 : -0.15)), 0.5, 1.8);
        draw(state.outTime);
        return `التباين ${Math.round(state.adjust.c * 100)}%`;
      })];
    }
  },

  captionStyle: {
    say: 'ستايل الكابشن',
    check: () => null,
    steps: (p) => {
      const preset = CAP_STYLES[p.preset] ? p.preset : 'yellow';
      return [agS('بغير ستايل الكابشن', '#caps', async () => {
        state.preset = preset;
        if (p.size) state.sizeMult = clamp(num(p.size, 1), 0.7, 1.5);
        renderCaps(); renderAll(); draw(state.outTime);
        return `ستايل الكابشن ${preset} — حجم ${Math.round(state.sizeMult * 100)}%`;
      })];
    }
  },

  captionPos: {
    say: 'مكان الكابشن',
    check: () => null,
    steps: (p) => {
      const pos = ['top', 'mid', 'bottom'].includes(p.pos) ? p.pos : 'bottom';
      return [agS('بنقل الكابشن', '#caps', async () => {
        state.capPos = pos; draw(state.outTime);
        return `الكابشن ${pos === 'top' ? 'فوق' : pos === 'mid' ? 'في النص' : 'تحت'}`;
      })];
    }
  },

  trimTo: {
    say: 'قص المدة',
    check: (p) => (state.clips.length ? (num(p.seconds, 0) > 0.4 ? null : 'المدة لازم تكون أكبر من نص ثانية') : 'مفيش كليب على التايم لاين'),
    steps: (p) => {
      const sec = num(p.seconds, 5);
      return [agS(`بقص الفيديو على ${sec} ثانية`, '#laneVideo', async () => {
        let cursor = 0;
        const out = [];
        for (const c of state.clips) {
          const d = clipDur(c);
          if (cursor >= sec) break;
          if (cursor + d <= sec) { out.push({ ...c, start: round2(cursor) }); cursor += d; }
          else {
            const keep = sec - cursor;
            out.push({ ...c, start: round2(cursor), out: round2(c.in + keep * c.speed) });
            cursor = sec; break;
          }
        }
        state.clips = out;
        state.sel = out[0] ? out[0].id : null;
        state.outTime = 0;
        recompute(); renderAll(); draw(0);
        return `المدة بقت ${fmt(state.outDur)}`;
      })];
    }
  },

  setTotal: {
    say: 'خلي المدة',
    check: (p) => (state.clips.length ? (num(p.seconds, 0) >= 0.5 ? null : 'المدة لازم تكون نص ثانية على الأقل') : 'مفيش كليب على التايم لاين'),
    steps: (p) => {
      const target = clamp(num(p.seconds, 10), 0.5, 180);
      return [agS(`بخلي الطول ${target} ثانية`, '#laneVideo', async () => {
        const cur = tlEnd();
        if (cur <= 0) return 'مفيش مدة';
        const factor = cur / target;
        for (const c of state.clips) c.speed = clamp(round2(c.speed * factor), 0.25, 4);
        reflow(); recompute(); renderAll(); draw(state.outTime);
        return `المدة بقت ${fmt(state.outDur)} (السرعة اتظبطت)`;
      })];
    }
  },

  removeEdges: {
    say: 'قص من الأول/الآخر',
    check: needClips,
    steps: (p) => {
      const side = p.side === 'end' ? 'end' : 'start';
      const sec = clamp(num(p.seconds, 1), 0.1, 30);
      return [agS(side === 'start' ? `بشيل أول ${sec} ثانية` : `بشيل آخر ${sec} ثانية`, '.blk.v', async () => {
        if (side === 'start') {
          let left = sec;
          while (left > 0 && state.clips.length) {
            const c = state.clips[0], d = clipDur(c);
            if (d <= left + 0.05) { state.clips.shift(); left -= d; }
            else { c.in = round2(c.in + left * c.speed); left = 0; }
          }
        } else {
          let left = sec;
          while (left > 0 && state.clips.length) {
            const c = state.clips[state.clips.length - 1], d = clipDur(c);
            if (d <= left + 0.05) { state.clips.pop(); left -= d; }
            else { c.out = round2(c.out - left * c.speed); left = 0; }
          }
        }
        state.sel = state.clips[0] ? state.clips[0].id : null;
        reflow(); recompute(); renderAll(); draw(0);
        return `المدة بقت ${fmt(state.outDur)}`;
      })];
    }
  },

  loop: {
    say: 'تكرار',
    check: needClips,
    steps: (p) => {
      const times = clamp(Math.round(num(p.times, 2)), 2, 5);
      return [agS(`بكرر الفيديو ${times} مرات`, '#laneVideo', async () => {
        const base = state.clips.map((c) => ({ ...c }));
        const span = tlEnd();
        const made = [];
        for (let i = 1; i < times; i++) {
          for (const c of base) made.push({ ...c, id: 'c' + (++cid), start: round2(c.start + span * i) });
        }
        state.clips = state.clips.concat(made);
        recompute(); renderAll(); draw(state.outTime);
        return `${state.clips.length} كليب — المدة ${fmt(state.outDur)}`;
      })];
    }
  },

  speedRamp: {
    say: 'سبيد رامب',
    check: needClips,
    steps: (p) => [agS('بعمل سبيد رامب (تقسيم الكليب لسرعات متدرجة)', '.blk.v', async () => {
      const c = agClip(p); if (!c) return 'مفيش كليب';
      const i = state.clips.indexOf(c);
      const from = clamp(num(p.from, 1), 0.25, 4), to = clamp(num(p.to, 2), 0.25, 4);
      const parts = 3;
      const span = (c.out - c.in) / parts;
      const made = [];
      for (let k = 0; k < parts; k++) {
        const sp = round2(from + ((to - from) * k) / (parts - 1));
        made.push({ ...c, id: 'c' + (++cid), in: round2(c.in + span * k), out: round2(c.in + span * (k + 1)), speed: sp });
      }
      state.clips.splice(i, 1, ...made);
      state.sel = made[0].id;
      reflow(); recompute(); renderAll(); draw(state.outTime);
      return `الكليب اتقسم ${parts} أجزاء بسرعة ${from}× → ${to}×`;
    })]
  },

  addImage: {
    say: 'إضافة صورة',
    check: () => 'إضافة صورة لسه مش مدعومة — ارفع الصورة من زرار «+ فيديو» في لوحة المونتاج اليدوي',
    steps: () => []
  }
};

function buildSteps(action, params) {
  const def = AG_ACTIONS[action];
  if (!def) return null;
  return def.steps(params || {});
}

/* ---- deterministic Arabic parsing (works with no key) ---- */
function detParse(cmd) {
  const t = cmd.trim();
  const has = (re) => re.test(t);
  const after = (() => {
    const i = Math.max(t.indexOf(':'), t.indexOf('：'));
    return i > -1 ? t.slice(i + 1).trim() : '';
  })();
  const nums = (t.match(/\d+(?:[.,]\d+)?/g) || []).map((x) => Number(x.replace(',', '.')));
  const n0 = nums.length ? nums[0] : null;
  const clipScope = has(/الكليب|كليب|المقطع/);

  /* silence */
  if (has(/سكت|سكوت|صمت|صامت|وقفات|وقفة/)) return { action: 'trimSilences' };

  /* audio */
  if (has(/شيل الصوت|امسح الصوت|اقفل الصوت|أقفل الصوت|اقفل صوت|اكتم|كتم|اسكت|mute|من غير صوت|بدون صوت|بلاش صوت|شيل الموسيقى|شيل الموسيقي|امسح الموسيقى|امسح الموسيقي|من غير موسيقى/)) {
    return clipScope ? { action: 'muteClip', params: { on: true } } : { action: 'muteAll', params: { on: true } };
  }
  if (has(/رجّع الصوت|ارجع الصوت|أرجع الصوت|شغل الصوت|فك الكتم|unmute|رجّع الموسيقى|رجّع الموسيقي/)) {
    return clipScope ? { action: 'muteClip', params: { on: false } } : { action: 'muteAll', params: { on: false } };
  }
  if (has(/اخفض|وطّي|وطي|هدّي|هدي|قلل الصوت|صوت واطي|اخفض الصوت/)) {
    const v = n0 != null ? (n0 > 2 ? n0 / 100 : n0) : 0.4;
    return { action: 'volume', params: { scope: clipScope ? 'clip' : 'all', value: clamp(v, 0, 2) } };
  }
  if (has(/علي الصوت|علي صوت|كبّر الصوت|كبر الصوت|زود الصوت|ارفع الصوت|صوت عالي/)) {
    const v = n0 != null ? (n0 > 2 ? n0 / 100 : n0) : 1.6;
    return { action: 'volume', params: { scope: clipScope ? 'clip' : 'all', value: clamp(v, 0, 2) } };
  }
  if (has(/صوت/)) {
    if (has(/صامت|من غير|بدون|صفر|0%/)) return { action: 'volume', params: { scope: clipScope ? 'clip' : 'all', value: 0 } };
    if (n0 != null) return { action: 'volume', params: { scope: clipScope ? 'clip' : 'all', value: clamp(n0 > 2 ? n0 / 100 : n0, 0, 2) } };
  }

  /* delete */
  if (has(/امسح كل|شيل كل|احذف كل|فضّي|فضي|امسح التايم لاين|شيل التايم لاين|delete all/)) return { action: 'deleteAll' };
  if (has(/امسح|احذف|شيل الكليب|احذف الكليب|delete/)) return { action: 'deleteClip', params: {} };

  /* clip ops */
  if (has(/نسخة|انسخ|كرر الكليب|duplicate|نسخ/)) return { action: 'duplicate', params: {} };
  if (has(/اعكس|بالعكس|reverse|عكس الفيديو/)) return { action: 'reverse', params: {} };
  if (has(/جمّد|جمد|فريز|freeze|وقف الصورة/)) return { action: 'freeze', params: { dur: n0 != null ? n0 : 2 } };
  if (has(/(?:^|\s)لف(?:\s|$)|لف\s*الصورة|دوّر|دور\s*الصورة|rotate/i)) {
    const deg = has(/180/) ? 180 : has(/270|يسار|شمال/) ? 270 : 90;
    return { action: 'rotate', params: { deg } };
  }
  if (has(/مقاس|نسبة|كروب|crop|مربع|9:16|16:9|1:1/)) {
    let ratio = '9:16';
    if (has(/مربع|1:1/)) ratio = '1:1';
    else if (has(/16:9|عريض|لاندسكيب/)) ratio = '16:9';
    else if (has(/4:5/)) ratio = '4:5';
    return { action: 'crop', params: { ratio } };
  }
  if (has(/فيد ان|فيد إن|fade in|فيد إن|فيد دخول/)) return { action: 'fade', params: { side: 'in', dur: n0 != null ? n0 : 1 } };
  if (has(/فيد اوت|فيد أوت|fade out|فيد خروج/)) return { action: 'fade', params: { side: 'out', dur: n0 != null ? n0 : 1 } };
  if (has(/(?:^|\s)فيد(?:\s|$)|فيد\s*(?:ان|إن|اوت|أوت)|fade\s*(?:in|out)/i)) {
    return { action: 'fade', params: { side: has(/اخر|آخر|نهاية|out|أوت|اوت/) ? 'out' : 'in', dur: n0 != null ? n0 : 1 } };
  }
  if (has(/سطوع|bright/)) return { action: 'brightness', params: { dir: has(/وط|قلل|اخفض|down|أقل/) ? 'down' : 'up' } };
  if (has(/تباين|contrast/)) return { action: 'contrast', params: { dir: has(/وط|قلل|اخفض|down/) ? 'down' : 'up' } };
  if (has(/كرر|لوب|loop|repeat/)) return { action: 'loop', params: { times: n0 != null ? n0 : 2 } };
  if (has(/سبيد رامب|speed ramp|تدرج السرعة|سرعات متدرجة/)) return { action: 'speedRamp', params: { from: 1, to: 2 } };

  /* captions style/pos before generic caption */
  if (has(/كابشن|ترجم|سبتايتل/)) {
    if (has(/فوق|أعلى|اعلى/)) return { action: 'captionPos', params: { pos: 'top' } };
    if (has(/وسط|النص|نص الشاشة/)) return { action: 'captionPos', params: { pos: 'mid' } };
    if (has(/تحت|أسفل|اسفل/)) return { action: 'captionPos', params: { pos: 'bottom' } };
    if (has(/اصفر|أصفر|ابيض|أبيض|احمر|أحمر|اخضر|أخضر|ليموني/)) {
      let preset = 'yellow';
      if (has(/ابيض|أبيض/)) preset = 'white';
      else if (has(/احمر|أحمر/)) preset = 'red';
      else if (has(/اخضر|أخضر|ليموني/)) preset = 'lime';
      return { action: 'captionStyle', params: { preset } };
    }
    if (has(/كبير|كبّر|كبر/)) return { action: 'captionStyle', params: { size: 1.25 } };
    if (has(/صغير|صغّر|صغر/)) return { action: 'captionStyle', params: { size: 0.85 } };
  }

  /* duration ops */
  if (has(/شيل أول|امسح أول|قص أول|احذف أول/)) return { action: 'removeEdges', params: { side: 'start', seconds: n0 != null ? n0 : 1 } };
  if (has(/شيل آخر|امسح آخر|قص آخر|احذف آخر/)) return { action: 'removeEdges', params: { side: 'end', seconds: n0 != null ? n0 : 1 } };
  if (has(/خليه|خلي الفيديو|خلي المدة|طول الفيديو|يبقى طوله|make it/) && n0 != null) return { action: 'setTotal', params: { seconds: n0 } };
  if (has(/اقص|قص|اقطع/) && has(/ثانية|ثواني|sec/) && n0 != null) return { action: 'trimTo', params: { seconds: n0 } };

  /* existing surface */
  if (has(/جليتش/)) return { action: 'effect', params: { type: 'glitch' } };
  if (has(/اهتزاز|شيك/)) return { action: 'effect', params: { type: 'shake' } };
  if (has(/فلاش/)) return { action: 'effect', params: { type: 'flash' } };
  if (has(/كابشن|ترجم|على الشاشة|سبتايتل/)) return { action: 'captions', params: { text: after } };
  if (has(/فلتر|الوان|ألوان|لون|سينمائي|ابيض|أبيض|نيون|دافي|بارد|فيلم/)) {
    let key = 'film';
    if (/ابيض|أبيض|بلاك|bw/i.test(t)) key = 'bw';
    else if (/نيون/.test(t)) key = 'neon';
    else if (/بارد/.test(t)) key = 'cool';
    else if (/دافي|دافئ|ساخن/.test(t)) key = 'warm';
    else if (/سينمائي|فيلم/.test(t)) key = 'film';
    else if (/بدون|اصلي|أصلي/.test(t)) key = 'none';
    return { action: 'filter', params: { key } };
  }
  if (has(/سرعة|سرعه|سرّع|سرع|بطّئ|بطئ|اسرع|أسرع|ابطأ|أبطأ/)) {
    let v = n0 != null ? n0 : (/بط|ابطأ|أبطأ/.test(t) ? 0.5 : 1.5);
    if (v > 6) v = v / 10;
    return { action: 'speed', params: { value: v } };
  }
  if (has(/اقسم|قسّم|قسم|اقطع هنا|قطع هنا|سبليت/)) return { action: 'split' };
  if (has(/انتقال|ترانزيشن|ترانزيشنز/)) {
    let key = 'flash';
    if (/سلايد/.test(t)) key = 'slide';
    else if (/زوم/.test(t)) key = 'zoom';
    else if (/ديب|اسود|أسود/.test(t)) key = 'dip';
    return { action: 'transition', params: { key } };
  }
  if (has(/^(نص|عنوان|اكتب)/) && after) return { action: 'text', params: { text: after } };
  return null;
}

/* ---- model: primary interpreter when a key is saved, returns typed actions ---- */
const AG_SYSTEM = `انت مخرج مونتاج محترف. بتاخد أمر بالعامية المصرية + حالة التايم لاين الحالية، وبترجع JSON فقط بالشكل:
{"actions":[{"action":"اسم_الأكشن","params":{...}}],"say":"سطر قصير بالعامية"}
أو لو الأمر غامض: {"ask":"سؤال واحد قصير بالعامية"}

الأكشنات المتاحة وبارامتراتها (استخدم الأسماء بالحرف):
- trimSilences (مفيش بارامتر)
- captions {text}
- filter {key: warm|cool|film|bw|neon|none}
- speed {value: 0.25..4}
- split (مفيش)
- effect {type: flash|glitch|shake}
- text {text}
- transition {key: flash|slide|zoom|dip}
- muteAll {on: true|false}
- muteClip {index, on}
- volume {scope: "all"|"clip", value: 0..2, index?}
- deleteClip {index}
- deleteAll
- duplicate {index}
- crop {ratio: "9:16"|"1:1"|"4:5"|"16:9"}
- rotate {deg: 90|180|270, index?}
- reverse {index}
- freeze {dur, index?}
- fade {side: in|out, dur}
- brightness {dir: up|down}
- contrast {dir: up|down}
- captionStyle {preset: yellow|white|red|lime, size?}
- captionPos {pos: top|mid|bottom}
- trimTo {seconds}
- setTotal {seconds}
- removeEdges {side: start|end, seconds}
- loop {times: 2..5}
- speedRamp {index?, from, to}

قواعد:
- index يبدأ من 0 وبيشاور على كليبات التايم لاين اللي في الحالة.
- لو الأمر فيه أكتر من خطوة، رجّع أكتر من أكشن بالترتيب.
- متخترعش أكشن مش في القائمة. لو الأمر مش واضح اسأل سؤال واحد بس في ask.
- مفيش أي كلام خارج الـ JSON.`;

function agTimelineState() {
  return {
    duration: round2(state.outDur),
    clips: state.clips.map((c, i) => ({
      index: i,
      name: (mediaOf(c) || {}).name || '',
      start: round2(c.start || 0),
      dur: round2(clipDur(c)),
      speed: c.speed,
      filter: c.filter,
      transition: c.transition,
      muted: !!c.muted,
      volume: c.volume == null ? 1 : c.volume,
      reversed: !!c.reverse,
      rotated: c.rotate || 0
    })),
    texts: state.texts.map((x) => ({ at: round2(x.t), dur: x.dur, text: x.text })),
    captions: state.captions.map((x) => ({ start: round2(x.start), end: round2(x.end), text: x.text })),
    audio: { muted: state.audio.muted, volume: state.audio.volume },
    crop: state.crop,
    captionStyle: state.preset,
    captionPos: state.capPos,
    fadeIn: state.fadeIn,
    fadeOut: state.fadeOut
  };
}

function parseJsonLoose(raw) {
  let s = String(raw == null ? '' : raw).trim().replace(/^```(json)?/i, '').replace(/```$/, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b < 0) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
}

async function modelPlan(cmd) {
  const who = agModelWho();
  const user = 'حالة التايم لاين:\n' + JSON.stringify(agTimelineState()) + '\n\nالأمر: ' + cmd;
  let raw = '';
  try {
    raw = await callModel(AG_SYSTEM, user);
  } catch (e) {
    const st = e && e.status ? 'HTTP ' + e.status : (e && e.name === 'TypeError' ? 'شبكة/CORS' : 'خطأ');
    const msg = String((e && e.message) || '').slice(0, 180);
    agDbg('موديل ' + who + ' · ' + st + ' · ' + msg);
    return { error: (e && e.status === 401) ? 'المفتاح مرفوض (HTTP 401)' : st + ' — ' + msg, hard: e && e.status === 401 };
  }
  const j = parseJsonLoose(raw);
  if (!j) {
    agDbg('موديل ' + who + ' · رد مش JSON: ' + String(raw).replace(/\s+/g, ' ').slice(0, 200));
    return { error: 'رد الموديل مش JSON', raw: String(raw).slice(0, 200) };
  }
  if (j.ask && !j.actions) { agDbg('موديل ' + who + ' · سأل سؤال'); return { ask: String(j.ask) }; }
  const list = Array.isArray(j.actions) ? j.actions : (j.action ? [j] : []);
  const acts = list.map((x) => ({ action: x.action || x.type, params: x.params || {} })).filter((x) => x.action);
  agDbg('موديل ' + who + ' · ' + acts.length + ' أكشن: ' + acts.map((a) => a.action).join(', ').slice(0, 120));
  if (!acts.length) return { error: 'الموديل رجع خطة فاضية', raw: String(raw).slice(0, 200) };
  return { actions: acts, say: j.say || '' };
}

/* ---- runner ---- */
function agStepRow(label) {
  const d = document.createElement('div');
  d.className = 'step';
  d.innerHTML = `<span class="ic"></span><span class="tx">${label}</span>`;
  $('#agentSteps').append(d);
  return d;
}

const AG_VAGUE = /(ظبط|ظبّط|حسن|حسّن|حلو|حلوه|حلوة|شكل|نضيف|نضّف|احتراف|تعديل|مونتاج|عايزه يبقى|عايزه احسن)/;

function agAskQuestion() {
  const opts = [];
  const m = state.clips[0] ? mediaOf(state.clips[0]) : null;
  if (m && m.peaks && silenceRanges(m).length) opts.push('«اقص السكتات»');
  opts.push('«اعمل كابشن: ...»');
  opts.push('«فلتر ساخن»');
  opts.push('«سرعة 1.5»');
  const q = 'سؤال واحد: أظبط إيه بالظبط؟ ' + opts.join(' ولا ') + '؟';
  agLog(q, 'ask');
  return q;
}

function agHasKey() {
  const c = cfg();
  return !!c.key && (c.provider === 'groq' || c.provider === 'custom');
}

async function agResolve(cmd) {
  /* model first when a key is saved; deterministic parser otherwise or on failure */
  let modelErr = null;
  if (agHasKey()) {
    agLog('بفكر في الأمر بالموديل…');
    const mp = await modelPlan(cmd);
    if (mp && mp.ask) return { ask: mp.ask };
    if (mp && mp.actions && mp.actions.length) return { actions: mp.actions, via: 'model' };
    if (mp && mp.error) modelErr = mp.error;
  }
  const one = detParse(cmd);
  if (one) return { actions: [one], via: 'local', modelErr };
  return modelErr ? { error: modelErr } : null;
}

async function agRunCommand(cmd) {
  agLog('› ' + cmd, 'me');

  const resolved = await agResolve(cmd);
  if (resolved && resolved.error) {
    agLog('المفتاح متسجل بس الموديل مردّش: ' + resolved.error + '. اتأكد إن المفتاح كامل من console.groq.com/keys والزقه في ⚙ تاني (بيتنسخ من غير ما تاخد سطر جديد).', 'err');
    return;
  }
  if (!resolved) {
    if (AG_VAGUE.test(cmd)) { agAskQuestion(); return; }
    agLog('مش فاهم الأمر ده. اللي بعرفه: صوت وكتم، حذف ونسخ، مقاس ولف، عكس وتجميد، فيد، سطوع وتباين، كابشن وستايله، قص المدة، تكرار، سرعة، فلتر، مؤثرات، انتقال، نص، واقص السكتات.', 'err');
    return;
  }
  if (resolved.ask) { agLog(resolved.ask, 'ask'); return; }

  /* validate every action against the timeline before touching anything */
  const plan = [];
  for (const a of resolved.actions) {
    const def = AG_ACTIONS[a.action];
    if (!def) { agLog(`مش هعمل «${a.action}» — مش من ضمن أدوات البرنامج.`, 'err'); continue; }
    const reason = def.check ? def.check(a.params || {}) : null;
    if (reason) { agLog(`مش هعمل «${def.say || a.action}»: ${reason}`, 'err'); continue; }
    plan.push({ a, def });
  }
  if (!plan.length) return;

  if (resolved.via === 'local' && resolved.modelErr) {
    agDbg('موديل ' + agModelWho() + ' · ' + resolved.modelErr + ' · اشتغلت على الفهم المحلي');
  }
  AG.undo.push(agSnapshot());
  if (AG.undo.length > 12) AG.undo.shift();

  const done = [];
  for (const { a, def } of plan) {
    if (AG.stop) break;
    const steps = def.steps(a.params || {}) || [];
    await agRunSteps(steps);
    done.push(def.say || a.action);
  }
  if (done.length) agLog('خلصت: ' + done.join('، ') + (resolved.via === 'model' ? ' (فهمها الموديل)' : ' (فهم محلي)'), 'ok');
  agHideCursor();
  state.outTime = clamp(state.outTime, 0, state.outDur);
  draw(state.outTime);
}

async function agRunSteps(steps) {
  for (const st of steps) {
    if (AG.stop) { agLog('اتوقف.'); break; }
    const row = agStepRow(st.label);
    row.classList.add('run');
    const target = typeof st.target === 'string' ? document.querySelector(st.target) : st.target;
    await agMoveTo(target);
    await agTap();
    let res = '';
    try { res = await st.run(); row.classList.add('done'); }
    catch (e) { row.classList.add('fail'); res = 'فشل: ' + (e.message || ''); }
    if (res) {
      const tx = row.querySelector('.tx');
      tx.textContent = st.label + ' — ' + res;
    }
    await sleep(120);
  }
}

async function agRunAll(text) {
  if (AG.running) return;
  const cmds = String(text).split(/\n+/).map((s) => s.trim()).filter(Boolean);
  if (!cmds.length) return;
  AG.running = true; AG.stop = false;
  $('#agentSteps').innerHTML = '';
  $('#runCmd').disabled = true;
  for (const c of cmds) {
    if (AG.stop) break;
    await agRunCommand(c);
  }
  AG.running = false;
  $('#runCmd').disabled = false;
  $('#cmd').value = '';
}

$('#runCmd') && $('#runCmd').addEventListener('click', () => agRunAll($('#cmd').value));
$('#stopCmd') && $('#stopCmd').addEventListener('click', () => { AG.stop = true; agLog('هوقف بعد الخطوة الحالية.', 'err'); });
$('#undoCmd') && $('#undoCmd').addEventListener('click', () => {
  if (!AG.undo.length) { agLog('مفيش حاجة أتراجع عنها.', 'err'); return; }
  agRestore(AG.undo.pop());
  agLog('رجعت لآخر حالة قبل الأمر الأخير.');
});
$$('#cmdChips .chip[data-cmd]').forEach((c) => c.addEventListener('click', () => {
  const box = $('#cmd');
  box.value = box.value ? box.value + '\n' + c.dataset.cmd : c.dataset.cmd;
}));

/* ---- audio UI ---- */
function renderAudioUI() {
  const box = $('#audioChips');
  if (!box) return;
  const c = selClip();
  const mk = (k) => box.querySelector('[data-audio="' + k + '"]');
  const ma = mk('muteAll'); if (ma) ma.classList.toggle('on', state.audio.muted);
  const mc = mk('muteClip'); if (mc) mc.classList.toggle('on', !!(c && c.muted));
  const v = Math.round((c && c.volume != null ? c.volume : 1) * state.audio.volume * 100);
  ['vol0', 'vol50', 'vol100', 'vol150'].forEach((k, i) => {
    const b = mk(k); if (b) b.classList.toggle('on', v === [0, 50, 100, 150][i]);
  });
}
$('#audioChips') && $$('#audioChips .chip').forEach((b) => b.addEventListener('click', () => {
  const k = b.dataset.audio;
  const c = selClip();
  if (k === 'muteAll') state.audio.muted = !state.audio.muted;
  else if (k === 'muteClip') { if (c) c.muted = !c.muted; }
  else {
    const v = { vol0: 0, vol50: 0.5, vol100: 1, vol150: 1.5 }[k];
    if (c) c.volume = v;
    state.audio.volume = 1;
    if (c) c.muted = false;
  }
  refreshAudio(); renderAudioUI(); draw(state.outTime);
}));

/* ---------------- NLE timeline ---------------- */
const TL = { pps: 60, playX: 60, drag: null, suppress: false };
const el = (id) => document.getElementById(id);
const fmtT = (t) => { t = Math.max(0, t || 0); const m = Math.floor(t / 60); return m + ':' + (t % 60).toFixed(1).padStart(4, '0'); };
const tlTime = () => { const sc = el('nleScroll'); return sc ? (sc.scrollLeft + TL.playX) / TL.pps : 0; };

function tlSeek(t) {
  const sc = el('nleScroll'); if (!sc) return;
  TL.suppress = true;
  sc.scrollLeft = Math.max(0, t * TL.pps - TL.playX);
  TL.suppress = false;
  state.outTime = clamp(t, 0, state.outDur);
  const nt = el('nleTime'); if (nt) nt.textContent = fmtT(state.outTime);
  draw(state.outTime);
}

function tlFollow() {
  const sc = el('nleScroll'); if (!sc) return;
  const target = state.outTime * TL.pps - TL.playX;
  if (Math.abs(sc.scrollLeft - target) > 2) { TL.suppress = true; sc.scrollLeft = target; TL.suppress = false; }
  const nt = el('nleTime'); if (nt) nt.textContent = fmtT(state.outTime);
}

function tlRender() {
  const sc = el('nleScroll'), canvas = el('nleCanvas'), ruler = el('nleRuler');
  if (!sc || !canvas || !ruler) return;
  const d = tlDur();
  canvas.style.width = Math.max(sc.clientWidth, d * TL.pps + 24) + 'px';
  TL.playX = Math.round(sc.clientWidth * 0.34);
  el('nlePlayhead').style.left = TL.playX + 'px';

  const step = TL.pps >= 110 ? 0.5 : TL.pps >= 55 ? 1 : TL.pps >= 28 ? 2 : 5;
  let html = '';
  for (let t = 0; t <= d + step; t += step) html += `<div class="nle-tick" style="left:${t * TL.pps}px">${step < 1 ? t.toFixed(1) : Math.round(t)}s</div>`;
  ruler.innerHTML = html;

  const lv = el('laneVideo'), lo = el('laneOverlay'), la = el('laneAudio');
  lv.innerHTML = ''; lo.innerHTML = ''; la.innerHTML = '';

  for (const c of state.clips) {
    const m = mediaOf(c);
    const b = document.createElement('div');
    b.className = 'blk v' + (c.id === state.sel ? ' on' : '');
    b.style.left = (c.start * TL.pps) + 'px';
    b.style.width = Math.max(8, clipDur(c) * TL.pps) + 'px';
    if (m && m.thumb) b.style.backgroundImage = `url(${m.thumb})`;
    b.innerHTML = `<span class="lbl">${m ? (m.name || '').slice(0, 10) : ''}</span><span class="hdl l"></span><span class="hdl r"></span>`;
    b.dataset.id = c.id; b.dataset.kind = 'clip';
    lv.append(b);

    const a = document.createElement('div');
    a.className = 'blk a';
    a.style.left = (c.start * TL.pps) + 'px';
    a.style.width = Math.max(8, clipDur(c) * TL.pps) + 'px';
    a.dataset.id = c.id; a.dataset.kind = 'audio';
    const cvs = document.createElement('canvas');
    cvs.width = Math.max(8, Math.round(clipDur(c) * TL.pps));
    cvs.height = 30;
    a.append(cvs);
    la.append(a);
    if (m && m.peaks) drawWave(cvs, m, c);
  }

  for (const tx of state.texts) {
    const b = document.createElement('div');
    b.className = 'blk o';
    b.style.left = (tx.t * TL.pps) + 'px';
    b.style.width = Math.max(10, tx.dur * TL.pps) + 'px';
    b.innerHTML = `<span class="lbl">${tx.text.slice(0, 12)}</span><span class="hdl l"></span><span class="hdl r"></span>`;
    b.dataset.id = tx.id; b.dataset.kind = 'text';
    lo.append(b);
  }
  for (const e of state.effects) {
    const b = document.createElement('div');
    b.className = 'blk o fx';
    b.style.left = (e.t * TL.pps) + 'px';
    b.style.width = Math.max(10, e.dur * TL.pps) + 'px';
    b.innerHTML = `<span class="lbl">${e.type === 'flash' ? '⚡' : e.type === 'glitch' ? '📺' : '💥'}</span>`;
    b.dataset.id = e.id; b.dataset.kind = 'fx';
    lo.append(b);
  }
  const nt = el('nleTime'); if (nt) nt.textContent = fmtT(state.outTime);
}

function drawWave(cvs, m, c) {
  const x = cvs.getContext('2d');
  const w = cvs.width, h = cvs.height;
  x.clearRect(0, 0, w, h);
  x.fillStyle = '#3DDC84';
  const peaks = m.peaks;
  const n = peaks.length;
  const from = (c.in / m.dur) * n, to = (c.out / m.dur) * n;
  for (let i = 0; i < w; i++) {
    const idx = Math.floor(from + (to - from) * (i / w));
    const v = peaks[Math.min(n - 1, Math.max(0, idx))] || 0;
    const bh = Math.max(1, v * (h - 4));
    x.fillRect(i, (h - bh) / 2, 1, bh);
  }
}

async function computePeaks(m) {
  if (m.peaks || m.peaksBusy) return;
  m.peaksBusy = true;
  try {
    const buf = await (await fetch(m.el.src)).arrayBuffer();
    const AC = window.AudioContext || window.webkitAudioContext;
    const ac = new AC();
    const audio = await ac.decodeAudioData(buf);
    const data = audio.getChannelData(0);
    const N = 600, step = Math.max(1, Math.floor(data.length / N));
    const peaks = new Float32Array(N);
    let mx = 0;
    for (let i = 0; i < N; i++) {
      let v = 0;
      for (let j = 0; j < step; j++) { const a = Math.abs(data[i * step + j] || 0); if (a > v) v = a; }
      peaks[i] = v; if (v > mx) mx = v;
    }
    if (mx > 0) for (let i = 0; i < N; i++) peaks[i] = peaks[i] / mx;
    m.peaks = peaks;
    ac.close && ac.close();
    tlRender();
  } catch (e) {}
  m.peaksBusy = false;
}

function snapTime(v, exclude) {
  const cands = [0, state.outTime];
  for (const c of state.clips) if (c !== exclude) cands.push(c.start, c.start + clipDur(c));
  for (const t of state.texts) cands.push(t.t, t.t + t.dur);
  let best = v, bd = 8 / TL.pps;
  for (const c of cands) { const dd = Math.abs(c - v); if (dd < bd) { bd = dd; best = c; } }
  return best;
}

function onTlDown(e) {
  const sc = el('nleScroll'); if (!sc) return;
  const blk = e.target.closest ? e.target.closest('.blk') : null;
  if (!blk) { TL.drag = { mode: 'scrub', x: e.clientX, s0: sc.scrollLeft }; e.preventDefault(); return; }
  const kind = blk.dataset.kind, id = blk.dataset.id;
  if (kind === 'audio') return;
  const rect = blk.getBoundingClientRect();
  const edge = (e.clientX - rect.left < 14) ? 'l' : ((rect.right - e.clientX) < 14 ? 'r' : 'm');
  const d = { kind, id, x: e.clientX, el: blk, mode: edge === 'm' ? 'move' : (edge === 'l' ? 'trimL' : 'trimR') };
  if (kind === 'clip') { const c = clipById(id); if (!c) return; state.sel = c.id; d.start0 = c.start; d.in0 = c.in; d.out0 = c.out; d.speed = c.speed; d.mediaDur = mediaOf(c).dur; renderClipTools(); tlRender(); }
  if (kind === 'text') { const tx = state.texts.find((x) => x.id === id); if (!tx) return; d.t0 = tx.t; d.dur0 = tx.dur; }
  if (kind === 'fx') { const fx = state.effects.find((x) => x.id === id); if (!fx) return; d.t0 = fx.t; d.mode = 'move'; }
  TL.drag = d;
  try { blk.setPointerCapture(e.pointerId); } catch (err) {}
  e.preventDefault();
}

function onTlMove(e) {
  const d = TL.drag; if (!d) return;
  const dx = e.clientX - d.x;
  if (d.mode === 'scrub') { el('nleScroll').scrollLeft = d.s0 - dx; return; }
  const dt = dx / TL.pps;
  if (d.kind === 'clip') {
    const c = clipById(d.id); if (!c) return;
    if (d.mode === 'move') {
      c.start = Math.max(0, snapTime(d.start0 + dt, c));
      d.el.style.left = (c.start * TL.pps) + 'px';
      state.outTime = clamp(c.start + Math.min(0.08, clipDur(c) / 2), 0, 1e9);
    } else if (d.mode === 'trimL') {
      const ns = Math.max(0, d.start0 + dt);
      const nin = clamp(d.in0 + (ns - d.start0) * d.speed, 0, c.out - 0.25);
      c.in = nin;
      c.start = d.start0 + (nin - d.in0) / d.speed;
      d.el.style.left = (c.start * TL.pps) + 'px';
      d.el.style.width = Math.max(8, clipDur(c) * TL.pps) + 'px';
      state.outTime = c.start + 0.02;
    } else {
      const nout = clamp(d.out0 + dt * d.speed, c.in + 0.25, d.mediaDur);
      c.out = nout;
      d.el.style.width = Math.max(8, clipDur(c) * TL.pps) + 'px';
      state.outTime = c.start + clipDur(c) - 0.02;
    }
  } else if (d.kind === 'text') {
    const tx = state.texts.find((x) => x.id === d.id); if (!tx) return;
    if (d.mode === 'move') { tx.t = Math.max(0, snapTime(d.t0 + dt, null)); d.el.style.left = (tx.t * TL.pps) + 'px'; state.outTime = tx.t + 0.02; }
    else if (d.mode === 'trimL') { const nt2 = Math.max(0, d.t0 + dt); tx.dur = Math.max(0.3, d.dur0 - (nt2 - d.t0)); tx.t = nt2; d.el.style.left = (tx.t * TL.pps) + 'px'; d.el.style.width = tx.dur * TL.pps + 'px'; state.outTime = tx.t + 0.02; }
    else { tx.dur = Math.max(0.3, d.dur0 + dt); d.el.style.width = tx.dur * TL.pps + 'px'; state.outTime = tx.t + tx.dur - 0.02; }
  } else if (d.kind === 'fx') {
    const fx = state.effects.find((x) => x.id === d.id); if (!fx) return;
    fx.t = Math.max(0, d.t0 + dt); d.el.style.left = (fx.t * TL.pps) + 'px'; state.outTime = fx.t + 0.02;
  }
  state.outTime = clamp(state.outTime, 0, Math.max(1, tlDur()));
  const nt = el('nleTime'); if (nt) nt.textContent = fmtT(state.outTime);
  draw(state.outTime);
}

function onTlUp() {
  if (!TL.drag) return;
  const wasDrag = TL.drag.mode !== 'scrub';
  TL.drag = null;
  if (wasDrag) { recompute(); renderAll(); tlSeek(state.outTime); }
}

function tlInit() {
  const view = el('nleView'), sc = el('nleScroll');
  if (!view || !sc || view.dataset.init) return;
  view.dataset.init = '1';
  el('nleCanvas').addEventListener('pointerdown', onTlDown);
  window.addEventListener('pointermove', onTlMove);
  window.addEventListener('pointerup', onTlUp);
  window.addEventListener('pointercancel', onTlUp);
  sc.addEventListener('scroll', () => {
    if (TL.suppress) return;
    const t = clamp(tlTime(), 0, Math.max(0.1, state.outDur));
    state.outTime = t;
    const nt = el('nleTime'); if (nt) nt.textContent = fmtT(t);
    if (!state.playing) draw(t);
  });
  $$('.zb').forEach((b) => b.addEventListener('click', () => {
    const t = tlTime();
    TL.pps = clamp(TL.pps * (Number(b.dataset.z) > 0 ? 1.4 : 1 / 1.4), 20, 220);
    el('nleZoom').textContent = Math.round(TL.pps);
    tlRender(); tlSeek(t);
  }));
  let pinch = null;
  view.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinch = { d: Math.hypot(dx, dy), pps: TL.pps, t: tlTime() };
    }
  }, { passive: true });
  view.addEventListener('touchmove', (e) => {
    if (!pinch || e.touches.length !== 2) return;
    const dx = e.touches[0].clientX - e.touches[1].clientX;
    const dy = e.touches[0].clientY - e.touches[1].clientY;
    const d = Math.hypot(dx, dy);
    TL.pps = clamp(pinch.pps * (d / pinch.d), 20, 220);
    el('nleZoom').textContent = Math.round(TL.pps);
    tlRender(); tlSeek(pinch.t);
  }, { passive: true });
  view.addEventListener('touchend', () => { pinch = null; }, { passive: true });
}

/* ---------------- inputs ---------------- */
const fileInput = $('#fileInput'), fileInput2 = $('#fileInput2');
$('#pickBtn') && $('#pickBtn').addEventListener('click', () => fileInput.click());
fileInput && fileInput.addEventListener('change', (e) => {
  const files = [...(e.target.files || [])];
  if (files.length) addFiles(files);
  e.target.value = '';
});
$('#addMediaBtn') && $('#addMediaBtn').addEventListener('click', () => fileInput2.click());
fileInput2 && fileInput2.addEventListener('change', (e) => {
  const files = [...(e.target.files || [])];
  if (files.length) addFiles(files);
  e.target.value = '';
});
const drop = $('#drop');
if (drop) {
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => { const files = [...(e.dataTransfer.files || [])]; if (files.length) addFiles(files); });
}
$('#demoBtn') && $('#demoBtn').addEventListener('click', () => {
  fetch('demo.mp4').then((r) => r.blob()).then((b) => addFiles([new File([b], 'demo.mp4', { type: b.type })]));
});

/* ---------------- boot ---------------- */
function buildChips() {
  const sp = $('#speedChips');
  if (sp && !sp.children.length) SPEEDS.forEach((s) => {
    const b = document.createElement('button');
    b.className = 'chip'; b.dataset.speed = s; b.textContent = s + '×';
    sp.append(b);
  });
  const fl = $('#filterChips');
  if (fl && !fl.children.length) Object.entries(FILTERS).forEach(([k, v]) => {
    const b = document.createElement('button');
    b.className = 'chip'; b.dataset.filter = k; b.textContent = v.label;
    fl.append(b);
  });
  const tr = $('#transChips');
  if (tr && !tr.children.length) Object.entries(TRANS).forEach(([k, v]) => {
    const b = document.createElement('button');
    b.className = 'chip'; b.dataset.trans = k; b.textContent = v;
    tr.append(b);
  });
}
buildChips();
updateKeyHint();
// rebind dynamic chip handlers after build
function bindChips() {
  $$('#speedChips .chip').forEach((b) => b.onclick = () => { const c = selClip(); if (!c) return; c.speed = Number(b.dataset.speed); recompute(); renderAll(); draw(state.outTime); });
  $$('#filterChips .chip').forEach((b) => b.onclick = () => { const c = selClip(); if (!c) return; c.filter = b.dataset.filter; renderClipTools(); draw(state.outTime); });
  $$('#transChips .chip').forEach((b) => b.onclick = () => { const c = selClip(); if (!c) return; c.transition = b.dataset.trans; renderClipTools(); draw(state.outTime); });
}
bindChips();
setInterval(bindChips, 1500);

window.addEventListener('resize', () => draw(state.outTime));
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => draw(state.outTime));

const qs = new URLSearchParams(location.search);
if (qs.get('demo')) {
  fetch('demo.mp4').then((r) => r.blob()).then((b) => addFiles([new File([b], 'demo.mp4', { type: b.type })]))
    .then(() => {
      if (qs.get('plan')) {
        applyPlan({ hook: 'التريند مش صدفة', captions: ['الفيديو ده', 'اتعمل في', 'دقيقة واحدة', 'من غير كاب كات'], preset: qs.get('preset') || 'yellow', grade: 'warm' });
        state.outTime = 2.4;
      }
      if (qs.get('demo2')) {
        state.outTime = 3.2; splitClip();
        const c1 = state.clips[0]; c1.filter = 'bw'; c1.transition = 'flash';
        const c2 = state.clips[1]; if (c2) { c2.speed = 1.5; c2.filter = 'warm'; c2.transition = 'zoom'; }
        state.effects.push({ id: 'e1', type: 'glitch', t: 1.2, dur: 0.5 });
        state.texts.push({ id: 't1', text: 'أدوات المونتاج', t: 0.4, dur: 3, pos: 'top', anim: 'pop' });
        state.sel = c1.id;
        recompute(); renderAll();
        state.outTime = 1.4;
      }
      if (qs.get('ai')) { $('#brief').value = 'فيديو لكافيه في المنصورة، عايزه تريند سريع، كابشن أصفر كبير'; $('#aiBtn').click(); }
      draw(state.outTime);
    });
}
requestAnimationFrame(tick);
draw(0);
})();
