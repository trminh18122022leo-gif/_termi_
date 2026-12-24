import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseAndValidateCommunityPack,
  TermiCommunityPackSchema,
  type TermiCommunityPack,
} from '@termi/shared';

export interface InstalledCommunityPack {
  pack: TermiCommunityPack;
  sha256: string;
  installedAt: number;
  byteLength: number;
}

export interface CommunityPackPreview {
  ok: boolean;
  pack?: TermiCommunityPack;
  sha256?: string;
  byteLength?: number;
  counts?: {
    themes: number;
    workflows: number;
    cliSpecs: number;
    snippets: number;
    skills: number;
  };
  errors: string[];
  warnings: string[];
}

/**
 * Tier 1 Extensibility — Zero-Code Declarative Community Packs Manager (`.termi-pack.json`).
 * Strictly validates all packs with Zod v4, rejects forbidden executable keys,
 * computes SHA-256 digest before activation, and persists atomically on disk.
 */
export class CommunityPackManager {
  private packs: InstalledCommunityPack[] = [];
  private readonly storagePath: string | null;

  constructor(storagePath?: string) {
    this.storagePath = storagePath ?? null;
    if (this.storagePath) {
      this.load();
    }
  }

  private load(): void {
    if (!this.storagePath || !fs.existsSync(this.storagePath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.storagePath, 'utf8'));
      if (!Array.isArray(raw)) return;
      const valid: InstalledCommunityPack[] = [];
      for (const item of raw) {
        const parsed = TermiCommunityPackSchema.safeParse(item?.pack);
        if (parsed.success && typeof item.sha256 === 'string') {
          valid.push({
            pack: parsed.data,
            sha256: item.sha256,
            installedAt: typeof item.installedAt === 'number' ? item.installedAt : Date.now(),
            byteLength: typeof item.byteLength === 'number' ? item.byteLength : 0,
          });
        }
      }
      this.packs = valid.slice(0, 32);
    } catch {
      this.packs = [];
    }
  }

  private save(): void {
    if (!this.storagePath) return;
    try {
      fs.mkdirSync(path.dirname(this.storagePath), { recursive: true });
      const tmp = `${this.storagePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.packs, null, 2), 'utf8');
      fs.renameSync(tmp, this.storagePath);
    } catch {
      // Non-fatal
    }
  }

  public listPacks(): InstalledCommunityPack[] {
    return this.packs.map((p) => ({ ...p }));
  }

  public previewPack(rawJson: string): CommunityPackPreview {
    const res = parseAndValidateCommunityPack(rawJson);
    if (!res.ok) {
      return { ok: false, errors: res.errors, warnings: res.warnings };
    }
    const buf = Buffer.from(rawJson, 'utf8');
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const p = res.pack;
    return {
      ok: true,
      pack: p,
      sha256,
      byteLength: buf.byteLength,
      counts: {
        themes: p.themes?.length ?? 0,
        workflows: p.workflows?.length ?? 0,
        cliSpecs: p.cliSpecs?.length ?? 0,
        snippets: p.snippets?.length ?? 0,
        skills: p.skills?.length ?? 0,
      },
      errors: [],
      warnings: res.warnings,
    };
  }

  public installPack(rawJson: string): {
    ok: boolean;
    installed?: InstalledCommunityPack;
    errors: string[];
    warnings: string[];
  } {
    const preview = this.previewPack(rawJson);
    if (!preview.ok || !preview.pack || !preview.sha256) {
      return { ok: false, errors: preview.errors, warnings: preview.warnings };
    }

    const entry: InstalledCommunityPack = {
      pack: preview.pack,
      sha256: preview.sha256,
      installedAt: Date.now(),
      byteLength: preview.byteLength ?? Buffer.byteLength(rawJson, 'utf8'),
    };
    this.packs = [entry, ...this.packs.filter((item) => item.pack.id !== preview.pack!.id)].slice(0, 32);
    this.save();
    return { ok: true, installed: entry, errors: [], warnings: preview.warnings };
  }

  public uninstallPack(id: string): { ok: boolean; packs: InstalledCommunityPack[] } {
    const before = this.packs.length;
    this.packs = this.packs.filter((p) => p.pack.id !== id);
    if (this.packs.length !== before) {
      this.save();
      return { ok: true, packs: this.listPacks() };
    }
    return { ok: false, packs: this.listPacks() };
  }

  public exportPack(id: string): { ok: boolean; json?: string; sha256?: string } {
    const found = this.packs.find((p) => p.pack.id === id);
    if (!found) return { ok: false };
    const json = JSON.stringify(found.pack, null, 2);
    return { ok: true, json, sha256: found.sha256 };
  }
}
