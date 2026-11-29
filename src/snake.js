#!/usr/bin/env node
'use strict';

// Snake affamato: un serpente gira da solo sulla griglia. Tocca un pad e il serpente
// corre a prenderlo; quando lo raggiunge diventa rosso, ti "mangia il dito" e si allunga.
//
// Colori: verde = serpente a spasso, arancio = serpente all'inseguimento,
// rosso = morso, giallo lampeggiante = il tuo dito.
// Più pad premuti si mettono in coda: li mangia uno alla volta, partendo dal più vicino.

const { connect } = require('./apc');

const WANDER_MS = 260; // un passo ogni ... mentre gira a caso
const CHASE_MS = 110; // un passo ogni ... mentre insegue
const BITE_MS = 900; // durata del morso
const START_LENGTH = 4;
const MAX_LENGTH = 20; // oltre questa lunghezza il serpente ricomincia corto
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

const idx = ([x, y]) => y * 8 + x;
const inside = ([x, y]) => x >= 0 && x < 8 && y >= 0 && y < 8;
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Primo passo del percorso più corto dalla testa al bersaglio, evitando il corpo
// (la coda si sposta, quindi è percorribile). null se non c'è strada.
function nextStepTowards(snake, target) {
  const blocked = new Set(snake.slice(0, -1).map(idx));
  const head = snake[0];
  const prev = new Map([[idx(head), null]]);
  const queue = [head];
  while (queue.length) {
    const cur = queue.shift();
    if (same(cur, target)) {
      let step = cur;
      while (!same(prev.get(idx(step)), head)) step = prev.get(idx(step));
      return step;
    }
    for (const [dx, dy] of DIRS) {
      const n = [cur[0] + dx, cur[1] + dy];
      if (!inside(n) || blocked.has(idx(n)) || prev.has(idx(n))) continue;
      prev.set(idx(n), cur);
      queue.push(n);
    }
  }
  return null;
}

// Passo casuale: preferisce andare dritto, gira ogni tanto, non sbatte su muri o corpo.
function wanderStep(snake, dir) {
  const blocked = new Set(snake.slice(0, -1).map(idx));
  const head = snake[0];
  const options = DIRS.filter(([dx, dy]) => {
    const n = [head[0] + dx, head[1] + dy];
    return inside(n) && !blocked.has(idx(n));
  });
  if (!options.length) return null;
  const straight = options.find((d) => same(d, dir));
  const d = straight && Math.random() < 0.7 ? straight : options[Math.floor(Math.random() * options.length)];
  return [head[0] + d[0], head[1] + d[1]];
}

function newSnake() {
  // In orizzontale al centro, testa a destra.
  return Array.from({ length: START_LENGTH }, (_, i) => [5 - i, 3]);
}

function main() {
  const dev = connect();
  const p = dev.profile;
  const c = p.colors;
  const dim = p.padOnDim || p.padOn;

  let snake = newSnake();
  let dir = [1, 0];
  let grow = 0;
  let state = 'wander'; // wander | chase | bite
  const targets = []; // pad premuti in attesa di essere mangiati
  let blinkOn = true;
  let eaten = 0;

  const frame = new Array(64).fill(null);
  const setPad = (i, msg) => {
    const key = msg.join(',');
    if (frame[i] === key) return;
    frame[i] = key;
    dev.send(msg);
  };

  const render = () => {
    const color = state === 'bite' ? c.rosso : state === 'chase' ? c.arancio ?? c.giallo : c.verde;
    const cells = new Array(64).fill(null);
    for (const t of targets) cells[idx(t)] = blinkOn ? p.padOn(p.pads[idx(t)], c.giallo) : p.padOff(p.pads[idx(t)]);
    snake.forEach((s, k) => {
      const n = p.pads[idx(s)];
      cells[idx(s)] = k === 0 ? p.padOn(n, color) : dim(n, color);
    });
    cells.forEach((msg, i) => setPad(i, msg || p.padOff(p.pads[i])));
  };

  const status = () => process.stdout.write(`\r\x1b[K  Lunghezza ${snake.length} · dita mangiate ${eaten} · in coda ${targets.length}`);

  const move = (to) => {
    snake.unshift(to);
    if (grow > 0) grow--;
    else snake.pop();
    dir = [to[0] - snake[1][0], to[1] - snake[1][1]];
  };

  // Bersaglio più vicino alla testa (distanza in passi sulla griglia).
  const nearestTarget = () => {
    const h = snake[0];
    let best = 0;
    targets.forEach((t, i) => {
      const d = (u) => Math.abs(u[0] - h[0]) + Math.abs(u[1] - h[1]);
      if (d(t) < d(targets[best])) best = i;
    });
    return best;
  };

  const bite = async (ti) => {
    state = 'bite';
    targets.splice(ti, 1);
    eaten++;
    grow++;
    status();
    // Il serpente lampeggia rosso mentre "mastica".
    for (let k = 0; k < 3; k++) {
      render();
      await sleep(BITE_MS / 6);
      snake.forEach((s) => setPad(idx(s), p.padOff(p.pads[idx(s)])));
      await sleep(BITE_MS / 6);
    }
    if (snake.length + grow > MAX_LENGTH) {
      snake = newSnake();
      dir = [1, 0];
      grow = 0;
    }
    state = targets.length ? 'chase' : 'wander';
    render();
    status();
    schedule();
  };

  let timer = null;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(tick, state === 'chase' ? CHASE_MS : WANDER_MS);
  };

  const tick = () => {
    if (state === 'bite') return;
    blinkOn = !blinkOn;
    if (targets.length) {
      state = 'chase';
      const ti = nearestTarget();
      const target = targets[ti];
      // Il dito è sotto il corpo: il serpente lo morde subito.
      if (snake.some((s) => same(s, target))) return bite(ti);
      const step = nextStepTowards(snake, target) || wanderStep(snake, dir);
      if (step) move(step);
      else snake = newSnake(); // intrappolato: ricomincia
      if (same(snake[0], target)) return bite(ti);
    } else {
      state = 'wander';
      const step = wanderStep(snake, dir);
      if (step) move(step);
      else snake = newSnake();
    }
    render();
    schedule();
  };

  dev.input.on('message', (_dt, [st, note, vel]) => {
    if ((st & 0xf0) !== 0x90 || vel === 0) return;
    const i = p.pads.indexOf(note);
    if (i < 0) return;
    const t = [i % 8, Math.floor(i / 8)];
    if (targets.some((u) => same(u, t))) return;
    targets.push(t);
    if (state === 'wander') {
      state = 'chase';
      schedule();
    }
    render();
    status();
  });

  const shutdown = () => {
    clearTimeout(timer);
    p.pads.forEach((n) => dev.send(p.padOff(n)));
    dev.close();
    process.stdout.write('\n');
    process.exit(0);
  };
  process.on('SIGINT', shutdown);

  p.pads.forEach((n) => dev.send(p.padOff(n)));
  [...p.track, ...p.scene].forEach((n) => dev.send(p.buttonOff(n)));
  console.log(`Snake affamato su ${p.name}: tocca un pad e il serpente verrà a mangiarti il dito. Ctrl+C per uscire.`);
  render();
  status();
  schedule();
}

main();
