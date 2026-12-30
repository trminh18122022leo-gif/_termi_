# Hello WASM Word Counter (`example.hello-wasm-pack`)

Reference Termi Plugin SDK v2 example with a real WebAssembly v1 binary (`wasm/word-counter.wasm`).

- **Export:** `count_words(ptr: i32, len: i32) -> i32`
- **Memory:** min `1` page (64 KB), max `4` pages (256 KB)
- **Declared permissions:** `wasm.execute`, `terminal.read_output`
- **Host imports:** `termi.read_output_len()` (capability-gated — fails with `PERMISSION_DENIED` if unapproved)

## Keygen, Bundle, Sign & Verify

```powershell
node scripts/termi-pack-cli.mjs keygen --out .tmp-keys --name demo
node scripts/termi-pack-cli.mjs bundle examples/termi-packs/hello-wasm-pack --out .tmp-keys/hello-wasm.termi-pack.json
node scripts/termi-pack-cli.mjs sign .tmp-keys/hello-wasm.termi-pack.json --key .tmp-keys/demo.private.pem
node scripts/termi-pack-cli.mjs verify .tmp-keys/hello-wasm.termi-pack.json --pubkey .tmp-keys/demo.public.pem
```

Never commit `*.private.pem` keys to Git.
