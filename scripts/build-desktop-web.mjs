#!/usr/bin/env node
// ============================================================================
// o-Llama · AXIOM-7 Desktop Static Frontend Export Builder (v2.6.0)
// Exports Next.js statically into `out/` with `AXIOM_DESKTOP_BUILD=1` for
// Electron's serverless `axiom://app` protocol. Temporarily stashes web-only
// `/app/api` route handlers during static export and always restores them.
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT_DIR = process.cwd();
const APP_API_DIR = path.join(ROOT_DIR, 'app', 'api');
const STASH_ROOT = path.join(ROOT_DIR, '.next-desktop-api-stash');
const STASH_API_DIR = path.join(STASH_ROOT, 'api');
const OUT_DIR = path.join(ROOT_DIR, 'out');

let stashed = false;

function restoreApiDir() {
  if (!stashed) return;
  try {
    if (fs.existsSync(STASH_API_DIR) && !fs.existsSync(APP_API_DIR)) {
      fs.renameSync(STASH_API_DIR, APP_API_DIR);
    }
    if (fs.existsSync(STASH_ROOT)) {
      fs.rmSync(STASH_ROOT, { recursive: true, force: true });
    }
    stashed = false;
  } catch (err) {
    console.error('[AXIOM-7 DESKTOP] Failed to restore app/api directory:', err);
  }
}

process.on('SIGINT', () => {
  restoreApiDir();
  process.exit(130);
});
process.on('SIGTERM', () => {
  restoreApiDir();
  process.exit(143);
});

try {
  // Clean previous static output and isolated .next-desktop build directory
  const nextCacheDir = path.join(ROOT_DIR, '.next-desktop');
  if (fs.existsSync(OUT_DIR)) {
    fs.rmSync(OUT_DIR, { recursive: true, force: true });
  }
  if (fs.existsSync(nextCacheDir)) {
    fs.rmSync(nextCacheDir, { recursive: true, force: true });
  }

  // Temporarily park web-only API routes (Electron main process handles AI verification via IPC)
  if (fs.existsSync(APP_API_DIR)) {
    fs.mkdirSync(STASH_ROOT, { recursive: true });
    fs.renameSync(APP_API_DIR, STASH_API_DIR);
    stashed = true;
  }

  const nextCli = path.join(ROOT_DIR, 'node_modules', 'next', 'dist', 'bin', 'next');
  const useDirectNode = fs.existsSync(nextCli);
  const cmd = useDirectNode ? process.execPath : process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const args = useDirectNode ? [nextCli, 'build'] : ['next', 'build'];

  console.log('[AXIOM-7 DESKTOP] Running Next.js static export (AXIOM_DESKTOP_BUILD=1)...');
  const result = spawnSync(cmd, args, {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    shell: !useDirectNode && process.platform === 'win32',
    env: {
      ...process.env,
      NODE_ENV: 'production',
      AXIOM_DESKTOP_BUILD: '1',
    },
  });

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`Next.js static export failed with exit code ${result.status}`);
  }

  // Next.js writes static export into custom distDir (.next-desktop); promote atomically to out/
  if (fs.existsSync(nextCacheDir) && !fs.existsSync(OUT_DIR)) {
    fs.renameSync(nextCacheDir, OUT_DIR);
  }

  const mainHtml = path.join(OUT_DIR, 'index.html');
  const petHtml = path.join(OUT_DIR, 'pet', 'index.html');
  if (!fs.existsSync(mainHtml) || !fs.existsSync(petHtml)) {
    throw new Error('Static export missing required entrypoints (out/index.html or out/pet/index.html).');
  }

  console.log('[AXIOM-7 DESKTOP] Static export ready: out/index.html & out/pet/index.html verified.');
} finally {
  restoreApiDir();
}
