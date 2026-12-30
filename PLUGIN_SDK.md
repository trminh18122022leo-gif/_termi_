# Termi Plugin SDK v2 (`.termi-pack.json`)

Termi Plugin SDK v2 defines a **local-first, zero-public-marketplace, fail-closed signed package format** (`.termi-pack.json`, `schemaVersion: 2`) for declarative themes, snippets, keymaps, and capability-gated WebAssembly (WASM) modules.

- **Zero external npm dependencies:** uses Node.js 24 built-in `node:crypto` **Ed25519** and **SHA-256**.
- **Zero arbitrary JavaScript execution:** third-party JS/HTML/CSS/shaders are rejected (`FORBIDDEN_KEY`).
- **Fail-closed verification:** unsigned, tampered, untrusted, or path-traversal packs are always rejected with explicit error codes.

---

## 1. Quick Start with the CLI

All commands are available via `corepack pnpm pack:*` or `node scripts/termi-pack-cli.mjs`:

```powershell
# 1. Generate a local Ed25519 publisher keypair (private key mode 0600; NEVER commit *.private.pem)
corepack pnpm pack:keygen --out .tmp-keys --name my-team

# 2. Scaffold a new pack (add --wasm to include a WASM module slot)
corepack pnpm pack:init ./my-pack --id team.my-pack --name "My Pack" --wasm

# 3. Bundle pack.source.json + assets (computes SHA-256 & byteLength, validates WASM & safe paths)
corepack pnpm pack:bundle examples/termi-packs/hello-wasm-pack --out .tmp-keys/hello-wasm.termi-pack.json

# 4. Sign canonical JSON payload with Ed25519 private key (private key is NEVER embedded)
corepack pnpm pack:sign .tmp-keys/hello-wasm.termi-pack.json --key .tmp-keys/my-team.private.pem

# 5. Independently verify signature, SHA-256 digests, WASM validity, and pinned public key
corepack pnpm pack:verify .tmp-keys/hello-wasm.termi-pack.json --pubkey .tmp-keys/my-team.public.pem
```

---

## 2. Manifest v2 Structure (`.termi-pack.json`)

Defined by `TermiSignedPackSchema` in [termi-pack-sdk.ts](file:///C:/termi/packages/shared/src/extensions/termi-pack-sdk.ts):

- `schemaVersion`: `2`
- `format`: `"termi-pack"`
- `id`: lowercase identifier (`^[a-z0-9][a-z0-9._-]{1,63}$`)
- `name`, `version` (semver), `description`, `license` (`MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `CC-BY-4.0`)
- `publisher`: `{ id, name, keyId }` where `keyId` is the 64-hex lowercase SHA-256 fingerprint of the Ed25519 SPKI DER public key
- `engines`: `{ termi: ">=0.6.0" }`
- `permissions`: explicit array of declared permissions
- `assets`:
  - `themes[]`: `{ path, sha256, byteLength, theme }`
  - `snippets[]`: `{ path, sha256, byteLength, items }`
  - `keymaps[]`: `{ path, sha256, byteLength, bindings }`
  - `wasmModules[]`: `{ id, name, path, sha256, byteLength, exportName, maxMemoryPages, timeoutMs, requiredPermissions, wasmBase64 }`
- `signature` (detached from signed canonical payload):
  - `{ algorithm: "ed25519", keyId, publicKeyPem, value (base64, 64 bytes), signedAt }`

### Canonical JSON Signing
Before signing/verifying, the `signature` field is stripped and the remaining object is serialized deterministically with lexicographically sorted object keys and `undefined` properties omitted (`canonicalizeTermiPackPayload`).

### Asset Path Safety
Every `assets.*[].path` must pass `isSafeRelativeAssetPath`: POSIX relative paths only, no `..`, no `.`, no `\`, no leading `/`, no drive letters (`C:`), no URL schemes, and no `.pem` / private-key files during bundling.

---

## 3. Permission Model

| Permission | Risk | Allowed WASM Host Import |
| :--- | :--- | :--- |
| `theme.register` | Low | *(declarative JSON only)* |
| `snippet.register` | Low | *(declarative JSON only)* |
| `keymap.register` | Low | *(declarative JSON only)* |
| `wasm.execute` | Low | `termi.log_metric(i32)` |
| `terminal.read_output` | **Sensitive** | `termi.read_output_len() -> i32` |
| `terminal.transform_line` | **Sensitive** | `termi.transform_line_emit(i32)` |
| `workspace.read_metadata` | **Sensitive** | `termi.read_workspace_hash() -> i32` |

### Hard Sandbox Enforcement (`WasmPluginHost`)
1. Every WASM module executes in an isolated `node:worker_threads` worker (`maxOldGenerationSizeMb: 32`, `maxYoungGenerationSizeMb: 8`) with a hard `worker.terminate()` timeout (`50–1000 ms`).
2. Static inspection before instantiation checks declared initial memory pages against `maxMemoryPages` (`MEMORY_LIMIT`) and inspects every import against `TERMI_SDK_HOST_IMPORT_PERMISSIONS`.
3. Any undeclared/disallowed host import (e.g., `env.read_file`, `env.exec_shell`, `wasi_snapshot_preview1.environ_get`) or missing approved permission fails closed with `PERMISSION_DENIED` and appends an entry to the security event log.
4. Runtime host wrappers inside the worker re-verify `approvedPermissions` before executing any import.

---

## 4. Local Trusted Publishers & Install Flow

1. Open **AI Hub → Local Skills** (or **Settings → Extensions**) to manage **Local Trusted Publishers**.
2. Paste a publisher's Ed25519 SPKI public key PEM (no cloud/marketplace lookup).
3. Paste a signed `.termi-pack.json` v2 payload and click **Verify Signature & Review Permissions**.
4. Review the **Permission Approval Modal** showing the publisher label, full SHA-256 Ed25519 fingerprint, pack SHA-256, and every permission with its risk level before clicking **Approve & Install**.
5. Single-use approval tokens expire after 5 minutes and are bound strictly to `(packSha256, publisherFingerprint)`.

---

## 5. Failure Codes (Fail-Closed)

`INVALID_JSON`, `PAYLOAD_TOO_LARGE`, `FORBIDDEN_KEY`, `PATH_TRAVERSAL`, `INVALID_MANIFEST`, `UNSIGNED_PACK`, `UNSUPPORTED_SIGNATURE_ALGORITHM`, `UNTRUSTED_PUBLISHER`, `KEY_ID_MISMATCH`, `INVALID_SIGNATURE`, `CHECKSUM_MISMATCH`, `PERMISSION_MISMATCH`, `WASM_VALIDATION_FAILED`, `PERMISSION_APPROVAL_REQUIRED`.

---

## 6. Repository Examples

1. [examples/termi-packs/hello-wasm-pack/](file:///C:/termi/examples/termi-packs/hello-wasm-pack/) — real 189-byte WebAssembly v1 binary (`word-counter.wasm`) importing `termi.read_output_len()` and exporting `count_words(ptr, len) -> i32`.
2. [examples/termi-packs/nordic-theme-snippets-pack/](file:///C:/termi/examples/termi-packs/nordic-theme-snippets-pack/) — zero-code declarative pack bundling a dark theme (`nordic-fjord`), DevOps snippets, and keymap bindings.
