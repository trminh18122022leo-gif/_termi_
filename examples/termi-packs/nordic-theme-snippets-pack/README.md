# Nordic Fjord Theme & DevOps Snippets (`example.nordic-theme-snippets`)

Zero-code declarative Termi Plugin SDK v2 example bundling:
- `themes/nordic-fjord.json` (`theme.register`)
- `snippets/devops.json` (`snippet.register`)
- `keymaps/quick-nav.json` (`keymap.register`)

## Bundle, Sign & Verify

```powershell
node scripts/termi-pack-cli.mjs keygen --out .tmp-keys --name demo
node scripts/termi-pack-cli.mjs bundle examples/termi-packs/nordic-theme-snippets-pack --out .tmp-keys/nordic.termi-pack.json
node scripts/termi-pack-cli.mjs sign .tmp-keys/nordic.termi-pack.json --key .tmp-keys/demo.private.pem
node scripts/termi-pack-cli.mjs verify .tmp-keys/nordic.termi-pack.json --pubkey .tmp-keys/demo.public.pem
```
