'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Pin, PinOff, RefreshCw, X } from 'lucide-react';
import { drawOLlamaPixelCell } from '@/components/OLlamaPixelCanvas';
import { getDesktopApi } from '@/lib/desktop-bridge';
import type { ExpressionId } from '@/lib/game-rules';
import { OLLAMA_ANIMATIONS, type AppLanguage, type OLlamaAnimationId } from '@/lib/ollama-bible-spec';

const EXPRESSION_TO_ANIM: Record<ExpressionId, OLlamaAnimationId> = {
  'EX-01': 'hvile',
  'EX-02': 'gennemgaar',
  'EX-03': 'arbejder',
  'EX-04': 'hilsen',
  'EX-05': 'fejl',
  'EX-06': 'hop',
  'EX-07': 'mod-hoejre',
  'EX-08': 'afventer',
};

export default function OLlamaDesktopPetPage() {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [animIndex, setAnimIndex] = useState(0);
  const [lang, setLang] = useState<AppLanguage>('da');
  const [pinned, setPinned] = useState(true);
  const [hovered, setHovered] = useState(false);
  const [isDesktop, setIsDesktop] = useState(false);

  const activeAnim = OLLAMA_ANIMATIONS[animIndex] || OLLAMA_ANIMATIONS[0];

  // Detect Electron Desktop shell, make window transparent, and subscribe to expression sync
  useEffect(() => {
    const api = getDesktopApi();
    if (!api) return;

    queueMicrotask(() => setIsDesktop(true));
    const prevHtmlBg = document.documentElement.style.background;
    const prevBodyBg = document.body.style.background;
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    api.setPetIgnoreMouseEvents(true);

    const unsubscribe = api.onPetStateSync((payload) => {
      setLang(payload.lang === 'en' ? 'en' : 'da');
      const targetAnimId: OLlamaAnimationId = payload.celebrating
        ? 'hop'
        : EXPRESSION_TO_ANIM[payload.expression] || 'hvile';
      const idx = OLLAMA_ANIMATIONS.findIndex((a) => a.id === targetAnimId);
      if (idx >= 0) {
        setAnimIndex(idx);
      }
    });

    return () => {
      unsubscribe();
      document.documentElement.style.background = prevHtmlBg;
      document.body.style.background = prevBodyBg;
    };
  }, []);

  // Animate 73-frame canonical o-Llama pixel sprite on alpha-transparent canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 128;
    canvas.width = size;
    canvas.height = size;
    ctx.imageSmoothingEnabled = false;

    let frameCol = 0;
    const renderFrame = (col: number) => {
      ctx.clearRect(0, 0, size, size);
      drawOLlamaPixelCell(ctx, 0, 0, size, {
        row: activeAnim.rowIndex,
        col,
      });
    };

    renderFrame(0);
    const intervalMs = Math.round(1000 / activeAnim.fps);
    const timer = setInterval(() => {
      frameCol = (frameCol + 1) % activeAnim.frameCount;
      renderFrame(frameCol);
    }, intervalMs);

    return () => clearInterval(timer);
  }, [activeAnim]);

  const handleTogglePin = () => {
    const next = !pinned;
    setPinned(next);
    getDesktopApi()?.setPetAlwaysOnTop(next);
  };

  const handleCyclePose = () => {
    setAnimIndex((prev) => (prev + 1) % OLLAMA_ANIMATIONS.length);
  };

  const handleClose = () => {
    const api = getDesktopApi();
    if (api) {
      api.closePetWindow();
    } else {
      router.push('/');
    }
  };

  const handlePointerEnter = () => {
    setHovered(true);
    getDesktopApi()?.setPetIgnoreMouseEvents(false);
  };

  const handlePointerLeave = () => {
    setHovered(false);
    getDesktopApi()?.setPetIgnoreMouseEvents(true);
  };

  const poseLabel = lang === 'da' ? activeAnim.labelDa : activeAnim.labelEn;

  return (
    <main
      className={`w-screen h-screen flex flex-col items-center justify-center overflow-hidden select-none ${
        isDesktop ? 'bg-transparent' : 'bg-[#050510]'
      }`}
    >
      <div
        onMouseEnter={handlePointerEnter}
        onMouseLeave={handlePointerLeave}
        className={`relative flex flex-col items-center p-2 rounded-2xl transition-colors ${
          isDesktop
            ? hovered
              ? 'bg-[#070B18]/80 border border-cyan-400/40 backdrop-blur-md shadow-xl'
              : 'bg-transparent border border-transparent'
            : 'bg-[#080E21]/90 border border-cyan-400/35 shadow-2xl px-5 py-4'
        }`}
      >
        {/* Hover Micro-Bar for Pin, Pose Cycle, and Close */}
        <div
          className={`axiom-no-drag flex items-center gap-1.5 mb-1 transition-opacity duration-150 ${
            hovered || !isDesktop ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <button
            type="button"
            onClick={handleTogglePin}
            aria-label={pinned ? 'Unpin pet from always on top' : 'Pin pet always on top'}
            title={pinned ? 'Pinned on top' : 'Unpinned'}
            className={`p-1 rounded-md border text-xs transition-colors cursor-pointer ${
              pinned
                ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                : 'bg-slate-900/80 border-slate-700 text-slate-400 hover:text-white'
            }`}
          >
            {pinned ? <Pin className="w-3.5 h-3.5" /> : <PinOff className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={handleCyclePose}
            aria-label="Cycle o-Llama animation pose"
            title={lang === 'da' ? 'Skift o-Llama pose' : 'Cycle o-Llama pose'}
            className="p-1 rounded-md bg-slate-900/80 border border-slate-700 text-slate-300 hover:text-cyan-300 hover:border-cyan-400/50 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleClose}
            aria-label={isDesktop ? 'Close desktop pet window' : 'Return to AXIOM-7 main view'}
            title={isDesktop ? 'Close' : 'Back to AXIOM-7'}
            className="p-1 rounded-md bg-slate-900/80 border border-slate-700 text-slate-300 hover:text-rose-300 hover:border-rose-400/50 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Draggable Transparent 73-Frame o-Llama Pixel Sprite */}
        <div
          className="axiom-drag-region cursor-grab active:cursor-grabbing flex items-center justify-center"
          title={
            lang === 'da'
              ? 'Træk for at flytte o-Llama på skrivebordet'
              : 'Drag to reposition o-Llama on your desktop'
          }
        >
          <canvas
            ref={canvasRef}
            data-testid="ollama-pet-canvas"
            aria-label={`o-Llama AXIOM-7 Companion Pet — ${poseLabel}`}
            className="w-32 h-32 pixel-crisp drop-shadow-[0_6px_14px_rgba(0,240,255,0.28)]"
          />
        </div>

        {/* Pose Tag */}
        <div
          className={`mt-1 px-2 py-0.5 rounded bg-slate-950/85 border border-cyan-500/30 font-mono text-[10px] tracking-wider uppercase text-cyan-200 transition-opacity duration-150 ${
            hovered || !isDesktop ? 'opacity-100' : 'opacity-0'
          }`}
        >
          o-Llama · {poseLabel}
        </div>
      </div>
    </main>
  );
}
