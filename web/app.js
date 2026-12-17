import { LAYOUT } from './layout.js';
import { Keyboard, MODES, MAX_FRAMES, SCREEN_W, SCREEN_H } from './hid.js';
import { light, REACTIVE, HID_TO_CODE } from './effects.js';

// ---------- constants ----------
const FN_CODE = 0xaf;
const KEYS = LAYOUT.map(([code, cap, name, slot, x, y, w, h, group]) => ({ code, cap, name, slot, x, y, w, h, dark: group !== 'b', nx: (x + w / 2) / 605, ny: (y + h / 2) / 236 }));
const BY_SLOT = Object.fromEntries(KEYS.map((k) => [k.slot, k]));
const EXTRAS = [['F13', 0x68], ['F14', 0x69], ['F15', 0x6a], ['F16', 0x6b], ['F17', 0x6c], ['F18', 0x6d], ['F19', 0x6e], ['F20', 0x6f],
  ['Print Screen', 0x46], ['Scroll Lock', 0x47], ['Pause', 0x48], ['Insert', 0x49], ['Page Up', 0x4b], ['Page Down', 0x4e], ['Menu', 0x65]];
const KEY_NAMES = { ...Object.fromEntries(KEYS.filter((k) => k.code !== FN_CODE).map((k) => [k.code, k.name])), ...Object.fromEntries(EXTRAS.map(([n, c]) => [c, n])) };
const MEDIA = [['Play / Pause', 0xcd], ['Next track', 0xb5], ['Previous track', 0xb6], ['Stop', 0xb7], ['Volume up', 0xe9], ['Volume down', 0xea], ['Mute', 0xe2]];
const MOD_BITS = [['Ctrl', 1], ['Shift', 2], ['Alt', 4], ['Win', 8]];
const SWATCHES = [['Red', '#FF3B30'], ['Amber', '#F0D06A'], ['Green', '#4ADE80'], ['Cyan', '#22D3EE'], ['Violet', '#8B5CF6'], ['Pink', '#FF40D9'], ['White', '#FFFFFF']];
const RAINBOW = 'linear-gradient(90deg,#FF3B30,#F0D06A,#4ADE80,#22D3EE,#8B5CF6,#FF40D9)';
// Each effect has two directions; the keyboard takes 0 or 1. Checked on the keyboard:
// Rolling, Flowing, Tilt: 0 moves right, 1 left. Rotating is the other way round.
// Scrolling (control bit 8) moves vertically.
// [arrow, label, value sent, preview direction (effects.js: 0 left, 1 right, 2 up, 3 down)]
const dirOptions = (mode) => mode === 10 ? [['↑', 'Up', 1, 2], ['↓', 'Down', 0, 3]]
  : mode === 12 ? [['←', 'Left', 0, 0], ['→', 'Right', 1, 1]]
  : [['←', 'Left', 1, 0], ['→', 'Right', 0, 1]];
const previewDir = (mode, d) => (dirOptions(mode).find((o) => o[2] === d) || dirOptions(mode)[0])[3];
const ICONS = {
  light: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.8V16h5v-.3c0-.7.4-1.4 1-1.8A6 6 0 0 0 12 3z',
  keys: 'M3 7h18v10H3zM7 11h.01M11 11h.01M15 11h.01M8 14h8',
  screen: 'M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2',
  device: 'M9 3v5M15 3v5M7 8h10v4a5 5 0 0 1-10 0zM12 17v4',
};
const VIEWS = [['light', 'Lighting'], ['keys', 'Keys'], ['screen', 'Screen'], ['device', 'Device']];
const PS = 1.5, PT = 1.6;        // preview / picker scale
const KB_W = 605, KB_H = 236;    // layout size in app units

// ---------- state ----------
// Saved settings: anything unreadable or out of range falls back to the defaults.
function loadSaved() {
  let s;
  try { s = JSON.parse(localStorage.getItem('ea75') || '{}'); } catch { return {}; }
  if (!s || typeof s !== 'object') return {};
  const out = {}, oneOf = (v, list) => list.includes(v);
  const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  if (oneOf(s.view, ['light', 'keys', 'screen', 'device'])) out.view = s.view;
  if (oneOf(s.filter, ['all', 'colour', 'cycle', 'off'])) out.filter = s.filter;
  if (oneOf(s.layer, ['base', 'fn'])) out.layer = s.layer;
  if (oneOf(s.fit, ['cover', 'contain'])) out.fit = s.fit;
  if (typeof s.live === 'boolean') out.live = s.live;
  if (typeof s.legends === 'boolean') out.legends = s.legends;
  const l = s.light;
  if (l && int(l.mode, 0, MODES.length - 1) && /^#[0-9A-Fa-f]{6}$/.test(l.color) && typeof l.rainbow === 'boolean'
    && int(l.bri, 0, 5) && int(l.speed, 0, 5) && int(l.dir, 0, 3)) {
    // older versions saved 0-3 (left/right/up/down); only 0 and 1 mean anything to the keyboard
    out.light = { mode: l.mode, color: l.color.toUpperCase(), rainbow: l.rainbow, bri: l.bri, speed: l.speed, dir: l.dir <= 1 ? l.dir : 0 };
  }
  if (typeof s.applied === 'string') out.applied = s.applied;
  const okRemap = (r) => r && ((r.type === 'key' && int(r.code, 4, 0xe7) && int(r.mods ?? 0, 0, 255))
    || (r.type === 'media' && int(r.usage, 1, 0xffff)) || r.type === 'disable');
  out.remaps = { base: {}, fn: {} };
  for (const layer of ['base', 'fn']) {
    for (const [slot, r] of Object.entries(s.remaps?.[layer] || {})) if (BY_SLOT[slot] && okRemap(r)) out.remaps[layer][slot] = r;
  }
  return out;
}
const saved = loadSaved();
const st = {
  view: 'light', filter: 'all', live: true, legends: false, layer: 'base', fit: 'cover',
  light: { mode: 11, color: '#22D3EE', rainbow: false, bri: 4, speed: 3, dir: 0 },
  applied: null, remaps: { base: {}, fn: {} },
  ...saved,
  // not persisted
  step: 'src', src: null, action: 'key', dst: null, media: null, mods: 0,
  frames: [], file: null, upload: null, log: [], screenDirty: false,
};
const save = () => localStorage.setItem('ea75', JSON.stringify({
  view: st.view, filter: st.filter, live: st.live, legends: st.legends, layer: st.layer, fit: st.fit,
  light: st.light, applied: st.applied, remaps: st.remaps,
}));

const kb = new Keyboard();
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const icon = (d, size = 18) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"></path></svg>`;
const canSend = () => kb.testMode || kb.connected;
const canScreen = () => kb.testMode || kb.kind === 'cable';

function toast(msg, err = false) {
  const t = document.createElement('div');
  t.className = `toast${err ? ' err' : ''}`; t.setAttribute('role', 'status'); t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 3500);
}
async function act(fn, okMsg) {
  try { await fn(); if (okMsg) toast(okMsg); }
  catch (e) { toast(e.message, true); kb.log('err', e.message); }
  render();
}

// ---------- lighting helpers ----------
const func = () => MODES[st.light.mode][1];
const isOff = () => st.light.mode === 0;
const isCycle = () => func() === 3;
const showsRainbow = () => (st.light.rainbow && !!(func() & 32)) || isCycle();
const lightDirty = () => JSON.stringify(st.light) !== st.applied;

// ---------- top bar ----------
function renderTop() {
  const remapCount = Object.keys(st.remaps.base).length + Object.keys(st.remaps.fn).length;
  $('stats').innerHTML = [
    ['Mode', MODES[st.light.mode][0]], ['Brightness', `${st.light.bri}/5`], ['Remaps', remapCount],
    ['Screen', st.frames.length ? `${st.frames.length} frame${st.frames.length > 1 ? 's' : ''}${st.screenDirty ? ' · not uploaded' : ''}` : '—'],
  ].map(([l, v]) => `<span class="stat">${l}<b>${esc(v)}</b></span>`).join('');
  const chip = $('conn-chip'), btn = $('conn-btn');
  if (kb.kind === 'cable') { chip.className = 'chip ok'; chip.textContent = kb.busy ? 'USB cable · working…' : 'USB cable · connected'; }
  else if (kb.kind === 'dongle') { chip.className = 'chip ok'; chip.textContent = kb.busy ? 'Wireless · working…' : 'Wireless · connected'; }
  else if (kb.testMode) { chip.className = 'chip warn'; chip.textContent = 'Test mode · nothing is sent'; }
  else { chip.className = 'chip'; chip.textContent = 'Not connected'; }
  btn.textContent = kb.connected ? 'Disconnect' : 'Connect';
  btn.className = kb.connected ? 'btn' : 'btn primary';
  btn.disabled = !kb.supported || kb.busy;
}

// ---------- live preview ----------
const previewKeys = [];
let lcdCtx;
function buildPreview() {
  const box = $('kb-preview');
  box.style.width = `${KB_W * PS}px`; box.style.height = `${KB_H * PS}px`;
  for (const k of KEYS) {
    const el = document.createElement('div');
    el.className = 'pk'; el.title = k.name; el.textContent = k.cap; if (k.dark) el.dataset.dark = '1';
    Object.assign(el.style, { left: `${k.x * PS + 2}px`, top: `${k.y * PS + 2}px`, width: `${k.w * PS - 4}px`, height: `${k.h * PS - 4}px` });
    box.appendChild(el); previewKeys.push([k, el]);
  }
  // knob and screen sit in the right-hand column of the real keyboard
  const knob = document.createElement('div');
  knob.className = 'knob'; knob.setAttribute('aria-hidden', 'true');
  Object.assign(knob.style, { left: `${573 * PS}px`, top: '-2px', width: `${32 * PS}px`, height: `${32 * PS}px` });
  const lcd = document.createElement('div');
  lcd.className = 'lcd'; lcd.setAttribute('role', 'img'); lcd.setAttribute('aria-label', 'Keyboard screen preview');
  Object.assign(lcd.style, { left: `${573 * PS}px`, top: `${125 * PS}px`, width: `${32 * PS}px`, height: `${57 * PS}px` });
  const c = document.createElement('canvas'); c.width = SCREEN_W; c.height = SCREEN_H; lcd.appendChild(c);
  lcdCtx = c.getContext('2d');
  box.append(knob, lcd);
}

const CAP_SHADOW = 'inset 0 -4px 0 rgba(0,0,0,.28), inset 0 1px 0 rgba(255,255,255,.22)';
const HINTS = { 2: 'Type on your keyboard: each key you press lights up', 3: 'Type on your keyboard: each key you press goes dark',
  13: 'Type on your keyboard: light bursts out from each key', 14: 'Type on your keyboard: light shoots up from each key', 15: 'Type on your keyboard: ripples spread from each key' };

function renderPreview() {
  for (const [, el] of previewKeys) {
    el.style.background = el.dataset.dark ? 'var(--cap-dark)' : 'var(--cap-light)';
    el.classList.toggle('legend-off', !st.legends);
  }
  const rb = showsRainbow(), b = st.light.bri;
  $('mode-line').textContent = isOff() ? 'LED OFF' : `${MODES[st.light.mode][0].toUpperCase()} · BRIGHTNESS ${b}/5 · SPEED ${st.light.speed}/5 · ${rb ? 'RAINBOW' : st.light.color}`;
  $('preview-hint').textContent = `${st.live && HINTS[st.light.mode] ? HINTS[st.light.mode] : 'Hover a key to highlight it'} · a simulation of the keyboard’s lights${st.frames.length && st.screenDirty ? ' · screen image not uploaded yet' : ''}`;
  for (const [id, key] of [['t-live', 'live'], ['t-legends', 'legends']]) $(id).setAttribute('aria-checked', String(st[key]));
  if (!st.frames.length) drawClock();
  drawLights(performance.now());
}

// ---------- animated lights ----------
const presses = [];
let lastRealPress = -1e9, lastAutoPress = 0;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

function press(k, now) { presses.push({ nx: k.nx, ny: k.ny, t: now / 1000 }); if (presses.length > 40) presses.shift(); }

let plateEl, wasOn = true;
function drawLights(now) {
  const L = st.light, on = st.live && !isOff() && L.bri > 0;
  if (!on && !wasOn) return;   // already drawn dark; nothing animates
  wasOn = on;
  const rainbowFlag = L.rainbow && !!(func() & 32), pdir = previewDir(L.mode, L.dir);
  const t = reduceMotion.matches ? 2 : now / 1000;
  while (presses.length && t - presses[0].t > 4) presses.shift();
  // reactive effects: when you're not typing, tap random keys so there's something to see
  if (on && REACTIVE.has(L.mode) && now - lastRealPress > 2500 && now - lastAutoPress > 900 - L.speed * 100) {
    lastAutoPress = now; press(KEYS[Math.floor(Math.random() * KEYS.length)], now);
  }
  let sum = 0;
  for (const [k, el] of previewKeys) {
    let sh = CAP_SHADOW;
    if (on) {
      const r = light(L.mode, k, t, { speed: L.speed, dir: pdir, presses });
      let hue = r.hue;
      if (hue == null && rainbowFlag) hue = (k.nx * 300 + t * 40) % 360;
      const c = hue == null ? L.color : `hsl(${Math.round(hue)} 90% 58%)`;
      const lv = Math.max(0, Math.min(1, r.i)) * (0.35 + 0.13 * L.bri);
      sum += lv;
      if (lv > 0.02) sh += `, 0 0 0 1px color-mix(in srgb, ${c} ${Math.round(lv * 80)}%, transparent), 0 0 ${Math.round(4 + 10 * lv)}px ${Math.round(1 + 3 * lv)}px color-mix(in srgb, ${c} ${Math.round(lv * 80)}%, transparent)`;
    }
    if (el._sh !== sh) { el.style.boxShadow = sh; el._sh = sh; }
  }
  const avg = sum / previewKeys.length;
  const tint = rainbowFlag || isCycle() ? '#7C5CFF' : L.color;
  const plate = on ? `color-mix(in srgb, ${tint} ${Math.round(4 + avg * 22)}%, #141518)` : '#1A1B1E';
  plateEl ??= $('plate');
  if (plateEl._bg !== plate) { plateEl.style.background = plate; plateEl._bg = plate; }
}

// about 30 frames a second; skipped while the tab is hidden
setInterval(() => { if (!document.hidden) drawLights(performance.now()); }, 33);

// real key presses drive the reactive effects (the keyboard's own lights react the same way)
const BY_EVENT_CODE = Object.fromEntries(KEYS.filter((k) => HID_TO_CODE[k.code]).map((k) => [HID_TO_CODE[k.code], k]));
document.addEventListener('keydown', (e) => {
  const k = BY_EVENT_CODE[e.code];
  if (!k || e.repeat) return;
  const now = performance.now();
  lastRealPress = now; press(k, now);
});

// screen preview: plays the loaded frames, or shows a clock like the keyboard does
let lcdTimer = null;
function drawClock() {
  const ctx = lcdCtx; ctx.fillStyle = '#050506'; ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
  ctx.fillStyle = showsRainbow() ? '#F0D06A' : isOff() ? '#EDEDEF' : st.light.color;
  ctx.font = '600 40px Inter, system-ui, sans-serif'; ctx.textAlign = 'center';
  const now = new Date();
  ctx.fillText(`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`, SCREEN_W / 2, SCREEN_H / 2 + 14);
}
function playLcd() {
  clearTimeout(lcdTimer);
  if (!st.frames.length) { drawClock(); return; }
  let i = 0;
  const step = () => {
    const f = st.frames[i]; lcdCtx.putImageData(f.image, 0, 0);
    i = (i + 1) % st.frames.length;
    if (st.frames.length > 1) lcdTimer = setTimeout(step, Math.max(20, f.delay));
  };
  step();
}
setInterval(() => { if (!st.frames.length) drawClock(); }, 20000);

// ---------- nav and panel head ----------
function renderNav() {
  $('nav').innerHTML = VIEWS.map(([id, label]) =>
    `<button class="nav-btn" data-act="view" data-arg="${id}"${st.view === id ? ' aria-current="page"' : ''}>${icon(ICONS[id])}<span>${label}</span></button>`).join('');
}

const TITLES = {
  light: ['Lighting', 'Pick an effect, tune it, then press Apply'],
  keys: ['Keys', 'Pick the key to change, then what it becomes'],
  screen: ['Screen', 'Upload an image or GIF to the keyboard’s 135 × 240 screen · USB cable only'],
  device: ['Device', 'Connection details, resets and the USB traffic log'],
};
function renderHead() {
  $('view-title').textContent = TITLES[st.view][0];
  $('view-sub').textContent = st.view === 'keys' && st.layer === 'fn'
    ? 'Fn layer: what keys do while you hold Fn'
    : TITLES[st.view][1];
  let defs = [], active, act;
  if (st.view === 'light') {
    defs = [['all', 'All', 20], ['colour', 'Single colour', MODES.filter((m) => m[1] & 16).length], ['cycle', 'Colour cycle', 2], ['off', 'Off', 1]];
    active = st.filter; act = 'filter';
  } else if (st.view === 'keys') {
    defs = [['base', 'Base layer', Object.keys(st.remaps.base).length], ['fn', 'Fn layer', Object.keys(st.remaps.fn).length]];
    active = st.layer; act = 'layer';
  } else if (st.view === 'screen') {
    defs = [['cover', 'Fill', ''], ['contain', 'Fit', '']]; active = st.fit; act = 'fit';
  }
  $('filters').innerHTML = defs.map(([id, label, n]) =>
    `<button class="filter" data-act="${act}" data-arg="${id}" aria-pressed="${active === id}">${label}${n === '' ? '' : `<span class="count">${n}</span>`}</button>`).join('');
}

// ---------- views ----------
function gauge(label, key, uses) {
  const v = st.light[key];
  return `<div class="tile gauge${uses ? '' : ' muted'}">
    <span class="label">${label}</span>
    <svg role="img" aria-label="${label} ${v} of 5" width="124" height="76" viewBox="0 0 140 86">
      <defs><linearGradient id="gg" x1="0" x2="1"><stop offset="0" stop-color="#4ADE80"/><stop offset=".6" stop-color="#F0D06A"/><stop offset="1" stop-color="#F97316"/></linearGradient></defs>
      <path d="M18 74 A52 52 0 0 1 122 74" fill="none" stroke="#2A2A2F" stroke-width="10" stroke-linecap="round"/>
      <path d="M18 74 A52 52 0 0 1 122 74" fill="none" stroke="url(#gg)" stroke-width="10" stroke-linecap="round" stroke-dasharray="${(v / 5) * 163.4} 400"/>
      <line x1="70" y1="74" x2="70" y2="34" stroke="#EDEDEF" stroke-width="3" stroke-linecap="round" transform="rotate(${-90 + (v / 5) * 180} 70 74)"/>
      <circle cx="70" cy="74" r="6" fill="#EDEDEF"/>
    </svg>
    <div class="gauge-ctl">
      <button class="round" data-act="step" data-arg="${key}:-1" aria-label="Lower ${label.toLowerCase()}"${uses ? '' : ' disabled'}>−</button>
      <span class="gauge-val">${v} / 5</span>
      <button class="round" data-act="step" data-arg="${key}:1" aria-label="Raise ${label.toLowerCase()}"${uses ? '' : ' disabled'}>+</button>
    </div>
  </div>`;
}

function applyTile(dirty, note, label, action, extra = '') {
  const blocked = !canSend();
  return `<div class="apply-tile${dirty ? '' : ' clean'}">
    <span class="note">${blocked ? 'Connect the keyboard first' : note}</span>
    <button class="btn primary" data-act="${action}"${blocked || kb.busy ? ' disabled' : ''}>${label}</button>${extra}
  </div>`;
}

function viewLight() {
  const f = func(), L = st.light, rb = showsRainbow();
  const usesColour = !!(f & 16), usesDir = !!(f & 12), rainbowOk = !!(f & 32);
  const inFilter = (mf) => st.filter === 'all' || (st.filter === 'colour' && (mf & 16)) || (st.filter === 'cycle' && mf === 3) || (st.filter === 'off' && mf === 0);
  const swatches = [
    rainbowOk ? `<button class="swatch" data-act="rainbow" aria-label="Rainbow" aria-pressed="${L.rainbow}" style="background: conic-gradient(#FF3B30,#F0D06A,#4ADE80,#22D3EE,#8B5CF6,#FF40D9,#FF3B30)"></button>` : '',
    ...SWATCHES.map(([n, c]) => `<button class="swatch" data-act="color" data-arg="${c}" aria-label="${n}" aria-pressed="${!(L.rainbow && rainbowOk) && L.color.toUpperCase() === c}" style="background: ${c}"></button>`),
    `<label class="swatch custom" title="Any colour" aria-pressed="${!(L.rainbow && rainbowOk) && !SWATCHES.some(([, c]) => c === L.color.toUpperCase())}"><input type="color" data-input="color" value="${L.color}" aria-label="Pick any colour"></label>`,
  ].join('');
  return `
  <div class="row">
    <div class="tile effect-tile">
      <span class="label">Effect · mode ${String(L.mode).padStart(2, '0')}</span>
      <span class="effect-name">${MODES[L.mode][0]}</span>
      <span class="badge">${isOff() ? 'Off' : isCycle() ? 'Colour cycle' : L.mode === 1 ? 'Solid' : 'Animated'}</span>
    </div>
    ${gauge('Brightness', 'bri', !!(f & 1))}
    ${gauge('Speed', 'speed', !!(f & 2))}
    <div class="tile colour-tile">
      <div class="${usesColour ? '' : 'muted'}" style="display:flex;flex-direction:column;gap:8px">
        <div style="display:flex;justify-content:space-between"><span class="label">Colour</span><span class="mono" style="color:var(--soft)">${usesColour ? (rb ? 'RAINBOW' : L.color.toUpperCase()) : 'NOT USED BY THIS EFFECT'}</span></div>
        <div class="swatches"${usesColour ? '' : ' inert'}>${swatches}</div>
      </div>
      <div class="${usesDir ? '' : 'muted'}" style="display:flex;flex-direction:column;gap:8px">
        <span class="label">Direction</span>
        <div class="dirs"${usesDir ? '' : ' inert'}>${dirOptions(L.mode).map(([n, a, v]) => `<button class="pill" data-act="dir" data-arg="${v}" aria-label="${a}" aria-pressed="${L.dir === v}">${n}</button>`).join('')}</div>
      </div>
    </div>
    ${applyTile(lightDirty(), lightDirty() ? 'Not applied yet' : 'On the keyboard', 'Apply lighting', 'apply-light')}
  </div>
  <div class="modes">
    ${MODES.map(([name, mf], n) => inFilter(mf) ? `<button class="mode" data-act="mode" data-arg="${n}" aria-pressed="${L.mode === n}">
      <span class="mono dim" style="font-size:10px">${String(n).padStart(2, '0')}</span><span style="font-weight:600">${name}</span>
      <span class="bar" style="background:${mf === 0 ? '#2A2A2F' : mf === 3 || (L.rainbow && mf & 32) ? RAINBOW : L.color}"></span></button>` : '').join('')}
  </div>`;
}

const describeRemap = (r) => r.type === 'disable' ? 'Disabled'
  : r.type === 'media' ? (MEDIA.find(([, u]) => u === r.usage)?.[0] || 'Media key')
  : [...MOD_BITS.filter(([, b]) => r.mods & b).map(([n]) => n), KEY_NAMES[r.code] || `Key 0x${r.code.toString(16)}`].join(' + ');

function pendingRemap() {
  if (st.action === 'disable') return { type: 'disable' };
  if (st.action === 'media') return st.media == null ? null : { type: 'media', usage: st.media };
  return st.dst == null ? null : { type: 'key', code: st.dst, mods: st.mods };
}

function viewKeys() {
  const layer = st.remaps[st.layer];
  const src = st.src != null ? BY_SLOT[st.src] : null;
  const pend = pendingRemap();
  const current = src && layer[src.slot] ? describeRemap(layer[src.slot]) : 'default';
  const pickingDst = st.step === 'dst' && st.action === 'key';
  const keyBtn = (k) => {
    const isSrc = st.src === k.slot, isDst = pickingDst && st.dst === k.code, mapped = !!layer[k.slot];
    const fn = k.code === FN_CODE, disabled = fn && (st.step === 'src' || pickingDst);
    const arg = st.step === 'src' ? k.slot : k.code;
    return `<button class="ck${k.dark ? ' dark' : ''}${isSrc ? ' src' : ''}${isDst ? ' dst' : ''}${mapped ? ' mapped' : ''}" data-act="${st.step === 'src' ? 'src' : 'dst'}" data-arg="${arg}"
      aria-label="${esc(k.name)}${mapped ? ', remapped' : ''}" ${disabled ? 'disabled title="Fn can’t be remapped"' : ''}
      style="left:${k.x * PT + 2}px;top:${k.y * PT + 2}px;width:${k.w * PT - 4}px;height:${k.h * PT - 4}px"><span>${esc(k.cap)}</span></button>`;
  };
  const picker = st.step === 'dst' && st.action === 'media'
    ? `<div class="media-grid">${MEDIA.map(([n, u]) => `<button class="mode" data-act="media" data-arg="${u}" aria-pressed="${st.media === u}"><span style="font-weight:600">${n}</span></button>`).join('')}</div>`
    : st.step === 'dst' && st.action === 'disable'
      ? `<div class="tile"><span>${src ? esc(src.name) : 'The key'} will do nothing when pressed.</span></div>`
      : `<div class="picker-wrap"><div class="kb-case picker">
          <div class="plate"><div class="kb-keys" style="width:${KB_W * PT}px;height:${KB_H * PT}px">${KEYS.map(keyBtn).join('')}</div></div>
        </div></div>
        ${pickingDst ? `<div class="extras" role="group" aria-label="More keys"><span class="label">More keys</span>${EXTRAS.map(([n, c]) =>
          `<button class="ck xk${st.dst === c ? ' dst' : ''}" data-act="dst" data-arg="${c}">${n}</button>`).join('')}</div>` : ''}`;
  const entries = Object.entries(layer);
  return `
  <div class="row">
    <div class="tile sel-tile">
      <span class="label">Key to change · ${st.layer === 'base' ? 'base layer' : 'Fn layer'}</span>
      <span class="sel-name">${src ? esc(src.name) : '—'}</span>
      <span class="dim small">Now: ${esc(current)}</span>
    </div>
    <div class="tile" style="flex: 1 1 260px; justify-content: center">
      <span class="label">Becomes a</span>
      <div class="chips">${[['key', 'Key or shortcut'], ['media', 'Media key'], ['disable', 'Nothing (disable)']].map(([id, l]) =>
        `<button class="chip-btn" data-act="action" data-arg="${id}" aria-pressed="${st.action === id}">${l}</button>`).join('')}</div>
      <span class="dim small">→ ${pend ? esc(describeRemap(pend)) : 'pick below'}</span>
    </div>
    <div class="tile${st.action === 'key' ? '' : ' muted'}" style="flex: 1 1 240px; justify-content: center">
      <span class="label">Hold with</span>
      <div class="mods"${st.action === 'key' ? '' : ' inert'}>${MOD_BITS.map(([n, b]) =>
        `<label class="toggle">${n}<button class="switch" role="switch" data-act="mod" data-arg="${b}" aria-checked="${!!(st.mods & b)}" aria-label="${n}"><span></span></button></label>`).join('')}</div>
    </div>
    ${applyTile(true, src && pend ? `${esc(src.name)} → ${esc(describeRemap(pend))}` : 'Pick a key and what it becomes', 'Apply', 'apply-key')
      .replace('data-act="apply-key"', `data-act="apply-key"${src && pend ? '' : ' disabled'}`)}
  </div>
  <div class="steps" role="group" aria-label="Picking">
    <button class="filter" data-act="step-to" data-arg="src" aria-pressed="${st.step === 'src'}">1 · Key to change</button>
    <button class="filter" data-act="step-to" data-arg="dst" aria-pressed="${st.step === 'dst'}">2 · What it becomes</button>
  </div>
  ${picker}
  <div class="remaps">
    <div style="display:flex;justify-content:space-between;align-items:center"><span class="h2">Remaps on this layer</span>
      ${entries.length ? `<button class="link" data-act="reset-layer"${canSend() && !kb.busy ? '' : ' disabled'}>Reset layer to default</button>` : ''}</div>
    ${entries.length ? entries.map(([slot, r]) => `<div class="remap"><span>${esc(BY_SLOT[slot]?.name || `Slot ${slot}`)} → ${esc(describeRemap(r))}</span>
      <button class="link" data-act="unmap" data-arg="${slot}"${canSend() && !kb.busy ? '' : ' disabled'}>Remove</button></div>`).join('')
      : '<span class="dim small">No remaps yet. Every key does what its keycap says.</span>'}
  </div>`;
}

function viewScreen() {
  const up = st.upload, pct = up ? Math.round((up.done / up.total) * 100) : 0;
  const n = st.frames.length;
  return `
  <div class="row">
    <button class="drop" id="drop" data-act="pick-file"${up ? ' disabled' : ''}>
      ${icon('M12 16V4M7 9l5-5 5 5M5 20h14', 26)}
      <span style="display:flex;flex-direction:column;gap:3px"><span style="font-weight:600">${st.file ? esc(st.file.name) : 'Drop an image or GIF, or click to choose'}</span>
      <span class="dim small">${n ? `${n} frame${n > 1 ? 's' : ''} · ${st.fit === 'cover' ? 'cropped to fill' : 'fitted'} to 135 × 240` : `Up to ${MAX_FRAMES} frames · 135 × 240`}</span></span>
    </button>
    <div class="tile progress-tile">
      <svg role="img" aria-label="Upload ${up ? pct : n && !st.screenDirty ? 100 : 0} percent" width="56" height="56" viewBox="0 0 64 64"><circle cx="32" cy="32" r="26" fill="none" stroke="#2A2A2F" stroke-width="7"/>
        <circle id="ring" cx="32" cy="32" r="26" fill="none" stroke="#F0D06A" stroke-width="7" stroke-linecap="round" stroke-dasharray="${((up ? pct : n && !st.screenDirty ? 100 : 0) / 100) * 163.4} 200" transform="rotate(-90 32 32)"/>
        <text id="ring-text" x="32" y="37" text-anchor="middle" font-size="14" font-weight="600" fill="#EDEDEF" font-family="Inter, sans-serif">${up ? pct : n && !st.screenDirty ? 100 : 0}%</text></svg>
      <div style="display:flex;flex-direction:column;gap:3px"><span style="font-weight:600" id="up-title">${up ? (up.done === up.total ? 'Finishing…' : 'Uploading') : n && !st.screenDirty ? 'On the keyboard' : 'Ready'}</span>
        <span class="dim small" id="up-sub">${up ? `${up.done} / ${up.total} chunks · keep this tab open` : !n ? 'Choose an image first' : st.screenDirty ? 'Not uploaded yet · press Upload' : 'This is what’s on the keyboard'}</span></div>
    </div>
    ${applyTile(true, kb.wireless ? 'The screen needs the USB cable' : kb.kind === 'cable' && !kb.hasScreen ? 'Screen not found' : 'USB cable only', up ? 'Uploading…' : 'Upload', 'upload',
      `<button class="link" data-act="unstick" style="align-self:flex-start"${canScreen() && !kb.busy ? '' : ' disabled'}>Screen stuck? Unstick it</button>`)
      .replace('data-act="upload"', `data-act="upload"${n && !up && canScreen() ? '' : ' disabled'}`)}
  </div>
  ${n ? `<div class="frames" id="frames">${st.frames.slice(0, 60).map((f, i) => `<div class="frame"><canvas width="${SCREEN_W}" height="${SCREEN_H}" data-frame="${i}"></canvas>
    <input type="number" min="2" max="510" step="2" data-input="delay" data-arg="${i}" value="${Math.round(f.delay)}" aria-label="Frame ${i + 1} delay in milliseconds"${up ? ' disabled' : ''}></div>`).join('')}
    ${n > 60 ? `<span class="dim small" style="align-self:center">+${n - 60} more</span>` : ''}</div>
    <span class="dim small">Numbers are how long each frame shows, in milliseconds.</span>` : ''}`;
}

function viewDevice() {
  const status = kb.kind === 'cable' ? `USB cable · 0C45:800A` : kb.kind === 'dongle' ? 'Wireless dongle · 05AC:024F' : 'Not connected';
  return `
  <div class="grid3">
    <div class="tile"><span class="label">Keyboard</span><span style="font-size:16px;font-weight:600">AULA EA75 MAX</span><span class="dim small">${status}</span></div>
    <div class="tile"><span class="label">Channels</span>
      <span>Commands: <b style="color:${kb.connected ? 'var(--green-soft)' : 'var(--dim)'}">${kb.kind === 'cable' ? 'ready' : kb.wireless ? 'ready (wireless)' : 'not available'}</b></span>
      <span>Screen: <b style="color:${kb.hasScreen ? 'var(--green-soft)' : 'var(--dim)'}">${kb.hasScreen ? 'ready' : 'not available'}</b></span></div>
    <div class="tile"><span class="label">Test mode</span>
      <label class="toggle">Log commands without sending them <button class="switch" role="switch" data-act="test-mode" aria-checked="${kb.testMode}"><span></span></button></label></div>
  </div>
  <div class="row">
    <button class="btn" data-act="unstick"${canScreen() && !kb.busy ? '' : ' disabled'}>Unstick screen upload</button>
    <button class="btn" data-act="reset-all"${canSend() && !kb.busy ? '' : ' disabled'}>Reset all key remaps</button>
    <button class="btn ghost" data-act="clear-log">Clear log</button>
  </div>
  <div class="log" id="log" aria-live="polite">${st.log.length ? st.log.map(logLine).join('') : '<span class="t">Nothing yet. Commands sent to the keyboard show up here.</span>'}</div>`;
}
const logLine = (l) => `<div><span class="t">${l.time.toLocaleTimeString()}</span> <span class="${l.dir}">${{ tx: '→', rx: '←', err: '✗', info: '•' }[l.dir]}</span> ${esc(l.text)}</div>`;

// ---------- render ----------
function render() {
  const a = document.activeElement, focusKey = a?.dataset?.act ? [a.dataset.act, a.dataset.arg] : null;
  renderTop(); renderPreview(); renderNav(); renderHead();
  $('view').innerHTML = { light: viewLight, keys: viewKeys, screen: viewScreen, device: viewDevice }[st.view]();
  if (st.view === 'screen') document.querySelectorAll('canvas[data-frame]').forEach((c) => c.getContext('2d').putImageData(st.frames[+c.dataset.frame].image, 0, 0));
  if (st.view === 'device') { const l = $('log'); l.scrollTop = l.scrollHeight; }
  if (focusKey) {
    const sel = `[data-act="${focusKey[0]}"]${focusKey[1] != null ? `[data-arg="${CSS.escape(focusKey[1])}"]` : ''}`;
    document.querySelector(sel)?.focus();
  }
  save();
}

// ---------- what's on the keyboard's screen (kept in IndexedDB; the keyboard can't be asked) ----------
function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('ea75', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('screen');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function idb(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const tx = d.transaction('screen', mode), req = fn(tx.objectStore('screen'));
    tx.oncomplete = () => { d.close(); res(req.result); }; tx.onerror = () => { d.close(); rej(tx.error); };
  });
}
const saveScreen = (rec) => idb('readwrite', (s) => s.put(rec, 'current'));
const readScreen = () => idb('readonly', (s) => s.get('current'));

async function restoreScreen() {
  try {
    const rec = await readScreen();
    if (!rec?.data || !String(rec.type).startsWith('image/')) return;
    const file = new File([rec.data], rec.name || 'image', { type: rec.type });
    if (rec.fit === 'cover' || rec.fit === 'contain') st.fit = rec.fit;
    const frames = await loadFile(file);
    (rec.delays || []).forEach((d, i) => { if (frames[i] && d >= 2 && d <= 510) frames[i].delay = d; });
    if (st.frames.length) return;   // a new image was picked while this was loading
    st.file = file; st.frames = frames; st.screenDirty = false;
    playLcd(); render();
  } catch (e) { kb.log('err', `Couldn’t restore the screen image: ${e.message}`); }
}

// ---------- screen image loading ----------
const MAX_FILE_MB = 50;
async function loadFile(file) {
  const c = new OffscreenCanvas(SCREEN_W, SCREEN_H), ctx = c.getContext('2d', { willReadFrequently: true });
  const draw = (src, sw, sh) => {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
    const s = st.fit === 'cover' ? Math.max(SCREEN_W / sw, SCREEN_H / sh) : Math.min(SCREEN_W / sw, SCREEN_H / sh);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, (SCREEN_W - sw * s) / 2, (SCREEN_H - sh * s) / 2, sw * s, sh * s);
    return ctx.getImageData(0, 0, SCREEN_W, SCREEN_H);
  };
  const out = [];
  if ('ImageDecoder' in window && (await ImageDecoder.isTypeSupported(file.type))) {
    const dec = new ImageDecoder({ data: await file.arrayBuffer(), type: file.type });
    await dec.tracks.ready;
    const total = dec.tracks.selectedTrack.frameCount, count = Math.min(total, MAX_FRAMES);
    for (let i = 0; i < count; i++) {
      const { image } = await dec.decode({ frameIndex: i });
      out.push({ image: draw(image, image.displayWidth, image.displayHeight), delay: image.duration ? Math.min(510, Math.max(30, Math.round(image.duration / 1000))) : 100 });
      image.close();
    }
    dec.close();
    if (total > MAX_FRAMES) toast(`That GIF has ${total} frames, using the first ${MAX_FRAMES}`);
  } else {
    const bmp = await createImageBitmap(file);
    out.push({ image: draw(bmp, bmp.width, bmp.height), delay: 100 });
  }
  return out;
}
async function setFile(file) {
  if (!file || !file.type.startsWith('image/')) { toast('That isn’t an image', true); return; }
  if (file.size > MAX_FILE_MB * 1024 * 1024) { toast(`That file is over ${MAX_FILE_MB} MB`, true); return; }
  try {
    st.file = file; st.frames = await loadFile(file); st.screenDirty = true;
  } catch (e) { st.file = null; st.frames = []; toast(`Couldn’t read that image: ${e.message}`, true); }
  playLcd(); render();
}

const warnClose = (e) => { e.preventDefault(); e.returnValue = ''; };
async function upload() {
  // snapshot what is being sent, so later edits don't get saved as "on the keyboard"
  const file = st.file, frames = st.frames, fit = st.fit;
  st.upload = { done: 0, total: 1 }; render();
  window.addEventListener('beforeunload', warnClose);
  let last = 0;
  try {
    await kb.uploadScreen(frames.map((f) => ({ rgba: f.image.data, delay: f.delay })), (done, total) => {
      st.upload = { done, total };
      const now = performance.now();
      if (now - last > 80 || done === total) { last = now; updateRing(); }
    });
    if (!kb.testMode) {
      if (st.frames === frames) st.screenDirty = false;
      await saveScreen({ data: await file.arrayBuffer(), name: file.name, type: file.type, fit, delays: frames.map((f) => f.delay) })
        .catch((e) => kb.log('err', `Couldn’t remember the screen image: ${e.message}`));
    }
    toast(kb.testMode ? 'Test mode: logged, not sent' : 'Screen updated');
  } catch (e) { toast(e.message, true); kb.log('err', e.message); }
  finally { st.upload = null; window.removeEventListener('beforeunload', warnClose); render(); }
}
function updateRing() {
  if (st.view !== 'screen' || !st.upload) return;
  const { done, total } = st.upload, pct = Math.round((done / total) * 100);
  $('ring')?.setAttribute('stroke-dasharray', `${(pct / 100) * 163.4} 200`);
  if ($('ring-text')) $('ring-text').textContent = `${pct}%`;
  if ($('up-sub')) $('up-sub').textContent = `${done} / ${total} chunks · keep this tab open`;
  if ($('up-title')) $('up-title').textContent = done === total ? 'Finishing…' : 'Uploading';
}

// ---------- actions ----------
const setLight = (o) => { Object.assign(st.light, o); render(); };
async function sendRemaps(layer, next, okMsg) {
  await act(async () => { await kb.setKeymap(next, layer); st.remaps[layer] = next; }, okMsg);
}
const ACTIONS = {
  view: (v) => { st.view = v; history.replaceState(null, '', `#${v}`); render(); },
  filter: (f) => { st.filter = f; render(); },
  layer: (l) => { st.layer = l; render(); },
  fit: async (f) => { if (st.upload) return; st.fit = f; if (st.file) await setFile(st.file); else render(); },
  mode: (n) => setLight({ mode: +n }),
  step: (arg) => { const [k, d] = arg.split(':'); setLight({ [k]: Math.max(0, Math.min(5, st.light[k] + +d)) }); },
  color: (c) => setLight({ color: c, rainbow: false }),
  rainbow: () => setLight({ rainbow: true }),
  dir: (v) => setLight({ dir: +v === 1 ? 1 : 0 }),
  'apply-light': () => act(async () => { await kb.setLighting(st.light); if (!kb.testMode) st.applied = JSON.stringify(st.light); }, kb.testMode ? 'Test mode: logged, not sent' : 'Lighting applied'),
  src: (slot) => { st.src = +slot; st.step = 'dst'; render(); },
  dst: (code) => { st.dst = +code; render(); },
  media: (u) => { st.media = +u; render(); },
  action: (a) => { st.action = a; if (st.src != null) st.step = 'dst'; render(); },
  mod: (b) => { st.mods ^= +b; render(); },
  'step-to': (s) => { st.step = s; render(); },
  'apply-key': () => {
    const r = pendingRemap(); if (st.src == null || !r) return;
    const next = { ...st.remaps[st.layer], [st.src]: r };
    const name = BY_SLOT[st.src].name;
    const src = st.src, layer = st.layer;
    return sendRemaps(layer, next, `${name} remapped`).then(() => {
      if (st.remaps[layer][src] === r) { st.src = null; st.dst = null; st.media = null; st.mods = 0; st.step = 'src'; render(); }
    });
  },
  unmap: (slot) => { const next = { ...st.remaps[st.layer] }; delete next[slot]; return sendRemaps(st.layer, next, 'Remap removed'); },
  'reset-layer': () => sendRemaps(st.layer, {}, 'Layer reset to default'),
  'reset-all': () => act(async () => { await kb.setKeymap({}, 'base'); st.remaps.base = {}; await kb.setKeymap({}, 'fn'); st.remaps.fn = {}; }, 'All remaps reset'),
  'pick-file': () => $('file').click(),
  upload: () => upload(),
  unstick: () => act(() => kb.unstick(), 'Sent unstick'),
  'test-mode': () => { kb.testMode = !kb.testMode; render(); },
  'clear-log': () => { st.log = []; render(); },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled || el.closest('[inert]')) return;
  ACTIONS[el.dataset.act]?.(el.dataset.arg);
});
document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset.input === 'color') { st.light.color = el.value.toUpperCase(); st.light.rainbow = false; renderPreview(); renderTop(); }
  if (el.dataset.input === 'delay') { const v = +el.value; if (v >= 2 && v <= 510) { st.frames[+el.dataset.arg].delay = v; if (!st.screenDirty) { st.screenDirty = true; renderTop(); renderPreview(); } } }
});
document.addEventListener('change', (e) => { if (e.target.dataset.input === 'color') render(); });
$('file').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) setFile(f); });
// drag and drop anywhere on the page goes to the screen
document.addEventListener('dragover', (e) => { e.preventDefault(); $('drop')?.classList.add('over'); });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('drop')?.classList.remove('over'); });
document.addEventListener('drop', (e) => {
  e.preventDefault(); $('drop')?.classList.remove('over');
  const f = e.dataTransfer.files[0];
  if (f && !st.upload) { st.view = 'screen'; setFile(f); }
});
$('t-live').onclick = () => { st.live = !st.live; render(); };
$('t-legends').onclick = () => { st.legends = !st.legends; render(); };
$('conn-btn').onclick = () => act(async () => {
  if (kb.connected) await kb.disconnect();
  else { try { await kb.request(); } catch (e) { if (e.name !== 'NotFoundError') throw e; } }
});

kb.addEventListener('change', () => render());
kb.addEventListener('log', (e) => {
  st.log.push(e.detail); if (st.log.length > 400) st.log.splice(0, st.log.length - 400);
  if (st.view === 'device' && $('log')) { if (st.log.length === 1) $('log').innerHTML = ''; $('log').insertAdjacentHTML('beforeend', logLine(e.detail)); $('log').scrollTop = 1e9; }
});

// ---------- boot ----------
const fromHash = location.hash.slice(1);
if (VIEWS.some(([id]) => id === fromHash)) st.view = fromHash;
buildPreview();
if (!kb.supported) $('unsupported').hidden = false;
render();
if (kb.supported) kb.attach().catch((e) => kb.log('err', e.message));
restoreScreen();
