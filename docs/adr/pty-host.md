# ADR-001: Tách PTY Host thành tiến trình độc lập (`termi-pty-host.exe`)

- **Trạng thái:** `ACCEPTED` (Đã duyệt 8/8 quyết định thiết kế ngày `2026-12-30` — triển khai ở Bước 2/2)
- **Ngày:** `2026-12-30`
- **Nhánh tham chiếu:** `feat/v0.3.0` (`b5ce19c`, nền `v0.2.1` từ `main` `3119907`)
- **Phạm vi:** Windows 11 `x64` (`ConPTY 1.25.261221001`, Electron `45.8.2`, Chromium `156.0.8078.159`, Node `24.24.0`, ABI `150`). macOS/Linux tiếp tục dùng `node-pty` in-process qua interface `PtyBackend` (`DEFERRED`, chưa triển khai/kiểm chứng trên macOS/Linux).
- **Mục tiêu:** Bảo đảm phiên shell cục bộ (và các CLI AI agent đang chạy) sống sót qua:
  1. Tải lại hoặc crash Renderer (`render-process-gone`).
  2. Đóng cửa sổ (khi bật giữ phiên nền) hoặc kill/crash bất ngờ Electron Main, sau đó mở lại Termi và nối lại đúng phiên cũ (giữ PID, biến môi trường, tiến trình con) cùng nội dung scrollback đã lọc an toàn.

> **Ghi chú trung thực về số liệu:** Mọi con số dung lượng, RAM, độ trễ của `termi-pty-host.exe` dưới đây là **dự phóng thiết kế / mục tiêu nghiệm thu** cần đo thật ở Bước 2, chưa phải kết quả `VERIFIED`. Mọi con số baseline hiện tại được trích trực tiếp từ `reports/ram-gate.json` (`2026-12-29T17:41:48.085Z`), `reports/benchmarks.json` (`2026-12-30T03:43:23.852Z`), và `reports/wack-result-k2.xml` (`2026-12-30T10:32:44+07:00`).

---

## 1. Lựa chọn Runtime & Mô hình Tiến trình

### 1.1. Kiểm kê Toolchain thực tế

**Máy dev hiện tại** (`Windows 11 Pro 10.0.22631.0`, 64-bit, `C:\termi`, đo ngày `2026-12-30`):

| Công cụ | Trạng thái | Phiên bản / Đường dẫn thực tế |
| :--- | :--- | :--- |
| `node` | Có sẵn (PATH) | `v24.18.0` (`C:\Program Files\nodejs\node.exe`) |
| `corepack pnpm` | Có sẵn (PATH) | `10.34.10` |
| Electron nhúng | Có sẵn (repo) | `45.8.2` (`chrome: 156.0.8078.159`, `node: 24.24.0`, `v8: 15.6.75.113`, `modules: 150`) |
| `rustc` / `cargo` | Có sẵn (PATH) | `rustc 1.98.1 (48a229cea 2026-09-01)`, `cargo 1.98.1 (797e8a9bc 2026-08-05)`, LLVM `22.1.8`, host `x86_64-pc-windows-msvc` (targets: `x86_64-pc-windows-msvc`, `aarch64-linux-android`, `x86_64-linux-android`), kèm `clippy`, `rustfmt`, `rustup` |
| MSVC (`cl.exe` / `link.exe`) | Có sẵn (ngoài PATH) | Visual Studio `18` Professional: `14.44.35207` (đủ thư viện Spectre `onecore`/`x64`/`x86`) và `14.52.37025`; `vswhere.exe` tại `C:\Program Files (x86)\Microsoft Visual Studio\Installer\vswhere.exe` |
| Windows SDK | Có sẵn | `10.0.26100.0` (kèm `appcert.exe`, `makeappx.exe`, `signtool.exe`) |
| `gcc` / `cmake` / `ninja` | Có sẵn (PATH) | `gcc 16.2.0` (MinGW-W64 UCRT), `cmake 4.4.4`, `ninja` |
| `.NET SDK` | Có sẵn (PATH) | `11.0.101` |
| `python` | Có sẵn (PATH) | `3.14.6` |
| `go`, `zig`, `clang` | **KHÔNG có** | `MISSING` trên máy hiện tại |

**GitHub Actions `windows-latest`** (`Windows Server 2025`, theo tài liệu `actions/runner-images`): cài sẵn **Visual Studio / MSVC + Windows SDK**, **Rust (`rustup`, `rustc`, `cargo`, `clippy`, `rustfmt`)**, và **Go**. Ở Bước 2 cần ghi bước `rustc --version; cargo --version` rõ ràng trong `.github/workflows/ci-windows.yml` để khóa bằng chứng trên runner thật.

### 1.2. Loại trừ phương án Electron `utilityProcess` và `RunAsNode: true`

1. **Vì sao KHÔNG dùng Electron `utilityProcess`:** Tiến trình `utilityProcess` được quản lý như tiến trình con trực thuộc Electron Main (cùng vòng đời Chromium Service/Browser process). Khi đóng cửa sổ cuối cùng thoát app, hoặc khi Electron Main bị `taskkill /F` / crash, toàn bộ `utilityProcess` bị hệ điều hành/Chromium chấm dứt theo — **không đạt mục tiêu (2)**.
2. **Vì sao KHÔNG được bật `RunAsNode: true` trên `Termi.exe`:** Vi phạm trực tiếp bất biến Fuse #1 trong [CLAUDE.md](file:///C:/termi/CLAUDE.md) §6 và `apps/desktop/scripts/after-pack-fuses.mjs:85` (`[FuseV1Options.RunAsNode]: false`), làm hỏng cổng `verify:fuses` (`6/6`), và biến `Termi.exe` thành binary LOLBin thực thi script JS tùy ý.

### 1.3. So sánh các phương án cho PTY Host độc lập

| Phương án | Sống qua kill Main | Dung lượng thêm (RC / `.appx`) | RAM Private WS (Host idle) | Tác động SBOM / CVE / Signing | Toolchain local & CI | Kết luận |
| :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| Electron `utilityProcess` | Không | `0` | ~`10–15 MB` | Không | Có sẵn | **Loại** |
| `Termi.exe` + `RunAsNode: true` | Có (sai luật) | `0` | ~`25–40 MB` | **Phá 6/6 Fuses** | Có sẵn | **Cấm** |
| Đóng gói thêm `node.exe` + `node-pty` | Có | `+85–95 MB` giải nén (`+35–40 MB` nén) | **`+30–45 MB`** (vượt sát trần 196 MB) | Nhân đôi mặt tấn công CVE Node 24 + ABI addon + ký lại `node.exe` | Có sẵn | **Loại** |
| Native **Go** binary | Có | `+3–6 MB` | `+8–15 MB` (GC runtime) | Thêm `go.sum` / toolchain mới | **Thiếu `go` local** | **Loại** |
| **.NET 11** / NativeAOT | Có | Framework-dep: lỗi Clean-VM; Self-contained/AOT: `+10–65 MB` | `+12–25 MB` | Thêm .NET runtime/ILC deps | Có `.NET 11` | **Loại** |
| Native **C++** (MSVC `14.44.35207`) | Có | `+0.2–0.4 MB` | `+1.5–3 MB` | 0 deps ngoài | Có MSVC local & CI | Dự phòng (kém an toàn bộ nhớ hơn khi parse khung nhị phân & ANSI không tin cậy) |
| **Native Rust (`termi-pty-host.exe`, 0 crate ngoài)** | **Có** | **Dự phóng `~0.25–0.6 MB`** (`~0.12–0.28 MB` nén) | **Dự phóng `~2–5 MB`** | **0 crate ngoài, 0 npm deps, 0 CVE mới** | **Có `rustc 1.98.1` local & CI** | **CHỌN** |

### 1.4. Kiến trúc phương án được chọn: `termi-pty-host.exe` (Rust `std`, zero external crates)

- **Mã nguồn:** `native/pty-host/` (Cargo binary crate duy nhất, `[dependencies]` **rỗng** — chỉ dùng Rust `std` + tầng FFI Win32 mỏng, dễ kiểm toán tại `src/win32_ffi.rs` liên kết `kernel32.dll` và `advapi32.dll`).
- **Tối ưu release profile:** `opt-level = "s"`, `lto = "fat"`, `codegen-units = 1`, `panic = "abort"`, `strip = "symbols"`; `#![windows_subsystem = "windows"]` (không nháy cửa sổ console đen); nhúng PE `VS_VERSION_INFO` và manifest `asInvoker` qua `build.rs`.
- **Gọi trực tiếp `conpty.dll` `1.25.261221001` (đã xác minh export thật bằng `dumpbin /exports resources\conpty\conpty.dll`):**
  - Tải `resources\conpty\conpty.dll` bằng `LoadLibraryExW` với cờ an toàn `LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32` (không dùng thứ tự tìm kiếm DLL mặc định để tránh DLL hijacking; giữ nguyên vị trí `OpenConsole.exe` cạnh `conpty.dll`).
  - Phân giải các symbol thực tế đã kiểm chứng:
    - `ConptyCreatePseudoConsole(COORD, HANDLE, HANDLE, DWORD, *mut HPCON) -> HRESULT` (khớp chữ ký 5 tham số trong `node-pty/src/win/conpty.cc:33,207-209`)
    - `ConptyResizePseudoConsole(HPCON, COORD) -> HRESULT`
    - `ConptyReleasePseudoConsole(HPCON) -> HRESULT`
    - `ConptyClosePseudoConsole(HPCON)`
  - **Nhánh fallback `system-conpty` giữ nguyên:** nếu `LoadLibraryExW("conpty.dll")` hoặc `GetProcAddress("ConptyCreatePseudoConsole")` thất bại, tự động fallback sang `kernel32.dll!CreatePseudoConsole` / `ResizePseudoConsole` / `ClosePseudoConsole`, trả `conptyRuntime: "system-conpty"` và `conptyFallbackReason` về Main để hiển thị cảnh báo trong Chẩn đoán.
  - **Đường dẫn đóng gói:** `resources/pty-host/termi-pty-host.exe` (qua `extraResources` trong `apps/desktop/electron-builder.yml`). **TUYỆT ĐỐI KHÔNG** đặt trong `resources/conpty/` (giữ nguyên cấu trúc cho `verify-conpty.mjs`) và **KHÔNG** đặt trong `app.asar`.
- **Ký số & bảo toàn chữ ký Microsoft:** giữ nguyên `win.signExts: ["!OpenConsole.exe", "!conpty.dll"]` trong `electron-builder.yml` và `package-win.mjs`. Như vậy `conpty.dll` & `OpenConsole.exe` giữ nguyên chữ ký gốc `CN=Microsoft Corporation`, còn `termi-pty-host.exe` **được ký số** chung cùng `Termi.exe` trong `package:win:prod`.
- **Khả năng tương thích `node-pty`:** trong Prompt 8, **giữ `node-pty@1.1.0`** làm adapter cho macOS/Linux và nhánh fallback an toàn (`in-process-fallback`) trên Windows nếu `termi-pty-host.exe` thiếu/hỏng (qua interface chung `PtyBackend`). Việc gỡ bỏ hoàn toàn `node-pty` trên Windows (gồm `winpty-agent.exe`) sẽ đánh giá ở ADR dọn dẹp sau khi PTY Host ổn định.

### 1.5. Đánh giá tác động lên Dung lượng, RAM, Chuỗi cung ứng & WACK/MSIX

1. **Dung lượng RC & `.appx`:**
   - Hiện tại (`release/`): `Termi-0.2.0-win-x64-setup-unsigned-rc.exe` = `132,532,078` B (`126.4 MB`), portable = `116,655,834` B (`111.3 MB`), store `.appx` = `179,919,623` B (`171.6 MB`).
   - Dự phóng thêm **`~0.25–0.6 MB`** giải nén (**`< 0.5%`** dung lượng bộ cài nén). Không làm phình `app.asar`.
2. **RAM Private Working Set & cách `benchmark.mjs` cộng gộp:**
   - Baseline đo thật (`reports/ram-gate.json`, `2026-12-29T17:41:48.085Z`, `Termi.exe` `c677ec90...`): 1 tab = **`164.4 MB`** (trần CI `<= 196 MB`), 5 tab = **`202.4 MB`** (trần CI `<= 260 MB`), `steadyStateLeak` = **`-8.0 MB`** (trần CI `<= +20 MB`), `osHandleDelta` = **`+33`** (trần CI `<= +150`).
   - Dự phóng thêm cho `termi-pty-host.exe`: `~2–5 MB` Private WS nền + ring buffer động tối đa `512 KiB`/phiên (`~2.5 MB` ở 5 tab). Tổng dự phóng: 1 tab `~167–170 MB` (còn dư `~26–29 MB`), 5 tab `~207–212 MB` (còn dư `~48–53 MB`), `steadyStateLeak ~0 MB` (vì buffer được giải phóng ngay khi `CLOSE`).
   - **Thay đổi bắt buộc ở `scripts/benchmark.mjs`:**
     - Dòng `176-181` (`classifyProcessRole`): thêm `if (n === 'termi-pty-host') return 'termi';` để tính gộp RAM/CPU/HandleCount của PTY Host vào bucket `termi`.
     - Dòng `98-125` (`sampleProcessTreeWin32`): vì `termi-pty-host.exe` chạy detached (và sau khi Main khởi động lại thì KHÔNG còn là tiến trình con của `rootPid`!), `benchmark.mjs` phải đọc `diag.pty.hostPid` (và danh sách `ownedPids`) để **nạp bổ sung vào `treeIds` (khử trùng lặp)**, cùng với việc theo dõi `hostPid` trong `runStandaloneEcoScenario` và dọn sạch `hostPid` ở cuối bài đo để `leakedPidsAfterExit` không bị bỏ sót hoặc báo sai.
3. **Chuỗi cung ứng (`sbom-baseline.json`, `THIRD_PARTY_NOTICES.md`, `verify-packaged-asar.mjs`, 0 CVE):**
   - `0` phụ thuộc npm mới, `0` crate Rust bên thứ ba (chỉ Rust `std` — `MIT OR Apache-2.0`).
   - `verify-packaged-asar.mjs` không bị ảnh hưởng (`termi-pty-host.exe` nằm ngoài `app.asar` và `app.asar.unpacked`).
   - Đề xuất thêm **1 mục first-party** `termi-pty-host` (version khớp repo, `MIT`, `termi:origin: "first-party-native-rust"`, `rustc: "1.98.1"`, SHA-256) vào `scripts/generate-sbom.mjs`, cập nhật `scripts/sbom-baseline.json` (`474 → 475` components) và `THIRD_PARTY_NOTICES.md` (chốt ở Mục 8 #6). Giữ nguyên **5 scoped overrides** và **`0` CVE** (`audit --prod` & `audit`).
4. **Tương thích Microsoft Store `.appx` / WACK (`appcert.exe`):**
   - Kết quả WACK hiện tại (`reports/wack-result-k2.xml`): **`23/24 PASS`** (`13/13` bắt buộc `OPTIONAL="FALSE"` PASS; `1` tùy chọn S-Mode `INDEX=88 Blocked executables` FAIL do `Termi.exe`, `conpty.node`, `winpty.dll`, `winpty-agent.exe` đã tham chiếu `kernel32.dll!CreateProcessW`).
   - `termi-pty-host.exe` **không** cài Windows NT Service (`windows.service`), **không** tạo `startupTask`, **không** mở cổng TCP/UDP, có `VS_VERSION_INFO` và `asInvoker` hợp lệ → dự kiến **không làm fail bài bắt buộc nào của `appcert.exe`**.
   - **Lưu ý chính sách Store & Desktop Bridge Job Object:** chính sách Microsoft Store hạn chế daemon nền chạy vô thời hạn sau khi đóng UI. Thiết kế của Termi: mặc định **TẮT** giữ phiên nền (thoát sạch ngay lập tức); khi người dùng chủ động bật mới giữ phiên kèm `idleTTL` hữu hạn và tự thoát ngay khi `activeSessions == 0`. Ngoài ra, khi chạy trong container MSIX Centennial, cần kiểm chứng thực tế ở Bước 2 xem `CreateProcessW` có cho phép `CREATE_BREAKAWAY_FROM_JOB` hay trả `ERROR_ACCESS_DENIED` (nếu bị từ chối thì fallback không breakaway và ghi rõ trạng thái `breakawaySupported: false` — Mục 4 & 8 #5).

---

## 2. Kênh IPC Cục bộ & Xác thực Windows Named Pipe

### 2.1. Đặt tên & Cô lập ranh giới (kể cả UIPI Admin vs Thường)

- **Tuyệt đối không mở cổng TCP/UDP hay HTTP localhost.** Giao tiếp duy nhất qua **Windows Named Pipe**:
  ```text
  \\.\pipe\termi-pty-v1-<sidHash8>-<profileHash8>-<ilTag>
  ```
  - `<sidHash8>`: 8 ký tự hex đầu của SHA-256 chuỗi SID người dùng hiện tại (`ConvertSidToStringSidW`).
  - `<profileHash8>`: 8 ký tự hex đầu của SHA-256 đường dẫn canonical viết thường của `app.getPath('userData')` (cô lập tuyệt đối giữa profile thật và E2E `TERMI_USER_DATA_DIR`).
  - `<ilTag>`: `m` (Medium Integrity Level) hoặc `h` (High / Elevated Administrator IL). **Ngăn chặn hoàn toàn phá vỡ ranh giới UIPI:** cửa sổ Termi thường (Medium IL) không bao giờ dùng chung PTY Host hay pipe với cửa sổ Admin (High IL)!

### 2.2. DACL, Mandatory Label & Chống Pipe Squatting

Khi gọi `CreateNamedPipeW`:
- `dwOpenMode`: `PIPE_ACCESS_DUPLEX | FILE_FLAG_OVERLAPPED | PIPE_REJECT_REMOTE_CLIENTS | (isFirstInstance ? FILE_FLAG_FIRST_PIPE_INSTANCE : 0)`.
  - `PIPE_REJECT_REMOTE_CLIENTS`: chặn mọi kết nối qua SMB/mạng từ máy khác.
  - `FILE_FLAG_FIRST_PIPE_INSTANCE`: nếu tiến trình lạ chiếm trước tên pipe, Host từ chối chạy ngay thay vì gắn nhầm vào pipe giả.
- `SECURITY_ATTRIBUTES` (`bInheritHandle: FALSE`) dùng SDDL động chứa **Protected DACL (`D:P`)** + **Mandatory Label SACL (`S:(ML;...)`)**:
  - Host Medium IL: `D:P(A;;GA;;;<USER_SID>)S:(ML;;NW;;;ME)` → chặn mọi tài khoản khác (`D:P` bỏ kế thừa) **và** chặn tiến trình Low-IL / AppContainer cùng user (`No Write Up` ở Medium).
  - Host High IL: `D:P(A;;GA;;;<USER_SID>)S:(ML;;NW;;;HI)` → chặn thêm tiến trình Medium-IL cùng user.
  - *(Kiểm chứng ở Bước 2: gán Mandatory Label mức `<=` IL của chính tiến trình qua `LABEL_SECURITY_INFORMATION` không cần `SeSecurityPrivilege`; cần unit test thật xác nhận không lỗi `ERROR_ACCESS_DENIED`.)*
- **Xác thực hai chiều (Peer PID/SID/IL/Image):**
  - **Host kiểm tra Client** ngay sau `ConnectNamedPipe`: `GetNamedPipeClientProcessId` → `OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION)` → kiểm tra `TokenUser` SID khớp tuyệt đối + `TokenIntegrityLevel` đúng mức `ilTag`. Sai → đóng handle ngay không đọc dữ liệu.
  - **Main kiểm tra Host** ngay sau `CreateFileW` (trước khi gửi token): `GetNamedPipeServerProcessId` → kiểm tra `TokenUser` SID khớp + `TokenIntegrityLevel` khớp + `QueryFullProcessImageNameW` khớp chính xác đường dẫn `termi-pty-host.exe` đã đóng gói (chặn tấn công tráo tiến trình trên cùng SID nếu bị chiếm tên).

### 2.3. Quản lý Auth Token 256-bit (Tương thích `safeStorage` fail-closed)

Lưu ý kỹ thuật thực tế: trên Windows Electron `45.8.2`, `safeStorage.encryptString()` dùng **Chromium `OSCrypt` (`v10` AES-256-GCM + khóa DPAPI trong `Local State`)**, **không** tương thích trực tiếp từng byte với API Win32 `CryptUnprotectData` thô. Vì vậy thiết kế đúng như sau:
1. Khi Main khởi động một tiến trình `termi-pty-host.exe` mới, Main sinh `authToken = crypto.randomBytes(32)` và truyền cho Host **một lần duy nhất qua anonymous stdin pipe (inherited handle)** — **tuyệt đối không** truyền qua CLI args (tránh lộ qua `Win32_Process.CommandLine`) hay biến môi trường (tránh lộ qua PEB). Host đọc đúng 32 byte, đóng stdin handle, giữ token hoàn toàn trong RAM và xóa bằng `SecureZeroMemory` (volatile zeroing) khi thoát.
2. Main ghi `<userData>\pty-host\host-<ilTag>.meta.json` (PID, pipeName, protocolVersion, startedAt, exeSha256) và lưu `authToken` đã mã hóa qua **`safeStorage.encryptString()`** vào `<userData>\pty-host\host-<ilTag>.tok` (kèm NTFS ACL chỉ cho `<USER_SID>`). **Không log token.**
3. Khi Main restart (sau kill/crash/chế độ giữ phiên nền), **chính Electron Main** giải mã `.tok` qua `safeStorage.decryptString()` rồi gửi trong khung `HELLO` (Host so sánh constant-time).
4. **Fail-closed:** nếu `safeStorage.isEncryptionAvailable() === false`, Main **từ chối ghi `.tok` xuống đĩa** (chỉ giữ token trong RAM để phục vụ reload/crash renderer; hiển thị cảnh báo song ngữ `en`/`vi` rằng khôi phục xuyên lần khởi động lại bị tắt do thiếu mã hóa OS).

### 2.4. Giao thức nhị phân có phiên bản (`TPH1`)

Mọi khung đều dùng **Header 20 byte cố định (Little-Endian)**:

| Offset | Kích thước | Trường | Ràng buộc kiểm tra |
| ---: | ---: | :--- | :--- |
| `0` | `4` | `magic` | Bắt buộc `0x54504831` (`"TPH1"`) |
| `4` | `1` | `version` | Bắt buộc `1` |
| `5` | `1` | `msgType` | Phải nằm trong bảng opcode hợp lệ |
| `6` | `2` | `flags` | Bit 0: `FLAG_RESPONSE`, Bit 1: `FLAG_END_STREAM` (các bit khác bắt buộc `0`) |
| `8` | `4` | `requestId` | `0` cho push event; `> 0` khớp RPC request/response |
| `12` | `4` | `payloadLen` | Khống chế: control JSON `<= 256 KiB` (`SPAWN` `<= 128 KiB`), data/replay `<= 64 KiB`, trần cứng parser `1 MiB` |
| `16` | `4` | `crc32` | CRC-32C trên bytes `0..16` + payload (phát hiện hỏng khung/cắt cụt) |

**Bảng lệnh tối thiểu (`msgType`):**

| Opcode | Tên | Hướng | Định dạng payload | Ý nghĩa |
| :---: | :--- | :---: | :--- | :--- |
| `0x01` / `0x81` | `HELLO` / `HELLO_ACK` | C↔S | JSON (+ 32B token nhị phân) | Xác thực token, đàm phán phiên bản, trả `hostPid`, `conptyRuntime`, `conptyVersion`, `conptyFallbackReason`, `breakawaySupported`, `idleTtlMs` |
| `0x02` / `0x82` | `SPAWN` / `SPAWN_OK` | C↔S | JSON | Tạo ConPTY + Shell trong Session Job riêng, trả `pid`, `sessionId`, trạng thái ConPTY |
| `0x03` / `0x83` | `LIST` / `LIST_OK` | C↔S | JSON | Liệt kê metadata mọi phiên sống (và phiên vừa thoát chưa thu dọn) |
| `0x04` / `0x84` | `ATTACH` / `ATTACH_READY` | C↔S | JSON | Gắn client vào phiên từ `lastSeenSeq`, đẩy `REPLAY_CHUNK*` rồi khóa ranh giới chuyển sang `DATA_OUT` không rơi/trùng byte |
| `0x05` | `DETACH` | C→S | JSON | Ngắt theo dõi `sessionId` (hoặc `*`) **không** kill shell |
| `0x06` | `RESIZE` | C→S | Compact binary (`cols: u16, rows: u16`) | Gọi `ConptyResizePseudoConsole` (kẹp `[10..500] × [4..200]`) |
| `0x07` | `WRITE` | C→S | Compact binary (`sidLen: u8, sid, rawBytes`) | Ghi thẳng phím/chuỗi vào ConPTY input pipe (0 JSON/base64 overhead) |
| `0x08` / `0x91` | `REPLAY` / `REPLAY_CHUNK` | C↔S | JSON req / Binary chunk (`seqStart: u64, seqEnd: u64, rawBytes`) | Lấy `N` dòng / tối đa `maxBytes` cuối từ ring buffer |
| `0x09` | `ACK` | C→S | Compact binary (`sidLen: u8, sid, bytes: u32`) | Xác nhận Renderer đã render xong để giải phóng backpressure |
| `0x0A` / `0x8A` | `CLOSE` / `CLOSE_OK` | C↔S | JSON | Đóng có chủ đích ConPTY + `TerminateJobObject` + giải phóng ring buffer |
| `0x0B` / `0x8B` | `SHUTDOWN` / `SHUTDOWN_ACK` | C↔S | JSON (`mode: 'kill-all' \| 'detach-idle'`) | Thoát hẳn toàn bộ hoặc chuyển sang chế độ nền kèm `idleTtlMs` |
| `0x0C` / `0x8C` | `PING` / `PONG` | C↔S | Binary (`tsMs: u64`, `activeSessions: u32`, `hostPrivBytes: u64`) | Heartbeat (tắt/giãn dài khi `Eco · Paused`) |
| `0x0D` | `SET_POLICY` | C→S | JSON | Cập nhật `keepSessionsAliveOnQuit`, `idleTtlMs`, `crashRecoveryTtlMs` |
| `0x90` | `DATA_OUT` | S→C | Compact binary (`sidLen: u8, sid, seq: u64, rawBytes`) | Stream đầu ra thô từ ConPTY kèm offset `seq` đơn điệu |
| `0x92` | `SESSION_EXIT` | S→C | JSON | Báo shell thoát (`exitCode`, `exitedAt`) |
| `0x9F` | `ERROR` | S→C | JSON (`code`, `message`, `fatal`) | Báo lỗi chuẩn hóa, không treo RPC |

*Kiểm soát lỗi khung:* sai `magic`, `version`, `crc32`, cờ reserved != 0, hoặc `payloadLen > limit` → gửi `ERROR(fatal)` nếu an toàn rồi đóng kết nối ngay. Mọi payload JSON đều được **Main xác thực bằng Zod v4** trước khi sử dụng.

---

## 3. Bảo toàn Giáp CWE-150 & Bộ lọc OSC ở phía Main

### 3.1. Khoảng trống hiện tại phát hiện khi đọc code thật
- Hiện tại `apps/desktop/src/main/pty/pty-service.ts` chuyển thẳng byte đầu ra từ `node-pty` sang Renderer mà **chưa chạy** bộ lọc CWE-150 trong Main (`isBlockedVtQuerySequence` tại `packages/shared/src/security/terminal-shield.ts:148` chỉ mới được gọi trong `tests/unit/wave1-v020-parity.test.ts`; việc chặn thật đang nằm trong xterm.js parser ở `TerminalInstanceManager.ts:397-451`).
- `MAX_REATTACH_BUFFER_BYTES = 64 * 1024` (`pty-service.ts:66`) hiện cắt nguyên `Buffer` chunk ở đầu, **không** căn chỉnh biên UTF-8, **không** cắt bỏ chuỗi ANSI/OSC bị cụt, và **không** vô hiệu hóa chuỗi OSC nguy hiểm / truy vấn echo-back khi `replay`.

### 3.2. Thiết kế `TerminalOutputShield` đặt tại Electron Main (Zero-Trust Host)
Toàn bộ byte từ Named Pipe (cả `DATA_OUT` lẫn `REPLAY_CHUNK`) đều bị Electron Main coi là **dữ liệu không tin cậy** và đi qua bộ lọc trạng thái `packages/shared/src/security/output-shield.ts` **trước khi** chạm `OscIntegrationParser` hoặc gửi xuống Renderer (cả WebGL2 lẫn Ghostty WASM):
- **Buffer giữ phần dư (carry-over) theo phiên:** tối đa `4 KiB` cho chuỗi ESC/CSI/DCS/OSC/APC bị cắt qua ranh giới frame, cộng carry-over tối đa `3 byte` cho ký tự UTF-8 đa byte. Fast-path: nếu chunk không chứa `0x1B`, `0x90`, `0x9B`, `0x9D` và không có state dư → trả thẳng zero-copy.
- **Ở chế độ `live` (`DATA_OUT`):**
  - Cắt bỏ `XTWINOPS` (`CSI 20/21/22/23 t`), `DECRQSS` (`DCS $ q ... ST`), và bản tương đương C1 (`0x9B`, `0x90`).
  - Cắt bỏ `OSC 52` đọc (`?`) khi `osc52ReadPolicy === 'deny'`. Với `OSC 52` ghi/hỏi được chuyển tiếp xuống Renderer, Renderer vẫn bắt buộc kiểm tra `document.hasFocus()` và gọi IPC `APP_CLIPBOARD_WRITE`/`READ` kèm `source: 'osc52'` (được `apps/desktop/src/main/ipc/clipboard-policy.ts` chặn lần 2).
- **Ở chế độ `replay` (`REPLAY_CHUNK`, `isReplay = true`) — chặn triệt để kích hoạt lại:**
  - Cắt bỏ **TOÀN BỘ `OSC 52`** (cả đọc lẫn ghi — không bao giờ ghi đè clipboard hay bật popup xác nhận lại từ lịch sử cũ).
  - Cắt bỏ mọi **chuỗi truy vấn gây echo-back vào stdin của shell đang sống**: `CSI 20–23 t`, `DECRQSS`, `CSI ? u` (Kitty keyboard query), `CSI c` / `CSI > c` (DA1/DA2), `CSI 5 n` / `CSI 6 n` (DSR/CPR), `OSC 10/11/12;?`.
  - Cắt bỏ payload chuyển tệp Kitty Graphics `APC G` (`t=f` / `t=t`) và `OSC 9;4` cũ.
  - **Không** kích hoạt `onCommandExecuted` / `onCommandCompleted` (ghi lịch sử hoặc workflow recorder) trên stream replay.

### 3.3. Ring Buffer trong `termi-pty-host.exe` (không hỏng UTF-8 / ANSI)
- Mỗi phiên có circular byte buffer riêng trong RAM (**mặc định `512 KiB`**, cấu hình `64 KiB–2 MiB`, tổng trần toàn Host `32 MiB`). **Không bao giờ ghi scrollback thô ra đĩa.**
- Lưu `baseOffset: u64` và `endOffset: u64`. Khi cần `REPLAY(maxLines, maxBytes, fromSeq)`:
  1. Nếu `fromSeq >= baseOffset && fromSeq <= endOffset` (trường hợp reload renderer thông thường): cắt từ đúng `fromSeq` để không mất hoặc lặp byte.
  2. Nếu là nối lại mới / yêu cầu `N` dòng cuối: quét ngược tối đa `maxBytes` đếm ký tự `\n` đủ `N` dòng.
  3. **Căn biên UTF-8:** nếu byte bắt đầu có `(b & 0xC0) == 0x80` (continuation byte), tiến lên tối đa 3 byte tới đầu codepoint hợp lệ.
  4. **Căn biên ANSI/OSC/DCS/APC:** quét tối đa `4 KiB` đầu lát cắt; nếu phát hiện bị cắt giữa chuỗi escape (như thiếu `ESC [` / `ESC ]` trước `BEL` hoặc `ST` hoặc CSI final byte `0x40..0x7E`), bỏ phần đuôi mồ côi đó và bắt đầu sau terminator sạch.
  5. **Alt-screen:** Host lưu offset lần gần nhất gặp `CSI ? 1049/1047/47 h/l`; nếu phiên đang ở alternate screen, replay từ mốc vào alt-screen (nếu còn trong buffer) và sau `ATTACH_READY`, Main gửi một nhịp resize bounce an toàn (hoặc chỉ dẫn redraw) để TUI như `vim`/`htop` tự vẽ lại chính xác.

---

## 4. Vòng đời Thoát hẳn, Chế độ Giữ phiên Nền & 0 PID Mồ côi

### 4.1. Cài đặt song ngữ & tương thích ngược
- **Giữ nguyên** `terminal.durableSessions` (mặc định `true`) cho việc nối lại khi reload/crash renderer (không làm gãy cài đặt và test hiện có).
- **Thêm 3 trường mới** trong `TerminalSettingsSchema` (`packages/shared/src/ipc/schemas.ts`):
  - `keepSessionsAliveOnQuit: z.boolean().default(false)` — **mặc định TẮT**.
  - `keepSessionsPrompted: z.boolean().default(false)` — đánh dấu đã hỏi lần đầu.
  - `backgroundHostIdleTtlMinutes: z.number().int().min(1).max(1440).default(30)` — `idleTTL` khi giữ nền và không có client gắn kết.
  - `backgroundHostIdleTtlMs: z.number().int().min(1000).max(86_400_000).optional()` — tùy chọn ms phục vụ cấu hình chính xác/E2E qua `settings.json` (không thêm biến môi trường ẩn).
  - `crashRecoveryTtlMs: z.number().int().min(1000).max(3_600_000).default(300_000)` — cửa sổ ân hạn 5 phút khi Electron Main chết bất ngờ.
- **Hộp thoại hỏi lần đầu (song ngữ `en`/`vi`, 0 khóa thiếu, 0 chuỗi EN sót ở `vi`):**
  - Xuất hiện khi người dùng bấm đóng cửa sổ thường cuối cùng (không kích hoạt bởi `SIGINT`/`SIGTERM`/test không tương tác có `keepSessionsPrompted: true`) lúc có `>= 1` phiên đang chạy và `keepSessionsPrompted === false`.
  - Hai nút rõ ràng: **Thoát & đóng toàn bộ phiên** (*Quit & close all sessions*, focus mặc định) | **Giữ phiên chạy nền** (*Keep sessions running in background*), kèm ô kiểm **Ghi nhớ lựa chọn của tôi** (*Remember my choice*). Thay đổi lại bất cứ lúc nào trong **Cài đặt → Terminal & Khởi động**.
  - Menu khay hệ thống (Tray) và Command Palette luôn có lệnh **Thoát hẳn Termi** (*Quit Termi Completely*) để kết thúc toàn bộ dù đang bật giữ nền.

### 4.2. Cơ chế 0 PID mồ côi bằng Windows Job Objects
- Mỗi phiên shell trong `termi-pty-host.exe` được gán vào một **Job Object riêng** có cờ `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`.
  - Khi **Electron Main bị kill**, Host vẫn sống ⇒ Job Object vẫn mở ⇒ **shell & AI agent sống sót**.
  - Khi **Host bị kill/crash**, kernel Windows tự đóng handle Job ⇒ **0 `OpenConsole.exe` / `pwsh.exe` / tiến trình con mồ côi**.
- Khi người dùng **thoát hẳn** (`SHUTDOWN('kill-all')`):
  1. Host đóng input pipe, gọi `ConptyReleasePseudoConsole` + `ConptyClosePseudoConsole` cho từng phiên.
  2. Chờ tối đa `300 ms` để shell thoát êm.
  3. Gọi `TerminateJobObject` + đóng Job handle (bảo đảm sạch cả cây tiến trình con hơn hẳn `taskkill /T /F`).
  4. Xóa `host-<ilTag>.meta.json` và `host-<ilTag>.tok`, `SecureZeroMemory` token, thoát mã `0`.
  5. Main chờ `SHUTDOWN_ACK` + Host exit tối đa `3000 ms`; quá hạn thì fallback `TerminateProcess(hostPid)` (vẫn kéo sập toàn bộ Session Jobs nhờ `KILL_ON_JOB_CLOSE`).
- **Tách Job của Main:** Main khởi chạy `termi-pty-host.exe` với `DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW | CREATE_BREAKAWAY_FROM_JOB`. Nếu hệ điều hành/MSIX trả `ERROR_ACCESS_DENIED`, tự động thử lại không có `CREATE_BREAKAWAY_FROM_JOB`, ghi `breakawaySupported: false` vào `PtyDiagnostics` và hiển thị cảnh báo trung thực song ngữ `en`/`vi`.

### 4.3. Chính sách `idleTTL` & Phục hồi Crash (`crashRecoveryTtlMs`)
- **Bật giữ nền (`keepSessionsAliveOnQuit === true`):** khi đóng Main sạch, Main gửi `SHUTDOWN('detach-idle')` → khi `attachedClients == 0`, Host bắt đầu đếm `idleTTL` (mặc định `30` phút). Nếu hết `idleTTL` không ai gắn kết, hoặc ngay khi `activeSessions == 0` (sau `2s` ân hạn), Host tự đóng sạch và thoát.
- **Tắt giữ nền (`keepSessionsAliveOnQuit === false`) nhưng Main chết bất ngờ (crash / `taskkill /F`, KHÔNG có `SHUTDOWN('kill-all')`):** Host vẫn giữ phiên trong **cửa sổ ân hạn khôi phục sự cố `5` phút (`crashRecoveryTtlMs`)** để việc crash/kill Main không làm mất phiên AI agent đang chạy! Mở lại Termi trong 5 phút sẽ hiện thanh thông báo song ngữ cho phép **Nối lại phiên cũ** hoặc **Đóng phiên cũ**. Quá 5 phút không ai mở lại → Host tự thoát sạch (`0` PID). *(Điểm này nêu rõ để duyệt ở Mục 8 #4.)*

### 4.4. Ma trận khôi phục lỗi (không treo app, đủ song ngữ `en`/`vi`)

| Sự cố | Trạng thái Shell / PTY | Hành vi Main & Renderer |
| :--- | :--- | :--- |
| Reload / Crash Renderer | Sống 100% trong Host | Renderer mới gọi `pty.list()` → `pty.reattach()` → replay đã lọc CWE-150/OSC + nối tiếp `seq`. Hiện toast song ngữ. |
| Đóng cửa sổ (giữ nền ON) hoặc kill Main | Sống trong Host (`idleTTL` 30p / crash grace 5p); tiếp tục drain pipe vào ring buffer để agent không kẹt | Mở lại Termi → giải mã `.tok` qua `safeStorage` → nối pipe + xác minh peer → `LIST` + `ATTACH` + `REPLAY` → dựng lại đúng tab, PID và scrollback. |
| Kill / Crash `termi-pty-host.exe` | Đóng sạch tự động bởi `KILL_ON_JOB_CLOSE` | Main từ chối mọi RPC đang treo với `PtyHostDisconnectedError`, xóa `.meta.json`/`.tok`, đánh dấu phiên `exited` (`host-crashed`), **giữ nguyên chữ trên màn hình xterm.js**, hiện banner song ngữ + nút Khởi động lại phiên (lười khởi tạo Host mới). |

---

## 5. Hiệu năng, Backpressure & `Eco · Paused`

- **Mục tiêu nghiệm thu so với baseline K2 (`reports/benchmarks.json`, `2026-12-30T03:43:23.852Z`):**
  - WebGL2 echo `p50`: baseline **`3.8 ms`** (`warm: 4.9 ms`) ⇒ trần Bước 2: **`<= 4.8 ms`** (`<= +1.0 ms`).
  - Burst 5 MB: baseline **`5,282,965 B` (`1.09 MB/s`, `0` drops)** ⇒ trần Bước 2: **`0` byte rơi**.
  - `Eco · Paused`: baseline **`0.063%`** (`minimized`), **`0.248%`** (`visible-idle`) ⇒ trần Bước 2: **`< 0.3%`** (`termi-pty-host.exe` mục tiêu **`0.000%` CPU** khi rảnh).
  - `windowReadyToShowMs`: baseline **`489 ms`** (kết nối/khởi chạy Host song song, không chặn `ready-to-show`).
- **Tối ưu độ trễ echo (`~0.1–0.3 ms` ước tính qua pipe):**
  - Gói nhỏ `<= 512 B` khi `unackedBytes < LOW_WATERMARK` (`128 KiB`): Host ghi thẳng ra Named Pipe (**`0 ms` coalesce delay**) và Main fast-path đẩy thẳng qua Electron IPC (`Uint8Array`).
  - Kích thước buffer pipe kernel: `64 KiB` chiều đọc và ghi.
- **Backpressure hai tầng & chống deadlock khi detached:**
  - **Khi có client gắn kết:** Host gom burst tối đa `64 KiB` / `4 ms` (`8 ms` khi `unackedBytes >= 64 KiB`). Khi `unackedBytes + queuedBytes >= HIGH_WATERMARK (512 KiB)`, Host **tạm dừng gọi `ReadFile` trên ConPTY output pipe** để kernel tạo áp lực ngược tự nhiên (không rơi byte); tiếp tục đọc khi nhận khung `ACK` từ Renderer kéo tổng xuống `<= LOW_WATERMARK (128 KiB)`.
  - **Khi không có client gắn kết (`detached`):** Host **LUÔN drain liên tục** ConPTY output pipe vào ring buffer `512 KiB` (ghi đè byte cũ nhất ở đầu ring) để đảm bảo shell / AI agent in `> 64 KiB` log trong nền **không bị block stdout / deadlock**.
- **Đạt `0.000%` CPU trong `Eco · Paused`:**
  - Tuyệt đối **không** dùng polling loop hay timer chu kỳ ngắn trong `termi-pty-host.exe`.
  - Dùng I/O bất đồng bộ thuần OS (`OVERLAPPED` + `CreateIoCompletionPort` / `WaitForMultipleObjects`) ngủ hoàn toàn khi rảnh; mất kết nối pipe đánh thức ngay bằng sự kiện kernel (`ERROR_BROKEN_PIPE`).
  - Main tạm dừng `PING` định kỳ khi ở trạng thái `Eco · Paused` (chỉ kiểm tra lại khi focus/resume hoặc trước thao tác RPC mới).

---

## 6. Kế hoạch Triển khai Theo từng File (cho Bước 2)

### 6.1. File thêm mới
| Đường dẫn | Mục đích |
| :--- | :--- |
| `native/pty-host/Cargo.toml` | Khai báo crate `termi-pty-host` (0 dependencies ngoài, release profile `opt-level="s"`, `lto="fat"`, `strip="symbols"`) |
| `native/pty-host/build.rs` | Nhúng PE `VS_VERSION_INFO` và Windows manifest (`asInvoker`) |
| `native/pty-host/src/main.rs` | Entry point (`#![windows_subsystem = "windows"]`), đọc token 32B từ stdin pipe, vòng đời Host, `idleTTL` / `crashRecoveryTtlMs` |
| `native/pty-host/src/win32_ffi.rs` | Khai báo Win32 FFI mỏng (`kernel32.dll`, `advapi32.dll`), SDDL, Job Objects, Peer PID/SID/IL/Image check |
| `native/pty-host/src/conpty.rs` | `LoadLibraryExW` nạp `conpty.dll` `1.25.261221001` + fallback `kernel32.dll` (`system-conpty`) |
| `native/pty-host/src/pipe_server.rs` | Named Pipe server overlapped (`PIPE_REJECT_REMOTE_CLIENTS`, `FILE_FLAG_FIRST_PIPE_INSTANCE`, IOCP/event wait) |
| `native/pty-host/src/protocol.rs` | Codec nhị phân `TPH1` (header 20B, CRC-32C, giới hạn kích thước khung) |
| `native/pty-host/src/ring_buffer.rs` | Circular buffer `512 KiB`/phiên, căn biên UTF-8/ANSI/alt-screen, `replay` N dòng cuối |
| `native/pty-host/src/session.rs` | Quản lý phiên, Job Object `KILL_ON_JOB_CLOSE`, backpressure `ReadFile` pause/resume, detached drain |
| `apps/desktop/scripts/build-pty-host.mjs` | Build `cargo build --release` (hỗ trợ tự dò `vswhere`/MSVC `14.44.35207` khi cần) + chép ra `apps/desktop/resources/pty-host/termi-pty-host.exe` |
| `packages/shared/src/pty-host/protocol.ts` | Codec `TPH1` (TypeScript, thuần `Uint8Array`/no `node:*` nặng) + Zod schema kiểm tra mọi control payload |
| `packages/shared/src/security/output-shield.ts` | Streaming `TerminalOutputShield` (CWE-150, `OSC 52`, chặn truy vấn echo-back và `OSC` nguy hiểm khi replay) |
| `apps/desktop/src/main/pty/pty-backend.ts` | Interface chung `PtyBackend` cho `PtyHostClient` và `PtyService` (fallback / Unix) |
| `apps/desktop/src/main/pty/pty-host-client.ts` | Quản lý spawn/reconnect Host, xác minh peer, `safeStorage` token, gửi/nhận `TPH1`, chạy `TerminalOutputShield` trước `OscIntegrationParser` |
| `apps/desktop/src/renderer/components/QuitConfirmModal.tsx` | Hộp thoại hỏi giữ phiên nền lần đầu (song ngữ `en`/`vi`, accessible focus) |
| `scripts/verify-pty-host.mjs` | Cổng kiểm tra PE `VS_VERSION_INFO`, subsystem GUI, vị trí ngoài `app.asar`, trạng thái chữ ký |
| `tests/unit/pty-host-protocol.test.ts` | Test codec `TPH1`, CRC-32C, payload quá cỡ, framing cắt vụn |
| `tests/unit/output-shield-replay.test.ts` | Test `TerminalOutputShield` live & replay (CWE-150, `OSC 52`, query echo-back, split UTF-8/ANSI) |
| `tests/unit/pty-host-security.test.ts` | Test tên pipe UIPI `m`/`h`, SDDL, `safeStorage` fail-closed, từ chối token sai |
| `tests/e2e/pty-host-persistence.spec.ts` | E2E Electron thật: crash renderer, kill Main + nối lại + replay, kill Host, thoát hẳn 0 PID, `idleTTL`, dialog EN/VI |

### 6.2. File chỉnh sửa
| Đường dẫn | Thay đổi dự kiến |
| :--- | :--- |
| `packages/shared/src/ipc/schemas.ts` | Thêm `keepSessionsAliveOnQuit` (`false`), `keepSessionsPrompted` (`false`), `backgroundHostIdleTtlMinutes` (`30`), kênh IPC mới (`PTY_HOST_GET_STATUS`, `APP_RESOLVE_QUIT_POLICY`, `EVT_PTY_HOST_STATE`), mở rộng `PtyReattachRequestSchema` |
| `packages/shared/src/terminal/types.ts`, `packages/shared/src/index.ts` | Export type `PtyHostStatus`, `QuitPolicyChoice`, module `pty-host/protocol`, `security/output-shield` |
| `apps/desktop/src/main/pty/pty-service.ts` | Implement `PtyBackend`, tái sử dụng `TerminalOutputShield`, giữ vai trò Unix backend & Windows fallback |
| `apps/desktop/src/main/index.ts`, `window-manager.ts`, `ipc/handlers.ts` | Tích hợp `PtyHostClient`, luồng đóng/giữ nền có xác nhận lần đầu, `hostPid`/`ptyHostMode` trong `DIAGNOSTICS_GET_METRICS`, dọn `meta`/`tok` khi thoát hẳn |
| `apps/desktop/src/preload/index.ts` | Bổ sung API tối thiểu cho trạng thái Host & lựa chọn thoát (qua `contextBridge`, Zod validated) |
| `apps/desktop/src/renderer/store/useTermiStore.ts` | Luồng reattach từ Host sau khởi động lại + banner khôi phục khi Host crash / phát hiện phiên cũ |
| `apps/desktop/src/renderer/components/SettingsModal.tsx`, `App.tsx` | Công tắc giữ phiên nền, ô chỉnh `idleTTL`, hiển thị `PtyHostMode` / `hostPid` / `breakawaySupported` trong Chẩn đoán |
| `apps/desktop/src/renderer/i18n/messages.ts` | Thêm đủ khóa `en` + `vi` cho dialog thoát, cài đặt giữ phiên nền, banner khôi phục/lỗi Host |
| `apps/desktop/scripts/build-electron.mjs`, `package-win.mjs`, `after-pack-fuses.mjs`, `electron-builder.yml` | Gọi `build-pty-host.mjs`, thêm `extraResources` (`resources/pty-host`), giữ nguyên `win.signExts: ["!OpenConsole.exe", "!conpty.dll"]` và 6/6 Fuses |
| `package.json` | Gọi build `termi-pty-host` trong pipeline `build` / `package:win*` (không thêm npm dependency nào) |
| `.github/workflows/ci-windows.yml` | In phiên bản `rustc`/`cargo`, build & `cargo test` cho `native/pty-host`, chạy `verify-pty-host.mjs` |
| `scripts/benchmark.mjs`, `scripts/verify-ram-gate.mjs` | Gộp `termi-pty-host` vào bucket `termi`, đọc `hostPid` trực tiếp ngoài cây parent-child, cập nhật cleanup `Eco · Paused` |
| `scripts/generate-sbom.mjs`, `scripts/sbom-baseline.json`, `THIRD_PARTY_NOTICES.md` | Theo dõi `termi-pty-host` (first-party Rust, `MIT`, `0` crate ngoài) nếu được duyệt ở Mục 8 #6 |

---

## 7. Kế hoạch Kiểm thử Nghiệm thu Bắt buộc cho Bước 2

1. **Unit tests (`cargo test` + Vitest):**
   - `cargo test` trong `native/pty-host/`: test ring buffer wrap-around, căn biên UTF-8 (2/3/4 byte), cắt chuỗi ANSI/OSC/DCS bị cụt ở đầu slice, `replay` N dòng cuối, alt-screen marker, drained detached buffer không block, codec `TPH1` (CRC-32C, bad magic/version, oversized frame), SDDL string chứa `D:P` + SID + Mandatory Label `ME`/`HI`.
   - Vitest: `pty-host-protocol.test.ts` (round-trip TS↔Rust format), `output-shield-replay.test.ts` (chặn `CSI 20–23 t`, `DECRQSS`, C1, `OSC 52` đọc/ghi trên replay, `CSI ? u` / `CSI 6 n` / `DA1` / `DA2` / `OSC 10-12;?` trên replay, tách khung giữa chuỗi UTF-8/ANSI), `pty-host-security.test.ts` (tách tên pipe UIPI `m`/`h`, `safeStorage` fail-closed không ghi file `.tok`, từ chối sai token), `i18n-parity.test.ts` (0 khóa thiếu, 0 chuỗi EN sót ở `vi`).
2. **E2E Electron thật (`tests/e2e/pty-host-persistence.spec.ts`, ConPTY thật, 0 mock):**
   - **(a) Crash / reload Renderer:** đặt biến môi trường marker `$env:TERMI_TEST_MARKER='ALIVE'` + in output đặc trưng → reload/crash renderer (`forcefullyCrashRenderer`) → nối lại đúng `sessionId` & PID, đọc được marker và nội dung scrollback.
   - **(b) Đóng cửa sổ (giữ nền ON) & Kill cứng Electron Main (`taskkill /F`):** khởi chạy shell với marker & output Unicode tiếng Việt + màu ANSI + `OSC 52` giả mạo → kill Main → xác nhận `termi-pty-host.exe` + shell PID **vẫn sống** → mở lại Termi → nối lại đúng PID cũ, marker còn nguyên, scrollback đúng nguyên văn tiếng Việt, **không** ghi đè clipboard từ `OSC 52` replay.
   - **(c) Kill `termi-pty-host.exe`:** xác nhận app không treo, banner khôi phục song ngữ `en`/`vi` hiện ra, chữ cũ vẫn đọc được trên xterm.js, mở tab mới tự khởi động Host mới sạch sẽ.
   - **(d) Thoát hẳn (`keepSessionsAliveOnQuit: false`):** xác nhận **0** `termi-pty-host.exe`, **0** `OpenConsole.exe`, **0** `pwsh.exe` mồ côi sau `3s`, file `.meta.json`/`.tok` đã xóa.
   - **(e) `idleTTL` tự thoát khi không còn client:** đặt `backgroundHostIdleTtlMs: 3000` trực tiếp trong `settings.json` của `TERMI_USER_DATA_DIR` cô lập → detach → sau ~`5s` xác nhận Host + mọi shell/OpenConsole tự thoát sạch.
   - **(f) Hộp thoại hỏi lần đầu song ngữ `en`/`vi`:** quét DOM khi `locale: 'vi'` đảm bảo 0 chuỗi EN sót và checkbox ghi nhớ hoạt động.
3. **Cổng hồi quy & phát hành bắt buộc:**
   - `corepack pnpm test:real-env` (`4/4`: OpenSSH/SFTP 52 MB/WSL2/đứt mạng, `0` leak).
   - `node scripts/verify-conpty.mjs` (`3/3` modes: `workspace`, `packaged`, `appx`, `1.25.261221001`, giữ chữ ký Microsoft).
   - `corepack pnpm verify:fuses` (`6/6` trên `Termi.exe`, `RunAsNode: DISABLE`).
   - `node scripts/verify-packaged-asar.mjs` (`0` banned hits; `termi-pty-host.exe` nằm ngoài ASAR).
   - `node scripts/verify-pty-host.mjs` (PE version, GUI subsystem, SHA-256).
   - `node scripts/benchmark.mjs` & `node scripts/verify-ram-gate.mjs` (2 vòng: 1 tab `<= 196 MB`, 5 tab `<= 260 MB`, `steadyStateLeak <= +20 MB`, `osHandleDelta <= +150`, echo `p50 <= 4.8 ms`, burst 5 MB `0` drops, `Eco · Paused` `< 0.3%`, Host idle CPU `0.000%`, `0` PID mồ côi).
   - `generate-sbom.mjs` + `verify-sbom-and-licenses.mjs` + `corepack pnpm audit --prod` + `corepack pnpm audit` (`0` CVE).
   - `package:win:msix` + **`appcert.exe` WACK thật** (`13/13` bắt buộc `OPTIONAL="FALSE"` PASS) + **Clean-VM Windows Sandbox** (cài đặt/chạy/gỡ sạch `termi-pty-host.exe`).
   - Run xanh `.github/workflows/ci-windows.yml` trên runner `windows-latest`.

---

## 8. Đánh đổi, Câu hỏi mở Cần Chốt & Phát hiện thêm

### 8.1. Câu hỏi mở cần duyệt trước Bước 2
1. **Quy tắc `.gitignore` cho `docs/adr/`:** hiện `docs/` đang bị bỏ qua tại `.gitignore:32`. Bạn muốn (A) thêm ngoại lệ `!docs/adr/` để commit ADR vào Git (đề xuất), (B) chuyển ADR ra thư mục mới ngoài `docs/` (vd. `adr/`), hay (C) giữ `docs/adr/pty-host.md` cục bộ?
2. **Ngôn ngữ PTY Host:** xác nhận chọn **Rust `1.98.1` (`std`, 0 crate ngoài)** (đề xuất: an toàn bộ nhớ khi parse dữ liệu không tin cậy + `cargo test` sẵn có + 0 dep mới) hay chuyển sang **C++ MSVC `14.44.35207`** (bỏ yêu cầu `rustc` cho contributor nhưng rủi ro bộ nhớ cao hơn)?
3. **Số phận `node-pty` trên Windows trong Prompt 8:** xác nhận **giữ `node-pty@1.1.0`** song song làm adapter Unix + fallback `in-process-fallback` trên Windows (đề xuất: an toàn, không xóa gói khỏi baseline `474`) hay loại bỏ ngay trên Windows (giảm `~1–2 MB` và bớt cảnh báo `winpty-agent.exe` ở WACK `INDEX=88`, nhưng rủi ro cao)?
4. **Hành vi khi Main bị `taskkill /F` lúc `keepSessionsAliveOnQuit === false`:** xác nhận đề xuất lai — **thoát bình thường** sẽ đóng sạch ngay (`0` PID), còn **crash / kill cứng bất ngờ** (không có `SHUTDOWN('kill-all')`) vẫn giữ phiên trong **cửa sổ ân hạn khôi phục sự cố `5` phút** để thỏa mãn đồng thời mục tiêu (2) lẫn chính sách thoát sạch mặc định?
5. **Cơ chế lưu token + kiểm chứng MSIX `CREATE_BREAKAWAY_FROM_JOB`:** xác nhận truyền token qua stdin anonymous pipe + lưu `.tok` mã hóa `safeStorage` (fail-closed chỉ tắt khôi phục xuyên restart, giữ khôi phục reload); và xác nhận chấp nhận fallback thông báo trung thực nếu MSIX container chặn `CREATE_BREAKAWAY_FROM_JOB` (cũng như ghi rõ mô tả `idleTTL` hữu hạn khi nộp Partner Center).
6. **Ghi nhận SBOM cho binary first-party `termi-pty-host.exe`:** (A) thêm vào `generate-sbom.mjs` + `sbom-baseline.json` (`474 → 475` components) + `THIRD_PARTY_NOTICES.md` (đề xuất để minh bạch chuỗi cung ứng), hay (B) giữ SBOM chỉ đếm thành phần bên thứ ba (`474`)?
7. **Thông số mặc định:** ring buffer `512 KiB`/phiên (trần tổng `32 MiB`), `idleTTL = 30` phút (`1..1440` phút), `crashRecoveryTtlMs = 5` phút, giữ `durableSessions` (default `true`) tách biệt khỏi `keepSessionsAliveOnQuit` (default `false`). Cần điều chỉnh giá trị nào không?
8. **Chống treo CI/E2E với dialog hỏi lần đầu:** **ĐÃ CHỐT** — dùng `settings.json` với `keepSessionsPrompted: true` trong fixture kiểm thử, và cấu hình `backgroundHostIdleTtlMs` / `crashRecoveryTtlMs` trực tiếp qua `settings.json` (không thêm cờ CLI hay biến môi trường ẩn `TERMI_PTY_HOST_IDLE_TTL_MS`).

### 8.2. Phát hiện thêm (ngoài phạm vi Prompt 8 — KHÔNG tự sửa)
1. **Env test hooks ở `apps/desktop/src/main/index.ts:129-144`:** `TERMI_UPDATER_SMOKE` và `TERMI_UPDATE_FEED_URL` (`allowLoopbackFeed`) vẫn còn (đã nằm trong backlog đầu `v0.3` từ K2).
2. **Tài liệu chưa đồng bộ với commit `b5ce19c` (`feat/v0.3.0`):** `CHANGELOG.md`, `FEATURE_MATRIX.md`, `HANDOFF.md`, `SECURITY.md`, `docs/BASELINE.md`, `docs/GATES.md`, `reports/FINAL_AUDIT.md` vẫn ghi `21/21` file / `137/137` unit tests và nhánh `chore/v021-k2-fix`, trong khi thực tế đã có `22` file (`release-gates-extra.test.ts` thêm `4` test → `141`).
3. **Phiên bản đóng gói:** `package.json` gốc và `apps/desktop/package.json` vẫn giữ `0.2.0` (chưa bump lên `0.2.1` hay `0.3.0`).
4. **Menu Tray (`apps/desktop/src/main/window-manager.ts:766-811`):** nhãn `Show Termi Window`, `New Window`, `Toggle Quake Mode`, `Quit Termi Completely` và tooltip đang hardcode tiếng Anh (cần Việt hóa song song khi mở rộng menu thoát hẳn ở Bước 2 hoặc task i18n riêng).
5. **Chênh nhẹ `1.0 MB` trong `reports/ram-gate.json`:** `cold.memoryBreakdownMb.initial.termiPrivateWorkingSetMb = 164.4 MB` vs `cold.tabCycleCheck.termiPrivateWsBeforeMb = 165.4 MB` do hai lần lấy mẫu khác thời điểm lúc startup (hợp lý về kỹ thuật nhưng nên ghi chú rõ).
6. **Cảnh báo `INDEX=88` (S-Mode, optional) trong `reports/wack-result-k2.xml`:** đến từ `Termi.exe`, `conpty.node`, `winpty.dll`, `winpty-agent.exe` tham chiếu `kernel32.dll!CreateProcessW`. Không chặn xuất bản Store Desktop Bridge hiện tại.
