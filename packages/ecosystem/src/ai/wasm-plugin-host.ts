import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import {
  WasmPluginManifestSchema,
  type WasmPluginCapability,
  type WasmPluginManifest,
} from '@termi/shared';
import { BUILTIN_WASM_PLUGINS } from './builtin-wasm-plugins.js';

// Node-scoped minimal WebAssembly typing (keeps packages/ecosystem free of browser DOM globals)
interface WasmModuleImportDescriptor {
  module: string;
  name: string;
  kind: string;
}
interface WasmModuleInstance {
  readonly __brand?: 'WasmModule';
}
interface WasmGlobalApi {
  validate(bytes: Uint8Array): boolean;
  Module: {
    new (bytes: Uint8Array): WasmModuleInstance;
    imports(moduleObject: WasmModuleInstance): WasmModuleImportDescriptor[];
  };
}
const wasmApi = (globalThis as unknown as { WebAssembly: WasmGlobalApi }).WebAssembly;

export interface WasmPluginStatus {
  manifest: WasmPluginManifest;
  sha256: string;
  approved: boolean;
  approvedCapabilities: WasmPluginCapability[];
  verifiedValidWasm: boolean;
}

export interface WasmExecutionResult {
  ok: boolean;
  pluginId: string;
  value?: number;
  summary?: string;
  elapsedMs: number;
  terminatedByTimeout?: boolean;
  error?: string;
}

const MAX_WASM_BYTES = 2 * 1024 * 1024;
const ALLOWED_HOST_IMPORTS = new Map<string, WasmPluginCapability>([
  ['termi.status_read', 'read_status_bar'],
  ['termi.palette_register', 'register_command_palette_action'],
  ['termi.intellisense_emit', 'provide_intellisense_items'],
  ['termi.block_format', 'format_block_output'],
]);

const SANDBOX_WORKER_CODE = `
const { parentPort, workerData } = require('node:worker_threads');
(async () => {
  try {
    const bytes = new Uint8Array(workerData.wasmBytes);
    const mod = await WebAssembly.compile(bytes);
    const inst = await WebAssembly.instantiate(mod, {});
    const fn = inst.exports[workerData.exportName];
    if (typeof fn !== 'function') {
      parentPort.postMessage({ ok: false, error: 'Exported function not found: ' + workerData.exportName });
      return;
    }
    if (workerData.inputText !== undefined) {
      const mem = inst.exports.memory;
      if (!(mem instanceof WebAssembly.Memory)) {
        parentPort.postMessage({ ok: false, error: 'WASM module does not export linear memory.' });
        return;
      }
      const enc = new TextEncoder().encode(String(workerData.inputText));
      const view = new Uint8Array(mem.buffer);
      if (enc.byteLength > view.byteLength) {
        parentPort.postMessage({ ok: false, error: 'Input exceeds bounded WASM linear memory.' });
        return;
      }
      view.set(enc, 0);
      const val = fn(0, enc.byteLength);
      parentPort.postMessage({ ok: true, value: Number(val) });
    } else {
      const args = Array.isArray(workerData.args) ? workerData.args.map(Number) : [];
      const val = fn(...args);
      parentPort.postMessage({ ok: true, value: Number(val) });
    }
  } catch (err) {
    parentPort.postMessage({ ok: false, error: err && err.message ? err.message : String(err) });
  }
})();
`;

/**
 * Tier 2 Extensibility — Capability-Gated WebAssembly (WASM) Sandbox Plugin Host.
 *
 * Security invariants (inspired by Zellij; strictly rejects Tabby/Hyper JS eval):
 * - ZERO arbitrary JS execution; plugins MUST be valid WebAssembly binaries.
 * - Pre-validates module size (<= 2 MB), declared memory limits (<= 16 MB),
 *   and strictly rejects any host import not in the user-approved capability table.
 * - Every execution runs in an isolated Worker thread with bounded V8 heap
 *   (`maxOldGenerationSizeMb: 32`) and hard `worker.terminate()` timeout.
 * - Plugins cannot run until the user explicitly approves their declared capabilities.
 */
export class WasmPluginHost {
  private approvals = new Map<string, WasmPluginCapability[]>();
  private readonly storagePath: string | null;

  constructor(storagePath?: string) {
    this.storagePath = storagePath ?? null;
    if (this.storagePath) {
      this.loadApprovals();
    }
  }

  private loadApprovals(): void {
    if (!this.storagePath || !fs.existsSync(this.storagePath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.storagePath, 'utf8'));
      if (raw && typeof raw === 'object') {
        for (const [k, v] of Object.entries(raw)) {
          if (Array.isArray(v)) {
            this.approvals.set(k, v.filter((c): c is WasmPluginCapability => typeof c === 'string'));
          }
        }
      }
    } catch {
      this.approvals.clear();
    }
  }

  private saveApprovals(): void {
    if (!this.storagePath) return;
    try {
      fs.mkdirSync(path.dirname(this.storagePath), { recursive: true });
      const obj = Object.fromEntries(this.approvals.entries());
      const tmp = `${this.storagePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
      fs.renameSync(tmp, this.storagePath);
    } catch {
      // Non-fatal
    }
  }

  public listPlugins(): WasmPluginStatus[] {
    return BUILTIN_WASM_PLUGINS.map((def) => {
      const bin = def.getBinary();
      const sha256 = crypto.createHash('sha256').update(bin).digest('hex');
      const approvedCaps = this.approvals.get(def.manifest.id) ?? [];
      const approved = def.manifest.capabilities.every((c) => approvedCaps.includes(c));
      return {
        manifest: def.manifest,
        sha256,
        approved,
        approvedCapabilities: approvedCaps,
        verifiedValidWasm: wasmApi.validate(bin),
      };
    });
  }

  public approvePlugin(pluginId: string): { ok: boolean; plugins: WasmPluginStatus[] } {
    const def = BUILTIN_WASM_PLUGINS.find((p) => p.manifest.id === pluginId);
    if (!def) return { ok: false, plugins: this.listPlugins() };
    this.approvals.set(pluginId, [...def.manifest.capabilities]);
    this.saveApprovals();
    return { ok: true, plugins: this.listPlugins() };
  }

  public revokePlugin(pluginId: string): { ok: boolean; plugins: WasmPluginStatus[] } {
    this.approvals.delete(pluginId);
    this.saveApprovals();
    return { ok: true, plugins: this.listPlugins() };
  }

  /**
   * Static safety inspection of a raw WebAssembly binary BEFORE spawning a sandbox Worker.
   * Rejects oversized binaries, undeclared/forbidden host imports, and declared memory > maxPages.
   */
  public inspectWasmBinary(
    wasmBytes: Uint8Array,
    manifest: WasmPluginManifest
  ): { ok: true } | { ok: false; error: string } {
    const mRes = WasmPluginManifestSchema.safeParse(manifest);
    if (!mRes.success) {
      return { ok: false, error: 'Invalid WASM plugin manifest.' };
    }
    if (wasmBytes.byteLength === 0 || wasmBytes.byteLength > MAX_WASM_BYTES) {
      return { ok: false, error: `WASM binary size must be between 1 and ${MAX_WASM_BYTES} bytes.` };
    }
    if (!wasmApi.validate(wasmBytes)) {
      return { ok: false, error: 'Invalid WebAssembly binary format.' };
    }

    // Check declared memory initial pages via binary section 5 parsing
    const memPages = readWasmDeclaredInitialMemoryPages(wasmBytes);
    if (memPages !== null && memPages > mRes.data.maxMemoryPages) {
      return {
        ok: false,
        error: `WASM module requests ${memPages} memory pages (${memPages * 64} KB), exceeding limit of ${mRes.data.maxMemoryPages} pages.`,
      };
    }

    // Strictly reject any undeclared or disallowed host import
    let mod: WasmModuleInstance;
    try {
      mod = new wasmApi.Module(Buffer.from(wasmBytes));
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'WASM compilation rejected.' };
    }
    const imports = wasmApi.Module.imports(mod);
    for (const imp of imports) {
      const key = `${imp.module}.${imp.name}`;
      const requiredCap = ALLOWED_HOST_IMPORTS.get(key);
      if (!requiredCap || !mRes.data.capabilities.includes(requiredCap)) {
        return {
          ok: false,
          error: `Blocked undeclared host import "${key}" inside WASM plugin "${mRes.data.id}".`,
        };
      }
    }

    return { ok: true };
  }

  public async executeSandboxed(params: {
    manifest: WasmPluginManifest;
    wasmBytes: Uint8Array;
    exportName: string;
    args?: number[];
    inputText?: string;
    skipApprovalCheck?: boolean;
  }): Promise<WasmExecutionResult> {
    const startedAt = Date.now();
    const { manifest, wasmBytes } = params;

    if (!params.skipApprovalCheck) {
      const approvedCaps = this.approvals.get(manifest.id) ?? [];
      if (!manifest.capabilities.every((c) => approvedCaps.includes(c))) {
        return {
          ok: false,
          pluginId: manifest.id,
          elapsedMs: Date.now() - startedAt,
          error: `Plugin "${manifest.name}" requires explicit user permission approval before execution.`,
        };
      }
    }

    const inspect = this.inspectWasmBinary(wasmBytes, manifest);
    if (!inspect.ok) {
      return {
        ok: false,
        pluginId: manifest.id,
        elapsedMs: Date.now() - startedAt,
        error: inspect.error,
      };
    }

    const timeoutMs = Math.max(50, Math.min(1000, manifest.timeoutMs ?? 250));

    return new Promise<WasmExecutionResult>((resolve) => {
      let settled = false;
      const worker = new Worker(SANDBOX_WORKER_CODE, {
        eval: true,
        workerData: {
          wasmBytes: Buffer.from(wasmBytes),
          exportName: params.exportName,
          args: params.args,
          inputText: params.inputText,
        },
        resourceLimits: {
          maxOldGenerationSizeMb: 32,
          maxYoungGenerationSizeMb: 8,
        },
      });

      const finish = (res: WasmExecutionResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        void worker.terminate();
        resolve(res);
      };

      const timer = setTimeout(() => {
        finish({
          ok: false,
          pluginId: manifest.id,
          elapsedMs: Date.now() - startedAt,
          terminatedByTimeout: true,
          error: `WASM sandbox terminated after ${timeoutMs}ms timeout (infinite loop / hang protection).`,
        });
      }, timeoutMs);

      worker.on('message', (msg: { ok: boolean; value?: number; error?: string }) => {
        finish({
          ok: msg.ok,
          pluginId: manifest.id,
          value: msg.value,
          elapsedMs: Date.now() - startedAt,
          error: msg.error,
        });
      });

      worker.on('error', (err) => {
        finish({
          ok: false,
          pluginId: manifest.id,
          elapsedMs: Date.now() - startedAt,
          error: err.message,
        });
      });

      worker.on('exit', (code) => {
        if (!settled) {
          finish({
            ok: false,
            pluginId: manifest.id,
            elapsedMs: Date.now() - startedAt,
            error: `WASM sandbox worker exited unexpectedly (code ${code}).`,
          });
        }
      });
    });
  }

  public async runBuiltinPlugin(
    pluginId: string,
    payload?: { inputText?: string; activeTabs?: number; lastExitCode?: number; failedBlocks?: number }
  ): Promise<WasmExecutionResult> {
    const def = BUILTIN_WASM_PLUGINS.find((p) => p.manifest.id === pluginId);
    if (!def) {
      return { ok: false, pluginId, elapsedMs: 0, error: `Unknown built-in plugin: ${pluginId}` };
    }
    const bin = def.getBinary();

    if (pluginId === 'termi.wasm.json-log-formatter') {
      const sample = payload?.inputText ?? '{\n  "status": "ok",\n  "service": "termi"\n}';
      const res = await this.executeSandboxed({
        manifest: def.manifest,
        wasmBytes: bin,
        exportName: 'count_lines',
        inputText: sample,
      });
      return res.ok
        ? { ...res, summary: `Analyzed ${res.value} structured line(s) in WASM linear memory (${res.elapsedMs} ms)` }
        : res;
    }

    const res = await this.executeSandboxed({
      manifest: def.manifest,
      wasmBytes: bin,
      exportName: 'health_score',
      args: [payload?.activeTabs ?? 1, payload?.lastExitCode ?? 0, payload?.failedBlocks ?? 0],
    });
    return res.ok
      ? { ...res, summary: `Session Health Score: ${res.value}/100 (computed inside WASM sandbox, ${res.elapsedMs} ms)` }
      : res;
  }
}

function readUleb(bytes: Uint8Array, offset: number): { value: number; next: number } {
  let result = 0;
  let shift = 0;
  let pos = offset;
  while (pos < bytes.length) {
    const byte = bytes[pos++];
    result |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7;
  }
  return { value: result >>> 0, next: pos };
}

function readWasmDeclaredInitialMemoryPages(bytes: Uint8Array): number | null {
  if (bytes.length < 8) return null;
  let pos = 8; // Skip magic + version
  while (pos < bytes.length) {
    const secId = bytes[pos++];
    const lenInfo = readUleb(bytes, pos);
    pos = lenInfo.next;
    const secEnd = pos + lenInfo.value;
    if (secEnd > bytes.length) return null;
    if (secId === 5) {
      // Memory section
      const countInfo = readUleb(bytes, pos);
      if (countInfo.value === 0) return 0;
      let p = countInfo.next;
      const flags = bytes[p++];
      void flags;
      const minInfo = readUleb(bytes, p);
      return minInfo.value;
    }
    pos = secEnd;
  }
  return null;
}
