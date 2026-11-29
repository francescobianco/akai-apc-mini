#!/usr/bin/env node
'use strict';

// Pong per due giocatori sulla griglia 8x8.
//
//   Fader 1           = racchetta di sinistra (blu)
//   Fader 8 o Master  = racchetta di destra (rossa)
//   Tasti in basso    = punteggio: da sinistra i punti del blu, da destra quelli del rosso
//   Shift             = nuova partita
//
// Vince chi arriva a WIN_SCORE punti. A ogni colpo la pallina accelera e, a seconda
// del punto della racchetta in cui la prendi, cambia angolo.

const { connect } = require('./apc');

const FPS = 30;
const PADDLE = 3; // altezza delle racchette in pad
const WIN_SCORE = 4; // 4 punti a testa riempiono gli 8 tasti in basso
const START_SPEED = 2.5; // pad al secondo
const SPEED_UP = 0.3; // a ogni colpo
const MAX_SPEED = 8;
const SERVE_MS = 1000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function main() {
  const dev = connect();
  const p = dev.profile;
  const c = p.colors;
  const LEFT = c.blu ?? c.verde;
  const RIGHT = c.rosso;
  const BALL = c.bianco ?? c.giallo;

  // Posizione della racchetta = fila più bassa (0 = in basso).
  const paddles = [(8 - PADDLE) / 2, (8 - PADDLE) / 2].map(Math.round);
  const score = [0, 0];
  let ball;
  let paused = true; // durante servizio e animazioni la pallina è ferma
  let showBall = true;
  let animating = false; // durante le animazioni dei punti la griglia non viene ridisegnata

  const faderToPaddle = (v) => Math.round((v / 127) * (8 - PADDLE));

  const serve = async (towards) => {
    paused = true;
    const angle = (Math.random() - 0.5) * 1.2;
    ball = {
      x: 3.5,
      y: 2 + Math.random() * 3,
      vx: Math.cos(angle) * START_SPEED * towards,
      vy: Math.sin(angle) * START_SPEED,
      speed: START_SPEED,
    };
    // La pallina lampeggia al centro prima di partire.
    for (let k = 0; k < 4; k++) {
      showBall = k % 2 === 0;
      await sleep(SERVE_MS / 4);
    }
    showBall = true;
    paused = false;
  };

  const paintScore = () => {
    p.track.forEach((n, i) => {
      const lit = i < 4 ? i < score[0] : 7 - i < score[1];
      dev.send(lit ? p.buttonOn(n) : p.buttonOff(n));
    });
  };

  const status = (msg = '') =>
    process.stdout.write(`\r\x1b[K  Blu ${score[0]} – ${score[1]} Rosso${msg ? ` · ${msg}` : ''}`);

  const frame = new Array(64).fill(null);
  const setPad = (i, msg) => {
    const key = msg.join(',');
    if (frame[i] === key) return;
    frame[i] = key;
    dev.send(msg);
  };
  const fill = (color) => p.pads.forEach((n, i) => setPad(i, color ? p.padOn(n, color) : p.padOff(n)));

  const render = () => {
    const cells = new Array(64).fill(0);
    for (let k = 0; k < PADDLE; k++) {
      cells[(paddles[0] + k) * 8] = LEFT;
      cells[(paddles[1] + k) * 8 + 7] = RIGHT;
    }
    if (ball && showBall) {
      const bx = clamp(Math.round(ball.x), 0, 7);
      const by = clamp(Math.round(ball.y), 0, 7);
      cells[by * 8 + bx] = BALL;
    }
    cells.forEach((color, i) => setPad(i, color ? p.padOn(p.pads[i], color) : p.padOff(p.pads[i])));
  };

  // Rimbalzo sulla racchetta: più lontano dal centro la prendi, più la pallina esce angolata.
  const hit = (side) => {
    const center = paddles[side] + (PADDLE - 1) / 2;
    const offset = clamp((ball.y - center) / (PADDLE / 2 + 0.5), -1, 1);
    ball.speed = Math.min(MAX_SPEED, ball.speed + SPEED_UP);
    const angle = offset * 1.0; // fino a circa 57°
    ball.vx = Math.cos(angle) * ball.speed * (side === 0 ? 1 : -1);
    ball.vy = Math.sin(angle) * ball.speed;
  };

  const point = async (winner) => {
    paused = true;
    animating = true;
    score[winner]++;
    paintScore();
    const color = winner === 0 ? LEFT : RIGHT;
    for (let k = 0; k < 2; k++) {
      fill(color);
      await sleep(150);
      fill(0);
      await sleep(100);
    }
    if (score[winner] >= WIN_SCORE) {
      status(`vince il ${winner === 0 ? 'blu' : 'rosso'}!`);
      for (let k = 0; k < 4; k++) {
        fill(color);
        await sleep(300);
        fill(0);
        await sleep(200);
      }
      animating = false;
      return newMatch();
    }
    animating = false;
    status();
    // Serve verso chi ha perso il punto.
    serve(winner === 0 ? 1 : -1);
  };

  const newMatch = () => {
    score[0] = score[1] = 0;
    paintScore();
    status();
    serve(Math.random() < 0.5 ? -1 : 1);
  };

  let last = Date.now();
  const tick = () => {
    const now = Date.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!paused && ball) {
      ball.x += ball.vx * dt;
      ball.y += ball.vy * dt;
      // Rimbalzo su bordo alto e basso.
      if (ball.y < 0) {
        ball.y = -ball.y;
        ball.vy = Math.abs(ball.vy);
      } else if (ball.y > 7) {
        ball.y = 14 - ball.y;
        ball.vy = -Math.abs(ball.vy);
      }
      // Le racchette stanno sulle colonne 0 e 7: la pallina le incontra a x = 1 e x = 6.
      for (const side of [0, 1]) {
        const toward = side === 0 ? ball.vx < 0 : ball.vx > 0;
        const reached = side === 0 ? ball.x <= 1 : ball.x >= 6;
        if (!toward || !reached) continue;
        const row = Math.round(ball.y);
        if (row >= paddles[side] && row < paddles[side] + PADDLE) {
          ball.x = side === 0 ? 1 : 6;
          hit(side);
        } else if (side === 0 ? ball.x <= 0 : ball.x >= 7) {
          point(1 - side);
        }
      }
    }
    if (!animating) render();
  };

  dev.input.on('message', (_dt, [st, d1, d2]) => {
    const type = st & 0xf0;
    if (type === 0xb0) {
      if (d1 === p.faders[0]) paddles[0] = faderToPaddle(d2);
      else if (d1 === p.faders[7] || d1 === p.faders[8]) paddles[1] = faderToPaddle(d2);
      return;
    }
    if (type === 0x90 && d2 > 0 && d1 === p.shift) newMatch();
  });

  const timer = setInterval(tick, 1000 / FPS);
  process.on('SIGINT', () => {
    clearInterval(timer);
    p.pads.forEach((n) => dev.send(p.padOff(n)));
    [...p.track, ...p.scene].forEach((n) => dev.send(p.buttonOff(n)));
    dev.close();
    process.stdout.write('\n');
    process.exit(0);
  });

  [...p.track, ...p.scene].forEach((n) => dev.send(p.buttonOff(n)));
  console.log(`Pong su ${p.name}: fader 1 = blu (sinistra), fader 8 o Master = rosso (destra). Shift = nuova partita.`);
  newMatch();
}

main();
