// Talks to the AULA EA75 MAX over WebHID. No UI code in here.

export const CABLE = { vendorId: 0x0c45, productId: 0x800a };
export const DONGLE = { vendorId: 0x05ac, productId: 0x024f };
export const SCREEN_W = 135, SCREEN_H = 240, MAX_FRAMES = 141;
const HEADER = 256, CHUNK = 4096, CMD_DELAY = 35;

// Lighting effects, from the app's database: [name, control bits]
// bits: 1 brightness, 2 speed, 4/8 direction, 16 colour, 32 rainbow toggle
export const MODES = [
  ['LED Off', 0], ['Static', 49], ['SingleOn', 51], ['SingleOff', 51], ['Glittering', 51],
  ['Fluttering', 51], ['Colourful', 3], ['Breath', 51], ['Spectrum', 3], ['Outward', 51],
  ['Scrolling', 59], ['Rolling', 55], ['Rotating', 55], ['Explode', 51], ['Launch', 51],
  ['Ripples', 51], ['Flowing', 55], ['Pulsating', 51], ['Tilt', 55], ['Shuttle', 51],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const hex = (bytes, max = 64) => {
  const a = Array.from(bytes.slice(0, max), (b) => b.toString(16).padStart(2, '0'));
  let end = a.length; while (end > 2 && a[end - 1] === '00') end--;
  return a.slice(0, end).join(' ') + (end < a.length ? ' …' : '');
};
const reportBytes = (r) => r.items.reduce((n, it) => n + it.reportSize * it.reportCount, 0) / 8;
const describe = (dev) => dev.collections.map((c) => `${c.usagePage.toString(16)}:${c.usage.toString(16)} ` +
  ['featureReports', 'outputReports', 'inputReports'].map((k) => c[k].map((r) => `${k[0].toUpperCase()}#${r.reportId}:${reportBytes(r)}`).join(' ')).join(' ').trim()).join(' | ');
const hasReport = (dev, kind, size) =>
  dev.collections.some((c) => c[kind].some((r) => r.reportId === 0 && reportBytes(r) === size));

function cmd(c, extra = {}) {
  const p = new Uint8Array(64);
  p[0] = 0x04; p[1] = c;
  for (const [i, v] of Object.entries(extra)) p[+i] = v;
  return p;
}

// ---------- packet builders (pure, testable) ----------
export function lightingPacket({ mode, color, rainbow, bri, speed, dir }) {
  const d = new Uint8Array(64);
  d[0] = mode;
  if (mode !== 0) {
    const f = MODES[mode][1];
    d[1] = parseInt(color.slice(1, 3), 16); d[2] = parseInt(color.slice(3, 5), 16); d[3] = parseInt(color.slice(5, 7), 16);
    d[8] = f & 32 && rainbow ? 1 : 0;
    d[9] = bri; d[10] = speed; d[11] = dir;
  }
  d[14] = 0xaa; d[15] = 0x55;
  return d;
}

// One remap: { type: 'key', code, mods } | { type: 'media', usage } | { type: 'disable' }
export function remapEntry(r) {
  if (r.type === 'media') return [0x03, r.usage & 0xff, r.usage >> 8, 0x00];
  if (r.type === 'disable') return [0x05, 0x03, 0x00, 0x00];
  if (r.code >= 0xe0 && r.code <= 0xe7) return [0x02, (r.mods || 0) | (1 << (r.code - 0xe0)), 0x00, 0x00];
  return [0x02, r.mods || 0, r.code, 0x00];
}

// remaps: { [slot]: remap }. Slots left at zero keep their default.
export function keymapTable(remaps) {
  const t = new Uint8Array(576);
  for (const [slot, r] of Object.entries(remaps)) if (+slot >= 0 && +slot < 143) t.set(remapEntry(r), +slot * 4);
  t[574] = 0xaa; t[575] = 0x55;
  return t;
}

// ---------- wireless (2.4G dongle) packets ----------
// 32-byte output reports: [cmd, length, index, ...data], last byte = 8-bit sum of the rest.
export function wirelessPacket(bytes) {
  const p = new Uint8Array(32);
  p.set(bytes.slice(0, 31));
  let sum = 0; for (let i = 0; i < 31; i++) sum += p[i];
  p[31] = sum & 0xff;
  return p;
}
// Lighting: 05 10 00 + the same 16 bytes the cable sends.
export const wirelessLighting = (state) => wirelessPacket([0x05, 0x10, 0x00, ...lightingPacket(state).slice(0, 16)]);
// Key map: the same 576-byte table in 21 pieces of 28 bytes (the last one 16). 10 = base layer, 12 = Fn layer.
export function wirelessKeymap(remaps, layer) {
  const t = keymapTable(remaps), out = [];
  for (let i = 0; i < 21; i++) {
    const len = i === 20 ? 16 : 28;
    out.push(wirelessPacket([layer === 'fn' ? 0x12 : 0x10, len, i, ...t.slice(i * 28, i * 28 + len)]));
  }
  return out;
}

// frames: [{ rgba: Uint8ClampedArray (135*240*4), delay: ms }]
export function screenBuffer(frames) {
  const size = HEADER + frames.length * SCREEN_W * SCREEN_H * 2;
  const n = Math.ceil(size / CHUNK);
  const buf = new Uint8Array(n * CHUNK).fill(0xff);
  buf[0] = frames.length;
  frames.forEach((f, i) => (buf[1 + i] = Math.max(1, Math.min(255, Math.round(f.delay / 2)))));
  let o = HEADER;
  for (const f of frames) {
    const p = f.rgba;
    for (let j = 0; j < p.length; j += 4) {
      const v = ((p[j] & 0xf8) << 8) | ((p[j + 1] & 0xfc) << 3) | (p[j + 2] >> 3);
      buf[o++] = v & 0xff; buf[o++] = v >> 8;
    }
  }
  return { buf, n };
}

// ---------- device ----------
export class Keyboard extends EventTarget {
  constructor() {
    super();
    this.cmdDev = null; this.scrDev = null; this.dongle = null; this.kind = null; // 'cable' | 'dongle'
    this.testMode = false; this.busy = false; this.pendingAck = null;
    navigator.hid?.addEventListener('disconnect', (e) => {
      if (e.device === this.cmdDev || e.device === this.scrDev || e.device === this.dongle) this.#lost('Keyboard unplugged');
    });
    // a keyboard this site already has permission for was plugged in: pick it up (cable wins over dongle)
    navigator.hid?.addEventListener('connect', () => {
      if (this.busy || this.kind === 'cable') return;
      setTimeout(() => this.attach().catch((e) => this.log('err', e.message)), 300);
    });
  }

  get supported() { return 'hid' in navigator; }
  get connected() { return !!this.kind; }
  get wireless() { return this.kind === 'dongle'; }
  get hasScreen() { return !!this.scrDev; }

  log(dir, text) { this.dispatchEvent(new CustomEvent('log', { detail: { dir, text, time: new Date() } })); }
  #changed() { this.dispatchEvent(new Event('change')); }
  #lost(why) { this.cmdDev = this.scrDev = this.dongle = null; this.kind = null; this.log('err', why); this.#changed(); }

  async request() {
    await navigator.hid.requestDevice({ filters: [CABLE, DONGLE] });
    return this.attach();
  }

  // Reconnects to a keyboard this site was already given permission for.
  async attach() {
    const devs = await navigator.hid.getDevices();
    const cable = devs.filter((d) => d.vendorId === CABLE.vendorId && d.productId === CABLE.productId);
    this.cmdDev = cable.find((d) => hasReport(d, 'featureReports', 64)) || null;
    this.scrDev = cable.find((d) => hasReport(d, 'outputReports', 4096)) || null;
    this.dongle = null;
    if (this.cmdDev) this.kind = 'cable';
    else {
      const dongles = devs.filter((d) => d.vendorId === DONGLE.vendorId && d.productId === DONGLE.productId);
      for (const d of dongles) this.log('info', `dongle interface: ${describe(d)}`);
      // the command channel is the vendor interface with a 32-byte output report
      this.dongle = dongles.find((d) => hasReport(d, 'outputReports', 32)) || null;
      this.kind = this.dongle ? 'dongle' : null;
      if (dongles.length && !this.dongle) this.log('err', 'Dongle found, but not its command interface. Allow every "EA75" entry when connecting, or plug in the cable');
    }
    for (const d of [this.cmdDev, this.scrDev, this.dongle]) if (d && !d.opened) await d.open();
    if (this.scrDev) this.scrDev.oninputreport = (e) => this.pendingAck?.(new Uint8Array(e.data.buffer));
    if (this.dongle) this.dongle.oninputreport = (e) => this.pendingAck?.(new Uint8Array(e.data.buffer));
    if (this.kind) this.log('info', this.kind === 'cable'
      ? `Connected over USB cable (screen ${this.scrDev ? 'ready' : 'not found'})`
      : 'Connected over the wireless dongle (lighting and keys; the screen needs the cable)');
    this.#changed();
    return this.connected;
  }

  async disconnect() {
    for (const d of [this.cmdDev, this.scrDev, this.dongle]) if (d?.opened) await d.close().catch(() => {});
    this.cmdDev = this.scrDev = this.dongle = null; this.kind = null;
    this.log('info', 'Disconnected');
    this.#changed();
  }

  async #feature(pkt, label, ack = false) {
    this.log('tx', `${this.testMode ? '[test mode, not sent] ' : ''}${label} ${hex(pkt)}`);
    if (this.testMode) return;
    if (!this.cmdDev) throw new Error('Keyboard is not connected over USB cable');
    for (let tries = 0; ; tries++) {
      try { await this.cmdDev.sendFeatureReport(0, pkt); break; }
      catch (e) { if (tries >= 10) throw e; await sleep(10); }
    }
    await sleep(CMD_DELAY);
    if (ack) {
      try { this.log('rx', `ok ${hex(new Uint8Array((await this.cmdDev.receiveFeatureReport(0)).buffer), 8)}`); }
      catch (e) { this.log('err', `no reply: ${e.message}`); }
    }
  }

  // Sends one 32-byte wireless report and waits briefly for the keyboard to echo its first 3 bytes.
  async #wireless(pkt, label) {
    this.log('tx', `${this.testMode ? '[test mode, not sent] ' : ''}${label} ${hex(pkt, 32)}`);
    if (this.testMode) return;
    if (!this.dongle) throw new Error('Wireless dongle is not connected');
    const ack = this.#waitInput(200);
    for (let tries = 0; ; tries++) {
      try { await this.dongle.sendReport(0, pkt); break; }
      catch (e) { if (tries >= 3) { this.pendingAck?.(null); throw e; } await sleep(10); }
    }
    const r = await ack;
    const echoed = r && [0, 1].some((o) => r[o] === pkt[0] && r[o + 1] === pkt[1] && r[o + 2] === pkt[2]);
    if (!echoed) this.log('err', r ? `unexpected reply ${hex(r, 8)}` : 'no reply (is the keyboard awake and in 2.4G mode?)');
    await sleep(2);
    return echoed;
  }

  async #exclusive(fn) {
    if (this.busy) throw new Error('Busy with another change, try again in a moment');
    this.busy = true; this.#changed();
    try { return await fn(); } finally { this.busy = false; this.#changed(); }
  }

  setLighting(state) {
    return this.#exclusive(async () => {
      if (this.wireless) { await this.#wireless(wirelessLighting(state), 'lighting'); return; }
      await this.#feature(cmd(0x18), 'begin', true);
      await this.#feature(cmd(0x13, { 8: 1 }), 'set effect', true);
      await this.#feature(lightingPacket(state), 'effect data');
      await this.#feature(cmd(0x02), 'end', true);
      await this.#feature(cmd(0xf0), 'apply');
    });
  }

  // layer: 'base' or 'fn'
  setKeymap(remaps, layer = 'base') {
    return this.#exclusive(async () => {
      if (this.wireless) {
        const pkts = wirelessKeymap(remaps, layer);
        let ok = 0;
        for (const [i, p] of pkts.entries()) if (await this.#wireless(p, `keymap ${layer} ${i + 1}/21`)) ok++;
        if (!this.testMode && ok === 0) throw new Error('The keyboard didn’t answer over wireless. Is it switched on and in 2.4G mode?');
        return;
      }
      const t = keymapTable(remaps);
      await this.#feature(cmd(0x18), 'begin', true);
      await this.#feature(cmd(layer === 'fn' ? 0x27 : 0x11, { 8: 9 }), `keymap ${layer}`, true);
      for (let i = 0; i < t.length; i += 64) await this.#feature(t.slice(i, i + 64), `table ${i / 64 + 1}/9`);
      await this.#feature(cmd(0x02), 'end', true);
      await this.#feature(cmd(0xf0), 'apply', true);
    });
  }

  // Closes a half-finished transfer (e.g. after a screen upload was interrupted).
  unstick() {
    return this.#exclusive(async () => {
      await this.#feature(cmd(0x02), 'end', true);
      await this.#feature(cmd(0xf0), 'apply', true);
    });
  }

  #waitInput(ms) {
    return new Promise((res) => {
      const done = (d) => { clearTimeout(t); if (this.pendingAck === done) this.pendingAck = null; res(d); };
      const t = setTimeout(() => done(null), ms);
      this.pendingAck = done;
    });
  }

  // onProgress(done, total). Pacing: waits for the keyboard's reply after the first chunk;
  // if it doesn't answer, sends the rest with a 2 ms gap (what worked in testing).
  uploadScreen(frames, onProgress = () => {}, slot = 1) {
    return this.#exclusive(async () => {
      if (!this.testMode && !this.scrDev) throw new Error('The screen needs the USB cable');
      const { buf, n } = screenBuffer(frames);
      await this.#feature(cmd(0x18), 'begin', true);
      await this.#feature(cmd(0x72, { 2: slot, 8: n & 0xff, 9: n >> 8 }), 'screen start', true);
      let waitReplies = true;
      const t0 = performance.now();
      try {
        for (let i = 0; i < n; i++) {
          const chunk = buf.subarray(i * CHUNK, (i + 1) * CHUNK);
          if (this.testMode) { if (i % 64 === 0) await sleep(0); }
          else if (waitReplies) {
            const ack = this.#waitInput(300);
            await this.scrDev.sendReport(0, chunk);
            if (!(await ack) && i === 0) { waitReplies = false; this.log('info', 'Keyboard does not reply to chunks, sending at full speed'); }
          } else {
            await this.scrDev.sendReport(0, chunk);
            await sleep(2);
          }
          onProgress(i + 1, n);
        }
      } catch (e) {
        // leave the keyboard usable: close the transfer it was expecting
        this.log('err', `Upload failed: ${e.message}. Closing the transfer`);
        await this.#feature(cmd(0x02), 'end', true).catch(() => {});
        await this.#feature(cmd(0xf0), 'apply', true).catch(() => {});
        throw e;
      }
      const secs = (performance.now() - t0) / 1000;
      this.log('info', `Screen: ${n} chunks in ${secs.toFixed(1)} s`);
      await this.#feature(cmd(0x02), 'end', true);
    });
  }
}
