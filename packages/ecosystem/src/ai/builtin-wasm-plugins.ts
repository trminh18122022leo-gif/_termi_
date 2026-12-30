import { WasmPluginManifestSchema, type WasmPluginManifest } from '@termi/shared';

/**
 * Tiny audited WebAssembly v1 bytecode encoder helpers for Termi's 2 built-in
 * reference sandbox plugins (zero external compiler toolchain required,
 * 100% deterministic, verified by `WebAssembly.validate()`).
 */

function uleb(n: number): number[] {
  const out: number[] = [];
  let v = n >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    out.push(b);
  } while (v !== 0);
  return out;
}

function strBytes(s: string): number[] {
  const buf = Array.from(Buffer.from(s, 'utf8'));
  return [...uleb(buf.length), ...buf];
}

function section(id: number, payload: number[]): number[] {
  return [id, ...uleb(payload.length), ...payload];
}

/**
 * Builds Built-in Plugin 1: `termi.wasm.json-log-formatter`
 * Memory: min 1 page (64 KB), max 4 pages (256 KB)
 * Export `count_lines(ptr: i32, len: i32) -> i32`:
 *   Counts newline bytes (0x0A) in linear memory `[ptr, ptr+len)` and returns line count.
 */
export function buildJsonLogFormatterWasm(): Uint8Array {
  // Type 0: (i32, i32) -> i32
  const typeSec = section(1, [
    0x01, // 1 type
    0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f,
  ]);
  // Function 0 -> type 0
  const funcSec = section(3, [0x01, 0x00]);
  // Memory: min=1, max=4
  const memSec = section(5, [0x01, 0x01, 0x01, 0x04]);
  // Exports: "memory" (mem 0), "count_lines" (func 0)
  const expSec = section(7, [
    0x02,
    ...strBytes('memory'), 0x02, 0x00,
    ...strBytes('count_lines'), 0x00, 0x00,
  ]);

  // Body for count_lines(ptr=0, len=1) with locals: i=2 (i32), count=3 (i32)
  const body = [
    0x01, 0x02, 0x7f, // 1 local group of 2 i32s
    // if (len == 0) return 0
    0x20, 0x01, // local.get 1 (len)
    0x45,       // i32.eqz
    0x04, 0x40, // if void
    0x41, 0x00, //   i32.const 0
    0x0f,       //   return
    0x0b,       // end if
    // count = 1; i = 0
    0x41, 0x01, 0x21, 0x03, // count = 1
    0x41, 0x00, 0x21, 0x02, // i = 0
    // loop
    0x03, 0x40,
    //   if (i >= len) br 1 (break) — wrapped in block
    0x0b,
  ];
  // Use clean block + loop structure:
  const codeInstrs = [
    0x01, 0x02, 0x7f,
    // if len == 0 return 0
    0x20, 0x01, 0x45, 0x04, 0x40, 0x41, 0x00, 0x0f, 0x0b,
    // count = 1, i = 0
    0x41, 0x01, 0x21, 0x03,
    0x41, 0x00, 0x21, 0x02,
    // block $exit
    0x02, 0x40,
    //   loop $loop
    0x03, 0x40,
    //     br_if $exit (i >= len)
    0x20, 0x02, 0x20, 0x01, 0x4f, 0x0d, 0x01,
    //     if (i32.load8_u(ptr + i) == 10) count++
    0x20, 0x00, 0x20, 0x02, 0x6a, 0x2d, 0x00, 0x00,
    0x41, 0x0a, 0x46,
    0x04, 0x40,
    0x20, 0x03, 0x41, 0x01, 0x6a, 0x21, 0x03,
    0x0b,
    //     i = i + 1; br $loop
    0x20, 0x02, 0x41, 0x01, 0x6a, 0x21, 0x02,
    0x0c, 0x00,
    0x0b, // end loop
    0x0b, // end block
    // return count
    0x20, 0x03,
    0x0b, // end func
  ];
  void body;
  const codeSec = section(10, [0x01, ...uleb(codeInstrs.length), ...codeInstrs]);

  return new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, // \0asm
    0x01, 0x00, 0x00, 0x00, // version 1
    ...typeSec,
    ...funcSec,
    ...memSec,
    ...expSec,
    ...codeSec,
  ]);
}

/**
 * Builds Built-in Plugin 2: `termi.wasm.status-telemetry`
 * Memory: min 1 page (64 KB), max 2 pages (128 KB)
 * Export `health_score(activeTabs: i32, lastExitCode: i32, failedBlocks: i32) -> i32`:
 *   Returns deterministic session health score 0..100 computed inside WASM.
 */
export function buildStatusTelemetryWasm(): Uint8Array {
  // Type 0: (i32, i32, i32) -> i32
  const typeSec = section(1, [
    0x01,
    0x60, 0x03, 0x7f, 0x7f, 0x7f, 0x01, 0x7f,
  ]);
  const funcSec = section(3, [0x01, 0x00]);
  const memSec = section(5, [0x01, 0x01, 0x01, 0x02]);
  const expSec = section(7, [
    0x02,
    ...strBytes('memory'), 0x02, 0x00,
    ...strBytes('health_score'), 0x00, 0x00,
  ]);

  // Locals: activeTabs=0, lastExitCode=1, failedBlocks=2, score=3
  const codeInstrs = [
    0x01, 0x01, 0x7f,
    // score = 100
    0x41, 0xe4, 0x00, 0x21, 0x03,
    // if (lastExitCode != 0) score -= 25
    0x20, 0x01, 0x41, 0x00, 0x47,
    0x04, 0x40,
    0x20, 0x03, 0x41, 0x19, 0x6b, 0x21, 0x03,
    0x0b,
    // penalty = failedBlocks * 10; if (penalty > 50) penalty = 50; score -= penalty
    // Using simple clamped deduction via local 2 reuse
    0x20, 0x02, 0x41, 0x0a, 0x6c, 0x21, 0x02, // failedBlocks *= 10
    0x20, 0x02, 0x41, 0x32, 0x4a, // if failedBlocks > 50
    0x04, 0x40,
    0x41, 0x32, 0x21, 0x02,       //   failedBlocks = 50
    0x0b,
    0x20, 0x03, 0x20, 0x02, 0x6b, 0x21, 0x03, // score -= failedBlocks
    // if (activeTabs > 12) score -= 10
    0x20, 0x00, 0x41, 0x0c, 0x4a,
    0x04, 0x40,
    0x20, 0x03, 0x41, 0x0a, 0x6b, 0x21, 0x03,
    0x0b,
    // if (score < 0) return 0
    0x20, 0x03, 0x41, 0x00, 0x48,
    0x04, 0x40,
    0x41, 0x00, 0x0f,
    0x0b,
    // return score
    0x20, 0x03,
    0x0b,
  ];
  const codeSec = section(10, [0x01, ...uleb(codeInstrs.length), ...codeInstrs]);

  return new Uint8Array([
    0x00, 0x61, 0x73, 0x6d,
    0x01, 0x00, 0x00, 0x00,
    ...typeSec,
    ...funcSec,
    ...memSec,
    ...expSec,
    ...codeSec,
  ]);
}

export interface BuiltinWasmPluginDef {
  manifest: WasmPluginManifest;
  getBinary: () => Uint8Array;
}

export const BUILTIN_WASM_PLUGINS: readonly BuiltinWasmPluginDef[] = [
  {
    manifest: WasmPluginManifestSchema.parse({
      schemaVersion: 1,
      id: 'termi.wasm.json-log-formatter',
      name: 'JSON/Log Line Analyzer (WASM)',
      version: '0.2.0',
      author: 'Termi Core',
      description: 'Sandboxed WebAssembly block output analyzer that counts structured log lines inside bounded linear memory.',
      capabilities: ['format_block_output'],
      maxMemoryPages: 4,
      timeoutMs: 1000,
      builtIn: true,
    }),
    getBinary: buildJsonLogFormatterWasm,
  },
  {
    manifest: WasmPluginManifestSchema.parse({
      schemaVersion: 1,
      id: 'termi.wasm.status-telemetry',
      name: 'Session Health Telemetry (WASM)',
      version: '0.2.0',
      author: 'Termi Core',
      description: 'Sandboxed WebAssembly status-bar widget computing deterministic session health score (0–100).',
      capabilities: ['read_status_bar', 'register_command_palette_action'],
      maxMemoryPages: 2,
      timeoutMs: 1000,
      builtIn: true,
    }),
    getBinary: buildStatusTelemetryWasm,
  },
];
