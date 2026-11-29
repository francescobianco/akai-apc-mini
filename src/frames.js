#!/usr/bin/env node
'use strict';

// Frame builder: ogni fader è un ingrediente grafico e ogni combinazione genera
// sulla griglia un'immagine diversa. Solo APC mini mk2 (usa colori RGB).
//
//   Fader 1 = colore di base
//   Fader 2 = ampiezza del gradiente di colore (0 = tinta unita … arcobaleno)
//   Fader 3 = direzione del gradiente (0°–360°)
//   Fader 4 = forma: lineare … radiale (dal centro)
//   Fader 5 = onde: frequenza delle strisce lungo il gradiente
//   Fader 6 = vortice: torsione a spirale
//   Fader 7 = simmetria: nessuna, 2, 4, 6, 8 spicchi (caleidoscopio)
//   Fader 8 = velocità di animazione (0 = immagine ferma)
//   Master  = luminosità
//
//   Tasti in basso 1–4 = effetti: negativo, posterizza, scintille, pulsazione
//   Tasti a destra = 8 memorie: premi una memoria vuota per salvare il frame,
//                    una piena per richiamarlo, Shift + memoria per sovrascriverla
//   Shift da solo = mix casuale
// Le memorie sono salvate in frames.json nella cartella del progetto.

const fs = require('fs');
const path = require('path');
const { connect } = require('./apc');

const FPS = 30;
const STORE = path.join(__dirname, '..', 'frames.json');
const SYMMETRY = [1, 2, 4, 6, 8];
const EFFECTS = ['negativo', 'posterizza', 'scintille', 'pulsazione'];

const DEFAULTS = { hue: 0.8, spread: 0.5, angle: 0.125, radial: 0, waves: 0, swirl: 0, symmetry: 0, speed: 0.15 };
const PARAMS = Object.keys(DEFAULTS); // nell'ordine dei fader 1–8

function hsv(h, s, v) {
  h = ((h % 1) + 1) % 1;
  const f = (n) => {
    const k = (n + h * 6) % 6;
    return v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1)));
  };
  return [f(5), f(3), f(1)];
}

// Colore (r, g, b in 0..1) del pad (x, y) al tempo t: una specie di piccolo shader.
function shade(x, y, t, f, fx) {
  let u = (x - 3.5) / 3.5;
  let v = (y - 3.5) / 3.5;
  let r = Math.hypot(u, v);
  let th = Math.atan2(v, u);

  // Vortice: l'angolo ruota di più man mano che ci si allontana dal centro.
  th += f.swirl * 4 * r + f.swirl * Math.sin(t * 0.7);
  // Caleidoscopio: piega l'angolo in spicchi speculari.
  const k = SYMMETRY[Math.min(SYMMETRY.length - 1, Math.floor(f.symmetry * SYMMETRY.length))];
  if (k > 1) {
    const slice = (2 * Math.PI) / k;
    th = Math.abs((((th % slice) + slice) % slice) - slice / 2);
  }
  u = r * Math.cos(th);
  v = r * Math.sin(th);

  // Gradiente: mescola il lineare orientato con il radiale.
  const a = f.angle * 2 * Math.PI;
  const linear = (u * Math.cos(a) + v * Math.sin(a)) / 1.42; // circa -1 … 1
  const radial = r / 1.42; // 0 … 1
  let field = linear * (1 - f.radial) + radial * f.radial;

  // Onde che scorrono lungo il gradiente.
  const phase = t * f.speed * 2 * Math.PI;
  const freq = f.waves * 6;
  const wave = freq > 0.05 ? Math.sin(field * freq * Math.PI + phase) : 0;
  field += wave * 0.25;

  let hue = f.hue + f.spread * field + (freq <= 0.05 ? f.speed * t * 0.2 : 0);
  let val = freq > 0.05 ? 0.55 + 0.45 * wave : 1;
  let sat = 1;

  if (fx.posterizza) {
    hue = Math.round(hue * 6) / 6;
    val = val > 0.5 ? 1 : 0.35;
  }
  if (fx.pulsazione) val *= 0.55 + 0.45 * Math.sin(t * 3 - radial * 4);
  if (fx.scintille && Math.random() < 0.03) {
    sat = 0;
    val = 1;
  }
  let rgb = hsv(hue, sat, Math.max(0, val));
  if (fx.negativo) rgb = rgb.map((c) => 1 - c);
  return rgb;
}

// Codice breve che identifica il frame (stessi fader = stesso codice).
function signature(f, fx) {
  const q = PARAMS.map((p) => Math.round(f[p] * 35).toString(36)).join('');
  const e = EFFECTS.reduce((m, name, i) => m | (fx[name] ? 1 << i : 0), 0).toString(16);
  return `${q}-${e}`.toUpperCase();
}

function loadStore() {
  try {
    return JSON.parse(fs.readFileSync(STORE, 'utf8'));
  } catch {
    return new Array(8).fill(null);
  }
}

function main() {
  const dev = connect();
  const p = dev.profile;
  if (!p.padsRgb) {
    console.error('Il frame builder usa i colori RGB: serve un APC mini mk2.');
    process.exit(2);
  }

  let f = { ...DEFAULTS };
  const fx = Object.fromEntries(EFFECTS.map((e) => [e, false]));
  let brightness = 1;
  let shiftDown = false;
  let shiftUsed = false; // Shift usato insieme a una memoria: al rilascio non fa il mix casuale
  const slots = loadStore();
  const t0 = Date.now();

  const paintButtons = () => {
    EFFECTS.forEach((e, i) => dev.send(fx[e] ? p.buttonOn(p.track[i]) : p.buttonOff(p.track[i])));
    // scene[0] è in alto: memoria 1 in alto.
    p.scene.forEach((n, i) => dev.send(slots[i] ? p.buttonOn(n) : p.buttonOff(n)));
  };

  const status = (msg = '') => {
    const active = EFFECTS.filter((e) => fx[e]).join(', ') || 'nessun effetto';
    process.stdout.write(`\r\x1b[K  Frame ${signature(f, fx)} · ${active}${msg ? ` · ${msg}` : ''}`);
  };

  let lastKey = '';
  const render = () => {
    const t = (Date.now() - t0) / 1000;
    const cells = p.pads.map((n, i) => {
      const rgb = shade(i % 8, Math.floor(i / 8), t, f, fx).map((c) => Math.round(c * 255 * brightness));
      return [n, rgb];
    });
    const key = cells.map((c) => c[1]).join('|');
    if (key === lastKey) return;
    lastKey = key;
    p.padsRgb(cells).forEach((m) => dev.send(m));
  };

  const saveSlot = (i) => {
    slots[i] = { f: { ...f }, fx: { ...fx } };
    fs.writeFileSync(STORE, JSON.stringify(slots, null, 2) + '\n');
    status(`salvato nella memoria ${i + 1}`);
  };
  const loadSlot = (i) => {
    f = { ...DEFAULTS, ...slots[i].f };
    Object.assign(fx, slots[i].fx);
    status(`memoria ${i + 1}`);
  };

  dev.input.on('message', (_dt, [st, d1, d2]) => {
    const type = st & 0xf0;
    const isOn = type === 0x90 && d2 > 0;
    const isOff = type === 0x80 || (type === 0x90 && d2 === 0);

    if (type === 0xb0) {
      const i = p.faders.indexOf(d1);
      if (i === 8) brightness = Math.max(0.05, d2 / 127);
      else if (i >= 0) f[PARAMS[i]] = d2 / 127;
      return status();
    }
    if (d1 === p.shift) {
      if (isOn) {
        shiftDown = true;
        shiftUsed = false;
      } else if (isOff) {
        shiftDown = false;
        if (!shiftUsed) {
          f = Object.fromEntries(PARAMS.map((k) => [k, Math.random()]));
          f.speed *= 0.5; // animazioni casuali non troppo frenetiche
          status('mix casuale');
        }
      }
      return;
    }
    if (!isOn) return;
    const e = p.track.indexOf(d1);
    if (e >= 0 && e < EFFECTS.length) {
      fx[EFFECTS[e]] = !fx[EFFECTS[e]];
      status();
    }
    const s = p.scene.indexOf(d1);
    if (s >= 0) {
      if (shiftDown) {
        shiftUsed = true;
        saveSlot(s);
      } else if (slots[s]) loadSlot(s);
      else saveSlot(s);
    }
    paintButtons();
  });

  const timer = setInterval(render, 1000 / FPS);
  process.on('SIGINT', () => {
    clearInterval(timer);
    p.pads.forEach((n) => dev.send(p.padOff(n)));
    [...p.track, ...p.scene].forEach((n) => dev.send(p.buttonOff(n)));
    dev.close();
    process.stdout.write('\n');
    process.exit(0);
  });

  console.log(`Frame builder su ${p.name}. Ctrl+C per uscire.`);
  console.log('  Fader: 1 colore · 2 gradiente · 3 direzione · 4 lineare/radiale · 5 onde · 6 vortice · 7 simmetria · 8 velocità · Master luminosità');
  console.log('  Tasti in basso: negativo · posterizza · scintille · pulsazione — Tasti a destra: memorie — Shift: mix casuale');
  paintButtons();
  status();
}

main();
