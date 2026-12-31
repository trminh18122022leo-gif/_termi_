# GIT_SYNC_THREAT_MODEL.md — Mô hình Đe dọa Đồng bộ Git Riêng Mã hóa (`v0.5.0`)

Tài liệu này mô tả chính xác cấu trúc mật mã, những gì **lộ** và **không lộ** nếu kho Git đồng bộ bị xâm nhập, cùng các khuyến nghị vận hành an toàn cho **Termi**.

## 1. Cấu trúc Mật mã (Cryptographic Construction)
- **Dẫn xuất khóa (KDF):** **Argon2id** qua `@noble/hashes@2.5.1` (MIT, `0` transitive dependencies).
  - *Lý do dùng `@noble/hashes`:* Electron `45.8.3` (`node 24.24.0`, BoringSSL `openssl: "0.0.0"`) ném `ERR_CRYPTO_ARGON2_NOT_SUPPORTED` khi gọi `node:crypto.argon2Sync`.
  - Tham số mặc định production theo khuyến nghị OWASP: `m = 65536 KiB (64 MiB)`, `t = 3`, `p = 1`, `dkLen = 32` byte, salt ngẫu nhiên CSPRNG `32` byte lưu tại `vault/kdf.json`.
- **Mã hóa xác thực (AEAD):** **AES-256-GCM** (`node:crypto`).
  - Mỗi lần ghi lại một tệp thực thể sẽ sinh **nonce 12 byte ngẫu nhiên mới** bằng `crypto.randomBytes(12)` (không tái sử dụng nonce).
  - **AAD (Additional Authenticated Data):** `termi-git-sync:v1:<logicalEntityPath>` ràng buộc chặt bản mã với đường dẫn tệp logic — chặn tấn công tráo đổi tệp `.enc.json` giữa hai host/group/identity.
  - **Canary xác minh cụm mật khẩu:** `vault/kdf.json` chứa một bản mã canary có AAD `termi-git-sync:v1:vault/kdf.json`; nhập sai cụm mật khẩu bị từ chối ngay ở bước xác thực GCM tag mà không hỏng dữ liệu cục bộ.
- **Vận hành Git:** Mọi lệnh gọi `git` đều dùng `spawn(gitBin, ['-c', 'protocol.ext.allow=never', ...args], { shell: false })`, chặn URL bắt đầu bằng `-`, `ext::`, `fd::`, `--upload-pack`.

## 2. Cấu trúc Kho Đồng bộ
Mỗi thực thể là một tệp mã hóa riêng để hai máy sửa hai host khác nhau merge sạch:
- `vault/kdf.json` — salt, tham số Argon2id, bản mã canary.
- `vault/groups/<id>.enc.json`
- `vault/hosts/<id>.enc.json`
- `vault/identities/<id>.enc.json`
- `vault/port-forwards/<id>.enc.json`
- `vault/settings.enc.json` *(chỉ khi người dùng bật tùy chọn)*

## 3. Nếu Kho Git Bị Lộ: Kẻ Tấn Công Đọc Được Gì vs Không Đọc Được Gì?

| Hạng mục | Kẻ tấn công đọc được khi có bản sao kho Git? | Ghi chú |
| :--- | :--- | :--- |
| Số lượng commit & thời điểm đẩy (`git log`) | **CÓ** | Metadata cố hữu của Git. |
| Số lượng group/host/identity/rule & tên tệp ID | **CÓ** | Ví dụ `vault/hosts/host-ab12cd.enc.json`. |
| Kích thước xấp xỉ của từng bản mã | **CÓ** | Làm tròn theo JSON envelope base64. |
| Tham số Argon2id & salt trong `vault/kdf.json` | **CÓ** | Thiết kế công khai theo chuẩn mật mã. |
| Hostname, IP, cổng, username SSH, ProxyJump, HTTP/SOCKS proxy | **KHÔNG** | Nằm hoàn toàn trong bản mã AES-256-GCM. |
| Startup snippet, biến môi trường, theme, tag, tham chiếu `op://`/`bw://`/`keepassxc://`/`wincred://` | **KHÔNG** | Nằm hoàn toàn trong bản mã AES-256-GCM. |
| Mật khẩu, passphrase, nội dung private key, `connections-secrets.bin` | **KHÔNG (không bao giờ đẩy vào Git)** | Bị loại khỏi snapshot trước cả bước mã hóa. |
| Cụm mật khẩu đồng bộ (sync passphrase) | **KHÔNG (chỉ giữ trong RAM khi chạy lệnh)** | Không lưu xuống đĩa, log hay config. |
| Session Logs & MCP Audit Log | **KHÔNG (chỉ cục bộ)** | Không bao giờ đưa vào kho Git đồng bộ. |

## 4. Rủi ro Còn Lại & Khuyến Nghị Bắt Buộc
1. **Tấn công dò cụm mật khẩu ngoại tuyến (offline brute-force):** Nếu kho Git bị lộ, kẻ tấn công có thể dò mật khẩu ngoại tuyến chống lại `vault/kdf.json`. **Khuyến nghị:** dùng passphrase dài tối thiểu **16–20 ký tự ngẫu nhiên** (hoặc cụm 5–6 từ Diceware).
2. **Đẩy nhầm lên kho công khai (Public Repository):** Termi kiểm tra API GitHub/GitLab trước lần push đầu tiên, hiện **cảnh báo ĐỎ** và chặn đẩy cho tới khi người dùng xác nhận tường minh. **Khuyến nghị:** luôn dùng **kho Private** có bật 2FA.
3. **Kết hợp Chế độ Zero-Secret:** Nên bật **Zero-Secret Mode** và lưu bí mật trong 1Password / Bitwarden / KeePassXC / Windows Credential Manager để ngay cả máy cục bộ cũng không lưu bí mật xuống đĩa.
4. **Ranh giới thiết kế:** Termi **không** có dịch vụ đám mây, **không** đăng nhập, **không** telemetry; kho Git hoàn toàn thuộc quyền kiểm soát của người dùng.
