// ============================================================================
// o-Llama · AXIOM-7 Electron Secure Preload Bridge (v2.6.0)
// Context-isolated, sandboxed preload exposing ONLY the typed `window.axiomDesktop`
// API surface. Zero raw ipcRenderer, Node.js fs, or environment secret exposure.
// ============================================================================

import { contextBridge, ipcRenderer } from 'electron';
import type {
  AxiomDesktopBridge,
  DesktopPetSyncPayload,
  DesktopSaveFileRequest,
  DesktopUiAction,
  DesktopVaultFilename,
  DesktopVerifyClaimRequest,
  TaskbarProgressState,
} from '../lib/desktop-bridge.ts';

const ALLOWED_VAULT_FILES = new Set<DesktopVaultFilename>([
  'sql-state.json',
  'ecc-vault.json',
  'ecc-audit.json',
  'desktop-prefs.json',
]);

const bridge: AxiomDesktopBridge = {
  getInfo: () => ipcRenderer.invoke('axiom:get-info'),

  verifyClaim: (req: DesktopVerifyClaimRequest) =>
    ipcRenderer.invoke('axiom:verify-claim', {
      claim: typeof req?.claim === 'string' ? req.claim : '',
      chapterIndex: typeof req?.chapterIndex === 'number' ? req.chapterIndex : 0,
      collabMode: req?.collabMode || 'Auditor',
      preferOffline: Boolean(req?.preferOffline),
    }),

  saveFile: (req: DesktopSaveFileRequest) =>
    ipcRenderer.invoke('axiom:save-file', {
      defaultFilename: typeof req?.defaultFilename === 'string' ? req.defaultFilename : 'axiom7-export.json',
      mimeType: req?.mimeType === 'image/png' ? 'image/png' : 'application/json',
      content: typeof req?.content === 'string' ? req.content : '',
      encoding: req?.encoding === 'base64' ? 'base64' : 'utf8',
    }),

  readVaultFile: (filename: DesktopVaultFilename) => {
    if (!ALLOWED_VAULT_FILES.has(filename)) {
      return Promise.resolve(null);
    }
    return ipcRenderer.invoke('axiom:vault-read', filename);
  },

  writeVaultFile: (filename: DesktopVaultFilename, content: string) => {
    if (!ALLOWED_VAULT_FILES.has(filename) || typeof content !== 'string') {
      return Promise.resolve(false);
    }
    return ipcRenderer.invoke('axiom:vault-write', { filename, content });
  },

  setTaskbarProgress: (state: TaskbarProgressState) => {
    ipcRenderer.send('axiom:taskbar-progress', {
      mode: state?.mode ?? 'none',
      value: typeof state?.value === 'number' ? state.value : -1,
    });
  },

  togglePetWindow: (forceOpen?: boolean) =>
    ipcRenderer.invoke('axiom:pet-toggle', typeof forceOpen === 'boolean' ? forceOpen : undefined),

  syncPetState: (payload: DesktopPetSyncPayload) => {
    ipcRenderer.send('axiom:pet-sync', {
      expression: payload?.expression ?? 'EX-01',
      lang: payload?.lang === 'en' ? 'en' : 'da',
      celebrating: Boolean(payload?.celebrating),
    });
  },

  setPetIgnoreMouseEvents: (ignore: boolean) => {
    ipcRenderer.send('axiom:pet-ignore-mouse', Boolean(ignore));
  },

  setPetAlwaysOnTop: (pinned: boolean) => {
    ipcRenderer.send('axiom:pet-pin', Boolean(pinned));
  },

  closePetWindow: () => {
    ipcRenderer.send('axiom:pet-close');
  },

  notifySmokeReady: (metrics: {
    wasmAbi: number;
    canvasReady: boolean;
    sqlTableCount: number;
  }) => {
    ipcRenderer.send('axiom:smoke-ready', {
      wasmAbi: Number(metrics?.wasmAbi || 0),
      canvasReady: Boolean(metrics?.canvasReady),
      sqlTableCount: Number(metrics?.sqlTableCount || 0),
    });
  },

  onUiAction: (handler: (action: DesktopUiAction) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, action: DesktopUiAction) => {
      if (action && typeof action.type === 'string') {
        handler(action);
      }
    };
    ipcRenderer.on('axiom:ui-action', listener);
    return () => {
      ipcRenderer.removeListener('axiom:ui-action', listener);
    };
  },

  onPetStateSync: (handler: (payload: DesktopPetSyncPayload) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: DesktopPetSyncPayload) => {
      if (payload && typeof payload.expression === 'string') {
        handler(payload);
      }
    };
    ipcRenderer.on('axiom:pet-state', listener);
    return () => {
      ipcRenderer.removeListener('axiom:pet-state', listener);
    };
  },
};

contextBridge.exposeInMainWorld('axiomDesktop', bridge);
