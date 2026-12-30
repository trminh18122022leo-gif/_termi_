# SECURITY.md — Kiến trúc Bảo mật, Mô hình Đe dọa & Kiểm toán (`2026-12-30`, mốc `v0.4.0`)

## 1. Gia cố Electron & Binary (Đã kiểm chứng trên `electron@45.8.2`)
- **Runtime:** Electron **`45.8.2`** (`Chromium 156.0.8078.159`, `Node 24.24.0`, ABI `150`, EOL **`2027-04-27`**). Đã vá `CVE-2026-125350`, 17 advisory Node `>= 24.24.0`, `vite@6.4.6` (`CVE-2026-140097`, khóa `host: '127.0.0.1'`), không chứa `extract-zip <= 2.0.1` (`CVE-2026-56876`). Live lifecycle check (`2026-12-30`): `daysUntilEol: 118`, `blockingCves: []`.
- **Electron Renderer Isolation:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, `allowRunningInsecureContent: false`, `webviewTag: false`.
- **Navigation & Permissions:** `will-attach-webview` bị chặn; `setWindowOpenHandler` từ chối mọi popup; `will-navigate` khóa đúng `pathToFileURL` / dev origin prefix; từ chối camera, mic, geolocation, notifications, MIDI, USB, serial, HID, Bluetooth.
- **CSP nghiêm ngặt:** `script-src 'self' 'wasm-unsafe-eval'`, `object-src 'none'`, `connect-src 'self' data:` (production không kết nối remote; `'data:'` chỉ cho `ghostty-web` nhúng WASM cục bộ), `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`.
- **IPC & Preload tối thiểu:** `contextBridge.exposeInMainWorld('termi', ...)`, không lộ raw `ipcRenderer` / `exec` / `spawn` / filesystem tự do; xác thực Zod `4.6.7` + `isManagedWebContents` + `senderFrame.url` trên mọi kênh IPC.
- **6/6 Electron Security Fuses (`corepack pnpm verify:fuses` = `PASS` trên `Termi.exe` `25f59fce...`):**
  - `RunAsNode`: `DISABLE`
  - `EnableCookieEncryption`: `ENABLE`
  - `EnableNodeOptionsEnvironmentVariable`: `DISABLE`
  - `EnableNodeCliInspectArguments`: `DISABLE`
  - `EnableEmbeddedAsarIntegrityValidation`: `ENABLE`
  - `OnlyLoadAppFromAsar`: `ENABLE`
- **Tách ranh giới quyền Admin (UIPI):** Cửa sổ thường không giữ handle PTY nâng quyền; hồ sơ `elevate` mở cửa sổ riêng qua UAC `runas` với huy hiệu `ADMIN` / `QUẢN TRỊ`. *(Bấm UAC thật: `UNVERIFIED / PENDING`.)*

## 2. Giáp Bảo mật Terminal (CWE-150), Native PTY Host, MCP Gateway & Extensibility
- **`OSC 52` bắt buộc `source` (P1):** Mặc định `osc52ReadPolicy: 'deny'`, `osc52WritePolicy: 'focused-only'`; IPC từ chối thiếu `source`, mất focus, hoặc read khi `deny` (`clipboard-osc52-ipc.test.ts` 5/5).
- **Truy vấn VT & Dán/Liên kết:** Chặn `CSI 20–23 t` (`XTWINOPS`) và `DECRQSS`; allowlist `OSC 8` (`http:`/`https:` thôi); lọc ký tự điều khiển khi kéo thả & dán nhiều dòng; `validateKittyGraphicsFileTransfer` (chặn UNC, `\\?\`, reserved device, NTFS ADS, 8.3 short name, `..`, symlink/junction, `> 8 MB`).
- **Native Rust PTY Host (`v0.3.0` P8, `termi-pty-host.exe`):** Zero-crate Rust FFI (`317,952` B, SHA-256 `4510f8b7...`, `GuardFlags=0x17500`, CFG/ASLR/DEP/HighEntropyVA/`asInvoker`, `verify-pty-host.mjs` `ok: true`); giao tiếp qua Windows Named Pipe với DACL chỉ cho phép SID người dùng hiện tại (0 cổng TCP); xác thực session token 32B qua stdin anonymous pipe + `.tok` mã hóa `safeStorage` fail-closed; `TerminalOutputShield` lọc CWE-150 và OSC ở phía Main cho cả `DATA_OUT` lẫn `REPLAY_CHUNK`.
- **Cổng Agent có phân quyền (`v0.3.0` P9, Local MCP Gateway):** Streamable HTTP zero-dependency (`node:http`) bind cứng `127.0.0.1` (mặc định TẮT), kiểm tra `Host`/`Origin` chống DNS rebinding, bearer token CSPRNG so sánh bằng `crypto.timingSafeEqual`; RBAC theo từng agent (mặc định `read-only`), tái sử dụng `ApprovalChallenge` SHA-256 dùng 1 lần của DAG Workflows cho lệnh ghi/nguy hiểm (treo chờ duyệt tường minh, fail-closed khi timeout); `read_session_output` qua `output-shield.ts` và bọc ranh giới `untrustedOutput: true` chống tiêm lệnh gián tiếp; audit log cục bộ đã lọc bí mật trước khi ghi đĩa (`mcp-agent-gateway.test.ts` 5/5, `mcp-agent-gateway.spec.ts` `PASS`).
- **OSC 7501 & Multi-Agent Cockpit (`v0.3.0` P10):** Parser giới hạn chặt payload/byte/ký tự điều khiển (BEL/ST), chống phá biên UTF-8, chặn phát/ghi đè trạng thái từ `REPLAY_CHUNK`, mặc định chỉ tin nguồn cục bộ (chặn phiên SSH/remote không tin cậy); fallback heuristic bắt buộc gắn nhãn `source: 'heuristic'`; chế độ riêng tư OS Notification mặc định không rò rỉ nội dung terminal hay bí mật vào `title`/`body`. *(Hook Claude Code thật: `UNVERIFIED` — chưa cài CLI `claude`/`codex` trên máy.)*
- **Execution Policy & `SafeProcessRunner`:** `ApprovalChallenge` SHA-256 dùng 1 lần, `shell: false`, kiểm tra ký tự cấm cho `.cmd`/`.bat`, redaction bí mật, process-tree cleanup (`taskkill /T /F`), nhật ký audit.
- **Kho bí mật & Remote AI:** Electron `safeStorage` (DPAPI), fail-closed tuyệt đối (từ chối lưu khi OS keychain không khả dụng, không fallback plaintext/`localStorage`); Remote AI tắt mặc định, chỉ HTTPS ngoài loopback, không telemetry, không tự gửi lịch sử terminal.
- **Groups, Keychain Identities, Trình nhập, FIDO2/Cert & Session Logs (`v0.4.0` P11 + P14):**
  - Cây Group lồng nhau (chống vòng lặp cha-con) & Keychain Identities tập trung lưu bí mật qua `safeStorage` fail-closed.
  - Trình nhập đa định dạng (`.ssh/config` + `known_hosts`, PuTTY `.reg`/HKCU read-only, MobaXterm, CSV) chống path traversal và command injection.
  - Dựng tham số `ssh.exe` bằng đối số mảng (`shell: false`) hỗ trợ FIDO2 (`sk-ssh-ed25519` / `sk-ecdsa-sha2-nistp256`) và SSH Certificates (`-o CertificateFile=...`, đọc thông tin hạn bằng `ssh-keygen -L -f`). Trên host Windows: `OpenSSH_for_Windows_9.5p1` + `ssh-sk-helper.exe` (`653,312` B) + `webauthn.dll` (`1,429,504` B) có sẵn; **khóa phần cứng FIDO2 thật: `UNVERIFIED`**.
  - Session Logs cục bộ lọc sạch khóa PEM, token (GitHub/AWS/OpenAI/JWT/Bearer/Slack/NPM), mật khẩu `sudo`/URL credentials trước khi ghi đĩa; tùy chọn mã hóa khi nghỉ AES-256-GCM với khóa bảo vệ qua `safeStorage` fail-closed (`0` bí mật mẫu lọt đĩa).
- **OpenSSH Port Forwarding, Multi-Hop `ProxyJump`, `LoopbackProxyBridge` & Dual-Pane SFTP (`v0.4.0` P12 + P13):**
  - Chạy hoàn toàn trên OpenSSH gốc của Windows (`ssh.exe` / `sftp.exe`, `spawn(..., { shell: false })`, chặn argument injection leading `-`, port `1..65535`).
  - `-L`/`-D` mặc định bind `127.0.0.1` (cảnh báo rõ khi bind LAN), `ForwardAgent` mặc định TẮT (cảnh báo an ninh rõ khi bật), `LoopbackProxyBridge` không lộ credential proxy ra CLI/log, bounded reconnect (dừng ngay khi lỗi auth/cổng bận), `0` PID `ssh.exe` rò rỉ (`p12-real-env-result.json` **5/5 `PASS`**).
  - Dual-Pane SFTP (Local↔Remote & Remote↔Remote qua staging user-only tự xóa ngay sau truyền), hàng đợi truyền tiếp (resume) kiểm tra SHA-256, sửa tệp từ xa trong thư mục tạm user-only có phát hiện xung đột và tự xóa khi đóng/thoát, nâng quyền `sudo -S -p ""` truyền mật khẩu riêng qua stdin (0 lọt CLI/env/history/log/đĩa; `p13-real-env-result.json` **6/6 `PASS`**, `p8-real-env-result.json` **4/4 `PASS`** — tổng **`15/15` Docker real-env `PASS`**).
- **Plugin hai tầng không `eval` JS:** Tầng 1 `.termi-pack.json` (Zod v4 `.strict()`, `<= 512 KB`, SHA-256 preview); Tầng 2 WASM sandbox trong `worker_threads` (giới hạn RAM/thời gian, capability manifest, phê duyệt người dùng).
- **Khôi phục an toàn (P8):** `settings.json` hỏng tự sao lưu `.corrupt-<timestamp>.bak` và khôi phục mặc định an toàn; cô lập `conpty.dll` fallback `system-conpty` có cảnh báo; cô lập `ghostty-vt.wasm` fallback WebGL2 có banner.

## 3. Chuỗi cung ứng, ConPTY, SBOM & Ký số / Tự cập nhật
- **Audit (`2026-12-30`):** `corepack pnpm audit --prod` = **`0`** vulnerabilities, `corepack pnpm audit` = **`0`** vulnerabilities (5 scoped overrides: `node-gyp@13.2.0`, `tar@8.2.3`, `minimatch@11.0.28`, `semver@7.8.6`).
- **Quét đóng gói (`verify-packaged-asar.mjs`):** `6,279` mục `app.asar` / `61` tệp `app.asar.unpacked` = **`0` banned hits** (`tar`/`minimatch`/`semver`/`extract-zip`/dev-only non-std licenses).
- **ConPTY (`verify-conpty.mjs` 3/3 modes):** `Microsoft.Windows.Console.ConPTY` **`1.25.261221001`** (`v1.25.3551.0`, sửa crash non-AVX `#21098`), giữ nguyên chữ ký gốc `CN=Microsoft Corporation` (`win.signExts: ["!OpenConsole.exe", "!conpty.dll"]`).
- **SBOM & Giấy phép (`verify-sbom-and-licenses.mjs` = `ok: true`):** **`475`** components (`416` installed + `49` platform-optional `excluded` + `10` vendored/embedded gồm first-party `termi-pty-host.exe`), `0` copyleft mạnh; kèm `LICENSES.chromium.html` & `LICENSE.electron.txt`.
- **Kiểm thử tự động (`feat/v0.4.0` HEAD `4e1e227`):** Vitest **`30/30` files / `189/189` tests `PASS`**, Playwright E2E **`40/40` `PASS`**, Docker `test:real-env` **`3/3` files / `15/15` tests `PASS`**, Rust `cargo test` **`14/14` `PASS`** *(từ P8, mã Rust không đổi ở v0.4.0)*.
- **CI chặn merge:** `.github/workflows/ci-windows.yml` (có bước build + `cargo test` cho `native/pty-host`) + `.github/workflows/weekly-security-check.yml` (`ELECTRON_SKIP_BINARY_DOWNLOAD: '1'`). Suite môi trường thật `test:real-env` tách riêng để không phụ thuộc Docker/WSL2 trên runner `windows-latest`.
- **Ký số & Tự cập nhật (P7, `e605147` + `894aedf`):**
  - `package:win:prod` fail-closed (thiếu env ký số thì thoát `EXIT != 0`).
  - `UpdateService` zero-dep 4 lớp (pin publisher/thumbprint, chống hạ cấp, ép HTTPS, staging containment + `spawn` `shell: false` + `-EncodedCommand` Authenticode verifier cô lập `PSModulePath` PS 5.1 + timeout 30s); vô hiệu hóa hoàn toàn trên `msix-store` và `unsigned-rc`.
  - **Lớp 1:** **`TEST-CERT VERIFIED`** (Windows Sandbox 7/7 `PASS`, `2026-12-29T16:48:07+07:00`).
  - **Lớp 2 (ký số production `.exe` GitHub):** **`DEFERRED / BLOCKED`** *(chờ chứng thư ký số; kênh phát hành chính là Microsoft Store `.appx`)*.
  - **5 hạng mục kiểm thử thủ công** (`UAC`, `GPG Pinentry`, `FIDO2`, pin/nhiệt laptop) tại [docs/MANUAL_QA_CHECKLIST.md](file:///C:/termi/docs/MANUAL_QA_CHECKLIST.md) giữ **`UNVERIFIED / PENDING`**.
  - **Cổng 3 Clean-VM & WACK trên hash `v0.4.0`:** **`STALE HASH / DEFERRED TO RELEASE`** (lần PASS gần nhất là trên hash `v0.3.0`: Clean-VM `4ef32fdc...` `2026-12-30T17:17:23+07:00`, WACK `ID=7c01bcff6313510c395873cf669028fa` `2026-12-30 5:27:19 PM` **23/24 PASS: 13/13 bắt buộc + 10/11 tùy chọn, 0 WARNING**).

## 4. Chính sách Terminal Mặc định
- Termi **không bao giờ** tự đăng ký làm terminal mặc định khi cài, chạy, cập nhật hoặc gỡ cài đặt; `HKCU:\Console\%%Startup` và Windows Terminal không bị chạm tới. `ITerminalHandoff` hiện mới là manifest mẫu (`msix-terminal-handoff.xml`).
