// ============================================================================
// o-Llama · AXIOM-7 Desktop Runtime Adapter & Pure Protocol/IPC Helpers (v2.6.0)
// Safely bridges the React/Three.js renderer with the Electron Windows 11 shell
// when running under `axiom://app`, while degrading gracefully to standard web
// APIs in browsers and cloud preview environments.
// ============================================================================

import type { ExpressionId, GameStatus, TruthVerificationResult } from './game-rules.ts';
import type { AppLanguage } from './ollama-bible-spec.ts';
import type { CollaborationMode } from './uqcf-research-codex.ts';

export type DesktopActionType =
  | 'OPEN_COMMAND_PALETTE'
  | 'VERIFY_CLIPBOARD'
  | 'TOGGLE_PET_OVERLAY'
  | 'OPEN_QTF_CODEX';

export interface DesktopUiAction {
  type: DesktopActionType;
  clipboardText?: string;
}

export type DesktopVaultFilename =
  | 'sql-state.json'
  | 'ecc-vault.json'
  | 'ecc-audit.json'
  | 'desktop-prefs.json';

export interface DesktopPreferences {
  lang: AppLanguage;
  minimizeToTray: boolean;
  petAlwaysOnTop: boolean;
  muted: boolean;
  borderless: boolean;
  transparent: boolean;
  opacity: number;
  alwaysOnTop: boolean;
}

export interface DesktopWindowState {
  borderless: boolean;
  transparent: boolean;
  opacity: number;
  alwaysOnTop: boolean;
  maximized: boolean;
  fullscreen: boolean;
}

export type DesktopWindowControlAction =
  | 'minimize'
  | 'maximize'
  | 'close'
  | 'toggle-fullscreen';

export interface DesktopRuntimeInfo {
  isDesktop: boolean;
  platform: string;
  appVersion: string;
  isPortable: boolean;
  dataDirLabel: string;
  geminiAvailable: boolean;
  protocol: string;
}

export interface TaskbarProgressState {
  mode: 'none' | 'normal' | 'indeterminate' | 'error' | 'paused';
  value: number;
}

export interface DesktopPetSyncPayload {
  expression: ExpressionId;
  lang: AppLanguage;
  celebrating?: boolean;
}

export interface DesktopSaveFileRequest {
  defaultFilename: string;
  mimeType: 'image/png' | 'application/json';
  /** Base64 string for binary PNG or plain UTF-8 string for JSON */
  content: string;
  encoding: 'base64' | 'utf8';
}

export interface DesktopSaveFileResult {
  saved: boolean;
  canceled?: boolean;
  fileName?: string;
  error?: string;
}

export interface DesktopVerifyClaimRequest {
  claim: string;
  chapterIndex: number;
  collabMode: CollaborationMode;
  preferOffline?: boolean;
}

export interface AxiomDesktopBridge {
  getInfo: () => Promise<DesktopRuntimeInfo>;
  getWindowState: () => Promise<DesktopWindowState>;
  updateWindowState: (patch: Partial<DesktopWindowState>) => Promise<DesktopWindowState>;
  windowControl: (action: DesktopWindowControlAction) => Promise<DesktopWindowState | null>;
  onWindowStateChange: (handler: (state: DesktopWindowState) => void) => () => void;
  verifyClaim: (req: DesktopVerifyClaimRequest) => Promise<TruthVerificationResult>;
  saveFile: (req: DesktopSaveFileRequest) => Promise<DesktopSaveFileResult>;
  readVaultFile: (filename: DesktopVaultFilename) => Promise<string | null>;
  writeVaultFile: (filename: DesktopVaultFilename, content: string) => Promise<boolean>;
  setTaskbarProgress: (state: TaskbarProgressState) => void;
  togglePetWindow: (forceOpen?: boolean) => Promise<boolean>;
  syncPetState: (payload: DesktopPetSyncPayload) => void;
  setPetIgnoreMouseEvents: (ignore: boolean) => void;
  setPetAlwaysOnTop: (pinned: boolean) => void;
  closePetWindow: () => void;
  notifySmokeReady: (metrics: {
    wasmAbi: number;
    canvasReady: boolean;
    sqlTableCount: number;
  }) => void;
  onUiAction: (handler: (action: DesktopUiAction) => void) => () => void;
  onPetStateSync: (handler: (payload: DesktopPetSyncPayload) => void) => () => void;
}

declare global {
  interface Window {
    axiomDesktop?: AxiomDesktopBridge;
  }
}

// ============================================================================
// Pure Cross-Platform Protocol, Deep-Link, Path Safety & Taskbar Helpers
// (Zero Node.js builtins so both Browser & Electron Main can share & test them)
// ============================================================================

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

export function getMimeTypeForPath(filePath: string): string {
  const lower = filePath.toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  if (dotIdx < 0) return 'application/octet-stream';
  return MIME_BY_EXT[lower.slice(dotIdx)] || 'application/octet-stream';
}

/**
 * Resolves an `axiom://app/...` request URL to a confined relative file path
 * inside the packaged static bundle, strictly rejecting host mismatches,
 * null bytes, backslash injection, and `..` directory traversal segments.
 */
export function resolveAxiomProtocolRelativePath(
  requestUrl: string
):
  | { ok: true; relativePath: string; mimeType: string }
  | { ok: false; status: number; reason: string } {
  if (typeof requestUrl !== 'string' || !requestUrl.trim()) {
    return { ok: false, status: 400, reason: 'Malformed axiom:// URL' };
  }

  // Block raw or percent-encoded traversal/backslash/null sequences BEFORE WHATWG URL normalization
  const rawAfterScheme = requestUrl.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#]*/, '');
  const rawPathOnly = rawAfterScheme.split(/[?#]/)[0] || '';
  if (
    rawPathOnly.includes('\\') ||
    /%5c/i.test(rawPathOnly) ||
    /%00/.test(rawPathOnly) ||
    /(?:^|\/)(?:\.\.?|%2e%2e|%2e\.)(?:\/|$)/i.test(rawPathOnly)
  ) {
    return { ok: false, status: 403, reason: 'Directory traversal blocked' };
  }

  let parsed: URL;
  try {
    parsed = new URL(requestUrl);
  } catch {
    return { ok: false, status: 400, reason: 'Malformed axiom:// URL' };
  }

  if (parsed.protocol !== 'axiom:' || parsed.hostname.toLowerCase() !== 'app') {
    return { ok: false, status: 403, reason: 'Disallowed protocol host' };
  }

  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(parsed.pathname || '/');
  } catch {
    return { ok: false, status: 400, reason: 'Invalid percent encoding' };
  }

  if (
    decodedPathname.includes('\0') ||
    decodedPathname.includes('\\') ||
    decodedPathname.includes(':')
  ) {
    return { ok: false, status: 403, reason: 'Forbidden path character' };
  }

  const rawSegments = decodedPathname.split('/').filter((s) => s.length > 0);
  for (const seg of rawSegments) {
    if (seg === '.' || seg === '..') {
      return { ok: false, status: 403, reason: 'Directory traversal blocked' };
    }
  }

  let relativePath: string;
  if (rawSegments.length === 0) {
    relativePath = 'index.html';
  } else {
    const joined = rawSegments.join('/');
    const lastSeg = rawSegments[rawSegments.length - 1];
    // Next.js trailingSlash/static routes like /pet -> pet/index.html (or pet.html)
    relativePath = lastSeg.includes('.') ? joined : `${joined}/index.html`;
  }

  return {
    ok: true,
    relativePath,
    mimeType: getMimeTypeForPath(relativePath),
  };
}

/**
 * Maps an `axiom://app/*` Windows JumpList or protocol deep-link URI into a
 * validated DesktopUiAction. Returns null for unrecognized or malformed URIs.
 */
export function parseAxiomDeepLink(uri: string): DesktopUiAction | null {
  if (typeof uri !== 'string' || !uri.trim()) return null;
  let parsed: URL;
  try {
    parsed = new URL(uri.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'axiom:' || parsed.hostname.toLowerCase() !== 'app') {
    return null;
  }

  const route = parsed.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
  if (route === 'command-palette') return { type: 'OPEN_COMMAND_PALETTE' };
  if (route === 'verify-clipboard') return { type: 'VERIFY_CLIPBOARD' };
  if (route === 'toggle-pet') return { type: 'TOGGLE_PET_OVERLAY' };
  if (route === 'qtf-codex') return { type: 'OPEN_QTF_CODEX' };
  return null;
}

/**
 * Validates that a `--smoke-test=<path>` filename/relative path stays confined
 * within the allowed base directory and targets a `.json` report file.
 */
export function validateSmokeTestRelativePath(
  rawPath: string
): { ok: true; normalizedSegments: string[] } | { ok: false; reason: string } {
  const trimmed = typeof rawPath === 'string' ? rawPath.trim() : '';
  if (!trimmed) {
    return { ok: false, reason: 'Empty smoke-test path' };
  }
  if (
    trimmed.includes('\0') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('\\') ||
    /^[a-zA-Z]:/.test(trimmed)
  ) {
    return { ok: false, reason: 'Absolute or drive-qualified path not allowed' };
  }

  const segments = trimmed.replace(/\\/g, '/').split('/').filter(Boolean);
  if (segments.length === 0) {
    return { ok: false, reason: 'No path segments provided' };
  }
  for (const seg of segments) {
    if (seg === '.' || seg === '..') {
      return { ok: false, reason: 'Path traversal segment rejected' };
    }
  }
  const leaf = segments[segments.length - 1];
  if (!leaf.toLowerCase().endsWith('.json')) {
    return { ok: false, reason: 'Smoke-test report must target a .json file' };
  }
  return { ok: true, normalizedSegments: segments };
}

/**
 * Computes the Windows 11 Taskbar progress bar state from live campaign & chapter metrics.
 */
export function computeTaskbarProgressState(input: {
  status: GameStatus;
  clearedCount: number;
  totalChapters: number;
  tomesCollected: number;
  targetTomes: number;
  purgesCount: number;
  targetPurges: number;
}): TaskbarProgressState {
  if (input.status === 'title') {
    if (input.clearedCount > 0 && input.totalChapters > 0) {
      return {
        mode: 'normal',
        value: Math.min(1, Math.max(0, input.clearedCount / input.totalChapters)),
      };
    }
    return { mode: 'none', value: -1 };
  }

  if (input.status === 'gameover') {
    return { mode: 'error', value: 1 };
  }

  if (input.status === 'victory') {
    return { mode: 'normal', value: 1 };
  }

  const tomeFrac = input.targetTomes > 0 ? Math.min(1, input.tomesCollected / input.targetTomes) : 1;
  const purgeFrac =
    input.targetPurges > 0 ? Math.min(1, input.purgesCount / input.targetPurges) : 1;
  const chapterProgress = Number(((tomeFrac + purgeFrac) / 2).toFixed(3));

  if (input.status === 'paused') {
    return { mode: 'paused', value: Math.max(0.05, chapterProgress) };
  }

  return { mode: 'normal', value: chapterProgress };
}

/**
 * Sanitizes filenames for Windows NTFS compatibility (strips reserved chars <>:"/\|?* and whitespace runs).
 */
export function sanitizeExportFilename(name: string, fallback = 'axiom7-export.dat'): string {
  const cleaned = (name || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 120);
  return cleaned || fallback;
}

export function clampWindowOpacity(raw: unknown): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num)) return 1;
  return Number(Math.max(0.45, Math.min(1, num)).toFixed(2));
}

export function normalizeDesktopWindowState(raw: unknown): DesktopWindowState {
  const rec = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    borderless: typeof rec.borderless === 'boolean' ? rec.borderless : true,
    transparent: typeof rec.transparent === 'boolean' ? rec.transparent : false,
    opacity: clampWindowOpacity(rec.opacity),
    alwaysOnTop: typeof rec.alwaysOnTop === 'boolean' ? rec.alwaysOnTop : false,
    maximized: typeof rec.maximized === 'boolean' ? rec.maximized : false,
    fullscreen: typeof rec.fullscreen === 'boolean' ? rec.fullscreen : false,
  };
}

export function normalizeDesktopPreferences(raw: unknown): DesktopPreferences {
  const rec = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    lang: rec.lang === 'en' ? 'en' : 'da',
    minimizeToTray: typeof rec.minimizeToTray === 'boolean' ? rec.minimizeToTray : true,
    petAlwaysOnTop: typeof rec.petAlwaysOnTop === 'boolean' ? rec.petAlwaysOnTop : true,
    muted: typeof rec.muted === 'boolean' ? rec.muted : false,
    borderless: typeof rec.borderless === 'boolean' ? rec.borderless : true,
    transparent: typeof rec.transparent === 'boolean' ? rec.transparent : false,
    opacity: clampWindowOpacity(rec.opacity),
    alwaysOnTop: typeof rec.alwaysOnTop === 'boolean' ? rec.alwaysOnTop : false,
  };
}

// ============================================================================
// Runtime Bridge Accessors (Safe in SSR, Browser, and Electron Renderer)
// ============================================================================

export function getDesktopApi(): AxiomDesktopBridge | null {
  if (typeof window === 'undefined') return null;
  return window.axiomDesktop ?? null;
}

export function isElectronDesktop(): boolean {
  return getDesktopApi() !== null;
}

export async function desktopGetInfo(): Promise<DesktopRuntimeInfo | null> {
  const api = getDesktopApi();
  if (!api) return null;
  try {
    return await api.getInfo();
  } catch {
    return null;
  }
}

export async function desktopGetWindowState(): Promise<DesktopWindowState | null> {
  const api = getDesktopApi();
  if (!api) return null;
  try {
    return await api.getWindowState();
  } catch {
    return null;
  }
}

export async function desktopUpdateWindowState(
  patch: Partial<DesktopWindowState>
): Promise<DesktopWindowState | null> {
  const api = getDesktopApi();
  if (!api) return null;
  try {
    return await api.updateWindowState(patch);
  } catch {
    return null;
  }
}

export async function desktopWindowControl(
  action: DesktopWindowControlAction
): Promise<DesktopWindowState | null> {
  const api = getDesktopApi();
  if (!api) return null;
  try {
    return await api.windowControl(action);
  } catch {
    return null;
  }
}

export async function desktopVerifyClaim(
  req: DesktopVerifyClaimRequest
): Promise<TruthVerificationResult | null> {
  const api = getDesktopApi();
  if (!api) return null;
  return api.verifyClaim(req);
}

export async function desktopSaveFile(
  req: DesktopSaveFileRequest
): Promise<DesktopSaveFileResult | null> {
  const api = getDesktopApi();
  if (!api) return null;
  return api.saveFile({
    ...req,
    defaultFilename: sanitizeExportFilename(req.defaultFilename, 'axiom7-export.json'),
  });
}

export async function desktopReadVaultFile(
  filename: DesktopVaultFilename
): Promise<string | null> {
  const api = getDesktopApi();
  if (!api) return null;
  try {
    return await api.readVaultFile(filename);
  } catch {
    return null;
  }
}

export async function desktopWriteVaultFile(
  filename: DesktopVaultFilename,
  content: string
): Promise<boolean> {
  const api = getDesktopApi();
  if (!api) return false;
  try {
    return await api.writeVaultFile(filename, content);
  } catch {
    return false;
  }
}

export function desktopSyncTaskbarProgress(state: TaskbarProgressState): void {
  const api = getDesktopApi();
  if (!api) return;
  try {
    api.setTaskbarProgress(state);
  } catch {
    // Ignore bridge errors during window teardown
  }
}

export async function desktopTogglePetWindow(forceOpen?: boolean): Promise<boolean | null> {
  const api = getDesktopApi();
  if (!api) return null;
  try {
    return await api.togglePetWindow(forceOpen);
  } catch {
    return null;
  }
}

export function desktopSyncPetState(payload: DesktopPetSyncPayload): void {
  const api = getDesktopApi();
  if (!api) return;
  try {
    api.syncPetState(payload);
  } catch {
    // Ignore
  }
}

export function desktopNotifySmokeReady(metrics: {
  wasmAbi: number;
  canvasReady: boolean;
  sqlTableCount: number;
}): void {
  const api = getDesktopApi();
  if (!api) return;
  try {
    api.notifySmokeReady(metrics);
  } catch {
    // Ignore
  }
}
