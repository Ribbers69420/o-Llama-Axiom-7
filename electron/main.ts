// ============================================================================
// o-Llama · AXIOM-7: Guardian of Truth — Windows 11 Electron Main Process (v2.6.0)
// Features:
//  - Serverless `axiom://app` custom protocol serving static bundle from app.asar
//    (0 background Node HTTP servers, <500 ms cold boot)
//  - Context-isolated Main Window + Transparent Always-on-Top 73-frame Pet Window
//  - Global Windows hotkeys (Ctrl+Shift+A / Ctrl+Shift+V / Ctrl+Shift+O)
//  - Windows 11 JumpList, live Taskbar progress bar, and persistent System Tray
//  - Atomic `%APPDATA%\AXIOM-7` / portable `./data/` vault storage & Save dialogs
//  - Offline Rust/WASM deterministic truth verification default with optional
//    main-process Gemini 4 Argon (`GEMINI_API_KEY` from Windows OS environment)
//  - Automated `--smoke-test=<report.json>` CI verification harness
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  protocol,
  screen,
  Tray,
} from 'electron';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  clampWindowOpacity,
  getMimeTypeForPath,
  normalizeDesktopPreferences,
  normalizeDesktopWindowState,
  parseAxiomDeepLink,
  resolveAxiomProtocolRelativePath,
  sanitizeExportFilename,
  validateSmokeTestRelativePath,
  type DesktopPetSyncPayload,
  type DesktopRuntimeInfo,
  type DesktopSaveFileRequest,
  type DesktopSaveFileResult,
  type DesktopUiAction,
  type DesktopVaultFilename,
  type DesktopVerifyClaimRequest,
  type DesktopWindowControlAction,
  type DesktopWindowState,
  type TaskbarProgressState,
} from '../lib/desktop-bridge.ts';
import {
  CHAPTER_SCENES,
  EXPRESSIONS,
  evaluateTruthClaimDeterministic,
  type ExpressionId,
  type PillarName,
  type TruthVerificationResult,
} from '../lib/game-rules.ts';

const APP_VERSION = '2.6.0';
const BOOT_START_MS = Date.now();
const DEV_SERVER_URL = process.env.AXIOM_DEV_URL || '';
const ALLOWED_VAULT_FILES = new Set<DesktopVaultFilename>([
  'sql-state.json',
  'ecc-vault.json',
  'ecc-audit.json',
  'desktop-prefs.json',
]);
const VALID_COLLAB_MODES = new Set(['Auditor', 'Co-Pilot', 'Builder']);
const REQUIRED_PILLARS: PillarName[] = ['FACTS', 'EVIDENCE', 'DATA', 'REALITY'];
const MAX_VAULT_BYTES = 16 * 1024 * 1024; // 16 MB per vault file
const MAX_EXPORT_BYTES = 32 * 1024 * 1024; // 32 MB per saved export

const CSP_POLICY = [
  "default-src 'self' axiom:",
  "script-src 'self' axiom: 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'self' axiom: 'unsafe-inline'",
  "img-src 'self' axiom: data: blob:",
  "font-src 'self' axiom: data:",
  "connect-src 'self' axiom:",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
].join('; ');

let mainWindow: BrowserWindow | null = null;
let petWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let pendingDeepLinkAction: DesktopUiAction | null = null;
let lastPetSync: DesktopPetSyncPayload = {
  expression: 'EX-01',
  lang: 'da',
  celebrating: false,
};
let windowState: DesktopWindowState = normalizeDesktopWindowState({});

// Smoke-test harness state
const smokeTestArg = process.argv.find((arg) => arg.startsWith('--smoke-test='));
const smokeTestRawPath = smokeTestArg ? smokeTestArg.slice('--smoke-test='.length).trim() : null;
let smokeCompleted = false;

// ============================================================================
// 1. Register Serverless `axiom://` Custom Protocol Privileges BEFORE app ready
// ============================================================================
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'axiom',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

// ============================================================================
// 2. Path Helpers (App Bundle, Icon, and Portable vs %APPDATA% Vault)
// ============================================================================
function getAppRootDir(): string {
  return app.getAppPath();
}

function getStaticOutDir(): string {
  return path.join(getAppRootDir(), 'out');
}

function getIconPath(): string {
  const candidates = [
    path.join(getAppRootDir(), 'build', 'icon.ico'),
    path.join(process.resourcesPath || '', 'build', 'icon.ico'),
    path.join(process.cwd(), 'build', 'icon.ico'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // Ignore inaccessible path
    }
  }
  return candidates[0];
}

function resolveVaultStorage(): { dir: string; isPortable: boolean; label: string } {
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
  if (portableDir) {
    const candidate = path.join(portableDir, 'data', 'vault');
    try {
      fs.mkdirSync(candidate, { recursive: true });
      fs.accessSync(candidate, fs.constants.W_OK);
      return {
        dir: candidate,
        isPortable: true,
        label: './data/vault',
      };
    } catch {
      // Fall back to %APPDATA% when portable USB/folder is read-only
    }
  }

  const userDataVault = path.join(app.getPath('userData'), 'vault');
  fs.mkdirSync(userDataVault, { recursive: true });
  return {
    dir: userDataVault,
    isPortable: false,
    label: '%APPDATA%\\AXIOM-7\\vault',
  };
}

async function atomicWriteFile(filePath: string, data: string | Buffer): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.promises.mkdir(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  await fs.promises.writeFile(tmpPath, data);
  await fs.promises.rename(tmpPath, filePath);
}

function isValidExpressionId(val: unknown): val is ExpressionId {
  return typeof val === 'string' && Object.prototype.hasOwnProperty.call(EXPRESSIONS, val);
}

function hasValidPillars(pillars: unknown): pillars is TruthVerificationResult['pillars'] {
  if (!pillars || typeof pillars !== 'object') return false;
  const record = pillars as Record<string, unknown>;
  return REQUIRED_PILLARS.every((key) => {
    const entry = record[key];
    return (
      !!entry &&
      typeof entry === 'object' &&
      typeof (entry as { score?: unknown }).score === 'number' &&
      typeof (entry as { note?: unknown }).note === 'string'
    );
  });
}

function hasConfiguredGeminiKey(): boolean {
  const key = process.env.GEMINI_API_KEY;
  return Boolean(key && key !== 'MY_GEMINI_API_KEY' && key.trim().length > 10);
}

// ============================================================================
// 3. Serverless `axiom://app` Protocol Handler (Zero Node HTTP Servers)
// ============================================================================
function isPathInsideDir(parentDir: string, candidatePath: string): boolean {
  const rel = path.relative(path.resolve(parentDir), path.resolve(candidatePath));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function registerAxiomProtocol(): void {
  const outDir = path.resolve(getStaticOutDir());

  protocol.handle('axiom', async (request) => {
    const resolved = resolveAxiomProtocolRelativePath(request.url);
    if (!resolved.ok) {
      return new Response(resolved.reason, {
        status: resolved.status,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }

    // Check canonical path first, then Next.js flat `.html` fallback for routes like /pet
    const primaryPath = path.resolve(outDir, resolved.relativePath);
    const candidates: string[] = [primaryPath];
    if (resolved.relativePath.endsWith('/index.html')) {
      const flatHtml = `${resolved.relativePath.slice(0, -'/index.html'.length)}.html`;
      candidates.push(path.resolve(outDir, flatHtml));
    }

    let chosenPath: string | null = null;
    for (const candidate of candidates) {
      if (!isPathInsideDir(outDir, candidate)) {
        return new Response('Forbidden path', { status: 403 });
      }
      try {
        const stat = await fs.promises.stat(candidate);
        if (stat.isFile()) {
          chosenPath = candidate;
          break;
        }
      } catch {
        // Try next candidate
      }
    }

    if (!chosenPath) {
      // Fallback to root index.html for unknown SPA paths only if not requesting a static asset
      if (!path.basename(resolved.relativePath).includes('.')) {
        const fallbackIndex = path.resolve(outDir, 'index.html');
        if (isPathInsideDir(outDir, fallbackIndex) && fs.existsSync(fallbackIndex)) {
          chosenPath = fallbackIndex;
        }
      }
    }

    if (!chosenPath) {
      return new Response('Not Found', { status: 404 });
    }

    try {
      const data = await fs.promises.readFile(chosenPath);
      const mimeType = getMimeTypeForPath(chosenPath);
      const headers: Record<string, string> = {
        'Content-Type': mimeType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': chosenPath.endsWith('.html')
          ? 'no-cache'
          : 'public, max-age=31536000, immutable',
      };
      if (chosenPath.endsWith('.html')) {
        headers['Content-Security-Policy'] = CSP_POLICY;
      }
      return new Response(data, { status: 200, headers });
    } catch {
      return new Response('Failed to read bundled asset', { status: 500 });
    }
  });
}

// ============================================================================
// 4. Window Creation (Main Window + Transparent Always-on-Top Pet Window)
// ============================================================================
function getAllowedOriginPrefix(): string {
  return DEV_SERVER_URL ? DEV_SERVER_URL.replace(/\/+$/, '') : 'axiom://app';
}

function attachNavigationGuards(win: BrowserWindow): void {
  const allowedPrefix = getAllowedOriginPrefix();
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!targetUrl.startsWith(allowedPrefix)) {
      event.preventDefault();
    }
  });
}

async function dispatchUiActionToMain(action: DesktopUiAction): Promise<void> {
  if (action.type === 'TOGGLE_PET_OVERLAY') {
    togglePetWindow();
    return;
  }

  if (!mainWindow || mainWindow.isDestroyed()) {
    pendingDeepLinkAction = action;
    return;
  }

  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();

  const payload: DesktopUiAction = { ...action };
  if (action.type === 'VERIFY_CLIPBOARD' && !payload.clipboardText) {
    try {
      const rawClip = await Promise.resolve(clipboard.readText());
      payload.clipboardText = typeof rawClip === 'string' ? rawClip.trim().slice(0, 2000) : '';
    } catch {
      payload.clipboardText = '';
    }
  }
  mainWindow.webContents.send('axiom:ui-action', payload);
}

function loadPersistedWindowState(): DesktopWindowState {
  try {
    const vault = resolveVaultStorage();
    const prefsPath = path.join(vault.dir, 'desktop-prefs.json');
    if (fs.existsSync(prefsPath)) {
      const parsed = JSON.parse(fs.readFileSync(prefsPath, 'utf8'));
      const prefs = normalizeDesktopPreferences(parsed);
      return normalizeDesktopWindowState({
        borderless: prefs.borderless,
        transparent: prefs.transparent,
        opacity: prefs.opacity,
        alwaysOnTop: prefs.alwaysOnTop,
        maximized: false,
        fullscreen: false,
      });
    }
  } catch {
    // Fall back to defaults
  }
  return normalizeDesktopWindowState({});
}

async function persistWindowPrefs(state: DesktopWindowState): Promise<void> {
  try {
    const vault = resolveVaultStorage();
    const prefsPath = path.join(vault.dir, 'desktop-prefs.json');
    let existing: Record<string, unknown> = {};
    try {
      if (fs.existsSync(prefsPath)) {
        existing = JSON.parse(await fs.promises.readFile(prefsPath, 'utf8')) as Record<
          string,
          unknown
        >;
      }
    } catch {
      existing = {};
    }
    const nextPrefs = normalizeDesktopPreferences({
      ...existing,
      borderless: state.borderless,
      transparent: state.transparent,
      opacity: state.opacity,
      alwaysOnTop: state.alwaysOnTop,
    });
    await atomicWriteFile(prefsPath, JSON.stringify(nextPrefs, null, 2));
  } catch {
    // Non-fatal persistence error
  }
}

function broadcastWindowState(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    windowState = {
      ...windowState,
      maximized: mainWindow.isMaximized(),
      fullscreen: mainWindow.isFullScreen(),
    };
    mainWindow.webContents.send('axiom:window-state', windowState);
  }
}

function applyWindowStatePatch(patch: Partial<DesktopWindowState>): DesktopWindowState {
  const next: DesktopWindowState = {
    ...windowState,
    ...(typeof patch.borderless === 'boolean' ? { borderless: patch.borderless } : {}),
    ...(typeof patch.transparent === 'boolean' ? { transparent: patch.transparent } : {}),
    ...(typeof patch.opacity === 'number' && Number.isFinite(patch.opacity)
      ? { opacity: clampWindowOpacity(patch.opacity) }
      : {}),
    ...(typeof patch.alwaysOnTop === 'boolean' ? { alwaysOnTop: patch.alwaysOnTop } : {}),
    ...(typeof patch.fullscreen === 'boolean' ? { fullscreen: patch.fullscreen } : {}),
  };

  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.setOpacity(next.opacity);
    } catch {
      // Some X11 compositors omit setOpacity
    }
    mainWindow.setAlwaysOnTop(next.alwaysOnTop, next.alwaysOnTop ? 'floating' : 'normal');
    if (typeof patch.fullscreen === 'boolean' && mainWindow.isFullScreen() !== patch.fullscreen) {
      mainWindow.setFullScreen(patch.fullscreen);
    }
    next.maximized = mainWindow.isMaximized();
    next.fullscreen = mainWindow.isFullScreen();
  }

  windowState = next;
  void persistWindowPrefs(windowState);
  broadcastWindowState();
  return windowState;
}

function createMainWindow(): BrowserWindow {
  const iconPath = getIconPath();
  const startHiddenForSmoke = Boolean(smokeTestRawPath);
  windowState = loadPersistedWindowState();

  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    show: !startHiddenForSmoke,
    // Native Windows 11 Borderless + Alpha Transparency ready shell
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: true,
    resizable: true,
    title: 'AXIOM-7: Guardian of Truth | PIXELVERSE-9',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: Boolean(DEV_SERVER_URL),
    },
  });

  attachNavigationGuards(win);
  try {
    win.setOpacity(windowState.opacity);
  } catch {
    // Ignore on platforms without opacity support
  }
  if (windowState.alwaysOnTop) {
    win.setAlwaysOnTop(true, 'floating');
  }

  win.on('maximize', () => broadcastWindowState());
  win.on('unmaximize', () => broadcastWindowState());
  win.on('enter-full-screen', () => broadcastWindowState());
  win.on('leave-full-screen', () => broadcastWindowState());

  win.on('close', (event) => {
    if (!isQuitting && !smokeTestRawPath && tray) {
      event.preventDefault();
      win.hide();
    }
  });

  win.on('closed', () => {
    mainWindow = null;
  });

  win.webContents.on('did-finish-load', () => {
    broadcastWindowState();
    if (pendingDeepLinkAction) {
      const queued = pendingDeepLinkAction;
      pendingDeepLinkAction = null;
      void dispatchUiActionToMain(queued);
    }
  });

  const entryUrl = DEV_SERVER_URL ? `${DEV_SERVER_URL.replace(/\/+$/, '')}/` : 'axiom://app/';
  void win.loadURL(entryUrl);
  return win;
}

function createPetWindow(): BrowserWindow {
  const display = screen.getPrimaryDisplay();
  const { width: workW, height: workH, x: workX, y: workY } = display.workArea;
  const petW = 196;
  const petH = 224;

  const win = new BrowserWindow({
    width: petW,
    height: petH,
    x: workX + workW - petW - 24,
    y: workY + workH - petH - 24,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: Boolean(DEV_SERVER_URL),
    },
  });

  attachNavigationGuards(win);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  win.webContents.on('did-finish-load', () => {
    win.webContents.send('axiom:pet-state', lastPetSync);
  });

  win.on('closed', () => {
    petWindow = null;
  });

  const petUrl = DEV_SERVER_URL ? `${DEV_SERVER_URL.replace(/\/+$/, '')}/pet` : 'axiom://app/pet/';
  void win.loadURL(petUrl);
  return win;
}

function togglePetWindow(forceOpen?: boolean): boolean {
  if (petWindow && !petWindow.isDestroyed()) {
    if (forceOpen === true) {
      petWindow.show();
      return true;
    }
    petWindow.close();
    petWindow = null;
    return false;
  }
  if (forceOpen === false) {
    return false;
  }
  petWindow = createPetWindow();
  return true;
}

// ============================================================================
// 5. Windows 11 Native OS Integration (JumpList, System Tray, Global Hotkeys)
// ============================================================================
function configureWindowsJumpList(): void {
  if (process.platform !== 'win32') return;
  try {
    app.setUserTasks([
      {
        program: process.execPath,
        arguments: 'axiom://app/command-palette',
        iconPath: process.execPath,
        iconIndex: 0,
        title: 'AXIOM-7 Kommando-Palet',
        description: 'Åbn global Ctrl+K kommando-palet & UQCF Codex',
      },
      {
        program: process.execPath,
        arguments: 'axiom://app/verify-clipboard',
        iconPath: process.execPath,
        iconIndex: 0,
        title: 'Verificér Udklipsholder',
        description: 'Kør 4-Pillar Sandheds-Analysator på udklipsholdertekst',
      },
      {
        program: process.execPath,
        arguments: 'axiom://app/toggle-pet',
        iconPath: process.execPath,
        iconIndex: 0,
        title: 'Skift o-Llama Kæledyr',
        description: 'Vis eller skjul 73-frame o-Llama desktop-ledsager',
      },
      {
        program: process.execPath,
        arguments: 'axiom://app/qtf-codex',
        iconPath: process.execPath,
        iconIndex: 0,
        title: 'Åbn Quantum Taco Codex',
        description: 'Gå direkte til QTF v6.0 ligninger & UAF-eksport',
      },
    ]);
  } catch {
    // JumpList API may be unavailable in restricted sandboxes
  }
}

function createSystemTray(): void {
  if (smokeTestRawPath) return;
  try {
    const iconPath = getIconPath();
    const trayIcon = fs.existsSync(iconPath)
      ? nativeImage.createFromPath(iconPath)
      : nativeImage.createEmpty();

    tray = new Tray(trayIcon);
    tray.setToolTip(`o-Llama · AXIOM-7: Guardian of Truth (v${APP_VERSION})`);

    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'Vis AXIOM-7 (Guardian of Truth)',
        click: () => {
          if (!mainWindow || mainWindow.isDestroyed()) {
            mainWindow = createMainWindow();
          } else {
            mainWindow.show();
            mainWindow.focus();
          }
        },
      },
      { type: 'separator' },
      {
        label: 'Kommando-Palet (Ctrl+Shift+A)',
        click: () => dispatchUiActionToMain({ type: 'OPEN_COMMAND_PALETTE' }),
      },
      {
        label: 'Verificér Udklipsholder (Ctrl+Shift+V)',
        click: () => dispatchUiActionToMain({ type: 'VERIFY_CLIPBOARD' }),
      },
      {
        label: 'Skift o-Llama Kæledyr (Ctrl+Shift+O)',
        click: () => togglePetWindow(),
      },
      {
        label: 'Quantum Taco Codex (QTF v6.0)',
        click: () => void dispatchUiActionToMain({ type: 'OPEN_QTF_CODEX' }),
      },
      { type: 'separator' },
      {
        label: 'Skift Gennemsigtigt Vindue (Transparent)',
        click: () => applyWindowStatePatch({ transparent: !windowState.transparent }),
      },
      {
        label: 'Borderless Fuldskærm (F11)',
        click: () => applyWindowStatePatch({ fullscreen: !windowState.fullscreen }),
      },
      {
        label: 'Fastgør Øverst (Always on Top)',
        click: () => applyWindowStatePatch({ alwaysOnTop: !windowState.alwaysOnTop }),
      },
      { type: 'separator' },
      {
        label: 'Afslut AXIOM-7',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);

    tray.setContextMenu(contextMenu);
    tray.on('click', () => {
      if (!mainWindow || mainWindow.isDestroyed()) {
        mainWindow = createMainWindow();
      } else if (mainWindow.isVisible()) {
        mainWindow.focus();
      } else {
        mainWindow.show();
      }
    });
  } catch {
    // Graceful degradation if OS tray daemon is unavailable
  }
}

function registerGlobalHotkeys(): void {
  if (smokeTestRawPath) return;
  try {
    globalShortcut.register('CommandOrControl+Shift+A', () => {
      dispatchUiActionToMain({ type: 'OPEN_COMMAND_PALETTE' });
    });
    globalShortcut.register('CommandOrControl+Shift+V', () => {
      dispatchUiActionToMain({ type: 'VERIFY_CLIPBOARD' });
    });
    globalShortcut.register('CommandOrControl+Shift+O', () => {
      togglePetWindow();
    });
  } catch {
    // Some OS environments restrict global hotkey grabs
  }
}

// ============================================================================
// 6. Trusted Main-Process AI Truth Broker (Offline WASM Default + Optional Gemini)
// ============================================================================
async function verifyClaimInMainProcess(
  req: DesktopVerifyClaimRequest
): Promise<TruthVerificationResult> {
  const claim = typeof req?.claim === 'string' ? req.claim.trim() : '';
  if (!claim) {
    throw new Error('Please provide a non-empty claim or anomaly statement to verify.');
  }
  if (claim.length > 2000) {
    throw new Error('Claim statement exceeds maximum length of 2000 characters.');
  }

  const rawChapterIndex =
    typeof req?.chapterIndex === 'number' && Number.isInteger(req.chapterIndex)
      ? req.chapterIndex
      : 0;
  const chapterIndex = Math.max(0, Math.min(CHAPTER_SCENES.length - 1, rawChapterIndex));
  const collabMode =
    typeof req?.collabMode === 'string' && VALID_COLLAB_MODES.has(req.collabMode)
      ? req.collabMode
      : 'Auditor';
  const chapter = CHAPTER_SCENES[chapterIndex] || CHAPTER_SCENES[0];

  // Offline deterministic default; upgrade to Gemini 4 Argon only when OS env key is configured
  if (!req?.preferOffline && hasConfiguredGeminiKey()) {
    try {
      const ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY!,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const response = await ai.models.generateContent({
        model: 'gemini-4-argon',
        contents: `You are AXIOM-7, the Guardian of Truth in PIXELVERSE-9 (currently stationed in ${chapter.location}, ${chapter.chapterLabel}: ${chapter.title}).
Collaboration Mode: ${collabMode} (apply strict anti-sycophancy calibration; never agree with false premises).
Evaluate the following statement against the Four Pillars of Truth (FACTS, EVIDENCE, DATA, REALITY):
Statement: "${claim}"`,
        config: {
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.HIGH,
          },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              verdict: { type: Type.STRING },
              confidence: { type: Type.NUMBER },
              accuracyRating: { type: Type.NUMBER },
              recommendedExpression: { type: Type.STRING },
              pillars: {
                type: Type.OBJECT,
                properties: {
                  FACTS: {
                    type: Type.OBJECT,
                    properties: { score: { type: Type.INTEGER }, note: { type: Type.STRING } },
                    required: ['score', 'note'],
                  },
                  EVIDENCE: {
                    type: Type.OBJECT,
                    properties: { score: { type: Type.INTEGER }, note: { type: Type.STRING } },
                    required: ['score', 'note'],
                  },
                  DATA: {
                    type: Type.OBJECT,
                    properties: { score: { type: Type.INTEGER }, note: { type: Type.STRING } },
                    required: ['score', 'note'],
                  },
                  REALITY: {
                    type: Type.OBJECT,
                    properties: { score: { type: Type.INTEGER }, note: { type: Type.STRING } },
                    required: ['score', 'note'],
                  },
                },
                required: ['FACTS', 'EVIDENCE', 'DATA', 'REALITY'],
              },
              thinkingSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
              summaryConclusion: { type: Type.STRING },
            },
            required: [
              'verdict',
              'confidence',
              'accuracyRating',
              'recommendedExpression',
              'pillars',
              'thinkingSteps',
              'summaryConclusion',
            ],
          },
        },
      });

      const rawText = response.text;
      if (rawText) {
        const parsed = JSON.parse(rawText);
        const fallbackBase = evaluateTruthClaimDeterministic(claim, chapterIndex);
        const verdict: TruthVerificationResult['verdict'] =
          parsed.verdict === 'FALSE'
            ? 'FALSE'
            : parsed.verdict === 'UNVERIFIED'
              ? 'UNVERIFIED'
              : 'TRUE';
        const defaultExpr: ExpressionId =
          verdict === 'TRUE' ? 'EX-06' : verdict === 'FALSE' ? 'EX-05' : 'EX-02';
        const rawConf = Number(parsed.confidence);
        const rawAcc = Number(parsed.accuracyRating);

        return {
          claim,
          verdict,
          confidence: Number.isFinite(rawConf) ? Math.max(0, Math.min(100, rawConf)) : 98.2,
          accuracyRating: Number.isFinite(rawAcc) ? Math.max(0, Math.min(100, rawAcc)) : 99.7,
          recommendedExpression: isValidExpressionId(parsed.recommendedExpression)
            ? parsed.recommendedExpression
            : defaultExpr,
          pillars: hasValidPillars(parsed.pillars) ? parsed.pillars : fallbackBase.pillars,
          thinkingSteps:
            Array.isArray(parsed.thinkingSteps) && parsed.thinkingSteps.length > 0
              ? parsed.thinkingSteps.map((s: unknown) => String(s))
              : [`[MODE: ${collabMode.toUpperCase()}] Evaluated across all 4 Pillars of Truth.`],
          summaryConclusion:
            typeof parsed.summaryConclusion === 'string' && parsed.summaryConclusion.trim()
              ? parsed.summaryConclusion
              : 'Verified by AXIOM-7.',
          engineSource: 'gemini-4-argon-high',
        };
      }
    } catch {
      // Seamless fallback to offline deterministic verification on network/API failure
    }
  }

  const deterministic = evaluateTruthClaimDeterministic(claim, chapterIndex);
  deterministic.thinkingSteps = [
    `[MODE: ${collabMode.toUpperCase()}] Offline Desktop 4-Pillar Epistemic Audit engaged.`,
    ...deterministic.thinkingSteps,
  ];
  return deterministic;
}

// ============================================================================
// 7. Typed IPC Handlers (Strict Validation & Path Confinement)
// ============================================================================
function registerIpcHandlers(): void {
  const vault = resolveVaultStorage();

  ipcMain.handle('axiom:get-info', (): DesktopRuntimeInfo => ({
    isDesktop: true,
    platform: process.platform,
    appVersion: APP_VERSION,
    isPortable: vault.isPortable,
    dataDirLabel: vault.label,
    geminiAvailable: hasConfiguredGeminiKey(),
    protocol: 'axiom://app',
  }));

  ipcMain.handle('axiom:window-get-state', (): DesktopWindowState => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      windowState = {
        ...windowState,
        maximized: mainWindow.isMaximized(),
        fullscreen: mainWindow.isFullScreen(),
      };
    }
    return windowState;
  });

  ipcMain.handle(
    'axiom:window-update-state',
    (_event, patch: Partial<DesktopWindowState>): DesktopWindowState => {
      return applyWindowStatePatch(patch || {});
    }
  );

  ipcMain.handle(
    'axiom:window-control',
    (_event, action: DesktopWindowControlAction): DesktopWindowState | null => {
      if (!mainWindow || mainWindow.isDestroyed()) return null;
      if (action === 'minimize') {
        mainWindow.minimize();
      } else if (action === 'maximize') {
        if (mainWindow.isFullScreen()) {
          mainWindow.setFullScreen(false);
        } else if (mainWindow.isMaximized()) {
          mainWindow.unmaximize();
        } else {
          mainWindow.maximize();
        }
      } else if (action === 'toggle-fullscreen') {
        mainWindow.setFullScreen(!mainWindow.isFullScreen());
      } else if (action === 'close') {
        mainWindow.close();
        return null;
      } else {
        return null;
      }
      broadcastWindowState();
      return windowState;
    }
  );

  ipcMain.handle('axiom:verify-claim', async (_event, req: DesktopVerifyClaimRequest) => {
    return verifyClaimInMainProcess(req);
  });

  ipcMain.handle('axiom:vault-read', async (_event, filename: DesktopVaultFilename) => {
    if (!ALLOWED_VAULT_FILES.has(filename)) return null;
    const target = path.join(vault.dir, filename);
    try {
      return await fs.promises.readFile(target, 'utf8');
    } catch {
      return null;
    }
  });

  ipcMain.handle(
    'axiom:vault-write',
    async (_event, payload: { filename: DesktopVaultFilename; content: string }) => {
      if (!payload || !ALLOWED_VAULT_FILES.has(payload.filename)) return false;
      if (typeof payload.content !== 'string') return false;
      if (Buffer.byteLength(payload.content, 'utf8') > MAX_VAULT_BYTES) return false;
      const target = path.join(vault.dir, payload.filename);
      try {
        await atomicWriteFile(target, payload.content);
        return true;
      } catch {
        return false;
      }
    }
  );

  ipcMain.handle(
    'axiom:save-file',
    async (_event, req: DesktopSaveFileRequest): Promise<DesktopSaveFileResult> => {
      if (!req || typeof req.content !== 'string') {
        return { saved: false, error: 'Invalid export payload' };
      }

      const isPng = req.mimeType === 'image/png';
      const safeName = sanitizeExportFilename(
        req.defaultFilename,
        isPng ? 'AXIOM7-Screenshot.png' : 'AXIOM7-Artifact.uaf.json'
      );

      let fileBuffer: Buffer;
      if (req.encoding === 'base64') {
        fileBuffer = Buffer.from(req.content, 'base64');
      } else {
        fileBuffer = Buffer.from(req.content, 'utf8');
      }
      if (fileBuffer.byteLength > MAX_EXPORT_BYTES) {
        return { saved: false, error: 'Export payload exceeds 32 MB safety limit' };
      }

      const ownerWin = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
      const filters = isPng
        ? [{ name: 'PNG 3D Screenshot', extensions: ['png'] }]
        : [
            { name: 'Unified Artifact Framework (UAF v2.4)', extensions: ['uaf.json', 'json'] },
            { name: 'All Files', extensions: ['*'] },
          ];

      const dialogOpts = {
        title: isPng ? 'Save AXIOM-7 3D Screenshot' : 'Export AXIOM-7 Unified Artifact (.uaf.json)',
        defaultPath: path.join(app.getPath('documents'), safeName),
        filters,
      };
      const dialogRes = ownerWin
        ? await dialog.showSaveDialog(ownerWin, dialogOpts)
        : await dialog.showSaveDialog(dialogOpts);

      if (dialogRes.canceled || !dialogRes.filePath) {
        return { saved: false, canceled: true };
      }

      try {
        await atomicWriteFile(dialogRes.filePath, fileBuffer);
        return {
          saved: true,
          fileName: path.basename(dialogRes.filePath),
        };
      } catch (err) {
        return {
          saved: false,
          error: err instanceof Error ? err.message : 'Failed to write file',
        };
      }
    }
  );

  ipcMain.on('axiom:taskbar-progress', (_event, state: TaskbarProgressState) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const validModes = new Set(['none', 'normal', 'indeterminate', 'error', 'paused']);
    const mode = validModes.has(state?.mode) ? state.mode : 'none';
    const value =
      mode === 'none'
        ? -1
        : Math.max(0, Math.min(1, Number.isFinite(state?.value) ? state.value : 0));
    try {
      mainWindow.setProgressBar(value, { mode });
    } catch {
      // Ignore on unsupported window managers
    }
  });

  ipcMain.handle('axiom:pet-toggle', (_event, forceOpen?: boolean) => {
    return togglePetWindow(forceOpen);
  });

  ipcMain.on('axiom:pet-sync', (_event, payload: DesktopPetSyncPayload) => {
    if (!payload || !isValidExpressionId(payload.expression)) return;
    lastPetSync = {
      expression: payload.expression,
      lang: payload.lang === 'en' ? 'en' : 'da',
      celebrating: Boolean(payload.celebrating),
    };
    if (petWindow && !petWindow.isDestroyed()) {
      petWindow.webContents.send('axiom:pet-state', lastPetSync);
    }
  });

  ipcMain.on('axiom:pet-ignore-mouse', (_event, ignore: boolean) => {
    if (!petWindow || petWindow.isDestroyed()) return;
    try {
      petWindow.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
    } catch {
      // Ignore
    }
  });

  ipcMain.on('axiom:pet-pin', (_event, pinned: boolean) => {
    if (!petWindow || petWindow.isDestroyed()) return;
    petWindow.setAlwaysOnTop(Boolean(pinned), pinned ? 'screen-saver' : 'normal');
  });

  ipcMain.on('axiom:pet-close', () => {
    if (petWindow && !petWindow.isDestroyed()) {
      petWindow.close();
      petWindow = null;
    }
  });

  ipcMain.on(
    'axiom:smoke-ready',
    (_event, metrics: { wasmAbi: number; canvasReady: boolean; sqlTableCount: number }) => {
      if (!smokeTestRawPath || smokeCompleted) return;
      void finalizeSmokeTest({
        ok: true,
        wasmAbi: Number(metrics?.wasmAbi || 0),
        canvasReady: Boolean(metrics?.canvasReady),
        sqlTableCount: Number(metrics?.sqlTableCount || 0),
      });
    }
  );
}

// ============================================================================
// 8. Automated `--smoke-test=<report.json>` CI Verification Harness
// ============================================================================
async function finalizeSmokeTest(input: {
  ok: boolean;
  wasmAbi: number;
  canvasReady: boolean;
  sqlTableCount: number;
  error?: string;
}): Promise<void> {
  if (smokeCompleted || !smokeTestRawPath) return;
  smokeCompleted = true;

  const validated = validateSmokeTestRelativePath(smokeTestRawPath);
  if (!validated.ok) {
    console.error(`[AXIOM-7 SMOKE] Rejected unsafe path: ${validated.reason}`);
    app.exit(1);
    return;
  }

  const baseDir = process.cwd();
  const resolvedReportPath = path.resolve(baseDir, ...validated.normalizedSegments);
  if (!isPathInsideDir(baseDir, resolvedReportPath)) {
    console.error('[AXIOM-7 SMOKE] Report path escaped workspace root');
    app.exit(1);
    return;
  }

  const coldBootMs = Date.now() - BOOT_START_MS;
  const outDir = getStaticOutDir();
  const mainIndexExists = fs.existsSync(path.join(outDir, 'index.html'));
  const petRouteExists =
    fs.existsSync(path.join(outDir, 'pet', 'index.html')) ||
    fs.existsSync(path.join(outDir, 'pet.html'));

  // Verify vault atomic read/write
  let vaultWritable = false;
  try {
    const vault = resolveVaultStorage();
    const probePath = path.join(vault.dir, '.smoke-probe.json');
    await atomicWriteFile(probePath, JSON.stringify({ ok: true, version: APP_VERSION }));
    const readBack = await fs.promises.readFile(probePath, 'utf8');
    vaultWritable = readBack.includes('"ok":true');
    await fs.promises.unlink(probePath);
  } catch {
    vaultWritable = false;
  }

  const allChecksPassed =
    input.ok &&
    mainIndexExists &&
    petRouteExists &&
    vaultWritable &&
    input.wasmAbi === 20600 &&
    input.sqlTableCount >= 4;

  const report = {
    appName: 'o-Llama · AXIOM-7: Guardian of Truth',
    appVersion: APP_VERSION,
    status: allChecksPassed ? 'PASSED' : 'FAILED',
    timestamp: new Date().toISOString(),
    coldBootMs,
    platform: process.platform,
    protocol: 'axiom://app',
    checks: {
      staticIndexPresent: mainIndexExists,
      petRoutePresent: petRouteExists,
      vaultAtomicReadWrite: vaultWritable,
      wasmAbi: input.wasmAbi,
      canvasReady: input.canvasReady,
      sqlTableCount: input.sqlTableCount,
      geminiEnvConfigured: hasConfiguredGeminiKey(),
    },
    ...(input.error ? { error: input.error } : {}),
  };

  try {
    await atomicWriteFile(resolvedReportPath, JSON.stringify(report, null, 2));
  } catch (err) {
    console.error('[AXIOM-7 SMOKE] Failed to write smoke report:', err);
    app.exit(1);
    return;
  }

  isQuitting = true;
  app.exit(allChecksPassed ? 0 : 1);
}

// ============================================================================
// 9. Application Lifecycle & Single-Instance Deep-Link Dispatch
// ============================================================================
const gotSingleInstanceLock = smokeTestRawPath ? true : app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const deepLinkArg = argv.find((arg) => arg.startsWith('axiom://'));
    if (deepLinkArg) {
      const action = parseAxiomDeepLink(deepLinkArg);
      if (action) {
        dispatchUiActionToMain(action);
        return;
      }
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('com.pixelverse9.axiom7');

    // Parse initial deep-link argument (e.g. Windows 11 JumpList launch)
    const initialDeepLink = process.argv.find((arg) => arg.startsWith('axiom://'));
    if (initialDeepLink) {
      pendingDeepLinkAction = parseAxiomDeepLink(initialDeepLink);
    }

    registerAxiomProtocol();
    registerIpcHandlers();
    configureWindowsJumpList();
    createSystemTray();
    registerGlobalHotkeys();

    mainWindow = createMainWindow();

    if (smokeTestRawPath) {
      setTimeout(() => {
        if (!smokeCompleted) {
          void finalizeSmokeTest({
            ok: false,
            wasmAbi: 0,
            canvasReady: false,
            sqlTableCount: 0,
            error: 'Timed out waiting for renderer axiom:smoke-ready signal (30s)',
          });
        }
      }, 30_000);
    }
  });

  app.on('before-quit', () => {
    isQuitting = true;
    if (petWindow && !petWindow.isDestroyed()) {
      petWindow.destroy();
      petWindow = null;
    }
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
