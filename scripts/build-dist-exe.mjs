#!/usr/bin/env node
// ============================================================================
// o-Llama · AXIOM-7 Native Windows 11 .EXE Distribution Packager (v2.6.0)
// Compiles genuine Windows x64 PE executables on BOTH Windows 11 and Linux:
//  1. Stages canonical assets & multi-resolution build/icon.ico
//  2. Exports Next.js static frontend bundle to out/ (serverless axiom://app)
//  3. Compiles Electron main & preload TypeScript to dist-electron/
//  4. Invokes electron-builder to package native Windows x64 executables:
//       - dist/AXIOM-7-Setup-2.6.0.exe (NSIS Installer, bilingual DA/EN)
//       - dist/AXIOM-7-Guardian-of-Truth-2.6.0-Portable.exe (Single-file Portable)
//       - dist/win-unpacked/AXIOM-7 Guardian of Truth.exe (Unpacked Runtime)
//  5. Generates FIPS 180-4 SHA-256 checksums in dist/SHA256SUMS.txt
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const ROOT_DIR = process.cwd();
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const prepareOnly = process.argv.includes('--prepare-only');
const unpackedOnly = process.argv.includes('--dir-only');

function runStep(label, command, args, useShell = false) {
  console.log(`\n[AXIOM-7 WIN11] ${label}...`);
  const res = spawnSync(command, args, {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    shell: useShell,
    env: process.env,
  });
  if (res.error) {
    throw res.error;
  }
  if (res.status !== 0) {
    throw new Error(`${label} failed with exit code ${res.status}`);
  }
}

function hasWineInstalled() {
  if (process.platform === 'win32') return true;
  const check = spawnSync('which', ['wine'], { stdio: 'ignore' });
  return check.status === 0;
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.alloc(1024 * 1024);
  try {
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

const tscCli = path.join(ROOT_DIR, 'node_modules', 'typescript', 'bin', 'tsc');
const builderCli = path.join(ROOT_DIR, 'node_modules', 'electron-builder', 'cli.js');
const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';

runStep('1/5 Staging canonical Grundpakke sprites, fonts & Windows 11 icon.ico', process.execPath, [
  'scripts/stage-assets.mjs',
]);

runStep('2/5 Exporting Next.js static frontend bundle for axiom://app', process.execPath, [
  'scripts/build-desktop-web.mjs',
]);

runStep(
  '3/5 Compiling Electron Main & Preload TypeScript (dist-electron/)',
  fs.existsSync(tscCli) ? process.execPath : npxCmd,
  fs.existsSync(tscCli) ? [tscCli, '-p', 'electron/tsconfig.json'] : ['tsc', '-p', 'electron/tsconfig.json'],
  !fs.existsSync(tscCli) && process.platform === 'win32'
);

if (prepareOnly) {
  console.log('\n[AXIOM-7 WIN11] --prepare-only complete (out/, dist-electron/, and build/icon.ico ready).');
  process.exit(0);
}

const canEditPeResources = hasWineInstalled();
const targets = unpackedOnly
  ? ['dir']
  : canEditPeResources
    ? ['nsis', 'portable', 'dir']
    : ['portable', 'dir'];
const builderArgs = [
  '--win',
  ...targets,
  '--x64',
  '--config',
  'electron-builder.yml',
  '--publish',
  'never',
  ...(canEditPeResources ? [] : ['-c.win.signAndEditExecutable=false']),
];

runStep(
  `4/5 Compiling Native Windows x64 .EXE (${targets.join(' + ')})${
    canEditPeResources ? '' : ' [Linux cross-compile mode — NSIS Setup builds on Windows/CI]'
  }`,
  fs.existsSync(builderCli) ? process.execPath : npxCmd,
  fs.existsSync(builderCli) ? [builderCli, ...builderArgs] : ['electron-builder', ...builderArgs],
  !fs.existsSync(builderCli) && process.platform === 'win32'
);

console.log('\n[AXIOM-7 WIN11] 5/5 Verifying PE MZ headers & writing dist/SHA256SUMS.txt...');
const expectedOutputs = [
  path.join(DIST_DIR, 'AXIOM-7-Setup-2.6.0.exe'),
  path.join(DIST_DIR, 'AXIOM-7-Guardian-of-Truth-2.6.0-Portable.exe'),
  path.join(DIST_DIR, 'win-unpacked', 'AXIOM-7 Guardian of Truth.exe'),
];

const checksumLines = [];
for (const filePath of expectedOutputs) {
  if (!fs.existsSync(filePath)) continue;
  const header = Buffer.alloc(2);
  const fd = fs.openSync(filePath, 'r');
  try {
    fs.readSync(fd, header, 0, 2, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (header[0] !== 0x4d || header[1] !== 0x5a) {
    throw new Error(`Invalid Windows PE executable header in ${filePath}`);
  }
  const digest = sha256File(filePath);
  const rel = path.relative(ROOT_DIR, filePath).replace(/\\/g, '/');
  const sizeMb = (fs.statSync(filePath).size / (1024 * 1024)).toFixed(2);
  checksumLines.push(`${digest}  ${rel}`);
  console.log(`  ✓ ${rel} (${sizeMb} MB, PE MZ OK) -> SHA-256: ${digest.slice(0, 16)}...`);
}

if (checksumLines.length > 0) {
  fs.writeFileSync(path.join(DIST_DIR, 'SHA256SUMS.txt'), `${checksumLines.join('\n')}\n`, 'utf8');
  console.log('  ✓ dist/SHA256SUMS.txt generated.');
}

console.log('\n[AXIOM-7 WIN11] Native Windows x64 .EXE compilation complete!');
