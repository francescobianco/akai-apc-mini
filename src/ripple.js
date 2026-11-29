#!/usr/bin/env node
'use strict';

// Onde nello stagno: tocca un pad e da lì, centrati su quel pad, partono cerchi concentrici
// che si allargano piano piano su tutta la griglia, alternando rosa e viola, e svaniscono.
// Più tocchi si sommano.
// Sul mk2 usa colori RGB (SysEx), sul mk1 la palette.

const { connect } = require('./apc');

const FPS = 30;
const SPEED = 2.2; // pad al secondo
const RINGS = 3; // cerchi per ogni tocco
const SPACING = 1.6; // distanza tra un cerchio e il successivo, in pad
const WIDTH = 0.45; // spessore del cerchio (più piccolo = cerchio più netto)
const FADE_S = 5; // tempo in cui l'onda si affievolisce: arriva ancora visibile fino agli angoli
const MAX_RADIUS = 11; // oltre questo raggio l'onda è uscita dalla griglia (diagonale ≈ 9.9)

const PINK = [255, 60, 160];
const VIOLET = [140, 40, 255];

function main() {
  const dev = connect();
  const p = dev.profile;
  const c = p.colors;
  const ripples = []; // { x, y, born }

  // Colore di un pad sommando tutte le onde attive.
  const shade = (px, py, now) => {
    const rgb = [0, 0, 0];
    for (const r of ripples) {
      const t = (now - r.born) / 1000;
      const d = Math.hypot(px - r.x, py - r.y);
      const fade = Math.exp(-t / FADE_S);
      for (let k = 0; k < RINGS; k++) {
        const radius = SPEED * t - k * SPACING;
        if (radius < 0) continue;
        const a = Math.exp(-(((d - radius) / WIDTH) ** 2)) * fade;
        const col = k % 2 === 0 ? PINK : VIOLET;
        for (let j = 0; j < 3; j++) rgb[j] += col[j] * a;
      }
    }
    return rgb.map((v) => Math.min(255, Math.round(v)));
  };

  let lastKey = '';
  const render = () => {
    const now = Date.now();
    // Le onde finite escono dall'elenco.
    for (let i = ripples.length - 1; i >= 0; i--) {
      const t = (now - ripples[i].born) / 1000;
      if (SPEED * t - (RINGS - 1) * SPACING > MAX_RADIUS || Math.exp(-t / FADE_S) < 0.02) ripples.splice(i, 1);
    }
    const cells = p.pads.map((_, i) => shade(i % 8, Math.floor(i / 8), now));
    const key = cells.join('|');
    if (key === lastKey) return; // niente da aggiornare (es. stagno calmo)
    lastKey = key;
    if (p.padsRgb) return p.padsRgb(cells.map((rgb, i) => [p.pads[i], rgb])).forEach((m) => dev.send(m));
    cells.forEach(([r, , b], i) => {
      const n = p.pads[i];
      if (Math.max(r, b) < 80) dev.send(p.padOff(n));
      else dev.send(p.padOn(n, r >= b ? c.rosso : c.giallo));
    });
  };

  dev.input.on('message', (_dt, [st, note, vel]) => {
    if ((st & 0xf0) !== 0x90 || vel === 0) return;
    const i = p.pads.indexOf(note);
    if (i >= 0) ripples.push({ x: i % 8, y: Math.floor(i / 8), born: Date.now() });
  });

  const timer = setInterval(render, 1000 / FPS);
  process.on('SIGINT', () => {
    clearInterval(timer);
    p.pads.forEach((n) => dev.send(p.padOff(n)));
    dev.close();
    process.exit(0);
  });

  p.pads.forEach((n) => dev.send(p.padOff(n)));
  console.log(`Stagno su ${p.name}: tocca un pad per far partire le onde. Ctrl+C per uscire.`);
}

main();
