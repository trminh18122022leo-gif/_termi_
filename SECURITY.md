# SECURITY.md — Kiến trúc Bảo mật, Mô hình Đe dọa & Kiểm toán (`2026-12-30`)

## 1. Gia cố Electron & Binary (Đã kiểm chứng trên `electron@45.8.2`)
- **Runtime:** Electron **`45.8.2`** (`Chromium 156.0.8078.159`, `Node 24.24.0`, ABI `150`, EOL **`2027-04-27`**). Đã vá `CVE-2026-125350`, 17 advisory Node `>= 24.24.0`, `vite@6.4.6` (`CVE-2026-140097`, khóa `host: '127.0.0.1'`), không chứa `extract-zip <= 2.0.1` (`CVE-2026-56876`).
- **Electron Renderer Isolation:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, `allowRunningInsecureContent: false`, `webviewTag: false`.
- **Navigation & Permissions:** `will-attach-webview` bị chặn; `setWindowOpenHandler` từ chối mọi popup; `will-navigate` khóa đúng `pathToFileURL` / dev origin prefix; từ chối camera, mic, geolocation, notifications, MIDI, USB, serial, HID, Bluetooth.
- **CSP nghiêm ngặt:** `script-src 'self' 'wasm-unsafe-eval'`, `object-src 'none'`, `connect-src 'self' data:` (production không kết nối remote; `'data:'` chỉ cho `ghostty-web` nhúng WASM cục bộ), `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`.
- **IPC & Preload tối thiểu:** `contextBridge.exposeInMainWorld('termi', ...)`, không lộ raw `ipcRenderer` / `exec` / `spawn` / filesystem tự do; xác thực Zod `4.6.7` + `isManagedWebContents` + `senderFrame.url` trên mọi kênh IPC.
- **6/6 Electron Security Fuses (`corepack pnpm verify:fuses` = `PASS` trên `Termi.exe` `c677ec90...`):**
  - `RunAsNode`: `DISABLE`
  - `EnableCookieEncryption`: `ENABLE`
  - `EnableNodeOptionsEnvironmentVariable`: `DISABLE`
  - `EnableNodeCliInspectArguments`: `DISABLE`
  - `EnableEmbeddedAsarIntegrityValidation`: `ENABLE`
  - `OnlyLoadAppFromAsar`: `ENABLE`
- **Tách ranh giới quyền Admin (UIPI):** Cửa sổ thường không giữ handle PTY nâng quyền; hồ sơ `elevate` mở cửa sổ riêng qua UAC `runas` với huy hiệu `ADMIN` / `QUẢN TRỊ`. *(Bấm UAC thật: `UNVERIFIED / PENDING`.)*

## 2. Giáp Bảo mật Terminal (CWE-150), SSH/SFTP & Extensibility
- **`OSC 52` bắt buộc `source` (P1):** Mặc định `osc52ReadPolicy: 'deny'`, `osc52WritePolicy: 'focused-only'`; IPC từ chối thiếu `source`, mất focus, hoặc read khi `deny` (`clipboard-osc52-ipc.test.ts` 5/5).
- **Truy vấn VT & Dán/Liên kết:** Chặn `CSI 20–23 t` (`XTWINOPS`) và `DECRQSS`; allowlist `OSC 8` (`http:`/`https:` thôi); lọc ký tự điều khiển khi kéo thả & dán nhiều dòng; `validateKittyGraphicsFileTransfer` (chặn UNC, `\\?\`, reserved device, NTFS ADS, 8.3 short name, `..`, symlink/junction, `> 8 MB`).
- **Execution Policy & `SafeProcessRunner`:** `ApprovalChallenge` SHA-256 dùng 1 lần, `shell: false`, kiểm tra ký tự cấm cho `.cmd`/`.bat`, redaction bí mật, process-tree cleanup (`taskkill /T /F`), nhật ký audit.
- **Kho bí mật & Remote AI:** Electron `safeStorage` (DPAPI), fail-closed (không fallback plaintext); Remote AI tắt mặc định, chỉ HTTPS ngoài loopback, không telemetry, không tự gửi lịch sử terminal.
- **OpenSSH & SFTP (`test:real-env` 4/4 `PASS`):** Chỉ đọc `.pub` & fingerprint (không đọc private key); kiểm tra nghiêm ngặt `knownHostsFile` (chặn `NUL`, `/dev/null`, `..`, leading `-`, không tắt `StrictHostKeyChecking`); chặn path traversal, symlink escape, overwrite ngầm và preview tệp khóa. Đã kiểm chứng trên OpenSSH Docker thật (`52 MB` SHA-256 khớp, `activeHandles=0`, `activeProcesses=0`).
- **Plugin hai tầng không `eval` JS:** Tầng 1 `.termi-pack.json` (Zod v4 `.strict()`, `<= 512 KB`, SHA-256 preview); Tầng 2 WASM sandbox trong `worker_threads` (giới hạn RAM/thời gian, capability manifest, phê duyệt người dùng).
- **Khôi phục an toàn (P8):** `settings.json` hỏng tự sao lưu `.corrupt-<timestamp>.bak` và khôi phục mặc định an toàn; cô lập `conpty.dll` fallback `system-conpty` có cảnh báo; cô lập `ghostty-vt.wasm` fallback WebGL2 có banner.

## 3. Chuỗi cung ứng, ConPTY, SBOM & Ký số / Tự cập nhật
- **Audit (`2026-12-30`):** `corepack pnpm audit --prod` = **`0`** vulnerabilities, `corepack pnpm audit` = **`0`** vulnerabilities (5 scoped overrides: `node-gyp@13.2.0`, `tar@8.2.3`, `minimatch@11.0.28`, `semver@7.8.6`).
- **Quét đóng gói (`verify-packaged-asar.mjs`):** `6,148` mục `app.asar` / `61` tệp `app.asar.unpacked` = **`0` banned hits** (`tar`/`minimatch`/`semver`/`extract-zip`/dev-only non-std licenses).
- **ConPTY (`verify-conpty.mjs` 3/3 modes):** `Microsoft.Windows.Console.ConPTY` **`1.25.261221001`** (`v1.25.3551.0`, sửa crash non-AVX `#21098`), giữ nguyên chữ ký gốc `CN=Microsoft Corporation` (`win.signExts: ["!OpenConsole.exe", "!conpty.dll"]`).
- **SBOM & Giấy phép (`verify-sbom-and-licenses.mjs` = `ok: true`):** **`474`** components (`416` installed + `49` platform-optional `excluded` + `9` vendored/embedded), `0` copyleft mạnh; kèm `LICENSES.chromium.html` & `LICENSE.electron.txt`.
- **CI chặn merge:** `.github/workflows/ci-windows.yml` (Run ID **`52569753197`** trên `main` `712a3c6`, Merge PR #9 — 28/28 bước hoạt động PASS; Run P5 trước đó `52438164103` tại `4fd3c53`) + `.github/workflows/weekly-security-check.yml` (đã thêm `ELECTRON_SKIP_BINARY_DOWNLOAD: '1'` ở K2 để tránh rate-limit GitHub 403 khi cron chạy sáng Thứ Hai). Suite môi trường thật `test:real-env` tách riêng để không phụ thuộc Docker/WSL2 trên runner `windows-latest`.
- **Ký số & Tự cập nhật (P7, `e605147` + `894aedf`):**
  - `package:win:prod` fail-closed (thiếu env ký số thì thoát `EXIT != 0`).
  - `UpdateService` zero-dep 4 lớp (pin publisher/thumbprint, chống hạ cấp, ép HTTPS, staging containment + `spawn` `shell: false` + `-EncodedCommand` Authenticode verifier cô lập `PSModulePath` PS 5.1 + timeout 30s); vô hiệu hóa hoàn toàn trên `msix-store` và `unsigned-rc`.
  - **Lớp 1:** **`TEST-CERT VERIFIED`** (Windows Sandbox 7/7 `PASS`, `2026-12-29T16:48:07+07:00`).
  - **Lớp 2 (ký số production `.exe` GitHub):** **`DEFERRED / BLOCKED`** *(chờ chứng thư ký số; kênh phát hành chính là Microsoft Store `.appx`)*.
  - **Backlog đầu `v0.3`:** Thu hẹp / vô hiệu hóa env test hooks `TERMI_UPDATER_SMOKE` & `TERMI_UPDATE_FEED_URL` (`allowLoopbackFeed`) trong binary GA ký số production (`apps/desktop/src/main/index.ts:129-144`) trước khi mở kênh `.exe` GitHub.
  - **5 hạng mục kiểm thử thủ công** (`UAC`, `GPG Pinentry`, `FIDO2`, pin/nhiệt laptop) tại [docs/MANUAL_QA_CHECKLIST.md](file:///C:/termi/docs/MANUAL_QA_CHECKLIST.md) giữ **`UNVERIFIED / PENDING`**.

## 4. Chính sách Terminal Mặc định
- Termi **không bao giờ** tự đăng ký làm terminal mặc định khi cài, chạy, cập nhật hoặc gỡ cài đặt; `HKCU:\Console\%%Startup` và Windows Terminal không bị chạm tới. `ITerminalHandoff` hiện mới là manifest mẫu (`msix-terminal-handoff.xml`).
