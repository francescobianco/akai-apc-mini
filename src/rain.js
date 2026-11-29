#!/usr/bin/env node
'use strict';

// Pioggia musicale: dall'alto scendono tessere colorate, una per ogni nota della melodia.
// Ogni colonna è una nota (Do Re Mi Fa Sol La Si Do). Tocca una tessera per suonarla:
// se le prendi tutte, in ordine, la melodia viene suonata giusta.
// Più in basso la prendi (ultime due file), più è "perfetta".
//
//   Tasti a destra = scegli la melodia (dall'alto)
//   Fader 1        = velocità (tempo)
//   Master         = volume
//   Shift          = ricomincia la melodia
//
// Canzoni personalizzate: crea songs.json nella cartella del progetto (vedi README),
// vengono aggiunte dopo le melodie incluse, fino a 8 in tutto.
// Il suono usa il pianoforte di macOS (stesso helper di src/piano.js).

const { connect } = require('./apc');
const { startSwiftHelper } = require('./swift');
const fs = require('fs');
const path = require('path');

const NOTES = [60, 62, 64, 65, 67, 69, 71, 72]; // Do4 … Do5, una per colonna
const NOTE_NAMES = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
const noteName = (midi) => NOTE_NAMES[midi % 12];
const CUSTOM_SONGS = path.join(__dirname, '..', 'songs.json');
const FALL_BEATS = 4; // battiti che una tessera impiega dall'alto al fondo
const HIT_WINDOW = 1; // tolleranza in file tra il pad toccato e la tessera
const LEAD_IN_MS = 1500;

// Melodie tradizionali: [colonna, durata in battiti]. Colonne: 0 Do, 1 Re, 2 Mi, 3 Fa, 4 Sol, 5 La, 6 Si, 7 Do alto.
const n = (s) =>
  s.split(' ').map((tok) => {
    const [col, dur] = tok.split(':');
    return [Number(col), dur ? Number(dur) : 1];
  });
const SONGS = [
  {
    name: 'Inno alla gioia',
    bpm: 60,
    notes: n('2 2 3 4 4 3 2 1 0 0 1 2 2:1.5 1:0.5 1:2 2 2 3 4 4 3 2 1 0 0 1 2 1:1.5 0:0.5 0:2'),
  },
  {
    name: 'Fra Martino',
    bpm: 66,
    notes: n('0 1 2 0 0 1 2 0 2 3 4:2 2 3 4:2 4:0.5 5:0.5 4:0.5 3:0.5 2 0 4:0.5 5:0.5 4:0.5 3:0.5 2 0'),
  },
  {
    name: 'Brilla brilla stellina',
    bpm: 60,
    notes: n('0 0 4 4 5 5 4:2 3 3 2 2 1 1 0:2 4 4 3 3 2 2 1:2 4 4 3 3 2 2 1:2 0 0 4 4 5 5 4:2 3 3 2 2 1 1 0:2'),
  },
  {
    // Melodia originale in stile k-pop: strofa ritmata, pre-ritornello che sale, ritornello squillante.
    name: "Alba d'oro",
    bpm: 66,
    notes: n(
      // strofa
      '2:0.5 2:0.5 2 1:0.5 2:0.5 4 2:0.5 2:0.5 2 1:0.5 0:0.5 1:2 ' +
        // pre-ritornello
        '3 3 4 4 5:0.5 4:0.5 3 2:2 3 4 5 6 7:2 ' +
        // ritornello
        '7:0.5 7:0.5 7 6:0.5 5:0.5 4 5:0.5 6:0.5 7 4:2 7:0.5 7:0.5 7 6:0.5 5:0.5 4 5 6 7:3',
    ),
  },
  {
    name: 'Jingle Bells',
    bpm: 72,
    notes: n('2 2 2:2 2 2 2:2 2 4 0:1.5 1:0.5 2:4 3 3 3:1.5 3:0.5 3 2 2 2:0.5 2:0.5 2 1 1 2 1:2 4:2'),
  },
];

// Canzoni da songs.json: [{ name, bpm, notes: "2 2 3 4:2 …", scale?: [8 note MIDI, una per colonna] }].
function loadCustomSongs() {
  if (!fs.existsSync(CUSTOM_SONGS)) return [];
  try {
    const list = JSON.parse(fs.readFileSync(CUSTOM_SONGS, 'utf8'));
    return list.map((song) => {
      const notes = n(song.notes.trim().replace(/\s+/g, ' '));
      if (notes.some(([col, dur]) => !(col >= 0 && col <= 7) || !(dur > 0))) throw new Error(`note non valide in "${song.name}"`);
      if (song.scale && song.scale.length !== 8) throw new Error(`"${song.name}": scale deve avere 8 note`);
      return { name: song.name, bpm: song.bpm || 60, notes, scale: song.scale };
    });
  } catch (e) {
    console.error(`songs.json ignorato: ${e.message}`);
    return [];
  }
}
SONGS.push(...loadCustomSongs());
SONGS.splice(8);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function main() {
  const dev = connect();
  const p = dev.profile;
  const c = p.colors;
  const COLUMN_COLORS = [c.rosso, c.arancio, c.giallo, c.verde, c.ciano, c.blu, c.viola, c.bianco].map(
    (col) => col ?? c.giallo,
  );
  const dim = p.padOnDim || p.padOn;

  let songIndex = 0;
  let tempo = 1; // moltiplicatore della velocità (fader 1)
  let tiles = []; // { col, time (ms), dur (ms), state: 'falling' | 'hit' | 'miss', row, quality }
  let startAt = 0;
  let endAt = 0;
  let finished = false;
  let flashes = []; // { i, color, until }
  let stats;
  const frame = new Array(64).fill(null);

  const synth = startSwiftHelper('piano-synth', ['0'], () => {
    console.log(`Pioggia musicale su ${p.name}. Ctrl+C per uscire.`);
    console.log('  Tasti a destra = melodia · Fader 1 = velocità · Master = volume · Shift = ricomincia');
    console.log(`  Melodie (tasti a destra dall'alto): ${SONGS.map((song) => song.name).join(' · ')}`);
    startSong(0);
  });
  const send = synth.send;

  const playNote = (col, ms) => {
    const note = (SONGS[songIndex].scale || NOTES)[col];
    send(`on 0 ${note} 100`);
    setTimeout(() => send(`off 0 ${note}`), Math.max(150, ms * 0.9));
  };

  const status = (msg = '') => {
    const s = stats;
    process.stdout.write(
      `\r\x1b[K  ${SONGS[songIndex].name} · prese ${s.hits}/${s.total} (perfette ${s.perfect}) · mancate ${s.misses}${msg ? ` · ${msg}` : ''}`,
    );
  };

  const paintSongButtons = () =>
    p.scene.forEach((nt, i) => dev.send(i === songIndex ? p.buttonOn(nt) : i < SONGS.length ? p.buttonBlink(nt) : p.buttonOff(nt)));

  const startSong = (index) => {
    songIndex = index;
    const song = SONGS[index];
    const beat = 60000 / (song.bpm * tempo);
    startAt = Date.now() + LEAD_IN_MS + FALL_BEATS * beat;
    let t = 0;
    tiles = song.notes.map(([col, dur]) => {
      const tile = { col, time: startAt + t * beat, dur: dur * beat, state: 'falling', row: 8 };
      t += dur;
      return tile;
    });
    endAt = startAt + t * beat + 1500;
    finished = false;
    frame.fill(null); // la schermata finale è stata disegnata fuori dalla cache
    stats = { hits: 0, misses: 0, perfect: 0, total: tiles.length, inOrder: true, next: 0 };
    paintSongButtons();
    status();
  };

  const fallMs = () => (FALL_BEATS * 60000) / (SONGS[songIndex].bpm * tempo);

  const finish = async () => {
    finished = true;
    const s = stats;
    const perfectSong = s.hits === s.total && s.inOrder;
    status(perfectSong ? 'MELODIA PERFETTA!' : s.hits / s.total >= 0.7 ? 'bravo!' : 'riprova!');
    const color = perfectSong ? c.verde : s.hits / s.total >= 0.7 ? c.giallo : c.rosso;
    // Riempie la griglia dal basso in proporzione alle tessere prese.
    const rows = Math.round((s.hits / s.total) * 8);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < 8; x++) dev.send(p.padOn(p.pads[y * 8 + x], color));
      await sleep(80);
    }
    if (perfectSong) {
      // Premio: la melodia suonata da sola, con le colonne che si accendono.
      await sleep(600);
      let t = 0;
      const beat = 60000 / SONGS[songIndex].bpm;
      for (const [col, dur] of SONGS[songIndex].notes) {
        setTimeout(() => {
          playNote(col, dur * beat);
          for (let y = 0; y < 8; y++) dev.send(p.padOn(p.pads[y * 8 + col], COLUMN_COLORS[col]));
          setTimeout(() => {
            for (let y = 0; y < 8; y++) dev.send(p.padOn(p.pads[y * 8 + col], color));
          }, dur * beat * 0.8);
        }, t * beat);
        t += dur;
      }
    }
  };

  const setPad = (i, msg) => {
    const key = msg.join(',');
    if (frame[i] === key) return;
    frame[i] = key;
    dev.send(msg);
  };

  const tick = () => {
    if (finished || !stats) return; // !stats: il sintetizzatore non è ancora pronto
    const now = Date.now();
    const fall = fallMs();
    const cells = new Array(64).fill(null);

    for (const tile of tiles) {
      // Fila 7 in alto quando mancano FALL_BEATS battiti, fila 0 quando la nota va suonata.
      tile.row = ((tile.time - now) / fall) * 7;
      if (tile.state === 'falling' && tile.row < -HIT_WINDOW - 0.5) {
        tile.state = 'miss';
        stats.misses++;
        stats.inOrder = false;
        flashes.push({ i: tile.col, color: c.rosso, until: now + 300 });
        status();
      }
      if (tile.state !== 'falling') continue;
      const y = Math.round(tile.row);
      if (y < 0 || y > 7) continue;
      cells[y * 8 + tile.col] = p.padOn(p.pads[y * 8 + tile.col], COLUMN_COLORS[tile.col]);
      // Scia tenue sopra la tessera.
      if (y + 1 <= 7 && !cells[(y + 1) * 8 + tile.col]) cells[(y + 1) * 8 + tile.col] = dim(p.pads[(y + 1) * 8 + tile.col], COLUMN_COLORS[tile.col]);
    }

    flashes = flashes.filter((f) => f.until > now);
    for (const f of flashes) cells[f.i] = p.padOn(p.pads[f.i], f.color);

    cells.forEach((msg, i) => setPad(i, msg || p.padOff(p.pads[i])));
    if (now > endAt) finish();
  };

  dev.input.on('message', (_dt, [st, d1, d2]) => {
    const type = st & 0xf0;
    if (type === 0xb0) {
      // Il tempo cambia per la prossima melodia; il volume subito.
      if (d1 === p.faders[0]) tempo = 0.5 + (d2 / 127) * 1;
      else if (d1 === p.faders[8]) send(`vol ${(d2 / 127).toFixed(3)}`);
      return;
    }
    if (type !== 0x90 || d2 === 0 || !stats) return;
    const s = p.scene.indexOf(d1);
    if (s >= 0 && s < SONGS.length) return startSong(s);
    if (d1 === p.shift) return startSong(songIndex);
    const pad = p.pads.indexOf(d1);
    if (pad < 0 || finished) return;
    const x = pad % 8;
    const y = Math.floor(pad / 8);
    // La tessera più bassa della colonna vicina al punto toccato.
    const tile = tiles
      .filter((t) => t.state === 'falling' && t.col === x && Math.abs(t.row - y) <= HIT_WINDOW + 0.5)
      .sort((a, b) => a.time - b.time)[0];
    if (!tile) return;
    tile.state = 'hit';
    playNote(tile.col, tile.dur);
    stats.hits++;
    const index = tiles.indexOf(tile);
    if (index !== stats.next) stats.inOrder = false;
    stats.next = index + 1;
    const perfect = tile.row <= 1.5;
    if (perfect) stats.perfect++;
    flashes.push({ i: Math.max(0, Math.round(tile.row)) * 8 + x, color: c.bianco ?? c.verde, until: Date.now() + 200 });
    status(`${noteName((SONGS[songIndex].scale || NOTES)[tile.col])}${perfect ? ' perfetta' : ''}`);
  });

  const timer = setInterval(tick, 1000 / 30);
  process.on('SIGINT', () => {
    clearInterval(timer);
    send('cc 0 123 0');
    synth.end();
    p.pads.forEach((nt) => dev.send(p.padOff(nt)));
    [...p.track, ...p.scene].forEach((nt) => dev.send(p.buttonOff(nt)));
    dev.close();
    process.stdout.write('\n');
    process.exit(0);
  });
}

main();
