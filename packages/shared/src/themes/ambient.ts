import type { ShellKind } from '../terminal/types.js';

/**
 * Tier 2 Context-Reactive Ambient Classification & Tier 3 Auto-Hibernation State Machine.
 * Pure browser + Node ES (zero `node:*` imports).
 */

export type SessionContextKind = 'default' | 'admin' | 'prod' | 'staging' | 'wsl' | 'dev';

export interface SessionContextBadge {
  kind: SessionContextKind;
  label: string;
}

const PROD_RE = /\b(?:prod|production|prd)\b/i;
const STAGING_RE = /\b(?:staging|stage|stg|uat|preprod)\b/i;
const DEV_RE = /\b(?:dev|development|local|sandbox)\b/i;
const SSH_RE = /\b(?:ssh|scp|sftp|kubectl|helm|terraform)\b/i;

/**
 * Classifies the active session into a semantic tint + CVD-safe text label.
 * Always rendered alongside an icon + text badge (never color alone).
 */
export function classifySessionContext(input: {
  isElevated?: boolean;
  sshHostTag?: 'prod' | 'staging' | 'dev' | 'default';
  shellKind?: ShellKind;
  title?: string;
  cwd?: string;
  activeCommand?: string;
}): SessionContextBadge {
  if (input.isElevated) {
    return { kind: 'admin', label: 'ADMIN' };
  }

  if (input.sshHostTag === 'prod') {
    return { kind: 'prod', label: 'PROD' };
  }
  if (input.sshHostTag === 'staging') {
    return { kind: 'staging', label: 'STAGING' };
  }
  if (input.sshHostTag === 'dev') {
    return { kind: 'dev', label: 'DEV' };
  }

  const combined = `${input.activeCommand ?? ''} ${input.title ?? ''}`.trim();
  const isRemoteOrInfra = SSH_RE.test(combined);
  if (isRemoteOrInfra && PROD_RE.test(combined)) {
    return { kind: 'prod', label: 'PROD' };
  }
  if (PROD_RE.test(input.title ?? '') && !DEV_RE.test(input.title ?? '')) {
    return { kind: 'prod', label: 'PROD' };
  }
  if (STAGING_RE.test(combined)) {
    return { kind: 'staging', label: 'STAGING' };
  }
  if (input.shellKind === 'wsl') {
    return { kind: 'wsl', label: 'WSL' };
  }
  if (isRemoteOrInfra && DEV_RE.test(combined)) {
    return { kind: 'dev', label: 'DEV' };
  }
  return { kind: 'default', label: '' };
}

export interface PowerHibernationInput {
  onBattery: boolean;
  systemSuspended: boolean;
  screenLocked: boolean;
  windowFocused: boolean;
  windowMinimized: boolean;
  lowMemoryMode: boolean;
  performanceMode: boolean;
  reducedMotion: boolean;
  pauseOnBattery: boolean;
  pauseWhenUnfocused: boolean;
}

export interface PowerHibernationState {
  hibernated: boolean;
  reasons: string[];
  tier3Allowed: boolean;
  blurAllowed: boolean;
}

/**
 * Event-driven auto-hibernation gate for Tier 3 videos, cursor trails, and heavy blur.
 */
export function evaluateEffectsHibernation(input: PowerHibernationInput): PowerHibernationState {
  const reasons: string[] = [];

  if (input.lowMemoryMode) reasons.push('low-memory-mode');
  if (input.performanceMode) reasons.push('performance-mode');
  if (input.reducedMotion) reasons.push('reduced-motion');
  if (input.systemSuspended) reasons.push('system-suspended');
  if (input.screenLocked) reasons.push('screen-locked');
  if (input.windowMinimized) reasons.push('window-minimized');
  if (input.onBattery && input.pauseOnBattery) reasons.push('on-battery');
  if (!input.windowFocused && input.pauseWhenUnfocused) reasons.push('window-unfocused');

  const hibernated = reasons.length > 0;
  return {
    hibernated,
    reasons,
    tier3Allowed: !hibernated,
    blurAllowed: !input.lowMemoryMode && !input.performanceMode && !input.systemSuspended && !input.screenLocked,
  };
}

/**
 * Resolves scheduled dark/light appearance from local clock hour (0..23).
 */
export function resolveScheduledAppearance(
  schedule: { lightStartHour: number; darkStartHour: number },
  now: Date = new Date()
): 'dark' | 'light' {
  const hour = now.getHours();
  const lightStart = ((schedule.lightStartHour % 24) + 24) % 24;
  const darkStart = ((schedule.darkStartHour % 24) + 24) % 24;

  if (lightStart === darkStart) return 'dark';
  if (lightStart < darkStart) {
    return hour >= lightStart && hour < darkStart ? 'light' : 'dark';
  }
  return hour >= lightStart || hour < darkStart ? 'light' : 'dark';
}
