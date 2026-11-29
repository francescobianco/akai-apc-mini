#!/usr/bin/env node
'use strict';

// Pianoforte sui pad dell'APC mini (solo macOS).
//
// La griglia è divisa in 4 coppie di file, una per ottava, come una tastiera vera:
//   fila alta:   .  C# D#  .  F# G# A#  .     (tasti neri)
//   fila bassa:  C  D  E  F  G  A  B  C      (tasti bianchi)
// La coppia in basso è l'ottava più grave.
//
// Shift = pedale di risonanza, Master = volume,
// tasti in basso 1/2 = ottava giù/su, colonna verde a destra = livello,
// fader 1 = pitch bend (al centro la nota è intonata, su/giù fino a un tono),
// tasti in basso 7/8 = REC / PLAY-STOP del loop,
// fader 7 = volume del suonato dal vivo, fader 8 = volume del loop.

const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { connect } = require('./apc');

const WHITE = [0, 2, 4, 5, 7, 9, 11, 12];
const BLACK = [null, 1, 3, null, 6, 8, 10, null];
const BASE_NOTE = 36; // C2
const VELOCITY = 100; // i pad del mk2 non sono sensibili alla velocity
const METER_TICK_MS = 50;
const METER_KICK = 0.45; // quanto sale il livello a ogni nota (1 = colonna piena)
const METER_DECAY_HELD = 0.97; // discesa per tick con note tenute o pedale
const METER_DECAY_FREE = 0.82; // discesa per tick a tasti rilasciati
const BEND_CENTER = 8192;
const BEND_DEAD_ZONE = 3; // il fader non torna da solo al centro: ±3 attorno a 64 = nota intonata

// Fader 0..127 -> pitch bend 0..16383. Con l'estensione standard di ±2 semitoni
// in cima si sale di un tono e in fondo si scende di un tono.
function faderToBend(v) {
  const lo = 64 - BEND_DEAD_ZONE;
  const hi = 64 + BEND_DEAD_ZONE;
  if (v >= lo && v <= hi) return BEND_CENTER;
  if (v > hi) return Math.round(BEND_CENTER + ((v - hi) / (127 - hi)) * (16383 - BEND_CENTER));
  return Math.round(BEND_CENTER - ((lo - v) / lo) * BEND_CENTER);
}

const LIVE = 0; // campionatore del suonato dal vivo
const LOOP = 1; // campionatore del loop
const LOOP_MIN_MS = 200; // registrazioni più corte (o senza note) vengono scartate
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const SRC = path.join(__dirname, 'piano-synth.swift');
const BIN = path.join(__dirname, '..', 'build', 'piano-synth');

function buildSynth() {
  if (fs.existsSync(BIN) && fs.statSync(BIN).mtimeMs >= fs.statSync(SRC).mtimeMs) return;
  console.log('Compilo il sintetizzatore (solo la prima volta)...');
  fs.mkdirSync(path.dirname(BIN), { recursive: true });
  execFileSync('swiftc', ['-O', SRC, '-o', BIN], { stdio: 'inherit' });
}

// Offset in semitoni (rispetto a BASE_NOTE + ottava) per ogni pad, o null se il pad è vuoto.
function layout() {
  const map = new Array(64).fill(null);
  for (let pair = 0; pair < 4; pair++) {
    for (let col = 0; col < 8; col++) {
      map[pair * 16 + col] = pair * 12 + WHITE[col];
      if (BLACK[col] !== null) map[pair * 16 + 8 + col] = pair * 12 + BLACK[col];
    }
  }
  return map;
}

const noteName = (n) => `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;

function main() {
  if (process.platform !== 'darwin') {
    console.error('Il pianoforte usa il campionatore di macOS: funziona solo su Mac.');
    process.exit(2);
  }
  buildSynth();

  const dev = connect();
  const p = dev.profile;
  const offsets = layout();
  const colors = p.colors;
  const keyColor = (off) => (off % 12 === 0 ? colors.rosso : [1, 3, 6, 8, 10].includes(off % 12) ? colors.blu ?? colors.giallo : colors.bianco ?? colors.giallo);

  const synth = spawn(BIN, ['0'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const send = (cmd) => synth.stdin.write(cmd + '\n');

  let octave = 0; // spostamento in ottave rispetto a BASE_NOTE
  const held = new Map(); // pad -> nota suonata (per spegnere la nota giusta anche se cambi ottava)
  const refs = [new Map(), new Map()]; // per sorgente (LIVE/LOOP): nota -> quante volte è tenuta
  const gain = [1, 1]; // volume per sorgente (fader 7 e 8)
  let volume = 1;
  let pedal = false;
  let bend = BEND_CENTER;

  // Level gauge sulla colonna dei tasti verdi a destra: ogni nota alza il livello,
  // che poi scende piano finché la nota è tenuta (o c'è il pedale) e in fretta dopo.
  let level = 0;
  let litMeter = -1;
  const meterTimer = setInterval(() => {
    level *= held.size || (playing && playing.notes.size) || pedal ? METER_DECAY_HELD : METER_DECAY_FREE;
    const lit = Math.min(p.scene.length, Math.round(level * volume * p.scene.length));
    if (lit === litMeter) return;
    litMeter = lit;
    // scene[0] è in alto: si accende dal basso verso l'alto.
    p.scene.forEach((n, i) => dev.send(p.scene.length - i <= lit ? p.buttonOn(n) : p.buttonOff(n)));
  }, METER_TICK_MS);

  const paintPad = (i, pressed) => {
    const off = offsets[i];
    if (off === null) return dev.send(p.padOff(p.pads[i]));
    const note = BASE_NOTE + octave * 12 + off;
    dev.send(p.padOn(p.pads[i], pressed || refs[LIVE].get(note) || refs[LOOP].get(note) ? p.pressColor : keyColor(off)));
  };
  const paintAll = () => {
    offsets.forEach((_, i) => paintPad(i, false));
    dev.send(octave < 0 ? p.buttonOn(p.track[0]) : p.buttonOff(p.track[0]));
    dev.send(octave > 0 ? p.buttonOn(p.track[1]) : p.buttonOff(p.track[1]));
  };
  // Riaccende tutti i pad che suonano la stessa nota (C compare due volte per coppia di file).
  const paintNote = (note) =>
    offsets.forEach((off, i) => off !== null && BASE_NOTE + octave * 12 + off === note && paintPad(i, false));

  // La stessa nota può essere tenuta da più pad (o più volte dal loop): suona finché qualcuno la tiene.
  const soundOn = (note, src) => {
    const r = refs[src];
    r.set(note, (r.get(note) || 0) + 1);
    if (r.get(note) === 1) send(`on ${src} ${note} ${VELOCITY}`);
    level = Math.min(1, level + METER_KICK * gain[src]);
    paintNote(note);
  };
  const soundOff = (note, src) => {
    const r = refs[src];
    const left = r.get(note) - 1;
    if (left > 0) r.set(note, left);
    else {
      r.delete(note);
      send(`off ${src} ${note}`);
    }
    paintNote(note);
  };

  // --- rec-loop ---------------------------------------------------------------
  // REC avvia una nuova registrazione (e ferma il loop), PLAY chiude la registrazione
  // e la mette in loop; premuto di nuovo ferma o riavvia il loop.
  const REC = p.track[6];
  const PLAY = p.track[7];
  let recording = null; // { start, events: [{ t, type, value }] }
  let loop = null; // { length, events }
  let playing = null; // { timers, notes: Map nota -> quante volte la tiene il loop }

  const record = (type, value) => recording && recording.events.push({ t: Date.now() - recording.start, type, value });

  const paintLoopButtons = () => {
    dev.send(recording ? p.buttonBlink(REC) : p.buttonOff(REC));
    dev.send(playing ? p.buttonOn(PLAY) : loop ? p.buttonBlink(PLAY) : p.buttonOff(PLAY));
  };

  const loopState = () =>
    recording ? 'REC ●' : playing ? `loop ▶ ${(loop.length / 1000).toFixed(1)}s` : loop ? `loop ■ ${(loop.length / 1000).toFixed(1)}s` : 'loop vuoto';

  const releaseLoopNotes = () => {
    for (const [note, count] of playing.notes) for (let k = 0; k < count; k++) soundOff(note, LOOP);
    playing.notes.clear();
  };

  const playEvent = ({ type, value }) => {
    if (!playing) return;
    if (type === 'on') {
      playing.notes.set(value, (playing.notes.get(value) || 0) + 1);
      soundOn(value, LOOP);
    } else if (type === 'off') {
      const count = playing.notes.get(value);
      if (!count) return;
      if (count > 1) playing.notes.set(value, count - 1);
      else playing.notes.delete(value);
      soundOff(value, LOOP);
    } else if (type === 'pedal') send(`cc ${LOOP} 64 ${value}`);
    else if (type === 'bend') send(`bend ${LOOP} ${value}`);
  };

  const playCycle = () => {
    if (!playing) return;
    playing.timers = loop.events.map((e) => setTimeout(() => playEvent(e), e.t));
    playing.timers.push(
      setTimeout(() => {
        releaseLoopNotes();
        playCycle();
      }, loop.length),
    );
  };

  const startPlayback = () => {
    playing = { timers: [], notes: new Map() };
    playCycle();
  };

  const stopPlayback = () => {
    if (!playing) return;
    playing.timers.forEach(clearTimeout);
    releaseLoopNotes();
    playing = null;
    // Il campionatore del loop riparte pulito al prossimo play.
    send(`cc ${LOOP} 64 0`);
    send(`bend ${LOOP} ${BEND_CENTER}`);
  };

  const startRecording = () => {
    stopPlayback();
    recording = { start: Date.now(), events: [] };
    // Lo stato iniziale di pedale e bend fa parte del loop; le note già tenute partono subito.
    record('pedal', pedal ? 127 : 0);
    record('bend', bend);
    for (const note of held.values()) record('on', note);
  };

  const finishRecording = () => {
    const length = Date.now() - recording.start;
    const events = recording.events;
    // Le note ancora tenute si chiudono alla fine del giro.
    for (const note of held.values()) events.push({ t: length, type: 'off', value: note });
    recording = null;
    if (length >= LOOP_MIN_MS && events.some((e) => e.type === 'on')) loop = { length, events };
  };

  const onRec = () => {
    startRecording();
    paintLoopButtons();
    status();
  };
  const onPlay = () => {
    if (recording) {
      finishRecording();
      if (loop) startPlayback();
    } else if (playing) stopPlayback();
    else if (loop) startPlayback();
    paintLoopButtons();
    status();
  };

  const status = () =>
    process.stdout.write(
      `\r  Ottava: ${octave >= 0 ? '+' : ''}${octave}  (da ${noteName(BASE_NOTE + octave * 12)} a ${noteName(BASE_NOTE + octave * 12 + 48)})   ${loopState()}        `,
    );

  const noteOn = (i) => {
    const off = offsets[i];
    if (off === null || held.has(i)) return;
    const note = BASE_NOTE + octave * 12 + off;
    held.set(i, note);
    record('on', note);
    soundOn(note, LIVE);
  };
  const noteOff = (i) => {
    const note = held.get(i);
    if (note === undefined) return;
    held.delete(i);
    record('off', note);
    soundOff(note, LIVE);
  };

  dev.input.on('message', (_dt, [status_, data1, data2]) => {
    const type = status_ & 0xf0;
    const isOn = type === 0x90 && data2 > 0;
    const isOff = type === 0x80 || (type === 0x90 && data2 === 0);

    if (type === 0xb0 && data1 === p.faders[0]) {
      bend = faderToBend(data2);
      record('bend', bend);
      return send(`bend ${LIVE} ${bend}`);
    }
    for (const [src, fader] of [[LIVE, p.faders[6]], [LOOP, p.faders[7]]]) {
      if (type !== 0xb0 || data1 !== fader) continue;
      gain[src] = data2 / 127;
      return send(`gain ${src} ${gain[src].toFixed(3)}`);
    }
    if (type === 0xb0 && data1 === p.faders[8]) {
      volume = data2 / 127;
      return send(`vol ${volume.toFixed(3)}`);
    }

    const pad = p.pads.indexOf(data1);
    if (pad >= 0) return isOn ? noteOn(pad) : isOff && noteOff(pad);

    if (data1 === p.shift && (isOn || isOff)) {
      pedal = isOn;
      record('pedal', isOn ? 127 : 0);
      return send(`cc ${LIVE} 64 ${isOn ? 127 : 0}`);
    }

    if (isOn && data1 === REC) return onRec();
    if (isOn && data1 === PLAY) return onPlay();

    if (isOn && (data1 === p.track[0] || data1 === p.track[1])) {
      octave = Math.max(-2, Math.min(2, octave + (data1 === p.track[0] ? -1 : 1)));
      paintAll();
      status();
    }
  });

  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    clearInterval(meterTimer);
    if (playing) playing.timers.forEach(clearTimeout);
    send(`cc ${LIVE} 123 0`); // all notes off
    send(`cc ${LOOP} 123 0`);
    synth.stdin.end();
    p.pads.forEach((n) => dev.send(p.padOff(n)));
    [...p.track, ...p.scene].forEach((n) => dev.send(p.buttonOff(n)));
    dev.close();
    process.stdout.write('\n');
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  synth.on('exit', (code) => {
    if (code) console.error(`\nIl sintetizzatore si è chiuso (codice ${code}).`);
    shutdown();
  });

  synth.stdout.once('data', () => {
    paintAll();
    paintLoopButtons();
    console.log(`Pianoforte pronto su ${p.name}. Ctrl+C per uscire.`);
    console.log('  Shift = pedale · Master = volume · Fader 1 = pitch bend · Fader 7/8 = volume live/loop · tasti in basso 1/2 = ottava −/+ · 7 = REC · 8 = PLAY/STOP');
    status();
  });
}

main();
