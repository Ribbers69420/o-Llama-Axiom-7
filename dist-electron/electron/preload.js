"use strict";
// ============================================================================
// o-Llama · AXIOM-7 Electron Secure Preload Bridge (v2.6.0)
// Context-isolated, sandboxed preload exposing ONLY the typed `window.axiomDesktop`
// API surface. Zero raw ipcRenderer, Node.js fs, or environment secret exposure.
// ============================================================================
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
const ALLOWED_VAULT_FILES = new Set([
    'sql-state.json',
    'ecc-vault.json',
    'ecc-audit.json',
    'desktop-prefs.json',
]);
const ALLOWED_WINDOW_ACTIONS = new Set([
    'minimize',
    'maximize',
    'close',
    'toggle-fullscreen',
]);
const bridge = {
    getInfo: () => electron_1.ipcRenderer.invoke('axiom:get-info'),
    getWindowState: () => electron_1.ipcRenderer.invoke('axiom:window-get-state'),
    updateWindowState: (patch) => electron_1.ipcRenderer.invoke('axiom:window-update-state', {
        ...(typeof patch?.borderless === 'boolean' ? { borderless: patch.borderless } : {}),
        ...(typeof patch?.transparent === 'boolean' ? { transparent: patch.transparent } : {}),
        ...(typeof patch?.opacity === 'number' && Number.isFinite(patch.opacity)
            ? { opacity: patch.opacity }
            : {}),
        ...(typeof patch?.alwaysOnTop === 'boolean' ? { alwaysOnTop: patch.alwaysOnTop } : {}),
        ...(typeof patch?.fullscreen === 'boolean' ? { fullscreen: patch.fullscreen } : {}),
    }),
    windowControl: (action) => {
        if (!ALLOWED_WINDOW_ACTIONS.has(action)) {
            return Promise.resolve(null);
        }
        return electron_1.ipcRenderer.invoke('axiom:window-control', action);
    },
    onWindowStateChange: (handler) => {
        const listener = (_event, state) => {
            if (state && typeof state.borderless === 'boolean') {
                handler(state);
            }
        };
        electron_1.ipcRenderer.on('axiom:window-state', listener);
        return () => {
            electron_1.ipcRenderer.removeListener('axiom:window-state', listener);
        };
    },
    verifyClaim: (req) => electron_1.ipcRenderer.invoke('axiom:verify-claim', {
        claim: typeof req?.claim === 'string' ? req.claim : '',
        chapterIndex: typeof req?.chapterIndex === 'number' ? req.chapterIndex : 0,
        collabMode: req?.collabMode || 'Auditor',
        preferOffline: Boolean(req?.preferOffline),
    }),
    saveFile: (req) => electron_1.ipcRenderer.invoke('axiom:save-file', {
        defaultFilename: typeof req?.defaultFilename === 'string' ? req.defaultFilename : 'axiom7-export.json',
        mimeType: req?.mimeType === 'image/png' ? 'image/png' : 'application/json',
        content: typeof req?.content === 'string' ? req.content : '',
        encoding: req?.encoding === 'base64' ? 'base64' : 'utf8',
    }),
    readVaultFile: (filename) => {
        if (!ALLOWED_VAULT_FILES.has(filename)) {
            return Promise.resolve(null);
        }
        return electron_1.ipcRenderer.invoke('axiom:vault-read', filename);
    },
    writeVaultFile: (filename, content) => {
        if (!ALLOWED_VAULT_FILES.has(filename) || typeof content !== 'string') {
            return Promise.resolve(false);
        }
        return electron_1.ipcRenderer.invoke('axiom:vault-write', { filename, content });
    },
    setTaskbarProgress: (state) => {
        electron_1.ipcRenderer.send('axiom:taskbar-progress', {
            mode: state?.mode ?? 'none',
            value: typeof state?.value === 'number' ? state.value : -1,
        });
    },
    togglePetWindow: (forceOpen) => electron_1.ipcRenderer.invoke('axiom:pet-toggle', typeof forceOpen === 'boolean' ? forceOpen : undefined),
    syncPetState: (payload) => {
        electron_1.ipcRenderer.send('axiom:pet-sync', {
            expression: payload?.expression ?? 'EX-01',
            lang: payload?.lang === 'en' ? 'en' : 'da',
            celebrating: Boolean(payload?.celebrating),
        });
    },
    setPetIgnoreMouseEvents: (ignore) => {
        electron_1.ipcRenderer.send('axiom:pet-ignore-mouse', Boolean(ignore));
    },
    setPetAlwaysOnTop: (pinned) => {
        electron_1.ipcRenderer.send('axiom:pet-pin', Boolean(pinned));
    },
    closePetWindow: () => {
        electron_1.ipcRenderer.send('axiom:pet-close');
    },
    notifySmokeReady: (metrics) => {
        electron_1.ipcRenderer.send('axiom:smoke-ready', {
            wasmAbi: Number(metrics?.wasmAbi || 0),
            canvasReady: Boolean(metrics?.canvasReady),
            sqlTableCount: Number(metrics?.sqlTableCount || 0),
        });
    },
    onUiAction: (handler) => {
        const listener = (_event, action) => {
            if (action && typeof action.type === 'string') {
                handler(action);
            }
        };
        electron_1.ipcRenderer.on('axiom:ui-action', listener);
        return () => {
            electron_1.ipcRenderer.removeListener('axiom:ui-action', listener);
        };
    },
    onPetStateSync: (handler) => {
        const listener = (_event, payload) => {
            if (payload && typeof payload.expression === 'string') {
                handler(payload);
            }
        };
        electron_1.ipcRenderer.on('axiom:pet-state', listener);
        return () => {
            electron_1.ipcRenderer.removeListener('axiom:pet-state', listener);
        };
    },
};
electron_1.contextBridge.exposeInMainWorld('axiomDesktop', bridge);
