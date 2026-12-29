# CLAUDE.md — Luật Phát triển & Kiểm định Bắt buộc cho Termi

Tài liệu này khóa cứng định vị sản phẩm, phạm vi không làm trước `v1.0`, chuẩn bằng chứng chống "xanh hình thức" và các bất biến an toàn/bảo mật cho **Termi** tại `C:\termi`. Mọi phiên làm việc đều phải tuân thủ cả tài liệu này lẫn [AGENTS.md](file:///C:/termi/AGENTS.md).

## 1. Định vị Sản phẩm
- Termi là **terminal cục bộ (local-first) cho lập trình viên Windows dùng AI agent**: chạy nhiều agent song song, an toàn trước đầu ra không tin cậy.
- **Không đăng nhập, không telemetry.** Khóa API do người dùng tự giữ (BYOK).
- Đối tượng ưu tiên: lập trình viên Windows / WSL chạy ít nhất một CLI AI agent mỗi ngày kèm các máy chủ SSH cá nhân.

## 2. Không làm trước `v1.0` (Strict Non-Goals)
Không thiết kế, triển khai hoặc mở nhánh công việc mới cho các hạng mục sau trước khi đạt `v1.0`:
1. Dịch vụ đồng bộ vault hoặc AI trên đám mây (SaaS).
2. Ứng dụng iOS / Android.
3. RDP RemoteApps, Cisco IOS, Wake-on-LAN trong lõi.
4. Tự viết ngăn xếp SSH riêng (dùng OpenSSH gốc trên Windows 11).
5. Chợ plugin công khai (chưa có SDK và công cụ ký gói cho bên thứ ba).
6. Đổi khung ứng dụng sang Tauri (hoặc Qt / runtime desktop khác; giữ Electron).

## 3. Chuẩn Bằng chứng cho Nhãn `VERIFIED` (Chống "Xanh hình thức")
Chỉ được phép ghi `VERIFIED` khi đính kèm đầy đủ **4 thành phần**:
1. **Lệnh chạy lại được** (reproducible command).
2. **Log / kết quả thực tế** quan sát được từ lần chạy đó.
3. **Ngày kiểm chứng** (định dạng `YYYY-MM-DD`).
4. **Mã băm SHA-256** của đúng bản build / artifact được kiểm chứng.

**Các mục sau tuyệt đối KHÔNG được tính là `VERIFIED`:**
- Parser hook chưa render/hoạt động thật (ví dụ: `parseKittyGraphicsApc`).
- Manifest mẫu chưa kích hoạt COM/OS thực tế (ví dụ: `msix-terminal-handoff.xml`).
- Nhánh / tính năng còn gắn nhãn `Experimental` hoặc `Beta` (ví dụ: `ghostty-web@0.4.0`).
- Chế độ mô phỏng `-DryRun` (ví dụ: `qa-windows-installer.ps1 -DryRun`).
- Mock / loopback server thay cho dịch vụ thật khi cổng yêu cầu môi trường thật (OpenSSH/SFTP thật, UAC thật, WACK, Clean-VM Sandbox).

## 4. Tính Toàn vẹn Kiểm thử
- **Không sửa, làm yếu, hoặc bỏ qua (`skip`/`only`) test** để ép xanh.
- Khi một bài test hoặc cổng kiểm định không chạy được (thiếu môi trường, phần cứng, chứng thư, distro WSL2, v.v.), bắt buộc ghi trạng thái **`BLOCKED`** và **nêu rõ lý do cụ thể**.

## 5. An toàn Bí mật & Ranh giới Phê duyệt
- **Không bao giờ commit bí mật** (private key, token, mật khẩu, file `.pfx`, chứng thư ký số, thông tin xác thực đám mây).
- **Bắt buộc hỏi xác nhận rõ ràng của người dùng trước khi:**
  - Xóa dữ liệu.
  - Chạy `git push`.
  - Phát hành (GitHub Release, nộp Microsoft Store, npm publish).
  - Ký số production (Authenticode / Azure Trusted Signing).

## 6. Bất biến UI & Bảo mật
- **Song ngữ bắt buộc:** Mọi chuỗi giao diện người dùng (UI) phải có đầy đủ cả **`en`** và **`vi`** (0 chuỗi sót). Dữ liệu đầu ra terminal thô, lệnh shell, ID gói và mã băm không dịch.
- **Giữ nguyên 6/6 Electron Security Fuses** trên `Termi.exe` sau đóng gói:
  - `RunAsNode`: `DISABLE`
  - `EnableCookieEncryption`: `ENABLE`
  - `EnableNodeOptionsEnvironmentVariable`: `DISABLE`
  - `EnableNodeCliInspectArguments`: `DISABLE`
  - `EnableEmbeddedAsarIntegrityValidation`: `ENABLE`
  - `OnlyLoadAppFromAsar`: `ENABLE`
- **Giữ nguyên CSP nghiêm ngặt** (không `unsafe-inline` script, không `eval()`/`new Function()`, chỉ `'wasm-unsafe-eval'` khi cần WASM cục bộ), `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, xác thực Zod + `senderFrame` trên mọi kênh IPC.
- **Giữ nguyên giáp bảo mật CWE-150**: tách chính sách đọc/ghi `OSC 52` (mặc định từ chối đọc, chỉ ghi khi cửa sổ focus), chặn `CSI 20–23 t` / `DECRQSS`, allowlist + xem trước `OSC 8`, lọc ký tự điều khiển khi kéo thả / dán nhiều dòng, và phòng vệ tệp `validateKittyGraphicsFileTransfer`.

## Ngữ cảnh Vận hành & Tham chiếu
- Workspace: `C:\termi` | Package manager: `corepack pnpm` | Shell: Windows PowerShell 5.1.
- Thứ tự ưu tiên lộ trình: **đóng `v0.2.1` (6 release blockers) trước khi thêm tính năng mới.**
- Tài liệu gốc liên quan:
  - Kiểm kê thực tế & sai lệch báo cáo: [docs/BASELINE.md](file:///C:/termi/docs/BASELINE.md)
  - Sổ đăng ký cổng nghiệm thu: [docs/GATES.md](file:///C:/termi/docs/GATES.md)
  - Hợp đồng kỹ thuật chung: [AGENTS.md](file:///C:/termi/AGENTS.md)
  - Hai báo cáo đầu vào: `docs/input/Hướng phát triển Termi lộ trình ngang tầm các nền tảng hàng đầu.pdf` và `docs/input/Termius_XPipe_Termi_v0.2.0.pdf`.
