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

| Plugin | Vai trò |
| --- | --- |
| `app-email`, `app-calendar`, `app-contacts`, `app-booking`, `app-drive` | Bộ ứng dụng cốt lõi. |
| `email-smtp` | Gửi thư qua máy chủ SMTP (Postfix nội bộ). |
| `email-tracking` | Read receipts qua pixel host. |
| `email-unified-inbox` | Hộp thư hợp nhất. |
| `email-client` | Kết nối tài khoản email bên ngoài. |

Toàn bộ mã nguồn, cấu hình, package và tài liệu của Cloudflare, Vercel, Resend, Amazon SES và cơ chế giấy phép Pro/Team đã được gỡ bỏ khỏi bản fork này.

## Tính năng riêng của bản fork

- **Zero-SSH Postfix & PTR Sync Bridge**: trong **Admin → Domains**, quản trị viên có thể xem
  trạng thái Postfix trên VPS (`myhostname`, `mydomain`, IP công khai, bản ghi `PTR`, `A`, FCrDNS,
  danh sách đen Spamhaus ZEN/PBL, kiểm tra cổng 25 outbound) và chuyển đổi chế độ đồng bộ `auto`
  (tự lấy theo PTR) hoặc `custom` (chỉ định hostname riêng) mà không cần SSH vào VPS.
- **Public URL trong Admin**: vào **Admin → General → Public URL** để đặt địa chỉ công khai
  (lưu trong `app_settings.app_url`), có hiệu lực ngay mà không cần sửa `.env.docker` hay khởi động
  lại. Địa chỉ này dùng cho link đặt lại mật khẩu, passkey, JMAP, chia sẻ và kiểm tra SPF.
- **Admin theo từng domain**: quản trị viên chính cấp domain trong
  **Admin → Accounts → Permissions → Managed domains** (`domains.admin_user_id`). Admin được cấp
  chỉ thấy và quản lý domain, tài khoản người dùng, hộp thư thuộc domain đó; có thể tạo email mới
  trong domain nhưng không thấy domain hay admin khác.
- **HTTPS & webmail theo domain**: mỗi domain có link webmail `https://mail.<domain>` trong
  **Admin → Domains**. Có thể đổi **Webmail hostname** cho từng domain, xem trạng thái SSL và chủ động bấm **Install SSL** sau khi bản ghi DNS đã trỏ về VPS.
- **Kiểm tra DNS thực chất**: trang DNS kiểm tra chính xác bản ghi `A`, `MX`, `DKIM`, `DMARC` và xác minh bản ghi `SPF` có thực sự cho phép IP/hostname công khai của bản cài hay không.
- **Hai ngôn ngữ**: Tiếng Việt (mặc định) và English. Đổi trong **Settings → Account → General**
  hoặc trên trang đăng nhập.

## Kiến trúc triển khai

```text
Internet ────────(MX, :25)────▶ Container lbkmail (:25, SMTP listener) ──▶ SQLite + /data
Trình duyệt ──(HTTPS :443)────▶ Caddy ──▶ 127.0.0.1:3000 (web app, JMAP, realtime)
Container ────(SMTP :2525)────▶ Postfix (host) ──OpenDKIM (:8891)──▶ MX người nhận
Container ◀──(/data/postfix-bridge)──▶ /var/lib/mailflare-postfix ◀──▶ mailflare-postfix-sync (systemd)
```

| Thành phần | Vai trò |
| --- | --- |
| Container `lbkmail` (Node 22) | Web app, JMAP, SMTP listener cổng 25, hàng đợi tác vụ, backup; lưu SQLite và tệp trong volume `lbkmail-data` (`/data`). |
| Postfix (host, cổng 2525) | Relay thư đi cho container (qua `mynetworks`); nhường cổng 25 cho listener nhận thư của container. |
| `mailflare-postfix-sync` (host) | Systemd path + timer đồng bộ cấu hình hostname, PTR, FCrDNS, RBL và trạng thái cổng 25 giữa host và UI Admin qua `/var/lib/mailflare-postfix`. |
| OpenDKIM (host, milter `:8891`) | Ký DKIM thư đi. Private key nằm trên host; public key hiển thị ở trang DNS của domain. |
| Caddy (host, cổng 80/443) | Reverse proxy HTTPS, On-Demand TLS hỏi app qua `/api/internal/caddy/ask`. |
| DNS tại registrar & VPS | Bản ghi `A` `mail.<domain>`, `MX`, `SPF`, `DKIM TXT`, `DMARC`; `PTR` khớp `myhostname` của Postfix. |

---

## Hướng dẫn cài đặt chi tiết trên VPS (Ubuntu / Debian)

Hướng dẫn dưới đây áp dụng cho VPS chạy **Ubuntu 22.04 / 24.04** hoặc **Debian 12** với quyền `root` (hoặc tài khoản có `sudo`). Thay `example.com`, `mail.example.com` và `<vps-ip>` bằng thông tin thực tế của bạn.

> **Lưu ý quan trọng về cổng 25 outbound**: nhiều nhà cung cấp VPS (như Vultr, DigitalOcean, Linode, Hetzner, AWS...) chặn cổng 25 chiều ra (outbound) theo mặc định. Bạn vẫn nhận thư (inbound cổng 25) bình thường, nhưng Postfix sẽ không gửi thư trực tiếp tới Gmail/Outlook được cho đến khi nhà cung cấp mở chặn cổng 25 qua ticket hỗ trợ. Trong lúc chờ mở cổng 25, có thể cấu hình `relayhost` dùng smarthost cổng 587.

### Bước 1: Chuẩn bị VPS, cài Docker và mở tường lửa (UFW)

1. Cập nhật hệ thống và cài các gói cơ bản:

```bash
sudo apt-get update && sudo apt-get upgrade -y
sudo apt-get install -y curl git ca-certificates gnupg ufw dnsutils
```

2. Cài Docker Engine và Docker Compose plugin (nếu chưa có):

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo systemctl enable --now docker
docker --version
docker compose version
```

3. Cấu hình tường lửa UFW (nhớ mở cổng SSH trước khi bật UFW):

```bash
sudo ufw allow 22/tcp
sudo ufw allow 25/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
# Cho phép container Docker kết nối tới Postfix cổng 2525 trên host
sudo ufw allow from 172.16.0.0/12 to any port 2525 proto tcp
sudo ufw enable
sudo ufw status
```

### Bước 2: Tải mã nguồn và cấu hình `.env.docker`

1. Clone repository về `/opt/lbkmail` (hoặc thư mục tuỳ chọn):

```bash
sudo mkdir -p /opt/lbkmail
sudo chown -R "$USER":"$USER" /opt/lbkmail
git clone https://github.com/doiguocmoc/mail.git /opt/lbkmail
cd /opt/lbkmail
cp .env.docker.example .env.docker
```

2. Tạo chuỗi bí mật cho `BACKUP_RECOVERY_SECRET` (tối thiểu 32 ký tự):

```bash
openssl rand -hex 24
```

3. Chỉnh sửa `.env.docker` với nội dung khởi đầu (giai đoạn chưa bật HTTPS, có thể dùng IP tạm để vào `/setup`, hoặc điền sẵn domain nếu đã trỏ DNS):

```env
# Địa chỉ công khai (sẽ chuyển sang https://mail.example.com ở Bước 6)
APP_URL=http://<vps-ip>:3000
# Bật TRUST_PROXY=1 khi đã đặt sau Caddy (Bước 6)
#TRUST_PROXY=1

# SMTP inbound listener trong container
SMTP_INBOUND_PORT=25
MAIL_HOSTNAME=mail.example.com

# Relay thư đi tới Postfix trên host (cổng 2525)
SMTP_URL=smtp://172.18.0.1:2525
SMTP_HOST=172.18.0.1
SMTP_PORT=2525
SMTP_SECURITY=none

# DKIM (điền chuỗi base64 ở Bước 5 sau khi tạo khóa OpenDKIM)
DKIM_SELECTOR=mail
DKIM_PUBLIC_KEY=

# Bí mật khôi phục backup (dán chuỗi vừa tạo ở trên)
BACKUP_RECOVERY_SECRET=<chuoi-ngau-nhien-it-nhat-32-ky-tu>
```

> **Lưu ý về IP gateway Docker (`172.18.0.1`)**: tùy cấu hình Docker trên VPS, gateway của network compose có thể là `172.17.0.1`, `172.18.0.1`, `172.19.0.1`... Sau khi chạy `docker compose up -d` ở Bước 3, bạn kiểm tra chính xác bằng lệnh:
> ```bash
> docker network inspect lbkmail_default -f '{{range .IPAM.Config}}{{.Gateway}}{{end}}'
> ```
> Nếu kết quả khác `172.18.0.1`, hãy cập nhật lại `SMTP_URL` và `SMTP_HOST` trong `.env.docker` rồi chạy `docker compose up -d`.

### Bước 3: Build và khởi chạy container LBK Mail

Trong thư mục `/opt/lbkmail`:

```bash
sudo mkdir -p /var/lib/mailflare-postfix
sudo chown 1000:1000 /var/lib/mailflare-postfix
docker compose up -d --build
```

> Trong [`docker-compose.yml`](docker-compose.yml) có sẵn `LBKMAIL_ALLOW_HTTP: "1"` để bạn có thể truy cập tạm qua `http://<vps-ip>:3000` trước khi cấu hình Caddy HTTPS, và mount `/var/lib/mailflare-postfix:/data/postfix-bridge` cho cầu nối Postfix.

Kiểm tra container và các cổng đang lắng nghe:

```bash
docker compose ps
docker compose logs --tail=50 lbkmail
sudo ss -lntp | grep -E ':25|:3000'
```

Nếu thấy cổng `:25` và `:3000` đang ở trạng thái `LISTEN`, container đã sẵn sàng.

### Bước 4: Cài đặt Postfix và Zero-SSH Postfix Sync Bridge trên host

Do cổng `25` đã được cấp cho container LBK Mail để nhận thư, Postfix trên host sẽ lắng nghe cổng `2525` trên `127.0.0.1` và các gateway Docker để gửi thư đi.

Chạy script cài đặt tự động có sẵn trong repo (thay `mail.example.com` bằng hostname mail chính của VPS, hoặc bỏ trống để script tự lấy theo PTR):

```bash
cd /opt/lbkmail
sudo bash scripts/setup-postfix.sh mail.example.com
```

Script [`scripts/setup-postfix.sh`](scripts/setup-postfix.sh) sẽ tự động thực hiện toàn bộ các việc sau:
- Cài `postfix`, `mailutils`, `dnsutils`, `curl` và vô hiệu hóa cổng 25 của Postfix để tránh xung đột với container.
- Cấu hình `/etc/postfix/master.cf` lắng nghe cổng `2525` trên loopback và các Docker gateway (`docker0`, `lbkmail_default`, `mailflare_default`).
- Cấu hình `mynetworks = 127.0.0.0/8 172.16.0.0/12`, `smtp_tls_security_level = may`, và `/etc/postfix/header_checks` để xóa header `Received` nội bộ của Docker trước khi gửi thư ra ngoài.
- Cài đặt `/usr/local/bin/mailflare-postfix-sync` cùng 3 unit systemd: `mailflare-postfix-sync.service`, `mailflare-postfix-sync.path` (theo dõi thay đổi từ UI Admin) và `mailflare-postfix-sync.timer` (kiểm tra định kỳ mỗi 10 phút).

Kiểm tra lại trạng thái sau khi chạy script:

```bash
sudo ss -lntp | grep :2525
cat /var/lib/mailflare-postfix/status.json
```

> Nếu bạn chạy `setup-postfix.sh` **trước** khi tạo network `lbkmail_default` ở Bước 3, hãy chạy lại `sudo bash scripts/setup-postfix.sh mail.example.com` một lần nữa để Postfix bind thêm IP gateway của network compose.

### Bước 5: Cài đặt và cấu hình OpenDKIM trên host

1. Cài đặt OpenDKIM:

```bash
sudo apt-get install -y opendkim opendkim-tools
sudo mkdir -p /etc/opendkim/keys
sudo chown -R opendkim:opendkim /etc/opendkim
```

2. Tạo cặp khóa DKIM (RSA 2048-bit, selector `mail`) cho domain đầu tiên `example.com`:

```bash
sudo opendkim-genkey -b 2048 -s mail -d example.com -D /etc/opendkim/keys
sudo chown opendkim:opendkim /etc/opendkim/keys/mail.private /etc/opendkim/keys/mail.txt
sudo chmod 600 /etc/opendkim/keys/mail.private
```

3. Cấu hình `/etc/opendkim.conf`:

```bash
sudo tee /etc/opendkim.conf >/dev/null <<'EOF'
Syslog                  yes
SyslogSuccess           yes
LogWhy                  yes
UMask                   007
Mode                    sv
Canonicalization        relaxed/simple
Selector                mail
MinimumKeyBits          1024
KeyTable                refile:/etc/opendkim/key.table
SigningTable            refile:/etc/opendkim/signing.table
ExternalIgnoreList      refile:/etc/opendkim/trusted.hosts
InternalHosts           refile:/etc/opendkim/trusted.hosts
Socket                  inet:8891@127.0.0.1
PidFile                 /run/opendkim/opendkim.pid
UserID                  opendkim
EOF
```

4. Tạo `trusted.hosts`, `key.table` và `signing.table`:

```bash
sudo tee /etc/opendkim/trusted.hosts >/dev/null <<'EOF'
127.0.0.1
localhost
172.16.0.0/12
EOF

sudo tee /etc/opendkim/key.table >/dev/null <<'EOF'
mail._domainkey.example.com example.com:mail:/etc/opendkim/keys/mail.private
EOF

sudo tee /etc/opendkim/signing.table >/dev/null <<'EOF'
*@example.com mail._domainkey.example.com
EOF

sudo chown opendkim:opendkim /etc/opendkim/trusted.hosts /etc/opendkim/key.table /etc/opendkim/signing.table
```

5. Kết nối Postfix với OpenDKIM milter (`127.0.0.1:8891`) và khởi động lại dịch vụ:

```bash
sudo postconf -e "smtpd_milters = inet:127.0.0.1:8891" "non_smtpd_milters = inet:127.0.0.1:8891" "milter_default_action = accept"
sudo systemctl enable --now opendkim
sudo systemctl restart opendkim postfix
sudo ss -lntp | grep :8891
```

6. Lấy chuỗi `DKIM_PUBLIC_KEY` (base64 nằm sau `p=`) để điền vào `.env.docker`:

```bash
sudo cat /etc/opendkim/keys/mail.txt
```

Gộp toàn bộ phần giá trị nằm sau `p=` trong cặp ngoặc `(...)` thành một dòng duy nhất (bỏ dấu ngoặc kép và khoảng trắng), điền vào `DKIM_PUBLIC_KEY=` trong `/opt/lbkmail/.env.docker`, rồi nạp lại container:

```bash
cd /opt/lbkmail
docker compose up -d
```

> **Khi thêm domain mới sau này**: bạn có thể dùng chung khóa `/etc/opendkim/keys/mail.private` (hoặc tạo khóa riêng cho từng domain), chỉ cần thêm 2 dòng vào `key.table` và `signing.table` rồi reload OpenDKIM:
> ```bash
> echo "mail._domainkey.domain2.com domain2.com:mail:/etc/opendkim/keys/mail.private" | sudo tee -a /etc/opendkim/key.table
> echo "*@domain2.com mail._domainkey.domain2.com" | sudo tee -a /etc/opendkim/signing.table
> sudo systemctl reload opendkim
> ```

### Bước 6: Cài đặt Caddy Reverse Proxy & HTTPS tự động (On-Demand TLS)

Caddy tự động cấp và gia hạn chứng chỉ SSL cho từng domain thông qua endpoint kiểm tra nội bộ `http://127.0.0.1:3000/api/internal/caddy/ask`.

1. Cài đặt Caddy trên Ubuntu/Debian:

```bash
sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update
sudo apt-get install -y caddy
```

2. Ghi cấu hình `/etc/caddy/Caddyfile`:

```bash
sudo tee /etc/caddy/Caddyfile >/dev/null <<'EOF'
{
	on_demand_tls {
		ask http://127.0.0.1:3000/api/internal/caddy/ask
	}
}

:443 {
	tls {
		on_demand
	}
	encode zstd gzip
	reverse_proxy 127.0.0.1:3000
}

:80 {
	redir https://{host}{uri} permanent
}
EOF

sudo systemctl enable --now caddy
sudo systemctl reload caddy
```

3. Chuyển LBK Mail sang chế độ HTTPS hoàn chỉnh:
   - Mở `/opt/lbkmail/docker-compose.yml` và **xóa** block `args: LBKMAIL_ALLOW_HTTP: "1"` (để CSP giữ `upgrade-insecure-requests`).
   - Mở `/opt/lbkmail/.env.docker`, đặt `TRUST_PROXY=1` và cập nhật `APP_URL=https://mail.example.com`.
   - Build và khởi động lại container:

```bash
cd /opt/lbkmail
docker compose up -d --build
```

> Lưu ý: trước khi có domain trỏ DNS về IP VPS, Caddy sẽ chưa cấp được SSL cho tên miền. Nếu cần truy cập giao diện `/setup` bằng IP trước khi trỏ DNS, bạn có thể tạm giữ `LBKMAIL_ALLOW_HTTP: "1"` và vào qua `http://<vps-ip>:3000/setup`, sau khi cấu hình domain và SSL xong thì xóa `LBKMAIL_ALLOW_HTTP: "1"` và build lại.

### Bước 7: Thiết lập trên giao diện Web, DNS, PTR và SSL

1. Mở trình duyệt truy cập `https://mail.example.com/setup` (hoặc `http://<vps-ip>:3000/setup` nếu chưa bật HTTPS) để tạo tài khoản quản trị viên đầu tiên.
2. Vào **Admin → General → Public URL**, kiểm tra hoặc đặt đúng URL công khai (ví dụ `https://mail.example.com`).
3. Vào **Admin → Domains**, thêm domain `example.com`.
4. Tại nhà cung cấp DNS (registrar), tạo đầy đủ các bản ghi theo bảng hướng dẫn trong trang chi tiết của domain:

| Bản ghi | Tên / Host | Giá trị |
| --- | --- | --- |
| `A` | `mail` (`mail.example.com`) | `<vps-ip>` (IPv4 công khai của VPS) |
| `MX` | `@` (`example.com`) | `10 mail.example.com` |
| `TXT` (SPF) | `@` (`example.com`) | `v=spf1 a:mail.example.com ~all` |
| `TXT` (DKIM) | `mail._domainkey` | `v=DKIM1; k=rsa; p=<DKIM_PUBLIC_KEY>` |
| `TXT` (DMARC) | `_dmarc` | `v=DMARC1; p=none` (có thể nâng lên `p=quarantine` hoặc `p=reject` khi đã ổn định) |

5. **Cấu hình Reverse DNS (PTR)** trong bảng điều khiển của nhà cung cấp VPS để IP `<vps-ip>` trỏ ngược về `mail.example.com`.
6. Trong **Admin → Domains**, kiểm tra thẻ **Postfix & PTR Bridge**:
   - Xác nhận **FCrDNS** đạt (`PTR` và bản ghi `A` của `mail.example.com` đều khớp `<vps-ip>`).
   - Xác nhận không dính Spamhaus ZEN/PBL và trạng thái **Outbound 25**.
   - Nếu cần đổi `myhostname` của Postfix sang tên miền khác, chọn chế độ **Custom** và lưu trực tiếp tại đây.
7. Khi bản ghi `A` của `mail.example.com` đã phân giải về `<vps-ip>`, bấm nút **Install SSL** bên cạnh domain trong **Admin → Domains** để cho phép Caddy cấp chứng chỉ HTTPS.
8. Vào **Admin → Mailboxes**, tạo hộp thư đầu tiên và gửi/nhận thử với Gmail hoặc tài khoản ngoài.

---

## Tham chiếu biến môi trường `.env.docker`

Xem đầy đủ trong [`.env.docker.example`](.env.docker.example) và [docs/deploy-docker.md](docs/deploy-docker.md). Các biến quan trọng:

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `APP_URL` | origin của request | Địa chỉ công khai. Dùng cho link đặt lại mật khẩu, passkey, JMAP, kiểm tra SPF. Có thể đổi ngay trong Admin → General. |
| `TRUST_PROXY` | tắt | Đặt `1` khi đứng sau Caddy/reverse proxy để đọc IP thật từ `X-Forwarded-For` (rate limit đăng nhập). |
| `SMTP_INBOUND_PORT` | `25` | Cổng SMTP listener nhận thư; đặt `0` để tắt. |
| `MAIL_HOSTNAME` | `mail.<domain>` | Hostname MX và banner SMTP. |
| `SMTP_URL` | — | Relay thư đi cho core mailer (chuyển tiếp, thư hệ thống), ví dụ `smtp://172.18.0.1:2525`. |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURITY` | — | Máy chủ SMTP cho plugin `email-smtp` (gửi thư theo domain). `SMTP_USER` / `SMTP_PASSWORD` tuỳ chọn; Postfix nội bộ tin cậy `mynetworks` nên không cần. |
| `DKIM_SELECTOR` | `mail` | Selector DKIM hiển thị ở trang DNS. |
| `DKIM_PUBLIC_KEY` | — | Public key DKIM (base64); private key chỉ nằm trên host. |
| `DATABASE_URL` | SQLite trong `/data` | Tuỳ chọn: PostgreSQL, MySQL/MariaDB hoặc libSQL/Turso. |
| `AI_BASE_URL` / `AI_API_KEY` / `AI_MODEL` | — | Tuỳ chọn: trợ lý email dùng API tương thích OpenAI. |
| `BACKUP_RECOVERY_SECRET` | — | Bí mật cho `/backup-recovery` sau khi khôi phục lỗi (tối thiểu 32 ký tự). |

## Vận hành & Xử lý sự cố thường gặp

| Việc | Lệnh / vị trí |
| --- | --- |
| Xem log ứng dụng | `docker compose logs -f lbkmail` |
| Xem log Postfix (gửi thư) | `sudo tail -f /var/log/postfix.log` |
| Xem log OpenDKIM | `sudo journalctl -u opendkim -f` |
| Xem log Caddy (SSL/HTTP) | `sudo journalctl -u caddy -f` |
| Kiểm tra hàng đợi Postfix | `sudo mailq` (xóa hàng đợi: `sudo postsuper -d ALL`) |
| Cập nhật mã nguồn | `git pull && docker compose up -d --build` (migration chạy tự động khi khởi động) |
| Sao lưu | Tự động 02:00 UTC và thủ công ở trang **Backups**; nên sao lưu cả volume `lbkmail-data`. |
| Khôi phục | Trang **Backups** trong Admin, hoặc `/backup-recovery` khi khôi phục lỗi. |

Một số lỗi hay gặp:
- **Container không kết nối được Postfix `:2525`**: kiểm tra `docker network inspect lbkmail_default`, đảm bảo IP gateway đã có trong `postconf inet_interfaces` và UFW đã mở `172.16.0.0/12` tới cổng `2525/tcp`.
- **Thư đi bị kẹt trong `mailq` với lỗi `Connection timed out` cổng 25**: nhà cung cấp VPS đang khóa cổng 25 outbound; mở ticket yêu cầu mở cổng 25 hoặc cấu hình smarthost cổng 587 cho Postfix.
- **Caddy không cấp được SSL**: kiểm tra bản ghi `A` đã trỏ đúng IP VPS chưa, domain đã được bật **Install SSL** trong **Admin → Domains** chưa, và thử `curl -s "http://127.0.0.1:3000/api/internal/caddy/ask?domain=mail.example.com"` (trả về HTTP 200 là hợp lệ).

> **Lưu ý**: hàng đợi tác vụ trong bộ nhớ ứng dụng sẽ mất khi khởi động lại container. Thư đã hẹn giờ hoặc đang chờ hoàn tác sẽ không được gửi.

## Phát triển

Yêu cầu Node.js 22.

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
