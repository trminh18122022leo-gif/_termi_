import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import {
  TERMI_SDK_HOST_IMPORT_PERMISSIONS,
  WasmPluginManifestSchema,
  type TermiPackPermission,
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

export type WasmExecutionErrorCode =
  | 'PERMISSION_DENIED'
  | 'TIMEOUT'
  | 'MEMORY_LIMIT'
  | 'INVALID_WASM'
  | 'EXECUTION_ERROR';

export interface WasmExecutionResult {
  ok: boolean;
  pluginId: string;
  value?: number;
  summary?: string;
  elapsedMs: number;
  terminatedByTimeout?: boolean;
  error?: string;
  errorCode?: WasmExecutionErrorCode;
  blockedImport?: string;
  requiredPermission?: TermiPackPermission;
  metrics?: number[];
  transformedValues?: number[];
}

export interface WasmSecurityAuditEvent {
  timestamp: number;
  pluginId: string;
  code: 'PERMISSION_DENIED' | 'TIMEOUT' | 'MEMORY_LIMIT' | 'INVALID_WASM';
  detail: string;
  attemptedImport?: string;
  requiredPermission?: string;
}

export interface SdkWasmExecutionContext {
  terminalOutput?: string;
  workspaceName?: string;
}

const MAX_WASM_BYTES = 2 * 1024 * 1024;
const MAX_SECURITY_EVENTS = 100;
const ALLOWED_HOST_IMPORTS = new Map<string, WasmPluginCapability>([
  ['termi.status_read', 'read_status_bar'],
  ['termi.palette_register', 'register_command_palette_action'],
  ['termi.intellisense_emit', 'provide_intellisense_items'],
  ['termi.block_format', 'format_block_output'],
]);

const SANDBOX_WORKER_CODE = `
const { parentPort, workerData } = require('node:worker_threads');
function fnv1a32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
(async () => {
  try {
    const bytes = new Uint8Array(workerData.wasmBytes);
    const mod = await WebAssembly.compile(bytes);
    let importObject = {};
    const metrics = [];
    const transformedValues = [];
    if (workerData.sdkMode) {
      const approved = new Set(Array.isArray(workerData.approvedPermissions) ? workerData.approvedPermissions : []);
      const ctx = workerData.context || {};
      const requirePerm = (perm, fnName) => {
        if (!approved.has(perm)) {
          const err = new Error('PERMISSION_DENIED: host import "termi.' + fnName + '" requires permission "' + perm + '".');
          err.code = 'PERMISSION_DENIED';
          throw err;
        }
      };
      importObject = {
        termi: {
          log_metric: (v) => {
            requirePerm('wasm.execute', 'log_metric');
            if (metrics.length < 32) metrics.push(Number(v));
          },
          read_output_len: () => {
            requirePerm('terminal.read_output', 'read_output_len');
            return new TextEncoder().encode(String(ctx.terminalOutput || '')).byteLength;
          },
          transform_line_emit: (v) => {
            requirePerm('terminal.transform_line', 'transform_line_emit');
            if (transformedValues.length < 32) transformedValues.push(Number(v));
          },
          read_workspace_hash: () => {
            requirePerm('workspace.read_metadata', 'read_workspace_hash');
            return fnv1a32(String(ctx.workspaceName || ''));
          },
        },
      };
    }
    const inst = await WebAssembly.instantiate(mod, importObject);
    const fn = inst.exports[workerData.exportName];
    if (typeof fn !== 'function') {
      parentPort.postMessage({ ok: false, errorCode: 'EXECUTION_ERROR', error: 'Exported function not found: ' + workerData.exportName });
      return;
    }
    if (workerData.inputText !== undefined) {
      const mem = inst.exports.memory;
      if (!(mem instanceof WebAssembly.Memory)) {
        parentPort.postMessage({ ok: false, errorCode: 'INVALID_WASM', error: 'WASM module does not export linear memory.' });
        return;
      }
      const enc = new TextEncoder().encode(String(workerData.inputText));
      const view = new Uint8Array(mem.buffer);
      if (enc.byteLength > view.byteLength) {
        parentPort.postMessage({ ok: false, errorCode: 'MEMORY_LIMIT', error: 'Input exceeds bounded WASM linear memory.' });
        return;
      }
      view.set(enc, 0);
      const val = fn(0, enc.byteLength);
      parentPort.postMessage({ ok: true, value: Number(val), metrics, transformedValues });
    } else {
      const args = Array.isArray(workerData.args) ? workerData.args.map(Number) : [];
      const val = fn(...args);
      parentPort.postMessage({ ok: true, value: Number(val), metrics, transformedValues });
    }
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    const code = (err && err.code === 'PERMISSION_DENIED') || msg.includes('PERMISSION_DENIED')
      ? 'PERMISSION_DENIED'
      : 'EXECUTION_ERROR';
    parentPort.postMessage({ ok: false, errorCode: code, error: msg });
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
  private securityEvents: WasmSecurityAuditEvent[] = [];
  private readonly storagePath: string | null;

  constructor(storagePath?: string) {
    this.storagePath = storagePath ?? null;
    if (this.storagePath) {
      this.loadApprovals();
    }
  }

  private recordSecurityEvent(event: Omit<WasmSecurityAuditEvent, 'timestamp'>): void {
    this.securityEvents.push({
      ...event,
      timestamp: Date.now(),
    });
    if (this.securityEvents.length > MAX_SECURITY_EVENTS) {
      this.securityEvents.splice(0, this.securityEvents.length - MAX_SECURITY_EVENTS);
    }
  }

  public getSecurityEvents(limit = 50): WasmSecurityAuditEvent[] {
    const safeLimit = Math.max(1, Math.min(MAX_SECURITY_EVENTS, Math.floor(limit)));
    return this.securityEvents.slice(-safeLimit).reverse();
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

  /**
   * Static capability inspection for signed SDK v2 `.termi-pack.json` WASM modules.
   * Enforces declared AND user-approved permissions against every host import.
   */
  public inspectSdkWasmBinary(
    wasmBytes: Uint8Array,
    opts: {
      pluginId: string;
      maxMemoryPages: number;
      declaredPermissions: readonly TermiPackPermission[];
      approvedPermissions: readonly TermiPackPermission[];
    }
  ):
    | { ok: true }
    | {
        ok: false;
        errorCode: WasmExecutionErrorCode;
        error: string;
        blockedImport?: string;
        requiredPermission?: TermiPackPermission;
      } {
    if (wasmBytes.byteLength === 0 || wasmBytes.byteLength > MAX_WASM_BYTES) {
      const detail = `WASM binary size must be between 1 and ${MAX_WASM_BYTES} bytes.`;
      this.recordSecurityEvent({ pluginId: opts.pluginId, code: 'INVALID_WASM', detail });
      return { ok: false, errorCode: 'INVALID_WASM', error: detail };
    }
    if (!wasmApi.validate(wasmBytes)) {
      const detail = 'Invalid WebAssembly binary format.';
      this.recordSecurityEvent({ pluginId: opts.pluginId, code: 'INVALID_WASM', detail });
      return { ok: false, errorCode: 'INVALID_WASM', error: detail };
    }

    const memPages = readWasmDeclaredInitialMemoryPages(wasmBytes);
    if (memPages !== null && memPages > opts.maxMemoryPages) {
      const detail = `WASM module requests ${memPages} memory pages (${memPages * 64} KB), exceeding limit of ${opts.maxMemoryPages} pages.`;
      this.recordSecurityEvent({ pluginId: opts.pluginId, code: 'MEMORY_LIMIT', detail });
      return { ok: false, errorCode: 'MEMORY_LIMIT', error: detail };
    }

    let mod: WasmModuleInstance;
    try {
      mod = new wasmApi.Module(Buffer.from(wasmBytes));
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'WASM compilation rejected.';
      this.recordSecurityEvent({ pluginId: opts.pluginId, code: 'INVALID_WASM', detail });
      return { ok: false, errorCode: 'INVALID_WASM', error: detail };
    }

    const declaredSet = new Set(opts.declaredPermissions);
    const approvedSet = new Set(opts.approvedPermissions);
    const imports = wasmApi.Module.imports(mod);
    for (const imp of imports) {
      const key = `${imp.module}.${imp.name}`;
      const requiredPerm = TERMI_SDK_HOST_IMPORT_PERMISSIONS[key];
      if (!requiredPerm) {
        const detail = `PERMISSION_DENIED: Disallowed host import "${key}" inside WASM plugin "${opts.pluginId}".`;
        this.recordSecurityEvent({
          pluginId: opts.pluginId,
          code: 'PERMISSION_DENIED',
          detail,
          attemptedImport: key,
        });
        return {
          ok: false,
          errorCode: 'PERMISSION_DENIED',
          blockedImport: key,
          error: detail,
        };
      }
      if (!declaredSet.has(requiredPerm) || !approvedSet.has(requiredPerm)) {
        const detail = `PERMISSION_DENIED: Missing approved permission "${requiredPerm}" for host import "${key}".`;
        this.recordSecurityEvent({
          pluginId: opts.pluginId,
          code: 'PERMISSION_DENIED',
          detail,
          attemptedImport: key,
          requiredPermission: requiredPerm,
        });
        return {
          ok: false,
          errorCode: 'PERMISSION_DENIED',
          blockedImport: key,
          requiredPermission: requiredPerm,
          error: detail,
        };
      }
    }

    return { ok: true };
  }

  /**
   * Executes a signed SDK v2 WASM module inside an isolated Worker thread with
   * strict static AND runtime capability enforcement (`PERMISSION_DENIED`).
   */
  public async executeSignedPackWasm(params: {
    pluginId: string;
    wasmBytes: Uint8Array;
    exportName: string;
    maxMemoryPages: number;
    timeoutMs: number;
    declaredPermissions: readonly TermiPackPermission[];
    approvedPermissions: readonly TermiPackPermission[];
    inputText?: string;
    args?: number[];
    context?: SdkWasmExecutionContext;
  }): Promise<WasmExecutionResult> {
    const startedAt = Date.now();
    const declaredSet = new Set(params.declaredPermissions);
    const approvedSet = new Set(params.approvedPermissions);

    if (!declaredSet.has('wasm.execute') || !approvedSet.has('wasm.execute')) {
      const error = `PERMISSION_DENIED: Plugin "${params.pluginId}" requires approved "wasm.execute" permission.`;
      this.recordSecurityEvent({
        pluginId: params.pluginId,
        code: 'PERMISSION_DENIED',
        detail: error,
        requiredPermission: 'wasm.execute',
      });
      return {
        ok: false,
        pluginId: params.pluginId,
        elapsedMs: Date.now() - startedAt,
        errorCode: 'PERMISSION_DENIED',
        requiredPermission: 'wasm.execute',
        error,
      };
    }

    const inspect = this.inspectSdkWasmBinary(params.wasmBytes, {
      pluginId: params.pluginId,
      maxMemoryPages: params.maxMemoryPages,
      declaredPermissions: params.declaredPermissions,
      approvedPermissions: params.approvedPermissions,
    });
    if (!inspect.ok) {
      return {
        ok: false,
        pluginId: params.pluginId,
        elapsedMs: Date.now() - startedAt,
        errorCode: inspect.errorCode,
        blockedImport: inspect.blockedImport,
        requiredPermission: inspect.requiredPermission,
        error: inspect.error,
      };
    }

    const timeoutMs = Math.max(50, Math.min(1000, params.timeoutMs || 250));
    const effectiveApproved = params.declaredPermissions.filter((p) => approvedSet.has(p));

    return new Promise<WasmExecutionResult>((resolve) => {
      let settled = false;
      const worker = new Worker(SANDBOX_WORKER_CODE, {
        eval: true,
        workerData: {
          sdkMode: true,
          wasmBytes: Buffer.from(params.wasmBytes),
          exportName: params.exportName,
          args: params.args,
          inputText: params.inputText,
          approvedPermissions: effectiveApproved,
          context: {
            terminalOutput: effectiveApproved.includes('terminal.read_output')
              ? params.context?.terminalOutput ?? params.inputText ?? ''
              : '',
            workspaceName: effectiveApproved.includes('workspace.read_metadata')
              ? params.context?.workspaceName ?? ''
              : '',
          },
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
        const error = `WASM sandbox terminated after ${timeoutMs}ms timeout (infinite loop / hang protection).`;
        this.recordSecurityEvent({
          pluginId: params.pluginId,
          code: 'TIMEOUT',
          detail: error,
        });
        finish({
          ok: false,
          pluginId: params.pluginId,
          elapsedMs: Date.now() - startedAt,
          terminatedByTimeout: true,
          errorCode: 'TIMEOUT',
          error,
        });
      }, timeoutMs);

      worker.on(
        'message',
        (msg: {
          ok: boolean;
          value?: number;
          error?: string;
          errorCode?: WasmExecutionErrorCode;
          metrics?: number[];
          transformedValues?: number[];
        }) => {
          if (!msg.ok && msg.errorCode === 'PERMISSION_DENIED') {
            this.recordSecurityEvent({
              pluginId: params.pluginId,
              code: 'PERMISSION_DENIED',
              detail: msg.error ?? 'PERMISSION_DENIED',
            });
          }
          finish({
            ok: msg.ok,
            pluginId: params.pluginId,
            value: msg.value,
            metrics: msg.metrics,
            transformedValues: msg.transformedValues,
            elapsedMs: Date.now() - startedAt,
            errorCode: msg.ok ? undefined : msg.errorCode ?? 'EXECUTION_ERROR',
            error: msg.error,
          });
        }
      );

      worker.on('error', (err) => {
        finish({
          ok: false,
          pluginId: params.pluginId,
          elapsedMs: Date.now() - startedAt,
          errorCode: 'EXECUTION_ERROR',
          error: err.message,
        });
      });

      worker.on('exit', (code) => {
        if (!settled) {
          finish({
            ok: false,
            pluginId: params.pluginId,
            elapsedMs: Date.now() - startedAt,
            errorCode: 'EXECUTION_ERROR',
            error: `WASM sandbox worker exited unexpectedly (code ${code}).`,
          });
        }
      });
    });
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
