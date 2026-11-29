#!/usr/bin/env node
'use strict';

// Faccina modificabile: ogni fader cambia un elemento della faccia e mescolandoli
// nascono espressioni diverse. Solo APC mini mk2 (usa colori RGB).
//
//   Fader 1 = bocca: triste (giù) … neutra … felice (su)
//   Fader 2 = bocca chiusa … spalancata
//   Fader 3 = sopracciglia: preoccupate (giù) … nessuna … arrabbiate (su)
//   Fader 4 = occhi: chiusi … normali … sbarrati
//   Fader 5 = sguardo: sinistra … centro … destra
//   Fader 6 = colore della faccia
//   Fader 7 = guance rosse
//   Fader 8 = colore di occhi e bocca: neri (giù) … colorati
//   Master  = luminosità
//
//   Tasti in basso = espressioni pronte: felice, triste, arrabbiato, sorpreso,
//                    assonnato, innamorato, perplesso, casuale
//   Shift = faccia casuale

const { connect } = require('./apc');

const W = 8;
const BLACK = [0, 0, 0];
const WHITE = [255, 255, 255];
const MOUTH_INSIDE = [160, 0, 20];
const BLUSH = [255, 40, 90];

function hsv(h, s, v) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1)));
  };
  return [f(5), f(3), f(1)].map((x) => Math.round(x * 255));
}
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

// Parametri normalizzati: mouth/brows/gaze in [-1, 1], il resto in [0, 1].
const PRESETS = {
  felice: { mouth: 1, open: 0.1, brows: 0, eyes: 0.5, gaze: 0, hue: 0, blush: 0.4, feature: 0 },
  triste: { mouth: -1, open: 0, brows: -1, eyes: 0.5, gaze: 0, hue: 0.55, blush: 0, feature: 0 },
  arrabbiato: { mouth: -0.6, open: 0.2, brows: 1, eyes: 0.5, gaze: 0, hue: 0.97, blush: 0, feature: 0 },
  sorpreso: { mouth: 0, open: 1, brows: 0, eyes: 1, gaze: 0, hue: 0.05, blush: 0.2, feature: 0 },
  assonnato: { mouth: 0, open: 0, brows: 0, eyes: 0, gaze: 0, hue: 0.65, blush: 0, feature: 0 },
  innamorato: { mouth: 1, open: 0, brows: 0, eyes: 1, gaze: 0, hue: 0.9, blush: 1, feature: 0.95 },
  perplesso: { mouth: -0.2, open: 0, brows: -0.5, eyes: 0.5, gaze: 1, hue: 0.15, blush: 0, feature: 0 },
};
const PRESET_NAMES = [...Object.keys(PRESETS), 'casuale'];

function randomFace() {
  return {
    mouth: Math.random() * 2 - 1,
    open: Math.random() ** 2,
    brows: Math.random() * 2 - 1,
    eyes: Math.random(),
    gaze: Math.random() * 2 - 1,
    hue: Math.random(),
    blush: Math.random() < 0.5 ? 0 : Math.random(),
    feature: Math.random() < 0.6 ? 0 : Math.random(),
  };
}

// Nome indicativo dell'espressione corrente, solo per il terminale.
function moodName(f) {
  if (f.eyes < 0.2) return 'assonnato';
  if (f.open > 0.7 && Math.abs(f.mouth) < 0.4) return 'sorpreso';
  if (f.brows > 0.33) return f.mouth > 0.3 ? 'malefico' : 'arrabbiato';
  if (f.mouth > 0.3) return f.blush > 0.6 ? 'innamorato' : 'felice';
  if (f.mouth < -0.3) return 'triste';
  if (f.brows < -0.33) return 'preoccupato';
  return 'neutro';
}

// Disegna la faccia: restituisce 64 colori, indice = riga dall'alto * 8 + colonna.
function drawFace(f, brightness) {
  const img = new Array(64).fill(null);
  const set = (x, y, rgb) => {
    if (x >= 0 && x < W && y >= 0 && y < W) img[y * W + x] = rgb;
  };
  const skin = hsv(((60 + f.hue * 360) % 360), 1, 1);
  const feature = f.feature < 0.1 ? BLACK : hsv(((f.hue * 360 + 180 + (f.feature - 0.1) * 400) % 360), 1, 1);

  // Faccia: tutta la griglia tranne gli angoli.
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) set(x, y, skin);
  for (const [x, y] of [[0, 0], [7, 0], [0, 7], [7, 7]]) set(x, y, BLACK);

  // Guance.
  if (f.blush > 0.05) {
    const cheek = mix(skin, BLUSH, Math.min(1, f.blush * 1.2));
    for (const x of [0, 7]) set(x, 4, cheek);
    if (f.blush > 0.5) for (const x of [1, 6]) set(x, 4, cheek);
  }

  // Occhi: chiusi = trattino, normali = pupilla alta 2, sbarrati = 2x2 bianco con pupilla.
  const look = f.gaze < -0.33 ? -1 : f.gaze > 0.33 ? 1 : 0;
  if (f.eyes < 0.2) {
    for (const x of [1, 2, 5, 6]) set(x, 3, feature);
  } else if (f.eyes < 0.75) {
    for (const x of [2 + look, 5 + look]) {
      set(x, 2, feature);
      set(x, 3, feature);
    }
  } else {
    for (const ex of [1, 5]) {
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) set(ex + dx, 2 + dy, WHITE);
      // Pupilla in basso, verso l'interno se lo sguardo è al centro.
      const px = look < 0 ? ex : look > 0 ? ex + 1 : ex === 1 ? ex + 1 : ex;
      set(px, 3, feature);
    }
  }

  // Sopracciglia sulle prime due file: un terzo preoccupate, un terzo assenti, un terzo arrabbiate.
  if (f.brows < -0.33 || f.brows > 0.33) {
    const angry = f.brows > 0;
    // [colonna esterna, colonna interna] per occhio sinistro e destro.
    for (const [outer, inner] of [[1, 2], [6, 5]]) {
      set(outer, angry ? 0 : 1, feature);
      set(inner, angry ? 1 : 0, feature);
    }
  }

  // Bocca: una curva da sinistra a destra, poi aperta verso il basso.
  const wide = Math.abs(f.mouth) > 0.3;
  const cols = wide ? [1, 2, 3, 4, 5, 6] : [2, 3, 4, 5];
  const halfWidth = (cols.length - 1) / 2;
  const openRows = Math.round(f.open * 2);
  // Una bocca aperta non sorridente sale, così resta spazio per aprirla (es. la "O" del sorpreso).
  const lift = f.mouth > 0.3 ? 0 : openRows;
  for (const x of cols) {
    const u = (x - 3.5) / halfWidth; // -1 … 1
    // Felice: angoli più in alto del centro; triste: angoli più in basso.
    const y = Math.round(f.mouth >= 0 ? 6 - f.mouth * 1.6 * u * u : 5 - f.mouth * 1.6 * u * u) - lift;
    set(x, Math.min(7, y), feature);
    const edge = x === cols[0] || x === cols[cols.length - 1];
    for (let k = 1; k <= openRows && y + k <= 7; k++) set(x, y + k, edge || k === openRows ? feature : MOUTH_INSIDE);
  }

  return img.map((rgb) => rgb.map((v) => Math.round(v * brightness)));
}

function main() {
  const dev = connect();
  const p = dev.profile;
  if (!p.padsRgb) {
    console.error('La faccina usa i colori RGB: serve un APC mini mk2.');
    process.exit(2);
  }

  let face = { ...PRESETS.felice };
  let brightness = 1;
  const centered = (v) => (v - 63.5) / 63.5;
  const FADERS = [
    ['mouth', centered],
    ['open', (v) => v / 127],
    ['brows', centered],
    ['eyes', (v) => v / 127],
    ['gaze', centered],
    ['hue', (v) => v / 127],
    ['blush', (v) => v / 127],
    ['feature', (v) => v / 127],
  ];

  let lastKey = '';
  const render = () => {
    const img = drawFace(face, brightness);
    const cells = img.map((rgb, i) => [p.pads[(7 - Math.floor(i / 8)) * 8 + (i % 8)], rgb]);
    const key = img.join('|');
    if (key === lastKey) return;
    lastKey = key;
    p.padsRgb(cells).forEach((m) => dev.send(m));
  };

  const status = () => process.stdout.write(`\r\x1b[K  Espressione: ${moodName(face)}`);

  const applyPreset = (k) => {
    face = PRESET_NAMES[k] === 'casuale' ? randomFace() : { ...PRESETS[PRESET_NAMES[k]] };
    p.track.forEach((n, i) => dev.send(i === k ? p.buttonOn(n) : p.buttonOff(n)));
  };

  dev.input.on('message', (_dt, [st, d1, d2]) => {
    const type = st & 0xf0;
    if (type === 0xb0) {
      const i = p.faders.indexOf(d1);
      if (i === 8) brightness = Math.max(0.05, d2 / 127);
      else if (i >= 0) face[FADERS[i][0]] = FADERS[i][1](d2);
      else return;
      // Muovere un fader "stacca" l'espressione pronta selezionata.
      p.track.forEach((n) => dev.send(p.buttonOff(n)));
    } else if (type === 0x90 && d2 > 0) {
      const k = p.track.indexOf(d1);
      if (k >= 0) applyPreset(k);
      else if (d1 === p.shift) applyPreset(PRESET_NAMES.length - 1);
      else return;
    } else return;
    render();
    status();
  });

  process.on('SIGINT', () => {
    p.pads.forEach((n) => dev.send(p.padOff(n)));
    [...p.track, ...p.scene].forEach((n) => dev.send(p.buttonOff(n)));
    dev.close();
    process.stdout.write('\n');
    process.exit(0);
  });

  [...p.track, ...p.scene].forEach((n) => dev.send(p.buttonOff(n)));
  console.log(`Faccina su ${p.name}. Ctrl+C per uscire.`);
  console.log('  Fader: 1 bocca · 2 apertura · 3 sopracciglia · 4 occhi · 5 sguardo · 6 colore · 7 guance · 8 colore tratti · Master luminosità');
  console.log(`  Tasti in basso: ${PRESET_NAMES.join(' · ')} · Shift = casuale`);
  applyPreset(0);
  render();
  status();
}

main();
