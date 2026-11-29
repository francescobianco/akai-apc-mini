#!/usr/bin/env node
'use strict';

// Gioco "Ricalca": riproduci il disegno sulla griglia usando solo i tasti fuori dalla matrice.
//
// Ogni tasto in basso inverte una colonna, ogni tasto a destra inverte una riga
// (i pad accesi si spengono e viceversa). Il disegno da ricalcare è in blu tenue.
//
// La difficoltà cresce con i livelli (vedi LEVELS):
//   - la griglia parte già "sporca" (alcune righe/colonne invertite a caso);
//   - sparisce l'aiuto dei colori: i pad accesi sono tutti bianchi, giusti o sbagliati;
//   - memoria: il disegno si vede solo per qualche secondo, poi devi ricordarlo;
//   - limite di mosse: se lo superi la partita è persa e ricominci.
// Shift = reset della partita: stesso disegno, griglia di partenza, mosse a zero
// (nei livelli a memoria il disegno viene rimostrato).
//
// Uso: node src/flip.js [--facile]   (--facile = sempre livello semplice)
// Da tastiera: [r] reset della partita, [n] salta al prossimo, [q] esci.

const readline = require('readline');
const { connect } = require('./apc');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// lines: inversioni che formano il disegno · scramble: inversioni casuali della griglia di partenza
// colors: verde/rosso sui pad accesi · ledHints: LED dei tasti = righe/colonne invertite
// memoryMs: per quanto si vede il disegno (0 = sempre) · slack: mosse concesse oltre il minimo (null = nessun limite)
const LEVELS = [
  { lines: 3, scramble: 0, colors: true, ledHints: true, memoryMs: 0, slack: null },
  { lines: 4, scramble: 3, colors: true, ledHints: true, memoryMs: 0, slack: 4 },
  { lines: 5, scramble: 4, colors: false, ledHints: true, memoryMs: 0, slack: 3 },
  { lines: 6, scramble: 5, colors: false, ledHints: false, memoryMs: 0, slack: 2 },
  { lines: 6, scramble: 5, colors: false, ledHints: false, memoryMs: 5000, slack: 2 },
  { lines: 7, scramble: 6, colors: false, ledHints: false, memoryMs: 4000, slack: 1 },
  { lines: 8, scramble: 6, colors: false, ledHints: false, memoryMs: 3000, slack: 1 },
  { lines: 8, scramble: 7, colors: false, ledHints: false, memoryMs: 2000, slack: 0 },
];
// Versione semplice (--facile): pochi tratti, griglia pulita, colori e aiuti sempre accesi,
// nessun limite di mosse.
const EASY = { lines: 3, scramble: 0, colors: true, ledHints: true, memoryMs: 0, slack: null };
const easyMode = process.argv.includes('--facile');
const levelConfig = (level) =>
  easyMode ? { ...EASY, lines: 3 + (level % 2) } : LEVELS[Math.min(level, LEVELS.length) - 1];

// Insieme di inversioni come 16 bit: 0–7 colonne, 8–15 righe.
function randomLines(count) {
  const ids = [...Array(16).keys()];
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  return ids.slice(0, count).reduce((mask, id) => mask | (1 << id), 0);
}

const popcount = (m) => m.toString(2).replace(/0/g, '').length;

// Pad i (0 = in basso a sinistra) acceso se la sua riga XOR la sua colonna è invertita.
function cellsFrom(mask) {
  return Array.from({ length: 64 }, (_, i) => Boolean((mask >> (8 + Math.floor(i / 8))) & 1) !== Boolean((mask >> (i % 8)) & 1));
}

// Il disegno nasce da inversioni casuali, quindi è sempre risolvibile. Le uniche due soluzioni
// sono la differenza tra partenza e disegno e il suo complemento (invertire tutte le 16 righe
// e colonne non cambia nulla): il minimo di mosse è la più corta delle due.
function makePuzzle(cfg) {
  for (;;) {
    const goal = randomLines(cfg.lines);
    const start = randomLines(cfg.scramble);
    const target = cellsFrom(goal);
    const on = target.filter(Boolean).length;
    const diff = popcount(goal ^ start);
    const min = Math.min(diff, 16 - diff);
    if (on === 0 || on === 64 || min === 0) continue;
    return { target, start, min };
  }
}

async function main() {
  const dev = connect();
  const p = dev.profile;
  const c = p.colors;
  const dim = p.padOnDim || p.padOn;
  const hintColor = p.padOnDim ? c.blu : c.giallo;
  const plainColor = c.bianco ?? c.verde;

  let level = 1;
  let cfg;
  let puzzle;
  let mask;
  let moves;
  let showTarget = true;
  let busy = false; // durante animazioni e anteprima i tasti sono ignorati

  const frame = new Array(64).fill(null);
  const setPad = (i, msg) => {
    const key = msg.join(',');
    if (frame[i] === key) return;
    frame[i] = key;
    dev.send(msg);
  };

  const paint = () => {
    const cur = cellsFrom(mask);
    p.pads.forEach((n, i) => {
      const want = puzzle.target[i] && showTarget;
      if (cur[i]) {
        if (!cfg.colors) setPad(i, p.padOn(n, plainColor));
        else setPad(i, p.padOn(n, puzzle.target[i] ? c.verde : c.rosso));
      } else if (want) setPad(i, dim(n, hintColor));
      else setPad(i, p.padOff(n));
    });
    const lit = (bit) => cfg.ledHints && (mask >> bit) & 1;
    p.track.forEach((n, x) => dev.send(lit(x) ? p.buttonOn(n) : p.buttonOff(n)));
    // scene[0] è la riga in alto, cioè la riga 7 della griglia.
    p.scene.forEach((n, k) => dev.send(lit(8 + 7 - k) ? p.buttonOn(n) : p.buttonOff(n)));
  };

  const limit = () => (cfg.slack === null ? null : puzzle.min + cfg.slack);
  const status = (extra = '') => {
    const lim = limit();
    const rules = [cfg.colors ? 'colori' : 'senza colori', cfg.memoryMs ? `memoria ${cfg.memoryMs / 1000}s` : null]
      .filter(Boolean)
      .join(', ');
    process.stdout.write(
      `\r\x1b[K  Livello ${level} (${rules}) · mosse ${moves}${lim === null ? '' : `/${lim}`} · minimo ${puzzle.min}${extra}`,
    );
  };

  // Nei livelli a memoria mostra il disegno da solo per qualche secondo, poi lo nasconde.
  const preview = async () => {
    if (!cfg.memoryMs) return;
    busy = true;
    const saved = mask;
    mask = 0;
    showTarget = true;
    paint();
    status(' · memorizza il disegno!');
    await sleep(cfg.memoryMs);
    mask = saved;
    showTarget = false;
    busy = false;
    paint();
    status();
  };

  const reset = async () => {
    mask = puzzle.start;
    moves = 0;
    paint();
    status();
    await preview();
  };

  const start = async () => {
    cfg = levelConfig(level);
    puzzle = makePuzzle(cfg);
    showTarget = !cfg.memoryMs;
    await reset();
  };

  const solved = () => cellsFrom(mask).every((v, i) => v === puzzle.target[i]);

  const flash = async (color, times) => {
    for (let k = 0; k < times; k++) {
      p.pads.forEach((n, i) => setPad(i, puzzle.target[i] ? p.padOn(n, color) : p.padOff(n)));
      await sleep(250);
      p.pads.forEach((n, i) => setPad(i, p.padOff(n)));
      await sleep(150);
    }
  };

  const win = async () => {
    busy = true;
    status(moves === puzzle.min ? ' · RISOLTO con il minimo di mosse!' : ' · RISOLTO!');
    // Il disegno lampeggia in verde, poi un'onda verde sale dal basso.
    await flash(c.verde, 3);
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) setPad(y * 8 + x, p.padOn(p.pads[y * 8 + x], c.verde));
      await sleep(60);
    }
    await sleep(300);
    level++;
    busy = false;
    console.log('');
    start();
  };

  const lose = async () => {
    busy = true;
    status(' · mosse finite, si riprova!');
    // Mostra in rosso il disegno che andava fatto, poi ricomincia lo stesso livello.
    await flash(c.rosso, 3);
    busy = false;
    console.log('');
    start();
  };

  dev.input.on('message', (_dt, [st, note, vel]) => {
    const isOn = (st & 0xf0) === 0x90 && vel > 0;
    if (!isOn || busy) return;
    if (note === p.shift) return reset();
    const x = p.track.indexOf(note);
    const k = p.scene.indexOf(note);
    if (x >= 0) mask ^= 1 << x;
    else if (k >= 0) mask ^= 1 << (8 + 7 - k);
    else return;
    moves++;
    paint();
    status();
    if (solved()) win();
    else if (limit() !== null && moves >= limit()) lose();
  });

  const shutdown = () => {
    p.pads.forEach((n) => dev.send(p.padOff(n)));
    [...p.track, ...p.scene].forEach((n) => dev.send(p.buttonOff(n)));
    dev.close();
    if (process.stdin.isTTY) process.stdin.setRawMode(false);
    process.stdout.write('\n');
    process.exit(0);
  };
  process.on('SIGINT', shutdown);

  if (process.stdin.isTTY) {
    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.on('keypress', (str, key) => {
      if (str === 'q' || (key && key.ctrl && key.name === 'c')) return shutdown();
      if (busy) return;
      if (str === 'r') reset();
      else if (str === 'n') {
        level++;
        console.log('');
        start();
      }
    });
  }

  console.log(`Ricalca su ${p.name}: riproduci il disegno blu invertendo righe (tasti a destra) e colonne (tasti in basso).`);
  console.log('  verde = giusto · rosso = di troppo · bianco = acceso (livelli senza colori) · blu tenue = manca');
  console.log('  Shift = reset della partita · [r] reset · [n] prossimo livello · [q] esci');
  start();
}

main();
