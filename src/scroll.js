#!/usr/bin/env node
'use strict';

// Fa scorrere un testo sulla griglia 8x8 dei pad.
// Uso: node src/scroll.js [TESTO] [--speed ms] [--color nome]

const { connect } = require('./apc');

// Font 5 righe (dall'alto verso il basso), larghezza variabile.
const FONT = {
  A: ['010', '101', '111', '101', '101'],
  B: ['110', '101', '110', '101', '110'],
  C: ['011', '100', '100', '100', '011'],
  D: ['110', '101', '101', '101', '110'],
  E: ['111', '100', '110', '100', '111'],
  F: ['111', '100', '110', '100', '100'],
  G: ['011', '100', '101', '101', '011'],
  H: ['101', '101', '111', '101', '101'],
  I: ['111', '010', '010', '010', '111'],
  J: ['001', '001', '001', '101', '010'],
  K: ['101', '101', '110', '101', '101'],
  L: ['100', '100', '100', '100', '111'],
  M: ['10001', '11011', '10101', '10001', '10001'],
  N: ['1001', '1101', '1011', '1001', '1001'],
  O: ['010', '101', '101', '101', '010'],
  P: ['110', '101', '110', '100', '100'],
  Q: ['010', '101', '101', '110', '011'],
  R: ['110', '101', '110', '101', '101'],
  S: ['011', '100', '010', '001', '110'],
  T: ['111', '010', '010', '010', '010'],
  U: ['101', '101', '101', '101', '111'],
  V: ['101', '101', '101', '101', '010'],
  W: ['10001', '10001', '10101', '11011', '10001'],
  X: ['101', '101', '010', '101', '101'],
  Y: ['101', '101', '010', '010', '010'],
  Z: ['111', '001', '010', '100', '111'],
  ' ': ['00', '00', '00', '00', '00'],
};

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

// Converte il testo in colonne; ogni colonna è un array di 8 bit (indice 0 = riga in basso).
function textToColumns(text) {
  const cols = [];
  for (const ch of text.toUpperCase()) {
    const glyph = FONT[ch] || FONT[' '];
    for (let x = 0; x < glyph[0].length; x++) {
      // Le 5 righe del font occupano le righe centrali 2–6 della griglia (dall'alto).
      cols.push([false, false, ...glyph.map((row) => row[x] === '1').reverse(), false]);
    }
    cols.push(new Array(8).fill(false));
  }
  return cols;
}

function main() {
  const text = process.argv.slice(2).find((a, i, all) => !a.startsWith('--') && !all[i - 1]?.startsWith('--')) || 'TANCREDI';
  const speed = Number(arg('--speed', 200));
  const dev = connect();
  const p = dev.profile;
  const color = p.colors[arg('--color', 'rosso')] ?? p.pressColor;

  const blank = new Array(8).fill(false);
  const cols = [...new Array(8).fill(blank), ...textToColumns(text)];
  const frame = new Array(64).fill(false);
  let offset = 0;

  const tick = () => {
    for (let x = 0; x < 8; x++) {
      const col = cols[(offset + x) % cols.length];
      for (let y = 0; y < 8; y++) {
        const i = y * 8 + x;
        // Invia solo i pad che cambiano, per non saturare la porta MIDI.
        if (frame[i] === col[y]) continue;
        frame[i] = col[y];
        dev.send(col[y] ? p.padOn(p.pads[i], color) : p.padOff(p.pads[i]));
      }
    }
    offset = (offset + 1) % cols.length;
  };

  const timer = setInterval(tick, speed);
  console.log(`Scorre "${text.toUpperCase()}" su ${p.name}. Ctrl+C per fermare.`);
  process.on('SIGINT', () => {
    clearInterval(timer);
    p.pads.forEach((n) => dev.send(p.padOff(n)));
    dev.close();
    process.exit(0);
  });
}

main();
