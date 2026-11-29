'use strict';

const midi = require('@julusian/midi');

// Mappature MIDI dei due modelli. Tutto su canale 1, i pad partono da 0 in basso a sinistra.
const PROFILES = {
  mk2: {
    name: 'APC mini mk2',
    portMatch: /APC mini mk2 Control/i,
    pads: range(0x00, 64),
    track: range(0x64, 8), // fila in basso, LED rossi
    scene: range(0x70, 8), // colonna a destra, LED verdi
    shift: 0x7a,
    faders: range(0x30, 9),
    // mk2: la velocity è l'indice della palette, il canale (6 = 100%) la luminosità.
    padOn: (note, color) => [0x96, note, color],
    padOnDim: (note, color) => [0x91, note, color], // 25% di luminosità
    padOff: (note) => [0x90, note, 0],
    buttonOn: (note) => [0x90, note, 1],
    buttonOff: (note) => [0x90, note, 0],
    buttonBlink: (note) => [0x90, note, 2],
    colors: { rosso: 5, verde: 21, blu: 45, bianco: 3, giallo: 13, viola: 53, arancio: 9, ciano: 37 },
    pressColor: 21,
    // Colori RGB liberi via SysEx: cells = [[pad, [r, g, b]], ...] con r/g/b 0..255.
    // Restituisce più messaggi da 8 pad l'uno: con un unico SysEx per tutti i 64 pad
    // il controller ne aggiorna solo una parte.
    padsRgb: (cells) => {
      const messages = [];
      for (let k = 0; k < cells.length; k += 8) {
        const data = cells
          .slice(k, k + 8)
          .flatMap(([pad, rgb]) => [pad, pad, ...rgb.flatMap((v) => [v >> 7, v & 0x7f])]);
        messages.push([0xf0, 0x47, 0x7f, 0x4f, 0x24, data.length >> 7, data.length & 0x7f, ...data, 0xf7]);
      }
      return messages;
    },
  },
  mk1: {
    name: 'APC mini (mk1)',
    portMatch: /APC MINI/i,
    pads: range(0x00, 64),
    track: range(0x40, 8),
    scene: range(0x52, 8),
    shift: 0x62,
    faders: range(0x30, 9),
    // mk1: velocity 1 verde, 3 rosso, 5 giallo.
    padOn: (note, color) => [0x90, note, color],
    padOff: (note) => [0x90, note, 0],
    buttonOn: (note) => [0x90, note, 1],
    buttonOff: (note) => [0x90, note, 0],
    buttonBlink: (note) => [0x90, note, 2],
    colors: { verde: 1, rosso: 3, giallo: 5 },
    pressColor: 1,
  },
};

function range(start, count) {
  return Array.from({ length: count }, (_, i) => start + i);
}

function findPort(io, re) {
  for (let i = 0; i < io.getPortCount(); i++) {
    if (re.test(io.getPortName(i))) return i;
  }
  return -1;
}

// Apre la prima APC trovata (mk2 ha priorità) e restituisce { profile, input, output, send, close }.
function connect() {
  const input = new midi.Input();
  const output = new midi.Output();
  for (const key of ['mk2', 'mk1']) {
    const profile = PROFILES[key];
    const inIdx = findPort(input, profile.portMatch);
    const outIdx = findPort(output, profile.portMatch);
    if (inIdx < 0 || outIdx < 0) continue;
    input.openPort(inIdx);
    output.openPort(outIdx);
    input.ignoreTypes(true, true, true);
    return {
      profile,
      input,
      output,
      portName: input.getPortName(inIdx),
      send: (msg) => output.sendMessage(msg),
      close: () => {
        input.closePort();
        output.closePort();
      },
    };
  }
  const names = [];
  for (let i = 0; i < input.getPortCount(); i++) names.push(input.getPortName(i));
  throw new Error(`APC mini non trovato. Porte MIDI disponibili: ${names.join(', ') || 'nessuna'}`);
}

module.exports = { PROFILES, connect };
