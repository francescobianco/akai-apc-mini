#!/usr/bin/env node
'use strict';

// Generatore d'onda grafico sulla griglia 8x8: disegna una forma d'onda che scorre.
//
//   Fader 1 = frequenza (cicli visibili sulla griglia)
//   Fader 2 = ampiezza
//   Fader 3 = velocità di scorrimento
//   Fader 4 = spostamento verticale (al centro l'onda è centrata)
//   Colonna a destra = forma d'onda (dall'alto: sinusoide, quadra, triangolare,
//                      dente di sega, dente di sega inverso, impulso 25%, sinusoide raddrizzata, rumore)
//   Tasto in basso 1 = linea / area piena
//   Tasto in basso 2 = audio acceso / spento, Master = volume
//
// Su macOS la stessa onda viene anche suonata: frequenza = 440 Hz × cicli sulla griglia
// (da 55 Hz a 1760 Hz), ampiezza = fader 2. Velocità e offset sono solo grafici.

const { connect } = require('./apc');
const { startSwiftHelper } = require('./swift');

const FPS = 30;
const BASE_HZ = 440; // 1 ciclo visibile sulla griglia = La4
const DEAD_ZONE = 3; // fader 4: ±3 attorno a 64 = onda centrata

const frac = (x) => x - Math.floor(x);
// Ogni forma d'onda riceve la fase in cicli e restituisce un valore in [-1, 1].
const WAVES = [
  ['sinusoide', (ph) => Math.sin(2 * Math.PI * ph)],
  ['quadra', (ph) => (frac(ph) < 0.5 ? 1 : -1)],
  ['triangolare', (ph) => 1 - 4 * Math.abs(frac(ph) - 0.5)],
  ['dente di sega', (ph) => 2 * frac(ph) - 1],
  ['dente di sega inverso', (ph) => 1 - 2 * frac(ph)],
  ['impulso 25%', (ph) => (frac(ph) < 0.25 ? 1 : -1)],
  ['sinusoide raddrizzata', (ph) => 2 * Math.abs(Math.sin(Math.PI * ph)) - 1],
  ['rumore', (ph) => noise(Math.floor(ph * 4))],
];

// Rumore deterministico "sample and hold": lo stesso campione dà sempre lo stesso valore,
// così il rumore scorre insieme all'onda invece di tremolare.
function noise(n) {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return 2 * frac(x) - 1;
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function main() {
  const dev = connect();
  const p = dev.profile;
  const c = p.colors;
  // Colore per fila, dal basso (freddo) verso l'alto (caldo).
  const ROW_COLORS = c.ciano
    ? [c.blu, 41, c.ciano, 33, c.verde, c.giallo, c.arancio, c.rosso]
    : [c.verde, c.verde, c.verde, c.giallo, c.giallo, c.giallo, c.rosso, c.rosso];

  const params = { freq: 1, amp: 1, speed: 0.5, offset: 0 };
  let wave = 0;
  let filled = false;
  let phase = 0;
  let audioOn = true;
  let volume = 1;

  const synth = startSwiftHelper('wave-synth', [], () => {});
  const send = synth.send;
  const syncAudio = () => {
    send(`wave ${wave}`);
    send(`freq ${(BASE_HZ * params.freq).toFixed(2)}`);
    send(`amp ${params.amp.toFixed(3)}`);
    send(`vol ${volume.toFixed(3)}`);
    send(`mute ${audioOn ? 0 : 1}`);
  };
  syncAudio();

  // Mappatura dei fader (0..127) sui parametri.
  const FADERS = [
    ['freq', (v) => 0.125 * Math.pow(32, v / 127)], // 1/8 di ciclo … 4 cicli sulla griglia, scala esponenziale
    ['amp', (v) => v / 127],
    ['speed', (v) => (v / 127) * 3], // 0 = ferma … 3 cicli al secondo
    ['offset', (v) => (Math.abs(v - 64) <= DEAD_ZONE ? 0 : (v - 64) / 63)],
  ];

  const paintButtons = () => {
    p.scene.forEach((n, i) => dev.send(i === wave ? p.buttonOn(n) : p.buttonOff(n)));
    dev.send(filled ? p.buttonOn(p.track[0]) : p.buttonOff(p.track[0]));
    dev.send(audioOn ? p.buttonOn(p.track[1]) : p.buttonOff(p.track[1]));
  };

  const status = () =>
    process.stdout.write(
      `\r\x1b[K  ${WAVES[wave][0]} · freq ${params.freq.toFixed(2)} cicli · amp ${(params.amp * 100).toFixed(0)}% · ` +
        `velocità ${params.speed.toFixed(2)} cicli/s · offset ${params.offset >= 0 ? '+' : ''}${params.offset.toFixed(2)} · ${filled ? 'area' : 'linea'} · ` +
        (audioOn ? `${Math.round(BASE_HZ * params.freq)} Hz` : 'audio spento'),
    );

  dev.input.on('message', (_dt, [st, d1, d2]) => {
    const type = st & 0xf0;
    if (type === 0xb0) {
      const i = p.faders.indexOf(d1);
      if (i >= 0 && i < FADERS.length) params[FADERS[i][0]] = FADERS[i][1](d2);
      else if (i === 8) volume = d2 / 127;
      else return;
      syncAudio();
      status();
      return;
    }
    if (type !== 0x90 || d2 === 0) return;
    const w = p.scene.indexOf(d1);
    if (w >= 0) wave = w;
    else if (d1 === p.track[0]) filled = !filled;
    else if (d1 === p.track[1]) audioOn = !audioOn;
    else return;
    syncAudio();
    paintButtons();
    status();
  });

  // Riga (0 = in basso) dell'onda in ogni colonna.
  const rowAt = (x) => {
    const y = params.offset + params.amp * WAVES[wave][1](params.freq * (x / 8) + phase);
    return clamp(Math.round(((y + 1) / 2) * 7), 0, 7);
  };

  const frame = new Array(64).fill(-1); // colore attualmente acceso (0 = spento), -1 = sconosciuto
  const render = () => {
    const rows = Array.from({ length: 8 }, (_, x) => rowAt(x));
    const center = clamp(Math.round(((params.offset + 1) / 2) * 7), 0, 7);
    const next = new Array(64).fill(0);
    rows.forEach((r, x) => {
      let lo = r;
      let hi = r;
      if (filled) {
        lo = Math.min(r, center);
        hi = Math.max(r, center);
      } else if (x > 0) {
        // Unisce verticalmente le colonne vicine, così salti (quadra, dente di sega) restano una linea continua.
        const prev = rows[x - 1];
        if (Math.abs(prev - r) > 1) {
          lo = Math.min(r, prev + Math.sign(r - prev));
          hi = Math.max(r, prev + Math.sign(r - prev));
        }
      }
      for (let y = lo; y <= hi; y++) next[y * 8 + x] = ROW_COLORS[y];
    });
    next.forEach((color, i) => {
      if (frame[i] === color) return;
      frame[i] = color;
      dev.send(color ? p.padOn(p.pads[i], color) : p.padOff(p.pads[i]));
    });
  };

  let last = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    // Fase in avanti: l'onda scorre da destra verso sinistra.
    phase = frac(phase + params.speed * ((now - last) / 1000));
    last = now;
    render();
  }, 1000 / FPS);

  const shutdown = () => {
    clearInterval(timer);
    send('mute 1');
    synth.end();
    p.pads.forEach((n) => dev.send(p.padOff(n)));
    [...p.track, ...p.scene].forEach((n) => dev.send(p.buttonOff(n)));
    dev.close();
    process.stdout.write('\n');
    process.exit(0);
  };
  process.on('SIGINT', shutdown);

  paintButtons();
  console.log(`Generatore d'onda su ${p.name}. Ctrl+C per uscire.`);
  console.log('  Fader 1 = frequenza · 2 = ampiezza · 3 = velocità · 4 = offset · colonna a destra = forma · tasti in basso 1 = linea/area, 2 = audio · Master = volume');
  status();
}

main();
