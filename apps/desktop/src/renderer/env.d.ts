import type { TermiPreloadApi } from '../preload/index.js';

declare global {
  interface Window {
    termi: TermiPreloadApi;
  }
}

export {};
