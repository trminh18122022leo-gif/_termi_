import {
  KittyGraphicsSessionStore,
  type KittyBitmapLike,
  type KittyCursorContext,
  type KittyCommandOutcome,
  type KittyStoreStats,
} from '@termi/shared';

export interface KittyRenderMetrics {
  hostRoot: HTMLElement;
  screenEl: HTMLElement | null;
  cols: number;
  rows: number;
  viewportY: number;
  isAlternateScreen: boolean;
}

/**
 * Renders decoded Kitty Graphics Protocol placements onto a lightweight DPR-aware
 * overlay canvas synchronized with the terminal viewport & scrollback.
 *
 * When hidden/suspended or when zero placements exist, the backing canvas is shrunk
 * to `0x0` so Chromium releases its GPU texture surface immediately.
 */
export class KittyGraphicsOverlay {
  public readonly store: KittyGraphicsSessionStore;
  private readonly rootEl: HTMLDivElement;
  private readonly canvasEl: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private disposed = false;

  constructor(sessionId: string) {
    this.store = new KittyGraphicsSessionStore();
    this.rootEl = document.createElement('div');
    this.rootEl.className = 'termi-kitty-overlay';
    this.rootEl.dataset.testid = 'kitty-graphics-overlay';
    this.rootEl.dataset.sessionId = sessionId;
    this.rootEl.dataset.suspended = 'false';
    this.rootEl.dataset.placementCount = '0';
    this.rootEl.dataset.imageCount = '0';
    this.rootEl.dataset.blockedCount = '0';
    this.rootEl.setAttribute('aria-hidden', 'true');

    this.canvasEl = document.createElement('canvas');
    this.canvasEl.className = 'termi-kitty-canvas';
    this.canvasEl.dataset.testid = 'kitty-graphics-canvas';
    this.canvasEl.width = 0;
    this.canvasEl.height = 0;
    this.rootEl.appendChild(this.canvasEl);
    this.ctx = this.canvasEl.getContext('2d');
  }

  public getElement(): HTMLDivElement {
    return this.rootEl;
  }

  public getCanvas(): HTMLCanvasElement {
    return this.canvasEl;
  }

  public mountInto(hostRoot: HTMLElement): void {
    if (this.disposed) return;
    if (this.rootEl.parentElement !== hostRoot) {
      hostRoot.appendChild(this.rootEl);
    }
    this.syncAttributes();
  }

  public handleCommand(rawApcBody: string, cursor: KittyCursorContext): Promise<KittyCommandOutcome> {
    return this.store.handleCommand(rawApcBody, cursor).then((res) => {
      this.syncAttributes();
      return res;
    });
  }

  public getStats(): KittyStoreStats {
    return this.store.getStats();
  }

  public hasPlacements(): boolean {
    return this.store.hasPlacements();
  }

  public syncAttributes(): void {
    const stats = this.store.getStats();
    this.rootEl.dataset.suspended = String(stats.suspended);
    this.rootEl.dataset.placementCount = String(stats.placementCount);
    this.rootEl.dataset.imageCount = String(stats.imageCount);
    this.rootEl.dataset.blockedCount = String(stats.blockedCount);
    this.rootEl.dataset.activeBitmaps = String(stats.activeBitmapCount);
  }

  private releaseCanvasSurface(): void {
    if (this.canvasEl.width !== 0 || this.canvasEl.height !== 0) {
      this.canvasEl.width = 0;
      this.canvasEl.height = 0;
    }
    this.canvasEl.style.width = '0px';
    this.canvasEl.style.height = '0px';
  }

  public render(metrics: KittyRenderMetrics): void {
    if (this.disposed) return;
    const stats = this.store.getStats();
    this.syncAttributes();

    if (stats.suspended || !this.ctx || !metrics.screenEl) {
      this.releaseCanvasSurface();
      return;
    }

    const placements = this.store
      .getPlacements()
      .filter((p) => p.isAlternateScreen === metrics.isAlternateScreen);
    if (placements.length === 0) {
      this.releaseCanvasSurface();
      return;
    }

    const hostRect = metrics.hostRoot.getBoundingClientRect();
    const screenRect = metrics.screenEl.getBoundingClientRect();
    const cssWidth = Math.max(0, Math.round(screenRect.width));
    const cssHeight = Math.max(0, Math.round(screenRect.height));
    if (cssWidth === 0 || cssHeight === 0) {
      this.releaseCanvasSurface();
      return;
    }

    const cols = Math.max(1, metrics.cols);
    const rows = Math.max(1, metrics.rows);
    const cellWidth = screenRect.width / cols;
    const cellHeight = screenRect.height / rows;
    const offsetX = Math.round(screenRect.left - hostRect.left);
    const offsetY = Math.round(screenRect.top - hostRect.top);
    const dpr = Math.max(1, window.devicePixelRatio || 1);

    const targetW = Math.round(cssWidth * dpr);
    const targetH = Math.round(cssHeight * dpr);
    if (this.canvasEl.width !== targetW || this.canvasEl.height !== targetH) {
      this.canvasEl.width = targetW;
      this.canvasEl.height = targetH;
    }
    this.canvasEl.style.left = `${offsetX}px`;
    this.canvasEl.style.top = `${offsetY}px`;
    this.canvasEl.style.width = `${cssWidth}px`;
    this.canvasEl.style.height = `${cssHeight}px`;

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    const sorted = placements.slice().sort((a, b) => a.zIndex - b.zIndex);
    for (const p of sorted) {
      const img = this.store.getImage(p.imageId);
      if (!img || !img.bitmap) continue;

      const relRow = p.absRow - metrics.viewportY;
      const bmp = img.bitmap as KittyBitmapLike & ImageBitmap;
      const sx = Math.max(0, Math.min(bmp.width - 1, p.srcX));
      const sy = Math.max(0, Math.min(bmp.height - 1, p.srcY));
      const sw = p.srcWidth > 0 ? Math.min(bmp.width - sx, p.srcWidth) : bmp.width - sx;
      const sh = p.srcHeight > 0 ? Math.min(bmp.height - sy, p.srcHeight) : bmp.height - sy;
      if (sw <= 0 || sh <= 0) continue;

      let dw = p.cols > 0 ? p.cols * cellWidth : sw;
      let dh = p.rows > 0 ? p.rows * cellHeight : sh;
      if (p.cols > 0 && p.rows === 0) {
        dh = (sh / sw) * dw;
      } else if (p.rows > 0 && p.cols === 0) {
        dw = (sw / sh) * dh;
      }

      const dx = p.col * cellWidth + p.offsetX;
      const dy = relRow * cellHeight + p.offsetY;

      // Skip placements completely outside the visible viewport
      if (dx + dw <= 0 || dx >= cssWidth || dy + dh <= 0 || dy >= cssHeight) {
        continue;
      }

      try {
        ctx.drawImage(bmp, sx, sy, sw, sh, dx, dy, dw, dh);
      } catch {
        // Ignore transient bitmap close races during tab switch
      }
    }
  }

  public suspend(): void {
    if (this.disposed) return;
    this.store.suspend();
    this.releaseCanvasSurface();
    this.syncAttributes();
  }

  public async resume(): Promise<void> {
    if (this.disposed) return;
    await this.store.resume();
    this.syncAttributes();
  }

  public clear(): void {
    if (this.disposed) return;
    this.store.clear();
    this.releaseCanvasSurface();
    this.syncAttributes();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.store.dispose();
    this.releaseCanvasSurface();
    this.rootEl.remove();
  }
}
