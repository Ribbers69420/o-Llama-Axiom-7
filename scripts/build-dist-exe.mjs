#!/usr/bin/env node
// ============================================================================
// o-Llama · AXIOM-7 Windows 11 Electron Distribution Packager (v2.6.0)
// Orchestrates:
//  1. Staging canonical assets & multi-resolution build/icon.ico
//  2. Exporting Next.js static bundle to out/ (for serverless axiom://app)
//  3. Compiling Electron main & preload processes to dist-electron/
//  4. Packaging NSIS Setup EXE, single-file Portable EXE, and win-unpacked
//     via electron-builder (supports --prepare-only for non-Windows hosts)
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT_DIR = process.cwd();
const prepareOnly = process.argv.includes('--prepare-only');

function runStep(label, command, args) {
  console.log(`\n[AXIOM-7 WIN11] ${label}...`);
  const res = spawnSync(command, args, {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: process.env,
  });
  if (res.status !== 0) {
    throw new Error(`${label} failed with exit code ${res.status}`);
  }
}

function hasWineInstalled() {
  if (process.platform === 'win32') return true;
  const check = spawnSync('which', ['wine'], { stdio: 'ignore' });
  return check.status === 0;
}

const binExt = process.platform === 'win32' ? '.cmd' : '';
const tscBin = path.join(ROOT_DIR, 'node_modules', '.bin', `tsc${binExt}`);
const builderBin = path.join(ROOT_DIR, 'node_modules', '.bin', `electron-builder${binExt}`);

runStep('1/4 Staging canonical Grundpakke sprites, fonts & Windows 11 icon.ico', process.execPath, [
  'scripts/stage-assets.mjs',
]);

runStep('2/4 Exporting Next.js static frontend bundle for axiom://app', process.execPath, [
  'scripts/build-desktop-web.mjs',
]);

runStep(
  '3/4 Compiling Electron Main & Preload TypeScript (dist-electron/)',
  fs.existsSync(tscBin) ? tscBin : 'npx',
  fs.existsSync(tscBin) ? ['-p', 'electron/tsconfig.json'] : ['tsc', '-p', 'electron/tsconfig.json']
);

if (prepareOnly) {
  console.log('\n[AXIOM-7 WIN11] --prepare-only complete (out/, dist-electron/, and build/icon.ico ready).');
  process.exit(0);
}

if (process.platform !== 'win32' && !hasWineInstalled()) {
  console.log('\n========================================================================');
  console.log('  AXIOM-7 Windows 11 Desktop Bundle Prepared (out/ + dist-electron/)    ');
  console.log('========================================================================');
  console.log('  Native .exe packaging requires Windows 11 (or Linux with Wine).');
  console.log('  Run `npm run dist:win` on Windows 11, or trigger the GitHub Actions');
  console.log('  workflow (.github/workflows/build-windows.yml) to build:');
  console.log('   - dist/AXIOM-7-Setup-2.6.0.exe');
  console.log('   - dist/AXIOM-7-Guardian-of-Truth-2.6.0-Portable.exe');
  console.log('   - dist/win-unpacked/AXIOM-7 Guardian of Truth.exe');
  console.log('========================================================================\n');
  process.exit(0);
}

runStep(
  '4/4 Packaging Windows 11 NSIS Setup, Portable EXE & Unpacked Runtime',
  fs.existsSync(builderBin) ? builderBin : 'npx',
  fs.existsSync(builderBin)
    ? ['--win', 'nsis', 'portable', 'dir', '--x64', '--config', 'electron-builder.yml']
    : ['electron-builder', '--win', 'nsis', 'portable', 'dir', '--x64', '--config', 'electron-builder.yml']
);

console.log('\n[AXIOM-7 WIN11] All Windows 11 v2.6.0 deliverables built successfully in dist/!');
