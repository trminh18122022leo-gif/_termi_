import React, { useEffect, useRef } from 'react';
import { terminalManager } from '../terminal/TerminalInstanceManager.js';

export type CursorTrailPreset = 'off' | 'warp' | 'sweep' | 'tail' | 'ripple';

interface CursorTrailOverlayProps {
  sessionId: string;
  preset: CursorTrailPreset;
  active: boolean;
  hibernated: boolean;
  accentColor: string;
}

interface TrailSample {
  x: number;
  y: number;
  w: number;
  h: number;
  t: number;
}

/**
 * Tier 3 Opt-In Smooth Cursor Trail Overlay (Warp / Sweep / Tail / Ripple).
 * Strictly event-driven: runs a short ~220ms rAF burst ONLY when the cursor moves,
 * then cancels immediately so idle GPU/CPU usage rests at 0%.
 */
export const CursorTrailOverlay: React.FC<CursorTrailOverlayProps> = ({
  sessionId,
  preset,
  active,
  hibernated,
  accentColor,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!active || hibernated || preset === 'off') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const samples: TrailSample[] = [];
    let rafId: number | null = null;
    let lastPos: { x: number; y: number } | null = null;

    const stopLoop = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };

    const drawFrame = (now: number) => {
      const parent = canvas.parentElement;
      if (!parent) {
        rafId = null;
        return;
      }
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const pw = Math.max(1, parent.clientWidth);
      const ph = Math.max(1, parent.clientHeight);
      if (canvas.width !== Math.round(pw * dpr) || canvas.height !== Math.round(ph * dpr)) {
        canvas.width = Math.round(pw * dpr);
        canvas.height = Math.round(ph * dpr);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, pw, ph);

      const ttl = preset === 'ripple' ? 280 : preset === 'tail' ? 220 : 170;
      while (samples.length > 0 && now - samples[0].t > ttl) {
        samples.shift();
      }

      if (samples.length === 0) {
        rafId = null;
        return;
      }

      ctx.save();
      if (preset === 'ripple') {
        const latest = samples[samples.length - 1];
        const age = (now - latest.t) / ttl;
        const radius = 6 + age * 22;
        ctx.globalAlpha = Math.max(0, (1 - age) * 0.45);
        ctx.strokeStyle = accentColor;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(latest.x + latest.w * 0.5, latest.y + latest.h * 0.5, radius, 0, Math.PI * 2);
        ctx.stroke();
      } else if (preset === 'warp' && samples.length >= 2) {
        const prev = samples[samples.length - 2];
        const cur = samples[samples.length - 1];
        const age = (now - cur.t) / ttl;
        ctx.globalAlpha = Math.max(0, (1 - age) * 0.35);
        ctx.fillStyle = accentColor;
        ctx.beginPath();
        ctx.moveTo(prev.x, prev.y);
        ctx.lineTo(cur.x + cur.w, cur.y);
        ctx.lineTo(cur.x + cur.w, cur.y + cur.h);
        ctx.lineTo(prev.x, prev.y + prev.h);
        ctx.closePath();
        ctx.fill();
      } else {
        // sweep / tail
        for (let i = 0; i < samples.length; i++) {
          const s = samples[i];
          const age = (now - s.t) / ttl;
          const alpha = Math.max(0, (1 - age) * (preset === 'sweep' ? 0.32 : 0.24));
          ctx.globalAlpha = alpha;
          ctx.fillStyle = accentColor;
          const w = preset === 'sweep' ? Math.max(4, s.w * 1.4) : Math.max(3, s.w * (1 - age * 0.5));
          ctx.fillRect(s.x, s.y + 1, w, Math.max(8, s.h - 2));
        }
      }
      ctx.restore();

      rafId = requestAnimationFrame(drawFrame);
    };

    const unsub = terminalManager.subscribeCursorMove(sessionId, (coords) => {
      if (!coords) return;
      if (lastPos && Math.abs(coords.x - lastPos.x) < 2 && Math.abs(coords.y - lastPos.y) < 2) {
        return;
      }
      lastPos = { x: coords.x, y: coords.y };
      samples.push({
        x: coords.x,
        y: coords.y,
        w: Math.max(4, coords.cellWidth),
        h: Math.max(12, coords.cellHeight),
        t: performance.now(),
      });
      if (samples.length > 10) samples.shift();
      if (rafId === null) {
        rafId = requestAnimationFrame(drawFrame);
      }
    });

    return () => {
      unsub();
      stopLoop();
    };
  }, [sessionId, preset, active, hibernated, accentColor]);

  if (!active || hibernated || preset === 'off') return null;

  return (
    <canvas
      ref={canvasRef}
      className="termi-cursor-trail-canvas"
      data-testid="cursor-trail-overlay"
      data-preset={preset}
      aria-hidden="true"
    />
  );
};
