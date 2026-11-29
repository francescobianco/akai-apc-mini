#!/usr/bin/env node
'use strict';

const readline = require('readline');
const { connect } = require('./apc');

const ALL_PHASES = ['leds', 'buttons', 'faders'];
const JUMP_THRESHOLD = 16; // salto di valore sospetto tra due messaggi consecutivi di un fader

const c = {
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clear = () => process.stdout.write('\x1b[2J\x1b[H');

function parsePhases(argv) {
  const only = argv.filter((a) => ALL_PHASES.includes(a.replace(/^--/, ''))).map((a) => a.replace(/^--/, ''));
  return only.length ? only : ALL_PHASES;
}

// --- tastiera del computer -------------------------------------------------

let keyHandler = null;
function setupKeyboard(onQuit) {
  readline.emitKeypressEvents(process.stdin);
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.on('keypress', (str, key) => {
    if ((key && key.ctrl && key.name === 'c') || str === 'q') return onQuit();
    if (keyHandler) keyHandler(key ? key.name : str);
  });
}
function waitKey(valid) {
  return new Promise((resolve) => {
    keyHandler = (name) => {
      if (!valid.includes(name)) return;
      keyHandler = null;
      resolve(name);
    };
  });
}

// --- helper LED ------------------------------------------------------------

function allOff(dev) {
  const p = dev.profile;
  p.pads.forEach((n) => dev.send(p.padOff(n)));
  [...p.track, ...p.scene].forEach((n) => dev.send(p.buttonOff(n)));
}

function buttonLabel(p, note) {
  const pad = p.pads.indexOf(note);
  if (pad >= 0) return `Pad riga ${Math.floor(pad / 8) + 1} colonna ${(pad % 8) + 1}`;
  const t = p.track.indexOf(note);
  if (t >= 0) return `Tasto in basso ${t + 1}`;
  const s = p.scene.indexOf(note);
  if (s >= 0) return `Tasto a destra ${s + 1}`;
  if (note === p.shift) return 'Shift';
  return `Nota sconosciuta ${note}`;
}

// --- fase 1: LED -----------------------------------------------------------

async function ledSequence(dev) {
  const p = dev.profile;
  allOff(dev);
  for (const [name, color] of Object.entries(p.colors)) {
    process.stdout.write(`  Tutti i pad: ${name}\n`);
    p.pads.forEach((n) => dev.send(p.padOn(n, color)));
    await sleep(900);
  }
  allOff(dev);

  process.stdout.write('  Pad uno alla volta (dal basso a sinistra)\n');
  const white = p.colors.bianco ?? p.colors.verde;
  for (const n of p.pads) {
    dev.send(p.padOn(n, white));
    await sleep(60);
    dev.send(p.padOff(n));
  }

  for (const [label, notes] of [['Tasti in basso', p.track], ['Tasti a destra', p.scene]]) {
    process.stdout.write(`  ${label} uno alla volta, poi tutti\n`);
    for (const n of notes) {
      dev.send(p.buttonOn(n));
      await sleep(150);
      dev.send(p.buttonOff(n));
    }
    notes.forEach((n) => dev.send(p.buttonOn(n)));
    await sleep(800);
    notes.forEach((n) => dev.send(p.buttonOff(n)));
  }
  allOff(dev);
}

async function testLeds(dev) {
  for (;;) {
    clear();
    console.log(c.bold('Test LED') + c.dim('  — guarda il controller\n'));
    await ledSequence(dev);
    console.log(`\nTutti i LED si sono accesi correttamente, in tutti i colori?`);
    console.log(c.dim('  [s] sì   [n] no   [r] ripeti la sequenza'));
    const k = await waitKey(['s', 'n', 'r']);
    if (k === 'r') continue;
    return { ok: k === 's' };
  }
}

// --- fase 2: tasti ---------------------------------------------------------

function renderButtons(p, pressed, last) {
  const mark = (n) => (pressed.has(n) ? c.green('●') : c.dim('○'));
  const lines = [c.bold('Test tasti') + c.dim('  — premi ogni tasto almeno una volta; il pad si accende come conferma'), ''];
  for (let row = 7; row >= 0; row--) {
    const pads = p.pads.slice(row * 8, row * 8 + 8).map(mark).join(' ');
    lines.push(`  r${row + 1}  ${pads}    ${mark(p.scene[7 - row])}`);
  }
  lines.push(`      ${p.track.map(mark).join(' ')}    ${mark(p.shift)} ${c.dim('Shift')}`);
  const total = p.pads.length + p.track.length + p.scene.length + 1;
  lines.push('', `  Premuti: ${pressed.size}/${total}`, `  Ultimo:  ${last || '-'}`);
  lines.push('', c.dim('  [invio] termina il test   [q] esci'));
  clear();
  console.log(lines.join('\n'));
  return pressed.size === total;
}

async function testButtons(dev) {
  const p = dev.profile;
  const all = [...p.pads, ...p.track, ...p.scene, p.shift];
  const pressed = new Set();
  const unknown = new Set();
  allOff(dev);

  await new Promise((resolve) => {
    let last = '';
    const onMessage = (_dt, [status, note, vel]) => {
      if ((status & 0xf0) !== 0x90 || vel === 0) return;
      if (!all.includes(note)) {
        unknown.add(note);
        last = c.yellow(`nota inattesa ${note}`);
      } else {
        pressed.add(note);
        last = buttonLabel(p, note);
        if (p.pads.includes(note)) dev.send(p.padOn(note, p.pressColor));
        else if (note !== p.shift) dev.send(p.buttonOn(note));
      }
      if (renderButtons(p, pressed, last)) finish();
    };
    const finish = () => {
      dev.input.off('message', onMessage);
      keyHandler = null;
      resolve();
    };
    dev.input.on('message', onMessage);
    keyHandler = (name) => name === 'return' && finish();
    renderButtons(p, pressed, last);
  });

  allOff(dev);
  const missing = all.filter((n) => !pressed.has(n));
  return { ok: missing.length === 0, missing: missing.map((n) => buttonLabel(p, n)), unknown: [...unknown] };
}

// --- fase 3: fader ---------------------------------------------------------

function renderFaders(stats) {
  const lines = [c.bold('Test fader') + c.dim('  — porta ogni fader fino in fondo (0) e fino in cima (127)'), ''];
  stats.forEach((s, i) => {
    const done = s.min === 0 && s.max === 127;
    const val = s.last ?? 0;
    const bar = '█'.repeat(Math.round(val / 127 * 32)).padEnd(32, '·');
    const range = s.last === null ? c.dim('mai mosso') : `min ${s.min} max ${s.max}`;
    const jumps = s.jumps ? c.yellow(` salti: ${s.jumps}`) : '';
    lines.push(`  ${i === 8 ? 'Master' : `F${i + 1}    `} ${bar} ${String(s.last ?? '-').padStart(3)}  ${done ? c.green('✓') : ' '} ${range}${jumps}`);
  });
  lines.push('', c.dim('  [invio] termina il test   [q] esci'));
  clear();
  console.log(lines.join('\n'));
  return stats.every((s) => s.min === 0 && s.max === 127);
}

async function testFaders(dev) {
  const p = dev.profile;
  const stats = p.faders.map(() => ({ min: 127, max: 0, last: null, jumps: 0 }));

  await new Promise((resolve) => {
    const onMessage = (_dt, [status, cc, value]) => {
      if ((status & 0xf0) !== 0xb0) return;
      const i = p.faders.indexOf(cc);
      if (i < 0) return;
      const s = stats[i];
      if (s.last !== null && Math.abs(value - s.last) > JUMP_THRESHOLD) s.jumps++;
      s.last = value;
      s.min = Math.min(s.min, value);
      s.max = Math.max(s.max, value);
      if (renderFaders(stats)) finish();
    };
    const finish = () => {
      dev.input.off('message', onMessage);
      keyHandler = null;
      resolve();
    };
    dev.input.on('message', onMessage);
    keyHandler = (name) => name === 'return' && finish();
    renderFaders(stats);
  });

  const problems = [];
  stats.forEach((s, i) => {
    const name = i === 8 ? 'Master' : `Fader ${i + 1}`;
    if (s.last === null) problems.push(`${name}: nessun segnale`);
    else if (s.min !== 0 || s.max !== 127) problems.push(`${name}: escursione ${s.min}–${s.max} (attesa 0–127)`);
  });
  const warnings = stats
    .map((s, i) => (s.jumps ? `${i === 8 ? 'Master' : `Fader ${i + 1}`}: ${s.jumps} salti > ${JUMP_THRESHOLD}` : null))
    .filter(Boolean);
  return { ok: problems.length === 0, problems, warnings };
}

// --- main ------------------------------------------------------------------

async function main() {
  const phases = parsePhases(process.argv.slice(2));
  let dev;
  try {
    dev = connect();
  } catch (e) {
    console.error(c.red(e.message));
    process.exit(2);
  }

  const shutdown = (code) => {
    allOff(dev);
    dev.close();
    if (process.stdin.isTTY) process.stdin.setRawMode(false);
    process.exit(code);
  };
  setupKeyboard(() => {
    console.log('\nInterrotto.');
    shutdown(130);
  });

  console.log(`Trovato ${c.bold(dev.profile.name)} su "${dev.portName}"`);
  await sleep(800);

  const results = {};
  if (phases.includes('leds')) results.leds = await testLeds(dev);
  if (phases.includes('buttons')) results.buttons = await testButtons(dev);
  if (phases.includes('faders')) results.faders = await testFaders(dev);

  clear();
  console.log(c.bold(`Riepilogo — ${dev.profile.name}\n`));
  const status = (ok) => (ok ? c.green('OK') : c.red('PROBLEMI'));
  if (results.leds) console.log(`  LED:    ${status(results.leds.ok)}`);
  if (results.buttons) {
    const r = results.buttons;
    console.log(`  Tasti:  ${status(r.ok)}`);
    r.missing.forEach((m) => console.log(`          - mai premuto: ${m}`));
    if (r.unknown.length) console.log(c.yellow(`          note inattese ricevute: ${r.unknown.join(', ')}`));
  }
  if (results.faders) {
    const r = results.faders;
    console.log(`  Fader:  ${status(r.ok)}`);
    r.problems.forEach((m) => console.log(`          - ${m}`));
    r.warnings.forEach((m) => console.log(c.yellow(`          ! ${m}`)));
  }
  console.log('');
  shutdown(Object.values(results).every((r) => r.ok) ? 0 : 1);
}

main();
