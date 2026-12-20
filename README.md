<img src="public/icon-192.png" alt="LBK Mail" width="96" />

# LBK Mail

LBK Mail là nền tảng email và cộng tác tự lưu trữ (self-hosted), fork từ
[coworkinc/mailflare](https://github.com/coworkinc/mailflare) và phát hành theo giấy phép
[AGPL-3.0](LICENSE). Bản fork này được tối ưu để chạy trên VPS riêng bằng Docker, không phụ thuộc
Cloudflare, Vercel hay dịch vụ trung gian:

- **Nhận thư** qua SMTP listener tích hợp trong ứng dụng (cổng 25).
- **Gửi thư** qua Postfix trên máy chủ (cổng 2525) và ký DKIM bằng OpenDKIM (milter cổng 8891).
- **Đồng bộ Postfix & PTR không cần SSH** từ giao diện **Admin → Domains** thông qua bridge `/var/lib/mailflare-postfix`.
- **Dữ liệu** (SQLite, tệp đính kèm, raw mail, bản sao lưu) nằm trong volume Docker `lbkmail-data` (`/data`).
- **HTTPS tự động** cho từng domain qua Caddy On-Demand TLS (mặc định `mail.<domain>`, có thể đặt
  hostname webmail riêng cho từng domain và kích hoạt SSL trực tiếp trong Admin).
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

## Ứng dụng & Plugin

| Ứng dụng | Chức năng |
| --- | --- |
| Email | Hộp thư cá nhân hoặc dùng chung trên domain riêng, phân quyền truy cập. |
| Calendar | Sự kiện lặp lại theo múi giờ, gửi thư mời tới người tham dự. |
| Contacts | Danh bạ tự động điền từ email. |
| Booking | Trang công khai để người khác đặt lịch trống trên lịch của bạn. |
| Drive | Lưu trữ và chia sẻ tệp. |
| Launcher | Màn hình trang chủ cho tất cả ứng dụng. |

Bản build này chỉ gồm các plugin khai báo trong [`lbkmail.config.json`](lbkmail.config.json):
`app-email`, `app-calendar`, `app-contacts`, `app-booking`, `app-drive`, `email-smtp`,
`email-tracking`, `email-unified-inbox`. Toàn bộ mã nguồn, cấu hình và tài liệu
của Cloudflare, Vercel, Resend, Amazon SES và giấy phép Pro/Team đã được gỡ bỏ.

## Tính năng riêng của bản fork

- **Zero-SSH Postfix & PTR Sync Bridge**: xem trạng thái Postfix, FCrDNS, Spamhaus ZEN/PBL, cổng 25
  outbound và đổi `myhostname` (`auto` theo PTR hoặc `custom`) trực tiếp trong **Admin → Domains**.
- **Public URL trong Admin**: đặt tại **Admin → General → Public URL**, có hiệu lực ngay mà không
  cần sửa `.env.docker` hay khởi động lại.
- **Admin theo từng domain**: cấp quyền quản lý riêng từng domain trong
  **Admin → Email → Mailboxes → Permissions → Managed domains** (giao diện Hộp thư và Tài khoản đã
  được gộp chung với tab **Mailboxes** riêng trong cài đặt tài khoản).
- **Sao lưu linh hoạt (VPS hoặc Google Drive)**: chọn nơi lưu độc quyền trên VPS hoặc Google Drive
  (dùng quyền OAuth không nhạy cảm `drive.file`, hỗ trợ upload resumable HTTP 308) tại
  **Admin → Backups**.
- **HTTPS & webmail theo domain**: đổi **Webmail hostname**, kiểm tra trạng thái SSL và bấm
  **Install SSL** trực tiếp trong **Admin → Domains**.
- **Kiểm tra DNS thực chất**: xác minh `A`, `MX`, `DKIM`, `DMARC` và kiểm tra `SPF` có thực sự cho
  phép IP/hostname công khai của bản cài hay không.
- **Hai ngôn ngữ**: Tiếng Việt hoàn chỉnh (mặc định) và English. Trợ lý AI (**Agent**) mặc định tắt
  khi cài mới để ưu tiên an toàn.

## Kiến trúc triển khai

```text
Internet ────────(MX, :25)────▶ Container lbkmail (:25, SMTP listener) ──▶ SQLite + /data
Trình duyệt ──(HTTPS :443)────▶ Caddy ──▶ 127.0.0.1:3000 (web app, JMAP, realtime)
Container ────(SMTP :2525)────▶ Postfix (host) ──OpenDKIM (:8891)──▶ MX người nhận
Container ◀──(/data/postfix-bridge)──▶ /var/lib/mailflare-postfix ◀──▶ mailflare-postfix-sync (systemd)
```

---

## Cài đặt nhanh tự động trên VPS (1 lệnh)

Yêu cầu VPS **Ubuntu 22.04 / 24.04** hoặc **Debian 12** mới, có IPv4 tĩnh và quyền `root` / `sudo`.
Chạy 1 lệnh duy nhất dưới đây — script tự nhận diện VPS đã cài hay chưa:

```bash
curl -fsSL https://raw.githubusercontent.com/doiguocmoc/mail/main/scripts/install-vps.sh | sudo bash
```

Hoặc nếu đã clone repo về máy:

```bash
sudo bash scripts/install-vps.sh
```

- **Nếu VPS chưa cài đặt**: script sẽ hỏi tương tác:
  `Nhập tên miền của bạn (ví dụ: mail.example.com): `
  Hỗ trợ nhập cả **hostname mail** (`mail.abc.com`, `mx1.abc.com`, `mail.congty.com.vn`) lẫn **tên
  miền gốc** (`abc.com`, `congty.com.vn`) — tự tách `DOMAIN` và `MAIL_HOSTNAME` chuẩn (bảo vệ các
  TLD 2 cấp như `.com.vn`, `.co.uk`, ...). Nếu bỏ trống, gõ sai định dạng hoặc nhập tên miền mẫu
  (`example.com`, `mail.example.com`), script sẽ nhắc và hỏi lại cho đến khi hợp lệ.
- **Nếu VPS đã cài đặt**: script bỏ qua bước hỏi tên miền, giữ nguyên `.env.docker`, Caddy,
  OpenDKIM, Postfix và tự động cập nhật mã nguồn + rebuild container.

### Cập nhật VPS đã cài đặt

Sau khi cài đặt (hoặc sau 1 lần cập nhật), bạn chỉ cần chạy lệnh CLI đã cài sẵn:

```bash
sudo lbkmail update
```

Ngoài ra `lbkmail` còn hỗ trợ `lbkmail status`, `lbkmail logs`, `lbkmail restart`.

Nếu VPS cài từ bản cũ chưa có lệnh `lbkmail`, chạy 1 trong 2 lệnh sau để cập nhật và tự cài luôn `lbkmail`:

```bash
curl -fsSL https://raw.githubusercontent.com/doiguocmoc/mail/main/scripts/update-vps.sh | sudo bash
```

Hoặc chạy lại lệnh cài đặt mà **không cần truyền tên miền** (script tự nhận diện bản cài cũ, giữ nguyên `.env.docker`, Caddy, OpenDKIM, Postfix và chỉ cập nhật code + rebuild container):

```bash
curl -fsSL https://raw.githubusercontent.com/doiguocmoc/mail/main/scripts/install-vps.sh | sudo bash
```

Script [`scripts/install-vps.sh`](scripts/install-vps.sh) sẽ tự động thực hiện toàn bộ:
1. Tạo swap mặc định 2GB tại `/swapfile` (nếu VPS chưa có swap), cài Docker Engine, Docker Compose plugin và các gói cần thiết.
2. Mở tường lửa UFW (`22`, `25`, `80`, `443` và `172.16.0.0/12` → `2525/tcp`).
3. Clone/cập nhật mã nguồn vào `/opt/lbkmail` (hoặc dùng thư mục repo hiện tại).
4. Cài OpenDKIM, sinh khóa RSA 2048-bit (`mail._domainkey.<domain>`) và trích xuất `DKIM_PUBLIC_KEY`.
5. Cài Caddy On-Demand TLS (`/api/internal/caddy/ask`), giữ khả năng truy cập `http://<vps-ip>/setup` khi chưa trỏ tên miền và dùng HTTPS tự động cho tên miền.
6. Tạo `.env.docker`, build và khởi chạy container `lbkmail`, tự dò IP gateway Docker thực tế.
7. Chạy [`scripts/setup-postfix.sh`](scripts/setup-postfix.sh) cài Postfix cổng `2525`, gắn milter OpenDKIM `:8891` và bật `mailflare-postfix-sync`.
8. Cài công cụ CLI `lbkmail` (`/usr/local/bin/lbkmail`) và in ra bảng bản ghi DNS (`A`, `MX`, `SPF`, `DKIM`, `DMARC`, `PTR`) kèm khóa DKIM thật để bạn copy vào nhà cung cấp tên miền.

### Tuỳ chọn nâng cao cho script

| Biến / Tham số | Mặc định | Ý nghĩa |
| --- | --- | --- |
| Tham số thứ 1 / 2 | (hỏi khi cài mới) | Truyền không tương tác: `sudo bash scripts/install-vps.sh mail.example.com` hoặc `sudo bash scripts/install-vps.sh example.com mx1.example.com`. |
| `INSTALL_DIR` | `/opt/lbkmail` | Thư mục cài đặt khi chạy từ `curl` trên VPS trắng. |
| `DKIM_SELECTOR` | `mail` | Selector DKIM. |
| `SWAP_SIZE_MB` | `2048` | Tự tạo swap 2GB tại `/swapfile` nếu VPS chưa có swap (đặt `0` để bỏ qua). |
| `SKIP_CADDY=1` | `0` | Bỏ qua cài Caddy, giữ giao diện HTTP qua cổng `3000`. |
| `SKIP_UFW=1` | `0` | Bỏ qua cấu hình tường lửa UFW. |

### Sau khi script chạy xong (3 bước)

1. **Trỏ DNS & PTR** theo bảng script vừa in ra (quan trọng: `A mail.<domain> -> <vps-ip>` và `PTR` tại bảng điều khiển VPS).
2. Mở `https://mail.<domain>/setup` (hoặc `http://<vps-ip>/setup` nếu chưa trỏ tên miền) để tạo tài khoản Admin.
3. Vào **Admin → Domains**, thêm `example.com`, kiểm tra thẻ **Postfix & PTR Bridge** và bấm **Install SSL** khi bản ghi `A` đã phân giải về VPS.

> **Lưu ý về cổng 25 outbound**: nhiều nhà cung cấp VPS (Vultr, DigitalOcean, Hetzner, Linode, AWS...) chặn cổng 25 chiều ra theo mặc định. Bạn vẫn nhận thư bình thường, nhưng gửi thư trực tiếp ra ngoài cần mở ticket hỗ trợ mở cổng 25 (hoặc cấu hình `relayhost` cổng 587 cho Postfix trong lúc chờ).

<details>
<summary>Cài đặt thủ công từng bước (nếu không dùng script tự động)</summary>

### 1. Cài Docker và mở UFW
```bash
sudo apt-get update && sudo apt-get install -y curl git ca-certificates gnupg ufw dnsutils openssl
curl -fsSL https://get.docker.com | sudo sh
sudo ufw allow 22/tcp && sudo ufw allow 25/tcp && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp
sudo ufw allow from 172.16.0.0/12 to any port 2525 proto tcp
sudo ufw enable
```

### 2. Clone repo và tạo `.env.docker`
```bash
git clone https://github.com/doiguocmoc/mail.git /opt/lbkmail && cd /opt/lbkmail
cp .env.docker.example .env.docker
# Sửa APP_URL, MAIL_HOSTNAME, SMTP_URL=smtp://172.18.0.1:2525, SMTP_HOST=172.18.0.1,
# SMTP_PORT=2525, SMTP_SECURITY=none, DKIM_SELECTOR=mail, DKIM_PUBLIC_KEY, BACKUP_RECOVERY_SECRET
```

### 3. Chạy container & Postfix bridge
```bash
sudo mkdir -p /var/lib/mailflare-postfix && sudo chown 1000:1000 /var/lib/mailflare-postfix
docker compose up -d --build
sudo bash scripts/setup-postfix.sh mail.example.com
```

### 4. Cài OpenDKIM trên host
```bash
sudo apt-get install -y opendkim opendkim-tools
sudo mkdir -p /etc/opendkim/keys && sudo chown -R opendkim:opendkim /etc/opendkim
sudo opendkim-genkey -b 2048 -s mail -d example.com -D /etc/opendkim/keys
# Cấu hình /etc/opendkim.conf (Socket inet:8891@127.0.0.1), trusted.hosts, key.table, signing.table
sudo postconf -e "smtpd_milters = inet:127.0.0.1:8891" "non_smtpd_milters = inet:127.0.0.1:8891" "milter_default_action = accept"
sudo systemctl enable --now opendkim && sudo systemctl restart opendkim postfix
# Lấy chuỗi p=... trong /etc/opendkim/keys/mail.txt điền vào DKIM_PUBLIC_KEY trong .env.docker rồi chạy:
docker compose up -d
```

### 5. Cài Caddy On-Demand TLS
```bash
sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update && sudo apt-get install -y caddy
```
Cấu hình `/etc/caddy/Caddyfile`:
```caddyfile
{
	on_demand_tls {
		ask http://127.0.0.1:3000/api/internal/caddy/ask
	}
}
https:// {
	tls { on_demand }
	encode zstd gzip
	reverse_proxy 127.0.0.1:3000
}
```
Xóa `LBKMAIL_ALLOW_HTTP: "1"` trong `docker-compose.yml` (hoặc tạo `docker-compose.override.yml`), đặt `TRUST_PROXY=1` và `APP_URL=https://mail.example.com` trong `.env.docker`, rồi chạy `docker compose up -d --build`.

</details>

---

## Tham chiếu biến môi trường `.env.docker`

Xem đầy đủ trong [`.env.docker.example`](.env.docker.example) và [docs/deploy-docker.md](docs/deploy-docker.md).

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `APP_URL` | origin của request | Địa chỉ công khai. Có thể đổi ngay trong **Admin → General**. |
| `TRUST_PROXY` | tắt | Đặt `1` khi đứng sau Caddy/reverse proxy để đọc IP từ `X-Forwarded-For`. |
| `SMTP_INBOUND_PORT` | `25` | Cổng SMTP listener nhận thư; `0` để tắt. |
| `MAIL_HOSTNAME` | `mail.<domain>` | Hostname MX và banner SMTP. |
| `SMTP_URL` | — | Relay thư đi cho core mailer, ví dụ `smtp://172.18.0.1:2525`. |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURITY` | — | Máy chủ SMTP cho plugin `email-smtp`. |
| `DKIM_SELECTOR` / `DKIM_PUBLIC_KEY` | `mail` / — | Selector và public key base64 hiển thị ở trang DNS. |
| `DATABASE_URL` | SQLite trong `/data` | Tuỳ chọn: PostgreSQL, MySQL/MariaDB hoặc libSQL/Turso. |
| `BACKUP_RECOVERY_SECRET` | — | Bí mật cho `/backup-recovery` (tối thiểu 32 ký tự). |

## Vận hành & Xử lý sự cố

| Việc | Lệnh / vị trí |
| --- | --- |
| Xem log ứng dụng | `docker compose logs -f lbkmail` |
| Xem log Postfix | `sudo tail -f /var/log/postfix.log` |
| Xem log OpenDKIM / Caddy | `sudo journalctl -u opendkim -f` / `sudo journalctl -u caddy -f` |
| Kiểm tra hàng đợi Postfix | `sudo mailq` (xóa hết: `sudo postsuper -d ALL`) |
| Cập nhật mã nguồn | `sudo lbkmail update` (hoặc `curl -fsSL https://raw.githubusercontent.com/doiguocmoc/mail/main/scripts/update-vps.sh \| sudo bash`) |
| Trạng thái / log / restart CLI | `sudo lbkmail status`, `sudo lbkmail logs`, `sudo lbkmail restart` |
| Sao lưu & Khôi phục | Trang **Backups** trong Admin (lưu trên VPS hoặc Google Drive qua `drive.file`), volume `lbkmail-data`, hoặc `/backup-recovery`. |

> **Lưu ý**: hàng đợi tác vụ lưu trong bộ nhớ sẽ mất khi khởi động lại container. Thư đã hẹn giờ hoặc đang chờ hoàn tác sẽ không được gửi.

## Phát triển

Yêu cầu Node.js 22:

```bash
npm install
npm run dev          # dev server tại http://localhost:3000
npm run build:node   # build server Node (Docker dùng lệnh này)
npm run lint
npm test
```

## Tài liệu

Hướng dẫn chi tiết (tiếng Anh) nằm trong [`docs/`](docs/README.md):

- [Triển khai và cấu hình](docs/deployment.md) · [Docker](docs/deploy-docker.md) · [Cơ sở dữ liệu](docs/databases.md)
- [Nhà cung cấp thư](docs/providers.md) · [Xử lý sự cố](docs/troubleshooting.md) · [Bảo mật](docs/security.md)
- [API và tích hợp](docs/api.md) · [Trợ lý email và MCP](docs/email-assistant-and-mcp.md) · [Ngôn ngữ](docs/localization.md)
- [Hướng dẫn sử dụng](docs/usage/README.md) · [Thay đổi của bản fork](FORK.md)

## Giấy phép

AGPL-3.0. Xem [LICENSE](LICENSE).
