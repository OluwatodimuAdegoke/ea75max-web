// Approximate simulations of the keyboard's 20 lighting effects, for the live preview.
// They are drawn from the effect names and how these keyboards usually behave,
// not read from the firmware, so treat them as a guide.

// light(mode, key, t, opts) → { i: 0..1 brightness, hue?: degrees (null = chosen colour) }
// key: { nx, ny } centre position 0..1 across the board
// opts: { speed 0..5, dir 0 left / 1 right / 2 up / 3 down, presses: [{ nx, ny, t }] }

const TAU = Math.PI * 2;
const wave = (x) => 0.5 + 0.5 * Math.cos(TAU * x);              // 1 at whole numbers
const peak = (x, width) => Math.exp(-((x / width) ** 2));      // bump centred on 0
const frac = (x) => x - Math.floor(x);
const ASPECT = 236 / 605;                                       // keep circles round
const dist = (a, b) => Math.hypot(a.nx - b.nx, (a.ny - b.ny) * ASPECT);
const DIRV = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const along = (k, dir) => k.nx * DIRV[dir][0] + k.ny * DIRV[dir][1];

// stable per-key random number
const rand = (k, salt = 0) => frac(Math.sin(k.nx * 127.1 + k.ny * 311.7 + salt * 74.7) * 43758.5453);

// effects that react to key presses
export const REACTIVE = new Set([2, 3, 13, 14, 15]);

export function light(mode, k, t, { speed, dir, presses }) {
  const v = 0.35 + speed * 0.3;   // overall rate
  const T = t * v;
  switch (mode) {
    case 0: return { i: 0 };
    case 1: return { i: 1 };
    case 2: case 3: {             // SingleOn / SingleOff: pressed key lights (or goes dark) then fades
      let p = 0;
      for (const q of presses) if (q.nx === k.nx && q.ny === k.ny) p = Math.max(p, 1 - (t - q.t) * v * 0.6);
      p = Math.max(0, p);
      return { i: mode === 2 ? p : 1 - p };
    }
    case 4: {                     // Glittering: random twinkles over a dim base
      const s = Math.max(0, Math.sin(T * (2 + rand(k) * 3) + rand(k, 1) * TAU));
      return { i: 0.12 + 0.88 * s ** 10 };
    }
    case 5: {                     // Fluttering: keys flash on at random and fade out
      const f = frac(T * 0.45 + rand(k, 2));
      return { i: Math.max(0, 1 - f * 4) };
    }
    case 6: return { i: 1, hue: (k.nx * 300 + T * 60) % 360 };                 // Colourful
    case 7: return { i: 0.05 + 0.95 * wave(T * 0.35 + 0.5) };                  // Breath
    case 8: return { i: 1, hue: (T * 50) % 360 };                              // Spectrum
    case 9: return { i: peak(frac(dist(k, { nx: .5, ny: .5 }) * 2.2 - T * 0.5) - 0.5, 0.16) }; // Outward
    case 10: return { i: 0.08 + 0.92 * peak(frac(along(k, dir) - T * 0.45) - 0.5, 0.12) };     // Scrolling
    case 11: return { i: 0.25 + 0.75 * wave(along(k, dir) * 1.2 - T * 0.45), hue: (along(k, dir) * 300 - T * 120 + 3600) % 360 }; // Rolling
    case 12: {                    // Rotating: a beam sweeping round the centre
      const a = Math.atan2((k.ny - .5) * ASPECT, k.nx - .5) / TAU;
      const s = dir === 0 || dir === 2 ? -1 : 1;
      return { i: 0.08 + 0.92 * wave(a - s * T * 0.35) ** 6 };
    }
    case 13: case 15: {           // Explode / Ripples: rings spreading from pressed keys
      let i = 0;
      for (const q of presses) {
        const age = (t - q.t) * v * 0.5;
        if (age > 1.2) continue;
        const r = dist(k, q) - age * 0.9;
        const ring = mode === 13 ? peak(r, 0.05) : Math.max(peak(r, 0.035), 0.6 * peak(r + 0.12, 0.035));
        i = Math.max(i, ring * (1 - age / 1.2));
      }
      return { i };
    }
    case 14: {                    // Launch: light shoots up the pressed key's column
      let i = 0;
      for (const q of presses) {
        const age = (t - q.t) * v * 0.7;
        if (age > 1.2 || Math.abs(k.nx - q.nx) > 0.03 || k.ny > q.ny + 0.01) continue;
        i = Math.max(i, peak(k.ny - (q.ny - age), 0.12) * (1 - age / 1.2));
      }
      return { i };
    }
    case 16: return { i: 0.15 + 0.85 * wave(along(k, dir) * 2.5 + (k.nx + k.ny) * 0.4 - T * 0.5) ** 3 }; // Flowing
    case 17: return { i: 0.1 + 0.9 * wave(dist(k, { nx: .5, ny: .5 }) * 3 - T * 0.6) ** 2 * wave(T * 0.25) }; // Pulsating
    case 18: {                    // Tilt: a wave crossing the board diagonally
      const d = DIRV[dir];
      return { i: 0.1 + 0.9 * wave((k.nx * d[0] + k.ny * d[1]) + (k.nx + k.ny) * 0.5 - T * 0.4) ** 4 };
    }
    case 19: {                    // Shuttle: a band sliding back and forth
      const pos = 0.5 + 0.5 * Math.sin(T * 1.6);
      return { i: 0.06 + 0.94 * peak(k.nx - pos, 0.09) };
    }
    default: return { i: 1 };
  }
}

// KeyboardEvent.code for each HID usage on this keyboard, so real key presses can drive the preview.
export const HID_TO_CODE = (() => {
  const m = {};
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((c, i) => (m[0x04 + i] = `Key${c}`));
  '1234567890'.split('').forEach((c, i) => (m[0x1e + i] = `Digit${c}`));
  for (let i = 0; i < 12; i++) m[0x3a + i] = `F${i + 1}`;
  Object.assign(m, {
    0x28: 'Enter', 0x29: 'Escape', 0x2a: 'Backspace', 0x2b: 'Tab', 0x2c: 'Space', 0x2d: 'Minus', 0x2e: 'Equal',
    0x2f: 'BracketLeft', 0x30: 'BracketRight', 0x31: 'Backslash', 0x33: 'Semicolon', 0x34: 'Quote', 0x35: 'Backquote',
    0x36: 'Comma', 0x37: 'Period', 0x38: 'Slash', 0x39: 'CapsLock', 0x49: 'Insert', 0x4a: 'Home', 0x4b: 'PageUp',
    0x4c: 'Delete', 0x4d: 'End', 0x4e: 'PageDown', 0x4f: 'ArrowRight', 0x50: 'ArrowLeft', 0x51: 'ArrowDown', 0x52: 'ArrowUp',
    0xe0: 'ControlLeft', 0xe1: 'ShiftLeft', 0xe2: 'AltLeft', 0xe3: 'MetaLeft', 0xe4: 'ControlRight', 0xe5: 'ShiftRight',
    0xe6: 'AltRight', 0xe7: 'MetaRight',
  });
  return m;
})();
