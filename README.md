<img src="public/icon-192.png" alt="LBK Mail" width="96" />

# LBK Mail

LBK Mail là nền tảng email và cộng tác tự lưu trữ (self-hosted), fork từ
[coworkinc/mailflare](https://github.com/coworkinc/mailflare) và phát hành theo giấy phép
[AGPL-3.0](LICENSE). Bản fork này được tối ưu để chạy trên VPS riêng bằng Docker, không phụ thuộc
Cloudflare hay dịch vụ trung gian:

- **Nhận thư** qua SMTP listener tích hợp trong ứng dụng (cổng 25).
- **Gửi thư** qua Postfix trên máy chủ (cổng 2525) và ký DKIM bằng OpenDKIM.
- **Dữ liệu** (SQLite, tệp đính kèm, raw mail, bản sao lưu) nằm trong volume Docker `/data`.
- **HTTPS tự động** cho từng domain qua Caddy On-Demand TLS (mặc định `mail.<domain>`, có thể đặt
  hostname webmail riêng cho từng domain).
- **Giao diện Tiếng Việt mặc định**, kèm English.

> Đây là bản fork dành cho triển khai VPS. Xem [FORK.md](FORK.md) để biết chi tiết các thay đổi so
> với upstream.

<table>
  <tr>
    <td align="center"><img src="screenshots/1.png" alt="Hộp thư" width="320"><br>Hộp thư</td>
    <td align="center"><img src="screenshots/2.png" alt="Quản lý domain" width="320"><br>Domain</td>
    <td align="center"><img src="screenshots/3.png" alt="Quản lý hộp thư" width="320"><br>Hộp thư người dùng</td>
  </tr>
  <tr>
    <td align="center"><img src="screenshots/4.png" alt="Lịch" width="320"><br>Lịch</td>
    <td align="center"><img src="screenshots/5.png" alt="Đặt lịch" width="320"><br>Đặt lịch</td>
    <td align="center"><img src="screenshots/6.png" alt="Drive" width="320"><br>Drive</td>
  </tr>
</table>

## Ứng dụng

| Ứng dụng | Chức năng |
| --- | --- |
| Email | Hộp thư cá nhân hoặc dùng chung trên domain riêng, phân quyền truy cập. |
| Calendar | Sự kiện lặp lại theo múi giờ, gửi thư mời tới người tham dự. |
| Contacts | Danh bạ tự động điền từ email. |
| Booking | Trang công khai để người khác đặt lịch trống trên lịch của bạn. |
| Drive | Lưu trữ và chia sẻ tệp. |
| Video calls | Gắn link họp vào sự kiện, dùng Jitsi Meet. |
| Launcher | Màn hình trang chủ cho tất cả ứng dụng. |

Bản build này chỉ gồm các plugin khai báo trong `lbkmail.config.json`:

| Plugin | Vai trò |
| --- | --- |
| `email-smtp` | Gửi thư qua máy chủ SMTP (Postfix nội bộ). |
| `email-tracking` | Read receipts qua pixel host. |
| `email-notes` | Ghi chú hội thoại. |
| `email-unified-inbox` | Hộp thư hợp nhất. |
| `email-client` | Kết nối tài khoản email bên ngoài. |
| `calls-jitsi` | Họp video qua Jitsi Meet. |

Các plugin Cloudflare (Email, D1, R2, Realtime) và Resend/Amazon SES **không** có trong bản fork.
Mã Cloudflare còn sót lại từ upstream chỉ là mã chết, không hoạt động khi không có `CF_TOKEN` /
`CF_ACCOUNT_ID`; giao diện của fork không hỏi các thông tin này.

## Tính năng riêng của bản fork

- **Public URL trong Admin**: vào **Admin → General → Public URL** để đặt địa chỉ công khai
  (lưu trong `app_settings.app_url`), có hiệu lực ngay mà không cần sửa `.env.docker` hay khởi động
  lại. Đây là địa chỉ dùng cho link đặt lại mật khẩu, passkey, JMAP, chia sẻ và kiểm tra SPF.
- **Admin theo từng domain**: quản trị viên chính cấp domain trong
  **Admin → Accounts → Permissions → Managed domains** (`domains.admin_user_id`). Admin được cấp
  chỉ thấy và quản lý domain, tài khoản người dùng, hộp thư thuộc domain đó; có thể tạo email mới
  trong domain nhưng không thấy domain hay admin khác.
- **HTTPS & webmail theo domain**: mỗi domain có link webmail `https://mail.<domain>` trong
  **Admin → Domains**. Có thể đổi **Webmail hostname** cho từng domain, xem trạng thái SSL và bấm
  **Install SSL** để kích hoạt cấp chứng chỉ.
- **Không còn giấy phép**: trang Giấy phép, API Paymug, bảng `license_settings` và mọi giới hạn Pro/Team của upstream đã bị xoá — mọi tính năng dùng được ngay.
- **Kiểm tra DNS/SPF thực chất**: trang DNS kiểm tra bản ghi SPF có thực sự cho phép địa chỉ công
  khai của bản cài (suy ra từ Public URL / `APP_URL`) hay không, thay vì chỉ kiểm tra có bản ghi.
- **Hai ngôn ngữ**: Tiếng Việt (mặc định) và English. Đổi trong **Settings → Account → General**
  hoặc trên trang đăng nhập.

## Kiến trúc triển khai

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

## Yêu cầu

- VPS Linux có Docker và Docker Compose, mở cổng 25 (inbound) và 80/443.
- Tên miền có quyền quản lý DNS tại registrar.
- Postfix, OpenDKIM và Caddy cài trên host.

> **Lưu ý về cổng 25 outbound**: nhiều nhà cung cấp VPS (như Vultr) chặn cổng 25 outbound theo mặc
> định. Nhận thư vẫn hoạt động, nhưng Postfix không giao được thư tới MX bên ngoài cho đến khi được mở
> chặn qua ticket hỗ trợ; trong lúc chờ, dùng smarthost cổng 587 là phương án thay thế.

## Triển khai nhanh trên VPS

```bash
git clone https://github.com/doiguocmoc/mail && cd mail
cp .env.docker.example .env.docker
# sửa .env.docker: APP_URL, MAIL_HOSTNAME, SMTP_URL, SMTP_HOST, SMTP_PORT, DKIM_*
docker compose up -d --build
```

Ví dụ `.env.docker` cho Docker bridge (Postfix trên host, container ở `172.18.0.2`):

```bash
APP_URL=http://<vps-ip>:3000
SMTP_URL=smtp://172.18.0.1:2525         # core mailer: chuyển tiếp và thư hệ thống
SMTP_HOST=172.18.0.1                    # SMTP provider plugin: gửi thư theo domain
SMTP_PORT=2525
SMTP_SECURITY=none                      # chỉ dùng trên Docker bridge nội bộ
DKIM_SELECTOR=mail
DKIM_PUBLIC_KEY=<chuỗi base64 public key>   # hiển thị ở trang DNS của domain
```

Sau khi container chạy:

1. Mở `http://<vps-ip>:3000/setup`, tạo tài khoản admin.
2. Vào **Admin → Domains**, thêm domain và tạo các bản ghi DNS theo hướng dẫn của domain
   (A, MX, SPF, DKIM TXT, DMARC). Đặt reverse DNS (PTR) của VPS về `mail.<domain>`.
3. Vào **Admin → General**, đặt **Public URL** đúng địa chỉ công khai.
4. Tạo hộp thư đầu tiên và gửi thử.
5. Dựng Caddy phía trước (mục dưới) để dùng HTTPS, xoá build arg `LBKMAIL_ALLOW_HTTP` khỏi
   `docker-compose.yml` rồi build lại.

Dữ liệu (SQLite, tệp, backup) nằm trong volume `lbkmail-data` tại `/data` trong container.

## DNS cần thiết

Trang DNS của domain trong Admin liệt kê đầy đủ các bản ghi; tóm tắt:

| Bản ghi | Giá trị |
| --- | --- |
| `A` `mail.<domain>` | IP công khai của VPS (trùng địa chỉ phân giải từ Public URL). |
| `MX` `<domain>` | `10 mail.<domain>` |
| `TXT` `<domain>` (SPF) | `v=spf1 a:mail.<domain> ~all` — phải cho phép địa chỉ công khai của bản cài. |
| `TXT` `<selector>._domainkey.<domain>` (DKIM) | `v=DKIM1; k=rsa; p=<DKIM_PUBLIC_KEY>` (`DKIM_SELECTOR` mặc định `mail`). |
| `TXT` `_dmarc.<domain>` | `v=DMARC1; p=none` (tuỳ chỉnh chính sách khi đã ổn định). |
| `PTR` IP VPS | `mail.<domain>` (đặt trong bảng điều khiển VPS). |

`MAIL_HOSTNAME` mặc định là `mail.<domain>`. Nếu chạy nhiều domain, đặt
`MAIL_HOSTNAME=mail.<domain>` và `myhostname` của Postfix về cùng tên để HELO, PTR và MX khớp nhau.

## HTTPS tự động với Caddy

Caddy chạy On-Demand TLS và hỏi ứng dụng tại `/api/internal/caddy/ask` trước khi cấp chứng chỉ.
Endpoint này cho phép mọi domain đã cấu hình (apex và `mail.<domain>` hoặc webmail hostname tuỳ
chỉnh), mọi pixel host trong `domain_tracking_hosts`, và host của `APP_URL`. Nhờ vậy chỉ cần thêm
domain trong Admin là đủ để HTTPS cho `mail.<domain>` (và pixel host) được cấp tự động khi DNS đã
trỏ về server.

```caddyfile
{
	on_demand_tls {
		ask http://127.0.0.1:3000/api/internal/caddy/ask
	}
}
:443 {
	tls { on_demand }
	encode zstd gzip
	reverse_proxy 127.0.0.1:3000
}
:80 {
	redir https://{host}{uri} permanent
}
```

Khi đặt Caddy phía trước:

- Xoá arg `LBKMAIL_ALLOW_HTTP: "1"` khỏi `docker-compose.yml` và build lại để CSP giữ
  `upgrade-insecure-requests` (arg này chỉ dành cho lúc chạy thẳng HTTP mà không có TLS).
- Đặt `TRUST_PROXY=1` trong `.env.docker` để giới hạn đăng nhập đọc đúng IP người dùng.
- Đặt `APP_URL=https://...` (hoặc nhập trong **Admin → General → Public URL**).

## Postfix và OpenDKIM trên host

Cổng 25 đã dành cho listener nhận thư của LBK Mail, nên Postfix lắng nghe cổng 2525 trên loopback
và các gateway Docker:

```bash
# /etc/postfix/main.cf
inet_interfaces = 127.0.0.1 172.17.0.1 172.18.0.1
mynetworks = 127.0.0.0/8 172.16.0.0/12

# /etc/postfix/master.cf
2525      inet  n       -       y       -       -       smtpd
```

Mở firewall cho subnet Docker:

```bash
ufw allow from 172.16.0.0/12 to any port 2525 proto tcp
```

OpenDKIM ký thư trên host. Thêm từng domain khi tạo domain mới:

```bash
# /etc/opendkim/keys/<selector>.private chứa private key
echo "mail._domainkey.example.com example.com:mail:/etc/opendkim/keys/mail.private" >> /etc/opendkim/key.table
echo "*@example.com mail._domainkey.example.com" >> /etc/opendkim/signing.table
systemctl reload opendkim
```

Cấu hình milter cho Postfix:

```bash
postconf -e "smtpd_milters = inet:127.0.0.1:8891" "non_smtpd_milters = inet:127.0.0.1:8891" "milter_default_action = accept"
systemctl reload postfix
```

## Cấu hình `.env.docker`

Xem đầy đủ trong [`.env.docker.example`](.env.docker.example) và
[docs/deploy-docker.md](docs/deploy-docker.md). Các biến quan trọng:

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `APP_URL` | origin của request | Địa chỉ công khai. Dùng cho link đặt lại mật khẩu, passkey, JMAP, kiểm tra SPF. Có thể đổi trong Admin → General. |
| `TRUST_PROXY` | tắt | Đặt `1` khi đứng sau Caddy/reverse proxy để đọc IP từ `X-Forwarded-For`. |
| `SMTP_INBOUND_PORT` | `25` | Cổng SMTP listener nhận thư; `0` để tắt. |
| `MAIL_HOSTNAME` | `mail.<domain>` | Hostname MX và banner SMTP. |
| `SMTP_URL` | — | Relay thư đi cho core mailer (chuyển tiếp, thư hệ thống), ví dụ `smtp://172.18.0.1:2525`. |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURITY` | — | Máy chủ SMTP cho plugin `email-smtp` (gửi thư theo domain). `SMTP_USER` / `SMTP_PASSWORD` tuỳ chọn; Postfix nội bộ tin cậy `mynetworks` nên không cần. |
| `DKIM_SELECTOR` | `mail` | Selector DKIM hiển thị ở trang DNS. |
| `DKIM_PUBLIC_KEY` | — | Public key DKIM (base64); private key chỉ nằm trên host. |
| `DATABASE_URL` | SQLite trong `/data` | Tuỳ chọn: PostgreSQL, MySQL/MariaDB hoặc libSQL/Turso. |
| `AI_BASE_URL` / `AI_API_KEY` / `AI_MODEL` | — | Tuỳ chọn: trợ lý email dùng API tương thích OpenAI. |
| `BACKUP_RECOVERY_SECRET` | — | Bí mật cho `/backup-recovery` sau khi khôi phục lỗi (tối thiểu 32 ký tự). |

## Vận hành

| Việc | Lệnh / vị trí |
| --- | --- |
| Xem log | `docker compose logs -f lbkmail` |
| Cập nhật | `git pull && docker compose up -d --build` (migration chạy khi khởi động) |
| Sao lưu | Tự động 02:00 UTC và thủ công ở trang **Backups**; nên sao lưu cả volume `lbkmail-data`. |
| Khôi phục | Trang **Backups** trong Admin, hoặc `/backup-recovery` khi khôi phục lỗi. |

> **Lưu ý**: hàng đợi tác vụ lưu trong bộ nhớ và mất khi khởi động lại. Thư đã hẹn giờ hoặc đang
> chờ hoàn tác sẽ không được gửi.

## Phát triển

Cần Node.js 22.

```bash
npm install
npm run dev          # chạy dev server tại http://localhost:3000
npm run build:node   # build server Node (Docker dùng lệnh này)
npm run lint
npm test
```

Các script khác xem trong [`package.json`](package.json). Thay đổi schema cần migration cho cả ba
CSDL — xem [docs/databases.md](docs/databases.md#migrations).

## Tài liệu

Hướng dẫn chi tiết (tiếng Anh) nằm trong [`docs/`](docs/README.md):

- [Triển khai và cấu hình](docs/deployment.md)
- [Tự lưu trữ với Docker](docs/deploy-docker.md)
- [Cơ sở dữ liệu](docs/databases.md)
- [Nhà cung cấp gửi/nhận thư](docs/providers.md)
- [Xử lý sự cố](docs/troubleshooting.md)
- [Ghi chú bảo mật](docs/security.md)
- [API và tích hợp](docs/api.md)
- [Trợ lý email và MCP](docs/email-assistant-and-mcp.md)
- [Ngôn ngữ giao diện](docs/localization.md)
- [Hướng dẫn sử dụng](docs/usage/README.md)
- [Mục tiêu dự án và những gì đã làm](docs/du-an.md)
- [Thay đổi của bản fork (chi tiết kỹ thuật)](FORK.md)

## Giấy phép

AGPL-3.0. Xem [LICENSE](LICENSE).
