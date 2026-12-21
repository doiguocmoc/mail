# Mục tiêu dự án và những gì đã làm

Tài liệu này tóm tắt mục tiêu của **LBK Mail** (bản fork tự lưu trữ) và các thay đổi đã thực hiện so
với upstream [`coworkinc/mailflare`](https://github.com/coworkinc/mailflare). Danh sách thay đổi bằng
tiếng Anh nằm ở [FORK.md](../FORK.md); hướng dẫn triển khai và vận hành ở [README.md](../README.md).

## 1. Mục tiêu

- **Tự lưu trữ hoàn toàn trên một VPS**: LBK Mail là nền tảng email và cộng tác (Email, Calendar,
  Contacts, Booking, Drive, Video calls, Launcher) chạy bằng Docker, không phụ thuộc Cloudflare hay
  bất kỳ dịch vụ trung gian nào.
- **Không dùng Cloudflare cho thư**: nhận thư bằng SMTP listener tích hợp sẵn trong ứng dụng (cổng
  25), gửi thư qua Postfix trên máy chủ (cổng 2525) có OpenDKIM ký, dữ liệu lưu cục bộ trong volume
  Docker `/data`.
- **Một bản cài phục vụ nhiều domain**: mỗi domain có admin riêng, chỉ thấy và quản lý domain, tài
  khoản, hộp thư của mình.
- **Cấu hình bằng giao diện Admin**: Public URL, HTTPS/webmail từng domain, tên host webmail, phân
  quyền admin theo domain đều đặt được trong Admin, không cần sửa file hay chạy lệnh trên máy chủ.
- **Tiếng Việt là ngôn ngữ mặc định**, kèm tiếng Anh.
- **Bỏ hoàn toàn giấy phép**: xoá trang Giấy phép, API Paymug, bảng `license_settings` và mọi cổng kiểm tra Pro/Team của upstream — mọi tính năng mở sẵn.
- **Thông tin DNS và kiểm tra DNS phản ánh đúng thực tế vận hành** (ví dụ kiểm tra SPF theo địa chỉ
  công khai của bản cài, không chỉ kiểm tra có bản ghi).

## 2. Kiến trúc triển khai

```
Internet ──(MX, :25)──────▶ Container lbkmail (:25, SMTP listener) ──▶ SQLite + /data
Trình duyệt ──(HTTPS :443)─▶ Caddy ──▶ 127.0.0.1:3000 (web app, JMAP, realtime)
Container ──(SMTP :2525)──▶ Postfix (host) ──OpenDKIM (:8891)──▶ MX người nhận
```

| Thành phần | Vai trò |
| --- | --- |
| Container `lbkmail` (Node 22) | Web app, JMAP, SMTP listener cổng 25, hàng đợi tác vụ, backup; lưu SQLite và tệp trong volume `lbkmail-data` (`/data`). |
| Postfix (host, cổng 2525) | Relay thư đi cho container (qua `mynetworks`); nhường cổng 25 cho listener nhận thư. |
| OpenDKIM (host, milter `:8891`) | Ký DKIM thư đi. Private key nằm trên host; public key hiển thị ở trang DNS của domain. |
| Caddy (host, 80/443) | Reverse proxy HTTPS, On-Demand TLS hỏi app qua `/api/internal/caddy/ask`. |
| DNS tại registrar | Bản ghi A `mail.<domain>` trỏ về IP VPS, MX, SPF, DKIM TXT, DMARC; PTR khớp `MAIL_HOSTNAME`. |

Dữ liệu trên `/data`: SQLite `lbkmail.sqlite`, tệp đính kèm và raw mail trong `/data/blobs`, bản sao
lưu trong `/data/blobs/backups`, kết quả kiểm tra DNS lưu trong `/data/blobs/dns-checks`.

## 3. Những gì đã làm

### 3.1. Tách khỏi Cloudflare, chạy hoàn toàn trên VPS

- `2f7209a9` — CSP chỉ thêm `upgrade-insecure-requests` khi không bật `LBKMAIL_ALLOW_HTTP=1`, để app
  hiển thị đúng khi chạy HTTP trực tiếp (trước khi có TLS) thay vì bị trình duyệt đổi mọi CSS/JS sang
  HTTPS.
- `3a7a2791` — Bỏ toàn bộ phụ thuộc Cloudflare khi chạy thư: `lbkmail.config.json` chỉ gồm plugin
  không dùng Cloudflare (`email-smtp`, `email-tracking`, `email-notes`, `email-unified-inbox`,
  `email-client`, `calls-jitsi` và các app plugin); drizzle dùng adapter SQLite nội bộ thay cho
  connector D1; provider gửi/nhận mặc định trên Node là `smtp` (SMTP listener cổng 25 cho nhận,
  SMTP server qua plugin `email-smtp` cho gửi); tắt Turnstile và tuỳ chọn Workers AI; build không
  còn mặc định `LBKMAIL_PLUGINS_PRESET=full`.
- `84933ebf` — Bỏ hẳn connector D1 read-session; kiểm tra cấu hình SMTP cục bộ chỉ cần host.
- `d56c306e` — Cập nhật chuỗi giao diện và tài liệu cho chế độ thư cục bộ.

### 3.2. Gửi/nhận thư cục bộ (Postfix + OpenDKIM)

- Nhận thư: SMTP listener tích hợp trong container (cổng 25, `SMTP_INBOUND_PORT`).
- Gửi thư: provider `smtp` của domain trỏ tới Postfix trên host (`SMTP_HOST`, `SMTP_PORT=2525`,
  `SMTP_SECURITY=none` trên Docker bridge); core mailer dùng `SMTP_URL` cho chuyển tiếp và thư hệ
  thống. Dockerfile nới điều kiện kiểm tra provider để chỉ yêu cầu `SMTP_HOST` (Postfix nội bộ tin
  cậy `mynetworks`, không cần user/password).
- DKIM: `DKIM_SELECTOR` / `DKIM_PUBLIC_KEY` hiển thị bản ghi TXT trong trang DNS của domain
  (`src/lib/domains/manual-dns.ts`); private key và OpenDKIM milter nằm trên host.

### 3.3. Thương hiệu LBK Mail

- `c1d8ffa7` — Đổi tên toàn bộ từ Mailflare sang LBK Mail: giao diện, email, PWA manifest, biến môi
  trường `LBKMAIL_*`, `@lbkmail/plugin-sdk`, `lbkmail.config.json`, tên Docker, header
  `X-LBKMAIL-*`, migration đổi `app_settings.app_name` (`0123_rebrand_app_name.sql` và
  `0047_rebrand_app_name.sql`).
- `35b15ff7` — Thêm `scripts/rebrand-utils.mjs` vào bước tải plugin của Dockerfile để
  `rebrand-plugins.mjs` chạy được trong lúc build.
- Plugin tải từ repo riêng được đổi thương hiệu bằng `scripts/rebrand-plugins.mjs` (chạy sau
  `fetch-plugins.mjs` trong `db:bundle` và Dockerfile).

### 3.4. Kiểm tra DNS/SPF thực chất

- `8795ff32` — Thêm `src/lib/domains/spf.ts`; `src/lib/domains/dns-audit.ts` đánh giá bản ghi SPF
  (`a`, `mx`, `include`, `redirect`, `ip4`, `ip6`) và yêu cầu nó cho phép host gửi thư, thay vì chỉ
  kiểm tra có bản ghi SPF. Test: `tests/domain-dns-spf.test.mjs`.
- `e299cda1` — SPF được kiểm tra theo địa chỉ công khai của bản cài (suy ra từ Public URL /
  `APP_URL`), không phải theo bản ghi A `mail.<domain>`.
- `c14dabf0` — Đổi cache key của kết quả kiểm tra DNS đã lưu (`audit3`) để các kết quả cũ được kiểm
  tra lại.
- `9a5391c3` — Hướng dẫn DNS thủ công liệt kê thêm bản ghi `A mail.<domain>` trỏ về địa chỉ VPS
  (`resolveSenderAddresses` trong `src/lib/domains/manual-dns.ts`).

### 3.5. Cấu hình trong Admin & quản trị theo domain

- `42aa9d6e` — **Public URL** trong **Admin → General** (`app_settings.app_url`, migration
  `0124_app_url.sql` / `0048_app_url.sql`; `src/lib/public-url.ts`, `src/lib/app-url.ts`,
  `GET/PUT /api/admin/general`). Đổi có hiệu lực ngay, không cần sửa `.env.docker` hay khởi động
  lại; dùng cho link đặt lại mật khẩu, passkey, JMAP, chia sẻ và kiểm tra SPF.
- `8e9f13ec` — **Admin theo từng domain**: `domains.admin_user_id` (migration
  `0125_domain_admin.sql` / `0049_domain_admin.sql`); admin chính cấp domain trong
  **Admin → Accounts → Permissions → Managed domains**; `src/lib/domains/access.ts` giới hạn domain,
  tài khoản và hộp thư theo domain được cấp; `scripts/patch-plugins.mjs` vá route hộp thư của plugin
  `plugin-app-email`. Đồng thời bỏ các cổng giới hạn Pro/Team, và sau đó gỡ hẳn giấy phép
  (xem mục cuối). Test: `tests/domain-admin-scope.test.mjs`.
- `ed93dd10` — Tạo tài khoản role Admin trong Admin → Accounts tự động gán domain đã chọn cho admin
  đó (khi domain chưa có `admin_user_id`) và cấp `can_manage_users` (sau đó đã bỏ tự động cấp mặc
  định `can_manage_domains` khi gán/tạo quản trị viên tên miền để chỉ cho phép quản lý email và dung
  lượng tối đa từng email của tên miền đó).
- `723ffd8b` — Siết cô lập: admin đã được cấp domain không còn thấy domain của người tạo qua đường
  uỷ quyền `can_manage_mailboxes` + `created_by_user_id` (sửa `access.ts`, `accounts/utils.ts`,
  `routing-rules.ts` và `scripts/patch-plugins.mjs`, kể cả route alias và tạo hộp thư).

### 3.6. HTTPS tự động & webmail theo từng domain

- `d175b452` — HTTPS tự động theo domain: `src/lib/domains/public-hosts.ts`
  (`allowedPublicHostnames`: apex từng domain, `mail.<domain>`, pixel host trong
  `domain_tracking_hosts` và host của `APP_URL`); endpoint `GET /api/internal/caddy/ask` cho Caddy
  On-Demand TLS; `src/lib/domains/webmail-ssl.ts` + `GET/POST /api/domains/[id]/ssl` kích hoạt cấp
  chứng chỉ; giao diện `DomainWebmailLink.tsx` (link webmail, trạng thái SSL, nút **Install SSL**);
  `isSameOriginRequest` và `isRealtimeOriginAllowed` chấp nhận host của chính request trên Node để
  đăng nhập và thao tác từ `mail.<domain>` hoạt động sau proxy. Test: `tests/caddy-ask.test.mjs`.
- `ff10de6f` — Hostname webmail tuỳ chỉnh theo từng domain: `domains.webmail_hostname` (migration
  `0126_webmail_hostname.sql` / `0050_webmail_hostname.sql`); `webmailHostname()` mặc định
  `mail.<domain>`; `PATCH /api/domains/[id]/ssl` kiểm tra, chống trùng và lưu host mới; nút **Đổi
  địa chỉ** trong thẻ Link webmail (ví dụ `webmail.<domain>`). Chỉ cần trỏ DNS và bấm Install SSL —
  không sửa Caddyfile.

### 3.7. Ngôn ngữ Tiếng Việt / English

- `d7ffdd6f` — Chỉ giữ hai ngôn ngữ: `vi` (mặc định, `DEFAULT_LOCALE`) và `en` trong
  `src/lib/i18n/locales.ts`; cả hai catalog được bundle sẵn (`src/lib/i18n/utils.ts`); xoá 32 file
  ngôn ngữ khác trong `public/locales/`; `scripts/patch-plugins.mjs` cắt chuỗi của plugin
  read-receipt còn `en` + `vi`; cập nhật `tests/i18n.test.mjs` và các test liên quan.

### 3.8. Tài liệu

- `4ec7c665` — Viết lại `README.md` bằng tiếng Việt cho bản fork tự lưu trữ (kiến trúc, .env.docker,
  DNS, Caddyfile, Postfix/OpenDKIM, tính năng Admin, vận hành).
- Bổ sung `docs/du-an.md` (tài liệu này), cập nhật `FORK.md`, `docs/README.md` và mục fork trong
  `AGENTS.md`.

## 4. Tổng hợp commit của fork

| Commit | Ngày | Nội dung |
| --- | --- | --- |
| `2f7209a9` | 2026-12-16 | CSP bỏ `upgrade-insecure-requests` khi bật `LBKMAIL_ALLOW_HTTP` |
| `3a7a2791` | 2026-12-16 | Chạy thư hoàn toàn trên VPS, không dùng Cloudflare |
| `d56c306e` | 2026-12-16 | Cập nhật chuỗi giao diện và tài liệu thư cục bộ |
| `84933ebf` | 2026-12-16 | Bỏ connector D1 read-session; kiểm tra SMTP cục bộ chỉ theo host |
| `c1d8ffa7` | 2026-12-16 | Đổi tên Mailflare thành LBK Mail |
| `35b15ff7` | 2026-12-16 | Dockerfile copy `rebrand-utils.mjs` vào bước tải plugin |
| `8795ff32` | 2026-12-16 | Kiểm tra SPF cho phép host gửi thư thay vì chỉ có bản ghi |
| `e299cda1` | 2026-12-16 | Kiểm tra SPF theo địa chỉ `APP_URL` của bản cài |
| `c14dabf0` | 2026-12-16 | Đổi cache key kiểm tra DNS (`audit3`) |
| `9a5391c3` | 2026-12-16 | Hướng dẫn DNS thủ công có bản ghi `A mail.<domain>` |
| `42aa9d6e` | 2026-12-16 | Thêm Public URL trong Admin → General |
| `8e9f13ec` | 2026-12-16 | Admin theo domain và mở khoá giới hạn license |
| `ed93dd10` | 2026-12-16 | Tự gán domain khi tạo tài khoản Admin |
| `723ffd8b` | 2026-12-17 | Siết cô lập admin được cấp domain khỏi domain người tạo |
| `d175b452` | 2026-12-17 | HTTPS On-Demand tự động và nút Install SSL theo domain |
| `ff10de6f` | 2026-12-17 | Hostname webmail tuỳ chỉnh theo domain |
| `d7ffdd6f` | 2026-12-17 | Chỉ giữ Tiếng Việt (mặc định) và English |
| `4481380e` | 2026-12-17 | Bỏ hoàn toàn mã giấy phép (trang, API, bảng, kiểm tra) |
| `4ec7c665` | 2026-12-17 | Viết lại README tiếng Việt cho bản fork |

## 5. Migration đã thêm

Mỗi thay đổi schema đều có migration cho cả ba dialect (SQLite/D1, PostgreSQL, MySQL) và cập nhật
bundle:

| SQLite | PostgreSQL | MySQL | Nội dung |
| --- | --- | --- | --- |
| `0123_rebrand_app_name.sql` | `0047_rebrand_app_name.sql` | `0047_rebrand_app_name.sql` | Đổi `app_settings.app_name` sang LBK Mail |
| `0124_app_url.sql` | `0048_app_url.sql` | `0048_app_url.sql` | Thêm `app_settings.app_url` (Public URL) |
| `0125_domain_admin.sql` | `0049_domain_admin.sql` | `0049_domain_admin.sql` | Thêm `domains.admin_user_id` (admin theo domain) |
| `0126_webmail_hostname.sql` | `0050_webmail_hostname.sql` | `0050_webmail_hostname.sql` | Thêm `domains.webmail_hostname` (host webmail tuỳ chỉnh) |
| `0127_drop_license_settings.sql` | `0051_drop_license_settings.sql` | `0051_drop_license_settings.sql` | Xoá bảng `license_settings` (bỏ giấy phép) |
| `0132_backup_google_drives.sql` | `0056_backup_google_drives.sql` | `0056_backup_google_drives.sql` | Thêm `backup_settings.max_backups`, `google_client_id`, `google_client_secret` và bảng `backup_drive_targets` (sao lưu nhiều Google Drive) |

## 6. Trạng thái triển khai và việc còn lại

Trạng thái ghi nhận ngày 2026-12-17:

- **Đã chạy trên VPS**: bản build từ commit `ff10de6f` (HTTPS On-Demand, webmail hostname tuỳ chỉnh,
  admin theo domain, Public URL, kiểm tra SPF thực chất, thương hiệu LBK Mail).
- **Đã có trong repo, chờ build lại để lên VPS**: `d7ffdd6f` (chỉ còn Tiếng Việt/English) và
  `4481380e` (bỏ toàn bộ giấy phép, kèm migration `0127`/`0051` xoá bảng `license_settings`). Commit
  `4ec7c665` và tài liệu này chỉ là thay đổi tài liệu.
- **Việc phía máy chủ cho mỗi domain mới** (chưa tự động hoá trong Admin): thêm domain vào cấu hình
  Postfix (`myhostname`/`mydomain` khi cần) và thêm dòng KeyTable/signing.table của OpenDKIM trên
  host; DNS (A, MX, SPF, DKIM, DMARC, PTR) tạo tại registrar.
- **Cổng 25 outbound bị nhà cung cấp VPS chặn** (Vultr chặn mặc định): nhận thư vẫn hoạt động; muốn
  gửi thư tới MX bên ngoài cần mở chặn qua ticket hỗ trợ hoặc dùng smarthost cổng 587.
- **Bộ nhận diện**: các file PNG trong `public/` (icon, favicon) vẫn là logo cũ của Mailflare cho tới
  khi có thiết kế mới.
- **Giới hạn đã biết**: hàng đợi tác vụ nằm trong bộ nhớ và mất khi khởi động lại (thư hẹn giờ hoặc
  đang chờ hoàn tác sẽ không được gửi); passkey gắn với Public URL chính, không dùng theo từng
  `mail.<domain>`.

Định hướng tiếp theo (đề xuất, chưa chốt):

- Tự động sinh cấu hình Postfix/OpenDKIM cho domain mới từ Admin để không cần thao tác shell.
- Thay bộ icon/favicon bằng nhận diện LBK Mail.
- Thêm tuỳ chọn cấu hình máy chủ SMTP/Postfix (host, cổng, TLS) trong Admin nếu muốn giảm phụ thuộc
  vào `.env.docker`.
