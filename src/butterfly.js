#!/usr/bin/env node
'use strict';

// Farfalla rosa animata sulla griglia: sbatte le ali in continuazione.
// Sul mk2 usa colori RGB veri (SysEx), sul mk1 i colori della palette.
// Uso: node src/butterfly.js [--speed ms]

const { connect } = require('./apc');

// Fotogrammi dall'alto verso il basso.
// W = ala, S = macchia dell'ala, B = corpo, A = antenne, . = spento
const FRAMES = {
  aperta: [
    '..A..A..',
    'WW.BB.WW',
    'WSWBBWSW',
    'WWWBBWWW',
    '.WWBBWW.',
    'WSWBBWSW',
    'WW.BB.WW',
    '...BB...',
  ],
  mezza: [
    '..A..A..',
    '.W.BB.W.',
    '.SWBBWS.',
    '.WWBBWW.',
    '..WBBW..',
    '.SWBBWS.',
    '.W.BB.W.',
    '...BB...',
  ],
  chiusa: [
    '..A..A..',
    '..WBBW..',
    '..SBBS..',
    '..WBBW..',
    '...BB...',
    '..WBBW..',
    '...BB...',
    '...BB...',
  ],
};
// Ciclo di battito: aperta più a lungo, poi chiude e riapre.
const SEQUENCE = ['aperta', 'aperta', 'mezza', 'chiusa', 'mezza'];

const RGB = {
  W: [255, 60, 160], // rosa
  S: [255, 190, 225], // rosa chiaro
  B: [110, 20, 70], // corpo prugna
  A: [170, 40, 110], // antenne
  '.': [0, 0, 0],
};

function main() {
  const i = process.argv.indexOf('--speed');
  const speed = i >= 0 ? Number(process.argv[i + 1]) : 140;
  const dev = connect();
  const p = dev.profile;
  const c = p.colors;
  const PALETTE = { W: c.viola ?? c.rosso, S: c.bianco ?? c.giallo, B: c.rosso, A: c.rosso };

  const draw = (rows) => {
    // rows[0] è la fila in alto, il pad 0 è in basso a sinistra.
    const cells = [];
    rows.forEach((row, r) => [...row].forEach((ch, x) => cells.push([(7 - r) * 8 + x, ch])));
    if (p.padsRgb) return p.padsRgb(cells.map(([pad, ch]) => [p.pads[pad], RGB[ch]])).forEach((m) => dev.send(m));
    for (const [pad, ch] of cells) dev.send(ch === '.' ? p.padOff(p.pads[pad]) : p.padOn(p.pads[pad], PALETTE[ch]));
  };

  let step = 0;
  const timer = setInterval(() => {
    draw(FRAMES[SEQUENCE[step]]);
    step = (step + 1) % SEQUENCE.length;
  }, speed);

  process.on('SIGINT', () => {
    clearInterval(timer);
    p.pads.forEach((n) => dev.send(p.padOff(n)));
    dev.close();
    process.exit(0);
  });
  console.log(`Farfalla su ${p.name}. Ctrl+C per fermare.`);
}

main();
