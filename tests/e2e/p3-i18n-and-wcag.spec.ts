import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');

const LEAKED_ENGLISH_RE = new RegExp(
  [
    'Scrollback Buffer',
    'Right-Click Behavior',
    'Font Size \\(',
    'Per-Profile Overrides',
    'Display Name',
    'Starting Directory Override',
    'Color Scheme Override',
    'Default Tab Accent Color',
    'Font Size Override',
    'Custom Background Image',
    'Reset Profile Overrides',
    'Reset Defaults',
    'Keybinding Conflict Detected',
    'Press shortcut',
    '\\bUnbound\\b',
    'Completion Engine Mode',
    'UI & Suggestion Controls',
    'Completion Popup',
    'Inline Ghost Text',
    'Parameter Documentation',
    'Project & Git Context',
    'Local Command History',
    'Local History Storage',
    'Clear History',
    'Engine Telemetry',
    'Queries \\(Cached\\)',
    'p50 Latency',
    'p95 Latency',
    'Renderer Isolation',
    'OS Credential Protection',
    'Telemetry & History Upload',
    'Auto-Update:',
    'Trusted release source',
    'MSIX Identity',
    'Window Ready',
    'Process Tree RAM',
    'Active PTYs',
    'Bytes streamed',
    'Backpressure pauses',
    'Owned PIDs',
    'ConPTY Runtime',
    'Two-Tier Secure Extensibility',
    'Declarative Community Packs',
    'Validate & Compute SHA-256',
    'Install Validated Pack',
    'Capability-Gated WASM Sandbox Plugins',
    'Approve Permissions',
    'Test in Sandbox',
    'Approval Required',
    'Choose Media',
    'Rollback Pack',
    'Hold Alt to compare',
    'Comparing previous theme',
    'Opaque \\(Default\\)',
    'System Default',
    'Start Fresh',
    'Restore Layout, Profiles & CWDs',
    'Restore Layout \\+ Redacted Scrollback',
    'Follow Global Theme',
    'Leave blank to start in',
    'Sandboxed WebAssembly',
    'JSON/Log Line Analyzer',
    'Session Health Telemetry',
  ].join('|'),
  'i'
);

test.describe('Termi P3 — Full Vietnamese Settings Audit & Above-the-Fold WCAG/APCA/CVD Card', () => {
  let electronApp: ElectronApplication;
  let page: Page;
  let userDataDir: string;
  const pageErrors: string[] = [];

  test.beforeAll(async () => {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p3-e2e-'));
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
      timeout: 20_000,
    });
    await page.waitForTimeout(900);
  });

  test.afterAll(async () => {
    if (electronApp) await electronApp.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  });

  test('renders WCAG/APCA/CVD card above the fold and 0 leaked English across all 8 Settings tabs in vi', async () => {
    await page.click('[data-testid="btn-settings"]');
    await page.waitForSelector('[data-testid="settings-modal"]');

    const assertCardInViewport = async (label: string) => {
      const check = await page.evaluate(() => {
        const panel = document.querySelector('.termi-settings-panel');
        const card = document.querySelector('[data-testid="wcag-apca-cvd-card"]');
        const ids = [
          'studio-contrast-badge',
          'studio-apca-badge',
          'select-cvd-sim',
          'cvd-preview-strip',
        ];
        if (!panel || !card) {
          return { ok: false, reason: 'missing panel or card', scrollTop: -1, items: [] };
        }
        const pRect = panel.getBoundingClientRect();
        const items = ids.map((id) => {
          const el = document.querySelector(`[data-testid="${id}"]`);
          if (!el) return { id, ok: false, top: 0, bottom: 0 };
          const r = el.getBoundingClientRect();
          return {
            id,
            ok: r.top >= pRect.top - 1 && r.bottom <= pRect.bottom + 1,
            top: Math.round(r.top - pRect.top),
            bottom: Math.round(r.bottom - pRect.top),
            panelHeight: Math.round(pRect.height),
          };
        });
        return {
          ok: panel.scrollTop === 0 && items.every((i) => i.ok),
          scrollTop: panel.scrollTop,
          items,
        };
      });
      expect(check, `WCAG/APCA/CVD above-the-fold check (${label})`).toMatchObject({
        ok: true,
        scrollTop: 0,
      });
    };

    // 1. Verify EN above-the-fold at 1360x840 with scrollTop === 0
    await assertCardInViewport('en@1360x840');

    // 2. Switch to Vietnamese and re-verify above-the-fold + BG chip contrast
    await page.selectOption('[data-testid="select-locale"]', 'vi');
    await page.waitForTimeout(200);
    await assertCardInViewport('vi@1360x840');

    const bgChipContrast = await page.evaluate(() => {
      const chip = document.querySelector('[data-testid="cvd-preview-strip"] .termi-cvd-chip');
      if (!chip) return { ok: false, color: '', backgroundColor: '' };
      const cs = getComputedStyle(chip);
      return {
        ok: cs.color !== cs.backgroundColor,
        color: cs.color,
        backgroundColor: cs.backgroundColor,
      };
    });
    expect(bgChipContrast, 'CVD BG chip text must contrast against background').toMatchObject({
      ok: true,
    });

    // 3. Scan ALL 8 Settings tabs in locale=vi for zero leaked English strings
    const navButtons = page.locator('[data-testid="settings-modal"] nav .termi-settings-nav-btn');
    const tabCount = await navButtons.count();
    expect(tabCount).toBe(8);

    const leaks: string[] = [];
    for (let i = 0; i < tabCount; i++) {
      await navButtons.nth(i).click();
      await page.waitForTimeout(180);

      const snapshot = await page.evaluate(() => {
        const modal = document.querySelector('[data-testid="settings-modal"]');
        const panel = document.querySelector('.termi-settings-panel');
        if (!panel || !modal) {
          return {
            text: '',
            options: [] as string[],
            placeholders: [] as string[],
            ariaLabels: [] as string[],
            titles: [] as string[],
          };
        }
        const clone = panel.cloneNode(true) as HTMLElement;
        clone.querySelectorAll('code, textarea').forEach((el) => el.remove());
        const options = Array.from(panel.querySelectorAll('select option')).map(
          (o) => (o as HTMLOptionElement).textContent?.trim() ?? ''
        );
        const placeholders = Array.from(modal.querySelectorAll('input[placeholder], textarea[placeholder]')).map(
          (el) => el.getAttribute('placeholder') ?? ''
        );
        const ariaLabels = Array.from(modal.querySelectorAll('[aria-label]')).map(
          (el) => el.getAttribute('aria-label') ?? ''
        );
        const titles = Array.from(modal.querySelectorAll('[title]')).map(
          (el) => el.getAttribute('title') ?? ''
        );
        return {
          text: clone.textContent ?? '',
          options,
          placeholders,
          ariaLabels,
          titles,
        };
      });

      const tabLabel = (await navButtons.nth(i).textContent())?.trim() ?? `tab-${i}`;
      const textMatch = snapshot.text.match(LEAKED_ENGLISH_RE);
      if (textMatch) leaks.push(`[${tabLabel}] text leaked "${textMatch[0]}"`);

      for (const opt of snapshot.options) {
        const optMatch = opt.match(LEAKED_ENGLISH_RE);
        if (optMatch) leaks.push(`[${tabLabel}] option "${opt}" leaked "${optMatch[0]}"`);
      }

      const techAllowRe =
        /^(?:https?:\/\/.*|~|\/[^\s]*|[A-Za-z]:\\.*|ConPTY|WebGL2|WASM|SSH|SFTP|WCAG|APCA|CVD|OKLCH|Git|PowerShell|CMD|WSL|JSON|SHA-256|HTTPS|CLI|VT|OSC|CSI|HKCU|PATH|MSIX|Termi|Windows|Explorer|Mica|Acrylic|Tabbed|CRT|Sixel|iTerm2|Kitty|Quake|IntelliSense|PSReadLine|Settings JSON|Ctrl|Shift|Alt|\s|[0-9().,:/+\-–—_])*$/;

      const auditAttrList = (kind: string, values: string[]) => {
        for (const val of values) {
          const trimmed = val.trim();
          if (!trimmed) continue;
          const m = trimmed.match(LEAKED_ENGLISH_RE);
          if (m) {
            leaks.push(`[${tabLabel}] ${kind} "${trimmed}" leaked "${m[0]}"`);
            continue;
          }
          // Flag pure-ASCII multi-word English sentences/labels lacking Vietnamese diacritics
          const hasVietnamese = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]/.test(
            trimmed
          );
          if (!hasVietnamese && !techAllowRe.test(trimmed)) {
            leaks.push(`[${tabLabel}] ${kind} untranslated ASCII "${trimmed}"`);
          }
        }
      };

      auditAttrList('placeholder', snapshot.placeholders);
      auditAttrList('aria-label', snapshot.ariaLabels);
      auditAttrList('title', snapshot.titles);

      if (i === 1) {
        // Terminal & Startup tab: explicitly verify Scrollback Buffer & Right-Click Behavior in Vietnamese
        await expect(page.locator('.termi-settings-panel')).toContainText('Bộ đệm cuộn ngược');
        await expect(page.locator('.termi-settings-panel')).toContainText('Hành vi chuột phải');
      }
      if (i === 7) {
        // Packs & WASM tab: verify built-in WASM plugin names & descriptions are localized in Vietnamese
        await page.waitForSelector('[data-testid="tier2-wasm-section"]');
        await expect(page.locator('[data-testid="tier2-wasm-section"]')).toContainText(
          'Bộ phân tích dòng JSON/Log (WASM)'
        );
        await expect(page.locator('[data-testid="tier2-wasm-section"]')).toContainText(
          'Đo sức khỏe phiên làm việc (WASM)'
        );
      }
    }

    expect(leaks).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
