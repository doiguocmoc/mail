#!/bin/bash
# One-command automated installer for LBK Mail on Ubuntu / Debian VPS.
# Usage:
#   Install or update (prompts for domain/hostname if not yet installed):
#     curl -fsSL https://raw.githubusercontent.com/doiguocmoc/mail/main/scripts/install-vps.sh | sudo bash
#   Non-interactive fresh install:
#     sudo bash scripts/install-vps.sh mail.your-domain.com
#     sudo bash scripts/install-vps.sh your-domain.com [mail.your-domain.com]
#   Update existing install:
#     curl -fsSL https://raw.githubusercontent.com/doiguocmoc/mail/main/scripts/update-vps.sh | sudo bash
#
# Optional env vars:
#   INSTALL_DIR=/opt/lbkmail
#   REPO_URL=https://github.com/doiguocmoc/mail.git
#   DKIM_SELECTOR=mail
#   SWAP_SIZE_MB=2048 (set 0 to skip swap creation)
#   SKIP_UFW=1
#   SKIP_CADDY=1
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

log()  { printf '\n\033[1;34m[LBK Mail]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[WARN]\033[0m %s\n' "$*" >&2; }
err()  { printf '\033[1;31m[ERROR]\033[0m %s\n' "$*" >&2; exit 1; }

trim() {
  local s="$1"
  s="${s#"${s%%[![:space:]]*}"}"
  s="${s%"${s##*[![:space:]]}"}"
  printf '%s' "$s"
}

normalize_host() {
  local h
  h="$(trim "$1")"
  h="$(printf '%s' "$h" | tr '[:upper:]' '[:lower:]')"
  h="${h#http://}"
  h="${h#https://}"
  h="${h%%/*}"
  h="${h%%:*}"
  h="${h%.}"
  printf '%s' "$h"
}

is_placeholder_domain() {
  local d="${1%.}"
  d="$(printf '%s' "$d" | tr '[:upper:]' '[:lower:]')"
  case "$d" in
    example.com|*.example.com|\
    example.org|*.example.org|\
    example.net|*.example.net|\
    yourdomain.com|*.yourdomain.com)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

is_valid_hostname() {
  printf '%s' "$1" | grep -Eq '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'
}

is_second_level_tld() {
  case "$1" in
    com.vn|net.vn|org.vn|edu.vn|gov.vn|info.vn|biz.vn|int.vn|ac.vn|pro.vn|name.vn|health.vn|\
    co.uk|org.uk|ac.uk|gov.uk|me.uk|net.uk|\
    com.au|net.au|org.au|edu.au|gov.au|\
    co.jp|ne.jp|or.jp|ac.jp|go.jp|\
    co.kr|or.kr|ne.kr|co.th|in.th|com.sg|com.my|com.ph|co.id|com.tw|com.hk|com.cn|net.cn|org.cn|com.br|co.in|co.nz)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

install_cli() {
  local dir="$1"
  if [ -f "$dir/scripts/lbkmail" ]; then
    mkdir -p /etc/lbkmail
    printf '%s\n' "$dir" > /etc/lbkmail/install-dir
    chmod 644 /etc/lbkmail/install-dir
    install -m 755 "$dir/scripts/lbkmail" /usr/local/bin/lbkmail
  fi
}

if [ "${EUID:-$(id -u)}" -ne 0 ]; then
  err "Vui lòng chạy script với quyền root (sudo)."
fi

REPO_URL="${REPO_URL:-https://github.com/doiguocmoc/mail.git}"
DKIM_SELECTOR="${DKIM_SELECTOR:-mail}"
SWAP_SIZE_MB="${SWAP_SIZE_MB:-2048}"
SKIP_UFW="${SKIP_UFW:-0}"
SKIP_CADDY="${SKIP_CADDY:-0}"

# Detect if running inside an already-cloned repository
SCRIPT_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi

if [ -z "${INSTALL_DIR:-}" ]; then
  if [ -n "$SCRIPT_DIR" ] && [ -f "$SCRIPT_DIR/../docker-compose.yml" ] && [ -f "$SCRIPT_DIR/setup-postfix.sh" ]; then
    INSTALL_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
  else
    INSTALL_DIR="/opt/lbkmail"
  fi
fi

# Detect existing installation
ENV_FILE="$INSTALL_DIR/.env.docker"
IS_INSTALLED=0
EXISTING_MAIL_HOSTNAME=""
EXISTING_APP_URL=""
if [ -f "$INSTALL_DIR/docker-compose.yml" ] && [ -f "$ENV_FILE" ]; then
  EXISTING_MAIL_HOSTNAME="$(sed -n 's/^MAIL_HOSTNAME=//p' "$ENV_FILE" | head -1 | tr -d '\r\n"'\''')"
  EXISTING_MAIL_HOSTNAME="$(normalize_host "$EXISTING_MAIL_HOSTNAME")"
  EXISTING_APP_URL="$(sed -n 's/^APP_URL=//p' "$ENV_FILE" | head -1 | tr -d '\r\n"'\''')"
  if [ -n "$EXISTING_MAIL_HOSTNAME" ] && is_valid_hostname "$EXISTING_MAIL_HOSTNAME" && ! is_placeholder_domain "$EXISTING_MAIL_HOSTNAME"; then
    IS_INSTALLED=1
  elif [ -n "$EXISTING_APP_URL" ]; then
    APP_HOST="$(normalize_host "$EXISTING_APP_URL")"
    if [ -n "$APP_HOST" ] && ! printf '%s' "$APP_HOST" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' && is_valid_hostname "$APP_HOST" && ! is_placeholder_domain "$APP_HOST"; then
      EXISTING_MAIL_HOSTNAME="$APP_HOST"
      IS_INSTALLED=1
    fi
  fi
fi

RAW_DOMAIN="$(trim "${1:-${DOMAIN:-}}")"
RAW_MAIL_HOSTNAME="$(trim "${2:-${MAIL_HOSTNAME:-}}")"

# If already installed and no domain argument is provided, switch to safe update mode
if [ "$IS_INSTALLED" -eq 1 ] && [ -z "$RAW_DOMAIN" ] && [ -z "$RAW_MAIL_HOSTNAME" ]; then
  log "Phát hiện LBK Mail đã cài đặt tại $INSTALL_DIR (mail host: $EXISTING_MAIL_HOSTNAME)."
  log "Bỏ qua tham số tên miền và chuyển sang chế độ cập nhật..."

  if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
    err "Không tìm thấy Docker hoặc Docker Compose plugin. Vui lòng kiểm tra môi trường VPS."
  fi

  if [ -d "$INSTALL_DIR/.git" ]; then
    log "Đang kéo mã nguồn mới nhất tại $INSTALL_DIR..."
    git -C "$INSTALL_DIR" pull --ff-only || err "Không thể git pull tự động trong $INSTALL_DIR. Vui lòng kiểm tra bằng: git -C $INSTALL_DIR status"
  else
    warn "$INSTALL_DIR không phải git repo, bỏ qua bước git pull."
  fi

  install_cli "$INSTALL_DIR"

  if [ -f "$INSTALL_DIR/scripts/update-vps.sh" ]; then
    exec env LBKMAIL_REEXECED=1 INSTALL_DIR="$INSTALL_DIR" SKIP_UFW="$SKIP_UFW" bash "$INSTALL_DIR/scripts/update-vps.sh"
  fi
  err "Không tìm thấy $INSTALL_DIR/scripts/update-vps.sh."
fi

INPUT_HOST="$RAW_DOMAIN"
if [ -z "$INPUT_HOST" ] && { : < /dev/tty; } 2>/dev/null; then
  while true; do
    printf 'Nhập tên miền của bạn (ví dụ: mail.example.com): ' > /dev/tty 2>/dev/null || break
    if ! IFS= read -r INPUT_HOST < /dev/tty 2>/dev/null; then
      INPUT_HOST=""
      break
    fi
    INPUT_HOST="$(normalize_host "$INPUT_HOST")"
    if [ -z "$INPUT_HOST" ]; then
      warn "Bạn chưa nhập tên miền. Vui lòng thử lại."
      continue
    fi
    if is_placeholder_domain "$INPUT_HOST"; then
      warn "Không được dùng tên miền mẫu \"$INPUT_HOST\". Vui lòng nhập tên miền thật của bạn."
      INPUT_HOST=""
      continue
    fi
    if ! is_valid_hostname "$INPUT_HOST"; then
      warn "Tên miền không hợp lệ: $INPUT_HOST. Vui lòng nhập lại (ví dụ: mail.example.com)."
      INPUT_HOST=""
      continue
    fi
    break
  done
fi
INPUT_HOST="$(normalize_host "$INPUT_HOST")"

if [ -z "$INPUT_HOST" ]; then
  err "Thiếu tên miền. Vì VPS chưa cài đặt LBK Mail, vui lòng chạy lại và nhập tên miền thật của bạn (ví dụ: mail.example.com, không dùng tên miền mẫu).
  Ví dụ: curl -fsSL https://raw.githubusercontent.com/doiguocmoc/mail/main/scripts/install-vps.sh | sudo bash
  Hoặc truyền không tương tác: curl -fsSL https://raw.githubusercontent.com/doiguocmoc/mail/main/scripts/install-vps.sh | sudo bash -s -- mail.your-domain.com"
fi

if is_placeholder_domain "$INPUT_HOST"; then
  err "Không được dùng tên miền mẫu \"$INPUT_HOST\". Vui lòng thay bằng tên miền thật của bạn.
  Ví dụ: curl -fsSL https://raw.githubusercontent.com/doiguocmoc/mail/main/scripts/install-vps.sh | sudo bash"
fi

if ! is_valid_hostname "$INPUT_HOST"; then
  err "Tên miền không hợp lệ: $INPUT_HOST"
fi

if [ -n "$RAW_MAIL_HOSTNAME" ]; then
  DOMAIN="$INPUT_HOST"
  MAIL_HOSTNAME="$(normalize_host "$RAW_MAIL_HOSTNAME")"
else
  case "$INPUT_HOST" in
    mail.*|mx.*|mx[0-9]*.*|smtp.*|email.*|webmail.*)
      REST_DOMAIN="${INPUT_HOST#*.}"
      if [[ "$REST_DOMAIN" == *.* ]] && ! is_second_level_tld "$REST_DOMAIN"; then
        MAIL_HOSTNAME="$INPUT_HOST"
        DOMAIN="$REST_DOMAIN"
      else
        DOMAIN="$INPUT_HOST"
        MAIL_HOSTNAME="mail.$INPUT_HOST"
      fi
      ;;
    *)
      DOMAIN="$INPUT_HOST"
      MAIL_HOSTNAME="mail.$INPUT_HOST"
      ;;
  esac
fi

if is_placeholder_domain "$MAIL_HOSTNAME"; then
  err "Không được dùng MAIL_HOSTNAME mẫu \"$MAIL_HOSTNAME\". Vui lòng truyền hostname thật của bạn."
fi
if ! is_valid_hostname "$MAIL_HOSTNAME"; then
  err "MAIL_HOSTNAME không hợp lệ: $MAIL_HOSTNAME"
fi

log "Cài đặt LBK Mail cho domain: $DOMAIN (mail host: $MAIL_HOSTNAME)"
log "Thư mục cài đặt: $INSTALL_DIR"

# 1. Detect Public IPv4
PUBLIC_IP=$(curl -4 -fsS --max-time 5 https://api.ipify.org 2>/dev/null || true)
[ -z "$PUBLIC_IP" ] && PUBLIC_IP=$(curl -4 -fsS --max-time 5 https://ifconfig.me 2>/dev/null || true)
[ -z "$PUBLIC_IP" ] && PUBLIC_IP=$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}' | head -1 || true)

# 1b. Create default 2GB swapfile if no swap is active
if printf '%s' "$SWAP_SIZE_MB" | grep -Eq '^[0-9]+$' && [ "$SWAP_SIZE_MB" -gt 0 ]; then
  if [ -z "$(swapon --show --noheadings 2>/dev/null || true)" ]; then
    log "Tạo swap mặc định ${SWAP_SIZE_MB}MB tại /swapfile..."
    if [ ! -f /swapfile ]; then
      fallocate -l "${SWAP_SIZE_MB}M" /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count="$SWAP_SIZE_MB" status=none
    fi
    chmod 600 /swapfile
    if mkswap /swapfile >/dev/null 2>&1 && swapon /swapfile 2>/dev/null; then
      grep -qE '^/swapfile[[:space:]]' /etc/fstab || printf '/swapfile none swap sw 0 0\n' >> /etc/fstab
    else
      warn "Không thể kích hoạt swap (môi trường VPS có thể không hỗ trợ swap)."
    fi
  fi
fi

# 2. Base packages & Docker
log "Cập nhật hệ thống và cài đặt gói cần thiết..."
apt-get update -qq
apt-get install -y -qq curl git ca-certificates gnupg ufw dnsutils openssl

if ! command -v docker >/dev/null 2>&1; then
  log "Đang cài đặt Docker Engine..."
  curl -fsSL https://get.docker.com | sh
  systemctl enable --now docker
else
  systemctl enable --now docker >/dev/null 2>&1 || true
fi

if ! docker compose version >/dev/null 2>&1; then
  apt-get install -y -qq docker-compose-plugin
fi

# 3. UFW Firewall
if [ "$SKIP_UFW" != "1" ] && command -v ufw >/dev/null 2>&1; then
  log "Cấu hình tường lửa UFW..."
  ufw allow 22/tcp >/dev/null || true
  ufw allow 25/tcp >/dev/null || true
  ufw allow 80/tcp >/dev/null || true
  ufw allow 443/tcp >/dev/null || true
  ufw allow 465/tcp >/dev/null || true
  ufw allow 587/tcp >/dev/null || true
  ufw allow 993/tcp >/dev/null || true
  ufw allow from 172.16.0.0/12 to any port 2525 proto tcp >/dev/null || true
  if ufw status | grep -q "Status: inactive"; then
    ufw --force enable >/dev/null
  fi
fi

# 4. Clone or update repository
if [ -d "$INSTALL_DIR/.git" ]; then
  log "Phát hiện repo sẵn có tại $INSTALL_DIR, đang cập nhật..."
  git -C "$INSTALL_DIR" pull --ff-only || warn "Không thể git pull tự động, giữ nguyên mã nguồn hiện tại."
else
  log "Clone mã nguồn từ $REPO_URL vào $INSTALL_DIR..."
  mkdir -p "$INSTALL_DIR"
  git clone "$REPO_URL" "$INSTALL_DIR"
fi

# 5. Install & configure OpenDKIM
log "Cài đặt và cấu hình OpenDKIM..."
apt-get install -y -qq opendkim opendkim-tools
mkdir -p /etc/opendkim/keys /run/opendkim
chown -R opendkim:opendkim /etc/opendkim /run/opendkim

KEY_PRIV="/etc/opendkim/keys/${DKIM_SELECTOR}.private"
KEY_TXT="/etc/opendkim/keys/${DKIM_SELECTOR}.txt"
if [ ! -f "$KEY_PRIV" ]; then
  opendkim-genkey -b 2048 -s "$DKIM_SELECTOR" -d "$DOMAIN" -D /etc/opendkim/keys
fi
chown opendkim:opendkim "$KEY_PRIV" "$KEY_TXT"
chmod 600 "$KEY_PRIV"

cat <<EOF > /etc/opendkim.conf
Syslog                  yes
SyslogSuccess           yes
LogWhy                  yes
UMask                   007
Mode                    sv
Canonicalization        relaxed/simple
Selector                $DKIM_SELECTOR
MinimumKeyBits          1024
KeyTable                refile:/etc/opendkim/key.table
SigningTable            refile:/etc/opendkim/signing.table
ExternalIgnoreList      refile:/etc/opendkim/trusted.hosts
InternalHosts           refile:/etc/opendkim/trusted.hosts
Socket                  inet:8891@127.0.0.1
PidFile                 /run/opendkim/opendkim.pid
UserID                  opendkim
EOF

touch /etc/opendkim/trusted.hosts /etc/opendkim/key.table /etc/opendkim/signing.table
for host in 127.0.0.1 localhost 172.16.0.0/12; do
  grep -qxF "$host" /etc/opendkim/trusted.hosts || printf '%s\n' "$host" >> /etc/opendkim/trusted.hosts
done

KEY_ENTRY="${DKIM_SELECTOR}._domainkey.${DOMAIN} ${DOMAIN}:${DKIM_SELECTOR}:${KEY_PRIV}"
SIGN_ENTRY="*@${DOMAIN} ${DKIM_SELECTOR}._domainkey.${DOMAIN}"
grep -qF "${DKIM_SELECTOR}._domainkey.${DOMAIN}" /etc/opendkim/key.table || printf '%s\n' "$KEY_ENTRY" >> /etc/opendkim/key.table
grep -qF "*@${DOMAIN}" /etc/opendkim/signing.table || printf '%s\n' "$SIGN_ENTRY" >> /etc/opendkim/signing.table

chown opendkim:opendkim /etc/opendkim/trusted.hosts /etc/opendkim/key.table /etc/opendkim/signing.table
systemctl enable --now opendkim
systemctl restart opendkim

# Extract single-line base64 DKIM public key (value after p=)
DKIM_PUBLIC_KEY=$(tr -d '\r\n\t "' < "$KEY_TXT" | sed -n 's/.*p=\([A-Za-z0-9+/=]*\).*/\1/p')
if [ -z "$DKIM_PUBLIC_KEY" ]; then
  warn "Không trích xuất được DKIM_PUBLIC_KEY từ $KEY_TXT."
fi

# 6. Install & configure Caddy (unless SKIP_CADDY=1)
if [ "$SKIP_CADDY" != "1" ]; then
  log "Cài đặt và cấu hình Caddy On-Demand TLS..."
  if ! command -v caddy >/dev/null 2>&1; then
    apt-get install -y -qq debian-keyring debian-archive-keyring apt-transport-https
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -qq
    apt-get install -y -qq caddy
  fi

  cat <<'EOF' > /etc/caddy/Caddyfile
{
	on_demand_tls {
		ask http://127.0.0.1:3000/api/internal/caddy/ask
	}
}

https:// {
	tls {
		on_demand
	}
	encode zstd gzip
	reverse_proxy 127.0.0.1:3000
}
EOF

  if [ -n "$PUBLIC_IP" ]; then
    cat <<EOF >> /etc/caddy/Caddyfile

http://${PUBLIC_IP} {
	encode zstd gzip
	reverse_proxy 127.0.0.1:3000 {
		header_down Content-Security-Policy "; upgrade-insecure-requests" ""
		header_down -Strict-Transport-Security
	}
}
EOF
  fi

  mkdir -p /var/lib/caddy/.config/caddy /var/lib/caddy/.local/share/caddy/certificates
  chown -R caddy:caddy /var/lib/caddy
  chmod 750 /var/lib/caddy
  systemctl enable --now caddy
  systemctl restart caddy

  # Keep LBKMAIL_ALLOW_HTTP=1 from docker-compose.yml so http://<ip>/setup
  # does not get upgrade-insecure-requests CSP header; domain still uses HTTPS via Caddy.
  rm -f "$INSTALL_DIR/docker-compose.override.yml"
  APP_URL="https://${MAIL_HOSTNAME}"
  IP_SETUP_URL="http://${PUBLIC_IP:-<vps-ip>}/setup"
  TRUST_PROXY="1"
else
  rm -f "$INSTALL_DIR/docker-compose.override.yml"
  APP_URL="http://${PUBLIC_IP:-127.0.0.1}:3000"
  IP_SETUP_URL="http://${PUBLIC_IP:-<vps-ip>}:3000/setup"
  TRUST_PROXY="0"
fi

# 7. Prepare bridge dir & .env.docker
mkdir -p /var/lib/mailflare-postfix
chown 1000:1000 /var/lib/mailflare-postfix
chmod 775 /var/lib/mailflare-postfix

ENV_FILE="$INSTALL_DIR/.env.docker"
EXISTING_SECRET=""
EXISTING_ENC_KEY=""
if [ -f "$ENV_FILE" ]; then
  EXISTING_SECRET=$(sed -n 's/^BACKUP_RECOVERY_SECRET=//p' "$ENV_FILE" | head -1 | tr -d '\r\n')
  EXISTING_ENC_KEY=$(sed -n 's/^LBKMAIL_ENCRYPTION_KEY=//p' "$ENV_FILE" | head -1 | tr -d '\r\n')
fi
BACKUP_RECOVERY_SECRET="${EXISTING_SECRET:-$(openssl rand -hex 24)}"
LBKMAIL_ENCRYPTION_KEY="${EXISTING_ENC_KEY:-$(openssl rand -hex 24)}"

SMTP_GW="172.18.0.1"

cat <<EOF > "$ENV_FILE"
# Generated by scripts/install-vps.sh
APP_URL=$APP_URL
TRUST_PROXY=$TRUST_PROXY

SMTP_INBOUND_PORT=25
MAIL_HOSTNAME=$MAIL_HOSTNAME

IMAP_PORT=993
SUBMISSION_PORT=587
SMTPS_PORT=465

SMTP_URL=smtp://$SMTP_GW:2525
SMTP_HOST=$SMTP_GW
SMTP_PORT=2525
SMTP_SECURITY=none

DKIM_SELECTOR=$DKIM_SELECTOR
DKIM_PUBLIC_KEY=$DKIM_PUBLIC_KEY

BACKUP_RECOVERY_SECRET=$BACKUP_RECOVERY_SECRET
LBKMAIL_ENCRYPTION_KEY=$LBKMAIL_ENCRYPTION_KEY
EOF

# 8. Sync Caddy TLS certs & build/start LBK Mail container
if [ -f "$INSTALL_DIR/scripts/sync-caddy-tls.sh" ]; then
  log "Đồng bộ chứng chỉ TLS từ Caddy sang /var/lib/lbkmail-tls..."
  bash "$INSTALL_DIR/scripts/sync-caddy-tls.sh" || warn "Không thể đồng bộ chứng chỉ TLS từ Caddy."
else
  mkdir -p /var/lib/lbkmail-tls
  chown 1000:1000 /var/lib/lbkmail-tls
  chmod 750 /var/lib/lbkmail-tls
fi

log "Build và khởi chạy container LBK Mail (có thể mất vài phút)..."
cd "$INSTALL_DIR"
docker compose up -d --build

# Detect actual Docker compose network gateway and update .env.docker if needed
ACTUAL_GW=$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}}{{end}}' "$(docker compose ps -q lbkmail)" 2>/dev/null | head -1 || true)
if [ -z "$ACTUAL_GW" ]; then
  ACTUAL_GW=$(docker network inspect lbkmail_default -f '{{range .IPAM.Config}}{{.Gateway}}{{end}}' 2>/dev/null | head -1 || true)
fi

if [ -n "$ACTUAL_GW" ] && [ "$ACTUAL_GW" != "$SMTP_GW" ]; then
  log "Cập nhật SMTP gateway sang $ACTUAL_GW..."
  sed -i "s|SMTP_URL=smtp://$SMTP_GW:2525|SMTP_URL=smtp://$ACTUAL_GW:2525|g" "$ENV_FILE"
  sed -i "s|SMTP_HOST=$SMTP_GW|SMTP_HOST=$ACTUAL_GW|g" "$ENV_FILE"
  docker compose up -d
fi

log "Dọn toàn bộ Docker build cache và image cũ..."
docker builder prune -af >/dev/null 2>&1 || true
docker image prune -f >/dev/null 2>&1 || true

# 9. Setup Postfix + Zero-SSH Postfix Sync Bridge
log "Cài đặt Postfix và Zero-SSH Postfix Sync Bridge..."
bash "$INSTALL_DIR/scripts/setup-postfix.sh" "$MAIL_HOSTNAME"

# 10. Wire OpenDKIM milter into Postfix
log "Kết nối OpenDKIM milter vào Postfix..."
postconf -e "smtpd_milters = inet:127.0.0.1:8891" "non_smtpd_milters = inet:127.0.0.1:8891" "milter_default_action = accept"
systemctl restart opendkim postfix

# 10b. Install `lbkmail` CLI helper
install_cli "$INSTALL_DIR"

# 10c. Warm up Caddy On-Demand TLS if DNS already points at this VPS
if [ "$SKIP_CADDY" != "1" ] && [ -n "$PUBLIC_IP" ] && command -v dig >/dev/null 2>&1; then
  RESOLVED_IP="$(dig +short A "$MAIL_HOSTNAME" 2>/dev/null | head -1 || true)"
  if [ "$RESOLVED_IP" = "$PUBLIC_IP" ]; then
    log "Phát hiện DNS $MAIL_HOSTNAME đã trỏ về VPS ($PUBLIC_IP), kích hoạt sẵn SSL & đồng bộ TLS..."
    curl -fsSk --max-time 15 "https://${MAIL_HOSTNAME}/api/setup/status" >/dev/null 2>&1 || true
    /usr/local/bin/lbkmail-tls-sync >/dev/null 2>&1 || true
  fi
fi

# 11. Summary & DNS checklist
cat <<EOF

====================================================================
  LBK Mail đã cài đặt xong!
====================================================================
  Truy cập thiết lập admin : ${APP_URL}/setup
  Nếu chưa trỏ tên miền    : ${IP_SETUP_URL}
  IP công khai VPS         : ${PUBLIC_IP:-<vps-ip>}
  Mail hostname            : ${MAIL_HOSTNAME}
  Thư mục cài đặt          : ${INSTALL_DIR}
  Lệnh quản trị về sau     : sudo lbkmail update | status | logs | restart | tls-sync

  Cấu hình các bản ghi DNS sau tại nhà cung cấp tên miền:
  ------------------------------------------------------------------
  A      ${MAIL_HOSTNAME}                 -> ${PUBLIC_IP:-<vps-ip>}
  MX     ${DOMAIN}                        -> 10 ${MAIL_HOSTNAME}
  TXT    ${DOMAIN} (SPF)                  -> v=spf1 a:${MAIL_HOSTNAME} ~all
  TXT    ${DKIM_SELECTOR}._domainkey.${DOMAIN} -> v=DKIM1; k=rsa; p=${DKIM_PUBLIC_KEY}
  TXT    _dmarc.${DOMAIN}                 -> v=DMARC1; p=none
  PTR    ${PUBLIC_IP:-<vps-ip>} (tại panel VPS) -> ${MAIL_HOSTNAME}
  (Tuỳ chọn tự dò Outlook/Thunderbird)
  CNAME  autoconfig.${DOMAIN}             -> ${MAIL_HOSTNAME}
  CNAME  autodiscover.${DOMAIN}           -> ${MAIL_HOSTNAME}
  ------------------------------------------------------------------

  Thông số kết nối Outlook / Thunderbird / Apple Mail:
  - IMAP (nhận thư) : ${MAIL_HOSTNAME} | Cổng 993 (SSL/TLS)
  - SMTP (gửi thư)  : ${MAIL_HOSTNAME} | Cổng 587 (STARTTLS) hoặc 465 (SSL/TLS)
  - Mật khẩu        : tạo trong Cài đặt -> Mật khẩu ứng dụng (App passwords)

  Các bước tiếp theo:
  1. Trỏ các bản ghi DNS & PTR ở trên về VPS.
  2. Mở ${APP_URL}/setup (hoặc ${IP_SETUP_URL} nếu chưa trỏ tên miền) để tạo tài khoản Admin.
  3. Vào Admin -> Domains, thêm ${DOMAIN}, kiểm tra Postfix & PTR Bridge
     và bấm "Install SSL" sau khi bản ghi A đã phân giải về VPS.
  4. Sau khi SSL đã cấp, chứng chỉ tự đồng bộ sang /var/lib/lbkmail-tls
     (hoặc chạy thủ công: sudo lbkmail tls-sync).
====================================================================
EOF
