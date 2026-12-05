'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Layers,
  Maximize2,
  Minimize2,
  Minus,
  Pin,
  PinOff,
  SlidersHorizontal,
  Square,
  X,
} from 'lucide-react';
import type { AppLanguage } from '@/lib/ollama-bible-spec';
import type { DesktopWindowControlAction, DesktopWindowState } from '@/lib/desktop-bridge';

interface DesktopWindowBarProps {
  lang: AppLanguage;
  isDesktop: boolean;
  windowState: DesktopWindowState;
  onToggleTransparent: () => void;
  onChangeOpacity: (opacity: number) => void;
  onToggleBorderlessFullscreen: () => void;
  onToggleAlwaysOnTop: () => void;
  onWindowControl: (action: DesktopWindowControlAction) => void;
}

export default function DesktopWindowBar({
  lang,
  isDesktop,
  windowState,
  onToggleTransparent,
  onChangeOpacity,
  onToggleBorderlessFullscreen,
  onToggleAlwaysOnTop,
  onWindowControl,
}: DesktopWindowBarProps) {
  const [opacityMenuOpen, setOpacityMenuOpen] = useState(false);
  const opacityContainerRef = useRef<HTMLDivElement>(null);
  const isDa = lang === 'da';
  const opacityPct = Math.round(windowState.opacity * 100);

  useEffect(() => {
    if (!opacityMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        opacityContainerRef.current &&
        !opacityContainerRef.current.contains(e.target as Node)
      ) {
        setOpacityMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.stopPropagation();
        setOpacityMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [opacityMenuOpen]);

  return (
    <header
      role="banner"
      aria-label={isDa ? 'Borderless Vindueslinje' : 'Borderless Window Bar'}
      data-testid="desktop-window-bar"
      className={`axiom-drag-region fixed top-0 inset-x-0 z-50 h-8 px-3 flex items-center justify-between text-[11px] font-mono select-none border-b transition-colors ${
        windowState.transparent
          ? 'bg-[#050814]/55 backdrop-blur-md border-cyan-400/30 text-slate-200'
          : 'bg-[#060916]/90 backdrop-blur-sm border-slate-800/80 text-slate-300'
      }`}
    >
      {/* Left: App Identity & Borderless / Transparency Mode Indicator */}
      <div className="flex items-center gap-2 min-w-0">
        <span
          aria-hidden="true"
          className="inline-block w-2 h-2 rounded-full bg-[#00E5FF] shadow-[0_0_8px_#00E5FF]"
        />
        <span className="font-bold tracking-wider text-white truncate">
          o-Llama · AXIOM-7
        </span>
        <span className="hidden sm:inline text-[10px] text-cyan-300/85 uppercase tracking-widest">
          {windowState.fullscreen
            ? isDa
              ? 'BORDERLESS FULDSKÆRM'
              : 'BORDERLESS FULLSCREEN'
            : windowState.transparent
              ? isDa
                ? `TRANSPARENT ${opacityPct}%`
                : `TRANSPARENT ${opacityPct}%`
              : isDa
                ? 'BORDERLESS'
                : 'BORDERLESS'}
        </span>
      </div>

      {/* Right: Window Transparency, Opacity, Fullscreen, Pin & Native Win11 Controls */}
      <div className="axiom-no-drag flex items-center gap-1 relative">
        {/* Toggle Alpha Window Transparency */}
        <button
          type="button"
          onClick={onToggleTransparent}
          data-testid="btn-toggle-transparency"
          aria-pressed={windowState.transparent}
          aria-label={
            isDa
              ? 'Skift gennemsigtigt vindue (Alpha Transparency)'
              : 'Toggle window alpha transparency'
          }
          title={
            isDa
              ? 'Skift gennemsigtig vinduesbaggrund (Transparent Mode)'
              : 'Toggle transparent window backdrop'
          }
          className={`flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border transition-colors cursor-pointer ${
            windowState.transparent
              ? 'bg-cyan-500/25 border-cyan-400 text-cyan-200'
              : 'bg-slate-900/75 border-slate-700/80 text-slate-300 hover:text-cyan-200 hover:border-cyan-400/50'
          }`}
        >
          <Layers className="w-3 h-3" />
          <span className="hidden md:inline">
            {isDa ? 'Gennemsigtig' : 'Transparent'}
          </span>
        </button>

        {/* Window Opacity Slider Trigger */}
        <div ref={opacityContainerRef} className="relative">
          <button
            type="button"
            onClick={() => setOpacityMenuOpen((v) => !v)}
            data-testid="btn-opacity-menu"
            aria-expanded={opacityMenuOpen}
            aria-label={isDa ? 'Juster vinduesgennemsigtighed' : 'Adjust window opacity'}
            title={isDa ? 'Vindues-opacitet (45%–100%)' : 'Window opacity (45%–100%)'}
            className={`flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono border transition-colors cursor-pointer ${
              opacityMenuOpen || opacityPct < 100
                ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
                : 'bg-slate-900/75 border-slate-700/80 text-slate-300 hover:text-white'
            }`}
          >
            <SlidersHorizontal className="w-3 h-3" />
            <span>{opacityPct}%</span>
          </button>

          {opacityMenuOpen && (
            <div
              role="region"
              aria-label={isDa ? 'Opacitetskontrol' : 'Opacity control'}
              className="absolute right-0 top-7 w-52 p-3 rounded-lg bg-[#080E20]/95 border border-cyan-400/50 shadow-2xl backdrop-blur-md z-50"
            >
              <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-cyan-300 mb-1.5">
                <label htmlFor="axiom-window-opacity-slider">
                  {isDa ? 'Vindues-opacitet' : 'Window Opacity'}
                </label>
                <span className="font-bold text-white">{opacityPct}%</span>
              </div>
              <input
                id="axiom-window-opacity-slider"
                type="range"
                min={45}
                max={100}
                step={5}
                value={opacityPct}
                onChange={(e) => onChangeOpacity(Number(e.target.value) / 100)}
                className="w-full accent-[#00E5FF] cursor-pointer"
              />
              <div className="flex items-center justify-between text-[9px] text-slate-400 mt-1">
                <span>45%</span>
                <button
                  type="button"
                  onClick={() => onChangeOpacity(1)}
                  className="text-cyan-300 hover:underline cursor-pointer"
                >
                  {isDa ? 'Nulstil 100%' : 'Reset 100%'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Borderless Fullscreen Toggle (F11) */}
        <button
          type="button"
          onClick={onToggleBorderlessFullscreen}
          data-testid="btn-borderless-fullscreen"
          aria-pressed={windowState.fullscreen}
          aria-label={
            windowState.fullscreen
              ? isDa
                ? 'Afslut borderless fuldskærm'
                : 'Exit borderless fullscreen'
              : isDa
                ? 'Skift til borderless fuldskærm (F11)'
                : 'Enter borderless fullscreen (F11)'
          }
          title={isDa ? 'Borderless Fuldskærm (F11)' : 'Borderless Fullscreen (F11)'}
          className={`flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border transition-colors cursor-pointer ${
            windowState.fullscreen
              ? 'bg-cyan-500/25 border-cyan-400 text-cyan-200'
              : 'bg-slate-900/75 border-slate-700/80 text-slate-300 hover:text-cyan-200 hover:border-cyan-400/50'
          }`}
        >
          {windowState.fullscreen ? (
            <Minimize2 className="w-3 h-3" />
          ) : (
            <Maximize2 className="w-3 h-3" />
          )}
          <span className="hidden lg:inline">
            {isDa ? 'Fuldskærm' : 'Borderless'}
          </span>
        </button>

        {/* Pin Always-on-Top (Desktop Electron) */}
        {isDesktop && (
          <button
            type="button"
            onClick={onToggleAlwaysOnTop}
            aria-pressed={windowState.alwaysOnTop}
            aria-label={
              windowState.alwaysOnTop
                ? isDa
                  ? 'Frigør fra øverst'
                  : 'Unpin always on top'
                : isDa
                  ? 'Fastgør vindue øverst'
                  : 'Pin window always on top'
            }
            title={isDa ? 'Fastgør øverst (Always on Top)' : 'Always on Top'}
            className={`p-1 rounded border transition-colors cursor-pointer ${
              windowState.alwaysOnTop
                ? 'bg-cyan-500/25 border-cyan-400 text-cyan-200'
                : 'bg-slate-900/75 border-slate-700/80 text-slate-400 hover:text-white'
            }`}
          >
            {windowState.alwaysOnTop ? (
              <Pin className="w-3 h-3" />
            ) : (
              <PinOff className="w-3 h-3" />
            )}
          </button>
        )}

        {/* Native Windows 11 Minimize / Maximize / Close Buttons (Electron Borderless Shell) */}
        {isDesktop && (
          <div className="flex items-center gap-0.5 pl-1.5 ml-1 border-l border-slate-700/80">
            <button
              type="button"
              onClick={() => onWindowControl('minimize')}
              aria-label={isDa ? 'Minimer vindue' : 'Minimize window'}
              className="p-1 rounded text-slate-300 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onWindowControl('maximize')}
              aria-label={
                windowState.maximized
                  ? isDa
                    ? 'Gendan vindue'
                    : 'Restore window'
                  : isDa
                    ? 'Maksimer vindue'
                    : 'Maximize window'
              }
              className="p-1 rounded text-slate-300 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer"
            >
              <Square className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => onWindowControl('close')}
              aria-label={isDa ? 'Luk til proceslinje' : 'Close to system tray'}
              className="p-1 rounded text-slate-300 hover:bg-rose-600/80 hover:text-white transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
