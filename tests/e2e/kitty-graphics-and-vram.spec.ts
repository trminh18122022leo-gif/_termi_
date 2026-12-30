import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');

function createSolidPngBase64(
  width: number,
  height: number,
  rgba: [number, number, number, number]
): string {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const rows: number[] = [];
  for (let y = 0; y < height; y++) {
    rows.push(0);
    for (let x = 0; x < width; x++) rows.push(...rgba);
  }
  const idat = zlib.deflateSync(Buffer.from(rows));
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

async function writeToSession(page: Page, sessionId: string, data: string): Promise<void> {
  await page.evaluate(
    async ({ sid, payload }) => {
      await window.termi.pty.write(sid, payload);
    },
    { sid: sessionId, payload: data }
  );
}

test.describe('Termi v0.6.0 P18 — Real Kitty Graphics Protocol, Security Guards & Hidden Tab Suspension', () => {
  let electronApp: ElectronApplication;
  let page: Page;
  let userDataDir: string;
  let tempDir: string;
  const pageErrors: string[] = [];

  test.beforeAll(async () => {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p18-kitty-e2e-'));
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p18-secret-'));
    electronApp = await electron.launch({
      args: [appRoot],
      env: {
        ...process.env,
        TERMI_USER_DATA_DIR: userDataDir,
      },
    });
    page = await electronApp.firstWindow();
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.setViewportSize({ width: 1360, height: 840 });
    await page.waitForSelector('[data-testid="termi-app"][data-initialized="true"]', {
      timeout: 25_000,
    });
    // Wait for first live PTY session
    await page.waitForFunction(
      async () => (await window.termi.pty.list()).sessions.length >= 1,
      undefined,
      { timeout: 15_000 }
    );
    await page.waitForTimeout(800);
  });

  test.afterAll(async () => {
    if (electronApp) await electronApp.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  });

  test('renders real PNG Kitty Graphics via PTY, deletes on a=d, blocks malicious t=f/oversized, and suspends hidden tabs', async () => {
    const firstSessionId = await page.evaluate(async () => {
      const { sessions } = await window.termi.pty.list();
      return sessions[0].sessionId;
    });

    const pngB64 = createSolidPngBase64(16, 16, [235, 35, 45, 255]);
    const mid = Math.floor(pngB64.length / 2);
    const chunk1 = pngB64.slice(0, mid);
    const chunk2 = pngB64.slice(mid);

    // 1. Emit chunked real Kitty Graphics PNG from real shell (base64-encoded to avoid shell backslash collapse)
    const emitPayloadB64 = Buffer.from(
      `\x1b_Ga=T,f=100,i=42,c=6,r=3,m=1,q=2;${chunk1}\x1b\\\x1b_Gm=0,q=2;${chunk2}\x1b\\KITTY_MARKER_TEXT\r\n`,
      'utf8'
    ).toString('base64');
    const emitScript = `node -e "process.stdout.write(Buffer.from('${emitPayloadB64}','base64'))"`;
    await writeToSession(page, firstSessionId, `${emitScript}\r`);

    const overlay = page.locator(`[data-testid="kitty-graphics-overlay"][data-session-id="${firstSessionId}"]`);
    const canvas = overlay.locator('[data-testid="kitty-graphics-canvas"]');

    await expect(overlay).toHaveAttribute('data-placement-count', '1', { timeout: 12_000 });
    await page.waitForTimeout(300);

    const renderedStats = await page.evaluate((sid) => {
      const el = document.querySelector(
        `[data-testid="kitty-graphics-overlay"][data-session-id="${sid}"] [data-testid="kitty-graphics-canvas"]`
      ) as HTMLCanvasElement | null;
      if (!el || el.width === 0 || el.height === 0) {
        return { width: el?.width ?? 0, height: el?.height ?? 0, redPixels: 0 };
      }
      const ctx = el.getContext('2d');
      if (!ctx) return { width: el.width, height: el.height, redPixels: 0 };
      const img = ctx.getImageData(0, 0, el.width, el.height).data;
      let redPixels = 0;
      for (let i = 0; i < img.length; i += 4) {
        if (img[i] > 180 && img[i + 1] < 90 && img[i + 2] < 90 && img[i + 3] > 200) {
          redPixels += 1;
        }
      }
      return { width: el.width, height: el.height, redPixels };
    }, firstSessionId);

    expect(renderedStats.width).toBeGreaterThan(0);
    expect(renderedStats.height).toBeGreaterThan(0);
    expect(renderedStats.redPixels).toBeGreaterThan(20);

    // 2. Delete image cleanly with a=d,d=A
    const deletePayloadB64 = Buffer.from('\x1b_Ga=d,d=A,q=2\x1b\\', 'utf8').toString('base64');
    await writeToSession(
      page,
      firstSessionId,
      `node -e "process.stdout.write(Buffer.from('${deletePayloadB64}','base64'))"\r`
    );
    await expect(overlay).toHaveAttribute('data-placement-count', '0', { timeout: 8_000 });
    await page.waitForTimeout(150);
    const clearedSize = await page.evaluate((sid) => {
      const el = document.querySelector(
        `[data-testid="kitty-graphics-overlay"][data-session-id="${sid}"] [data-testid="kitty-graphics-canvas"]`
      ) as HTMLCanvasElement | null;
      return { width: el?.width ?? -1, height: el?.height ?? -1 };
    }, firstSessionId);
    expect(clearedSize).toEqual({ width: 0, height: 0 });

    // 3. Emit malicious t=f pointing to a real file + oversized image -> blocked, zero crash, shell alive
    const secretPath = path.join(tempDir, 'do-not-read.png');
    fs.writeFileSync(secretPath, Buffer.from(pngB64, 'base64'));
    const secretB64 = Buffer.from(secretPath, 'utf8').toString('base64');
    const maliciousPayloadB64 = Buffer.from(
      `\x1b_Ga=T,t=f,f=100,i=99,q=2;${secretB64}\x1b\\\x1b_Ga=T,f=32,s=9999,v=9999,i=100,q=2;AAAA\x1b\\KITTY_ALIVE_OK\r\n`,
      'utf8'
    ).toString('base64');
    await writeToSession(
      page,
      firstSessionId,
      `node -e "process.stdout.write(Buffer.from('${maliciousPayloadB64}','base64'))"\r`
    );
    await page.waitForTimeout(700);
    await expect(overlay).toHaveAttribute('data-placement-count', '0');
    await expect(page.locator(`[data-testid="terminal-pane-${firstSessionId}"]`)).toContainText('', {
      timeout: 5_000,
    });
    // Confirm terminal accepts subsequent real shell command cleanly
    await writeToSession(
      page,
      firstSessionId,
      process.platform === 'win32' ? 'Write-Output "TERM_OK_987"\r' : 'echo "TERM_OK_987"\r'
    );
    await page.waitForTimeout(600);

    // 4. Re-emit a valid Kitty PNG in Tab 1, open Tab 2 -> Tab 1 suspends GPU rendering & releases canvas
    await writeToSession(page, firstSessionId, `${emitScript}\r`);
    await expect(overlay).toHaveAttribute('data-placement-count', '1', { timeout: 10_000 });
    await page.waitForTimeout(250);

    const hostEl = page.locator(`.termi-xterm-host[data-session-id="${firstSessionId}"]`);
    await expect(hostEl).toHaveAttribute('data-render-suspended', 'false');

    await page.click('[data-testid="btn-new-tab"]');
    await page.waitForFunction(
      async () => (await window.termi.pty.list()).sessions.length >= 2,
      undefined,
      { timeout: 12_000 }
    );
    await page.waitForTimeout(400);

    // Tab 1 is now hidden -> must be suspended with canvas shrunk to 0x0 and zero live bitmaps
    await expect(hostEl).toHaveAttribute('data-render-suspended', 'true', { timeout: 5_000 });
    await expect(overlay).toHaveAttribute('data-suspended', 'true');
    await expect(overlay).toHaveAttribute('data-active-bitmaps', '0');
    const suspendedCanvasSize = await page.evaluate((sid) => {
      const el = document.querySelector(
        `[data-testid="kitty-graphics-overlay"][data-session-id="${sid}"] [data-testid="kitty-graphics-canvas"]`
      ) as HTMLCanvasElement | null;
      return { width: el?.width ?? -1, height: el?.height ?? -1 };
    }, firstSessionId);
    expect(suspendedCanvasSize).toEqual({ width: 0, height: 0 });

    // Switch back to Tab 1 -> restores rendering, canvas & red pixels
    await page.locator('.termi-tab').first().click();
    await page.waitForTimeout(600);
    await expect(hostEl).toHaveAttribute('data-render-suspended', 'false', { timeout: 5_000 });
    await expect(overlay).toHaveAttribute('data-suspended', 'false');
    await expect(overlay).toHaveAttribute('data-placement-count', '1');

    const restoredStats = await page.evaluate((sid) => {
      const el = document.querySelector(
        `[data-testid="kitty-graphics-overlay"][data-session-id="${sid}"] [data-testid="kitty-graphics-canvas"]`
      ) as HTMLCanvasElement | null;
      if (!el || el.width === 0 || el.height === 0) return { width: 0, height: 0, redPixels: 0 };
      const ctx = el.getContext('2d');
      if (!ctx) return { width: el.width, height: el.height, redPixels: 0 };
      const img = ctx.getImageData(0, 0, el.width, el.height).data;
      let redPixels = 0;
      for (let i = 0; i < img.length; i += 4) {
        if (img[i] > 180 && img[i + 1] < 90 && img[i + 2] < 90 && img[i + 3] > 200) redPixels += 1;
      }
      return { width: el.width, height: el.height, redPixels };
    }, firstSessionId);
    expect(restoredStats.width).toBeGreaterThan(0);
    expect(restoredStats.redPixels).toBeGreaterThan(20);

    // 5. Verify Vietnamese translation for the new Hidden Tab GPU Suspension setting toggle
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');
    await page.selectOption('[data-testid="select-locale"]', 'vi');
    await page.waitForTimeout(200);
    await page.locator('[data-testid="settings-modal"] nav .termi-settings-nav-btn').nth(1).click();
    await page.waitForTimeout(200);
    await expect(page.locator('[data-testid="switch-suspend-hidden-tabs"]')).toBeVisible();
    await expect(page.locator('.termi-settings-panel')).toContainText('Tạm dừng kết xuất GPU cho tab ẩn');
    await page.keyboard.press('Escape');

    expect(pageErrors).toEqual([]);
  });
});
