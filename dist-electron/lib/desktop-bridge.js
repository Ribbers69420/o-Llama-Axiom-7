"use strict";
// ============================================================================
// o-Llama · AXIOM-7 Desktop Runtime Adapter & Pure Protocol/IPC Helpers (v2.6.0)
// Safely bridges the React/Three.js renderer with the Electron Windows 11 shell
// when running under `axiom://app`, while degrading gracefully to standard web
// APIs in browsers and cloud preview environments.
// ============================================================================
Object.defineProperty(exports, "__esModule", { value: true });
exports.getMimeTypeForPath = getMimeTypeForPath;
exports.resolveAxiomProtocolRelativePath = resolveAxiomProtocolRelativePath;
exports.parseAxiomDeepLink = parseAxiomDeepLink;
exports.validateSmokeTestRelativePath = validateSmokeTestRelativePath;
exports.computeTaskbarProgressState = computeTaskbarProgressState;
exports.sanitizeExportFilename = sanitizeExportFilename;
exports.clampWindowOpacity = clampWindowOpacity;
exports.normalizeDesktopWindowState = normalizeDesktopWindowState;
exports.normalizeDesktopPreferences = normalizeDesktopPreferences;
exports.getDesktopApi = getDesktopApi;
exports.isElectronDesktop = isElectronDesktop;
exports.desktopGetInfo = desktopGetInfo;
exports.desktopGetWindowState = desktopGetWindowState;
exports.desktopUpdateWindowState = desktopUpdateWindowState;
exports.desktopWindowControl = desktopWindowControl;
exports.desktopVerifyClaim = desktopVerifyClaim;
exports.desktopSaveFile = desktopSaveFile;
exports.desktopReadVaultFile = desktopReadVaultFile;
exports.desktopWriteVaultFile = desktopWriteVaultFile;
exports.desktopSyncTaskbarProgress = desktopSyncTaskbarProgress;
exports.desktopTogglePetWindow = desktopTogglePetWindow;
exports.desktopSyncPetState = desktopSyncPetState;
exports.desktopNotifySmokeReady = desktopNotifySmokeReady;
// ============================================================================
// Pure Cross-Platform Protocol, Deep-Link, Path Safety & Taskbar Helpers
// (Zero Node.js builtins so both Browser & Electron Main can share & test them)
// ============================================================================
const MIME_BY_EXT = {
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
function getMimeTypeForPath(filePath) {
    const lower = filePath.toLowerCase();
    const dotIdx = lower.lastIndexOf('.');
    if (dotIdx < 0)
        return 'application/octet-stream';
    return MIME_BY_EXT[lower.slice(dotIdx)] || 'application/octet-stream';
}
/**
 * Resolves an `axiom://app/...` request URL to a confined relative file path
 * inside the packaged static bundle, strictly rejecting host mismatches,
 * null bytes, backslash injection, and `..` directory traversal segments.
 */
function resolveAxiomProtocolRelativePath(requestUrl) {
    if (typeof requestUrl !== 'string' || !requestUrl.trim()) {
        return { ok: false, status: 400, reason: 'Malformed axiom:// URL' };
    }
    // Block raw or percent-encoded traversal/backslash/null sequences BEFORE WHATWG URL normalization
    const rawAfterScheme = requestUrl.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#]*/, '');
    const rawPathOnly = rawAfterScheme.split(/[?#]/)[0] || '';
    if (rawPathOnly.includes('\\') ||
        /%5c/i.test(rawPathOnly) ||
        /%00/.test(rawPathOnly) ||
        /(?:^|\/)(?:\.\.?|%2e%2e|%2e\.)(?:\/|$)/i.test(rawPathOnly)) {
        return { ok: false, status: 403, reason: 'Directory traversal blocked' };
    }
    let parsed;
    try {
        parsed = new URL(requestUrl);
    }
    catch {
        return { ok: false, status: 400, reason: 'Malformed axiom:// URL' };
    }
    if (parsed.protocol !== 'axiom:' || parsed.hostname.toLowerCase() !== 'app') {
        return { ok: false, status: 403, reason: 'Disallowed protocol host' };
    }
    let decodedPathname;
    try {
        decodedPathname = decodeURIComponent(parsed.pathname || '/');
    }
    catch {
        return { ok: false, status: 400, reason: 'Invalid percent encoding' };
    }
    if (decodedPathname.includes('\0') ||
        decodedPathname.includes('\\') ||
        decodedPathname.includes(':')) {
        return { ok: false, status: 403, reason: 'Forbidden path character' };
    }
    const rawSegments = decodedPathname.split('/').filter((s) => s.length > 0);
    for (const seg of rawSegments) {
        if (seg === '.' || seg === '..') {
            return { ok: false, status: 403, reason: 'Directory traversal blocked' };
        }
    }
    let relativePath;
    if (rawSegments.length === 0) {
        relativePath = 'index.html';
    }
    else {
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
function parseAxiomDeepLink(uri) {
    if (typeof uri !== 'string' || !uri.trim())
        return null;
    let parsed;
    try {
        parsed = new URL(uri.trim());
    }
    catch {
        return null;
    }
    if (parsed.protocol !== 'axiom:' || parsed.hostname.toLowerCase() !== 'app') {
        return null;
    }
    const route = parsed.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
    if (route === 'command-palette')
        return { type: 'OPEN_COMMAND_PALETTE' };
    if (route === 'verify-clipboard')
        return { type: 'VERIFY_CLIPBOARD' };
    if (route === 'toggle-pet')
        return { type: 'TOGGLE_PET_OVERLAY' };
    if (route === 'qtf-codex')
        return { type: 'OPEN_QTF_CODEX' };
    return null;
}
/**
 * Validates that a `--smoke-test=<path>` filename/relative path stays confined
 * within the allowed base directory and targets a `.json` report file.
 */
function validateSmokeTestRelativePath(rawPath) {
    const trimmed = typeof rawPath === 'string' ? rawPath.trim() : '';
    if (!trimmed) {
        return { ok: false, reason: 'Empty smoke-test path' };
    }
    if (trimmed.includes('\0') ||
        trimmed.startsWith('/') ||
        trimmed.startsWith('\\') ||
        /^[a-zA-Z]:/.test(trimmed)) {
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
function computeTaskbarProgressState(input) {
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
    const purgeFrac = input.targetPurges > 0 ? Math.min(1, input.purgesCount / input.targetPurges) : 1;
    const chapterProgress = Number(((tomeFrac + purgeFrac) / 2).toFixed(3));
    if (input.status === 'paused') {
        return { mode: 'paused', value: Math.max(0.05, chapterProgress) };
    }
    return { mode: 'normal', value: chapterProgress };
}
/**
 * Sanitizes filenames for Windows NTFS compatibility (strips reserved chars <>:"/\|?* and whitespace runs).
 */
function sanitizeExportFilename(name, fallback = 'axiom7-export.dat') {
    const cleaned = (name || '')
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 120);
    return cleaned || fallback;
}
function clampWindowOpacity(raw) {
    const num = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(num))
        return 1;
    return Number(Math.max(0.45, Math.min(1, num)).toFixed(2));
}
function normalizeDesktopWindowState(raw) {
    const rec = raw && typeof raw === 'object' ? raw : {};
    return {
        borderless: typeof rec.borderless === 'boolean' ? rec.borderless : true,
        transparent: typeof rec.transparent === 'boolean' ? rec.transparent : false,
        opacity: clampWindowOpacity(rec.opacity),
        alwaysOnTop: typeof rec.alwaysOnTop === 'boolean' ? rec.alwaysOnTop : false,
        maximized: typeof rec.maximized === 'boolean' ? rec.maximized : false,
        fullscreen: typeof rec.fullscreen === 'boolean' ? rec.fullscreen : false,
    };
}
function normalizeDesktopPreferences(raw) {
    const rec = raw && typeof raw === 'object' ? raw : {};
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
function getDesktopApi() {
    if (typeof window === 'undefined')
        return null;
    return window.axiomDesktop ?? null;
}
function isElectronDesktop() {
    return getDesktopApi() !== null;
}
async function desktopGetInfo() {
    const api = getDesktopApi();
    if (!api)
        return null;
    try {
        return await api.getInfo();
    }
    catch {
        return null;
    }
}
async function desktopGetWindowState() {
    const api = getDesktopApi();
    if (!api)
        return null;
    try {
        return await api.getWindowState();
    }
    catch {
        return null;
    }
}
async function desktopUpdateWindowState(patch) {
    const api = getDesktopApi();
    if (!api)
        return null;
    try {
        return await api.updateWindowState(patch);
    }
    catch {
        return null;
    }
}
async function desktopWindowControl(action) {
    const api = getDesktopApi();
    if (!api)
        return null;
    try {
        return await api.windowControl(action);
    }
    catch {
        return null;
    }
}
async function desktopVerifyClaim(req) {
    const api = getDesktopApi();
    if (!api)
        return null;
    return api.verifyClaim(req);
}
async function desktopSaveFile(req) {
    const api = getDesktopApi();
    if (!api)
        return null;
    return api.saveFile({
        ...req,
        defaultFilename: sanitizeExportFilename(req.defaultFilename, 'axiom7-export.json'),
    });
}
async function desktopReadVaultFile(filename) {
    const api = getDesktopApi();
    if (!api)
        return null;
    try {
        return await api.readVaultFile(filename);
    }
    catch {
        return null;
    }
}
async function desktopWriteVaultFile(filename, content) {
    const api = getDesktopApi();
    if (!api)
        return false;
    try {
        return await api.writeVaultFile(filename, content);
    }
    catch {
        return false;
    }
}
function desktopSyncTaskbarProgress(state) {
    const api = getDesktopApi();
    if (!api)
        return;
    try {
        api.setTaskbarProgress(state);
    }
    catch {
        // Ignore bridge errors during window teardown
    }
}
async function desktopTogglePetWindow(forceOpen) {
    const api = getDesktopApi();
    if (!api)
        return null;
    try {
        return await api.togglePetWindow(forceOpen);
    }
    catch {
        return null;
    }
}
function desktopSyncPetState(payload) {
    const api = getDesktopApi();
    if (!api)
        return;
    try {
        api.syncPetState(payload);
    }
    catch {
        // Ignore
    }
}
function desktopNotifySmokeReady(metrics) {
    const api = getDesktopApi();
    if (!api)
        return;
    try {
        api.notifySmokeReady(metrics);
    }
    catch {
        // Ignore
    }
}
