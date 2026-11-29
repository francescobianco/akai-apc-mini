'use strict';

// Compila (se serve) e avvia gli helper audio Swift in build/. Solo macOS.

const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const BUILD_DIR = path.join(__dirname, '..', 'build');

// Avvia src/<name>.swift come processo figlio che legge comandi da stdin.
// onReady viene chiamata quando l'helper stampa la prima riga ("ready").
function startSwiftHelper(name, args, onReady) {
  if (process.platform !== 'darwin') {
    console.error("L'audio usa CoreAudio di macOS: funziona solo su Mac.");
    process.exit(2);
  }
  const src = path.join(__dirname, `${name}.swift`);
  const bin = path.join(BUILD_DIR, name);
  if (!fs.existsSync(bin) || fs.statSync(bin).mtimeMs < fs.statSync(src).mtimeMs) {
    console.log(`Compilo ${name} (solo la prima volta)...`);
    fs.mkdirSync(BUILD_DIR, { recursive: true });
    execFileSync('swiftc', ['-O', src, '-o', bin], { stdio: 'inherit' });
  }
  const child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'inherit'] });
  child.stdout.once('data', onReady);
  return {
    child,
    send: (cmd) => child.stdin.writable && child.stdin.write(cmd + '\n'),
    end: () => child.stdin.end(),
  };
}

module.exports = { startSwiftHelper };
