#!/usr/bin/env node
// Richtet die Python-Umgebung für den ML-Teil ein (plattformneutral).
//   node scripts/setup-ml.js            legt ml/.venv an und installiert ml/requirements.txt
//   node scripts/setup-ml.js --dry-run  zeigt nur die Befehle, führt nichts aus
'use strict';
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const ML = path.join(ROOT, 'ml');
const isWin = process.platform === 'win32';

// Python zum Anlegen des venv: unter Windows der Launcher "py -3", sonst python3
const python = isWin ? { cmd: 'py', args: ['-3'] } : { cmd: 'python3', args: [] };
const venv = path.join(ML, '.venv');
const venvPython = isWin ? path.join(venv, 'Scripts', 'python.exe') : path.join(venv, 'bin', 'python');

const steps = [
  { cmd: python.cmd, args: [...python.args, '-m', 'venv', venv] },
  { cmd: venvPython, args: ['-m', 'pip', 'install', '--upgrade', 'pip'] },
  { cmd: venvPython, args: ['-m', 'pip', 'install', '-r', path.join(ML, 'requirements.txt')] },
];

const q = (s) => (/\s/.test(s) ? `"${s}"` : s);
const dryRun = process.argv.includes('--dry-run');

for (const s of steps) {
  const line = [s.cmd, ...s.args].map(q).join(' ');
  if (dryRun) {
    console.log(line);
    continue;
  }
  console.log(`> ${line}`);
  const r = spawnSync(s.cmd, s.args, { stdio: 'inherit' });
  if (r.error || r.status !== 0) {
    console.error(`\nFEHLER: Schritt fehlgeschlagen (${r.error ? r.error.message : 'Exit ' + r.status}).`);
    console.error('Ist Python 3.11 oder neuer installiert? Download: https://www.python.org/downloads/');
    process.exit(1);
  }
}
if (!dryRun) {
  console.log(`\nFertig. Tests: ${q(venvPython)} -m pytest -q   (im Ordner ml/)`);
}
