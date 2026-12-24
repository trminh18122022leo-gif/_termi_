import React, { useEffect, useRef, useState } from 'react';
import { useTermiStore } from '../store/useTermiStore.js';

function base64ToBlobUrl(base64: string, mime: string): string {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mime });
  return URL.createObjectURL(blob);
}

/**
 * Tier 3 Opt-In Animated / Static Local Ambient Backdrop ("Lively-Lite").
 * - Local validated media ONLY (zero external URLs, zero HTML/shader execution).
 * - Mandatory clamped APCA/WCAG Contrast Scrim (min 0.55 opacity) over the media.
 * - Immediately pauses video & disables blur when auto-hibernated (`powerMonitor` / blur / low-mem).
 */
export const AmbientBackdrop: React.FC = () => {
  const backdrop = useTermiStore((s) => s.settings.ambient?.backdrop);
  const hibernated = useTermiStore((s) => s.hibernation.hibernated);
  const blurAllowed = useTermiStore((s) => s.hibernation.blurAllowed);
  const [mediaState, setMediaState] = useState<{ url: string; kind: 'image' | 'video' } | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;

    if (!backdrop || backdrop.type === 'none' || !backdrop.path) {
      setMediaState(null);
      return;
    }

    void window.termi.app.getAmbientMediaData(backdrop.path).then((res) => {
      if (cancelled) return;
      if (res.ok && res.base64 && res.mime && res.kind) {
        objectUrl = base64ToBlobUrl(res.base64, res.mime);
        setMediaState({ url: objectUrl, kind: res.kind });
      } else {
        setMediaState(null);
      }
    });

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [backdrop?.type, backdrop?.path]);

  // Pause/resume hardware-decoded looping video cleanly on hibernation changes
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !mediaState || mediaState.kind !== 'video') return;
    if (hibernated) {
      vid.pause();
    } else {
      void vid.play().catch(() => {});
    }
  }, [hibernated, mediaState]);

  if (!backdrop || backdrop.type === 'none' || !mediaState) return null;

  const scrimOpacity = Math.max(0.55, Math.min(0.96, backdrop.scrimOpacity ?? 0.78));
  const blurPx = blurAllowed ? Math.max(0, Math.min(24, backdrop.blurPx ?? 0)) : 0;

  return (
    <div
      className={`termi-ambient-backdrop ${hibernated ? 'is-hibernated' : ''}`}
      data-testid="ambient-backdrop"
      data-hibernated={String(hibernated)}
      aria-hidden="true"
    >
      {mediaState.kind === 'video' ? (
        <video
          ref={videoRef}
          className="termi-ambient-media"
          src={mediaState.url}
          muted
          loop
          playsInline
          autoPlay={!hibernated}
          style={{ filter: blurPx > 0 ? `blur(${blurPx}px)` : undefined }}
        />
      ) : (
        <img
          className="termi-ambient-media"
          src={mediaState.url}
          alt=""
          style={{ filter: blurPx > 0 ? `blur(${blurPx}px)` : undefined }}
        />
      )}
      <div
        className="termi-ambient-scrim"
        data-testid="ambient-contrast-scrim"
        style={{
          background: 'var(--termi-terminal-bg)',
          opacity: scrimOpacity,
        }}
      />
    </div>
  );
};
