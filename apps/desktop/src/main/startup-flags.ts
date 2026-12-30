export interface StartupRuntimeFlags {
  lowMemoryMode: boolean;
  wasmEngineMode: boolean;
  /**
   * Benchmark-only A/B override (`--termi-no-hidden-suspend` / `TERMI_NO_HIDDEN_SUSPEND=1`).
   * Strictly disabled in packaged production builds so zero hidden CLI overrides ship to users.
   */
  noHiddenSuspendMode: boolean;
}

export function resolveStartupRuntimeFlags(input: {
  isPackaged: boolean;
  argv: string[];
  env: Record<string, string | undefined>;
}): StartupRuntimeFlags {
  const { isPackaged, argv, env } = input;
  return {
    lowMemoryMode: argv.includes('--termi-low-memory') || env.TERMI_LOW_MEMORY === '1',
    wasmEngineMode: argv.includes('--termi-wasm-engine') || env.TERMI_WASM_ENGINE === '1',
    noHiddenSuspendMode:
      !isPackaged &&
      (argv.includes('--termi-no-hidden-suspend') || env.TERMI_NO_HIDDEN_SUSPEND === '1'),
  };
}
