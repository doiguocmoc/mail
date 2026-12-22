#!/bin/bash
# One-command updater for an existing LBK Mail installation on Ubuntu / Debian VPS.
# Usage:
#   sudo lbkmail update
#   curl -fsSL https://raw.githubusercontent.com/doiguocmoc/mail/main/scripts/update-vps.sh | sudo bash
#   sudo bash scripts/update-vps.sh
#
# Optional env vars:
#   INSTALL_DIR=/opt/lbkmail
#   SKIP_UFW=1
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

log()  { printf '\n\033[1;34m[LBK Mail]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[WARN]\033[0m %s\n' "$*" >&2; }
err()  { printf '\033[1;31m[ERROR]\033[0m %s\n' "$*" >&2; exit 1; }

install_cli() {
  local dir="$1"
  if [ -f "$dir/scripts/lbkmail" ]; then
    mkdir -p /etc/lbkmail
    printf '%s\n' "$dir" > /etc/lbkmail/install-dir
    chmod 644 /etc/lbkmail/install-dir
    install -m 755 "$dir/scripts/lbkmail" /usr/local/bin/lbkmail
  fi
}

ensure_env_default() {
  local env_file="$1" key="$2" value="$3"
  if ! grep -qE "^${key}=" "$env_file"; then
    printf '\n%s=%s\n' "$key" "$value" >> "$env_file"
  fi
}

ensure_service_active() {
  local unit="$1"
  if ! command -v systemctl >/dev/null 2>&1; then
    return 0
  fi
  if systemctl list-unit-files "$unit" >/dev/null 2>&1; then
    systemctl enable --now "$unit" >/dev/null 2>&1 || true
  fi
}

main() {
  if [ "${EUID:-$(id -u)}" -ne 0 ]; then
    err "Vui lòng chạy script với quyền root (sudo)."
  fi

  local script_dir=""
  if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
    script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  fi

  if [ -z "${INSTALL_DIR:-}" ]; then
    if [ -n "$script_dir" ] && [ -f "$script_dir/../docker-compose.yml" ] && [ -f "$script_dir/setup-postfix.sh" ]; then
      INSTALL_DIR="$(cd "$script_dir/.." && pwd)"
    elif [ -f /etc/lbkmail/install-dir ]; then
      INSTALL_DIR="$(tr -d '\r\n' < /etc/lbkmail/install-dir)"
      INSTALL_DIR="${INSTALL_DIR:-/opt/lbkmail}"
    else
      INSTALL_DIR="/opt/lbkmail"
    fi
  fi

  local env_file="$INSTALL_DIR/.env.docker"
  if [ ! -f "$INSTALL_DIR/docker-compose.yml" ] || [ ! -f "$env_file" ]; then
    err "Chưa phát hiện LBK Mail đã cài đặt tại $INSTALL_DIR (thiếu docker-compose.yml hoặc .env.docker).
  Nếu đây là VPS mới, vui lòng chạy lệnh cài đặt (script sẽ hỏi tên miền của bạn):
    curl -fsSL https://raw.githubusercontent.com/doiguocmoc/mail/main/scripts/install-vps.sh | sudo bash"
  fi

  if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
    err "Không tìm thấy Docker hoặc Docker Compose plugin. Vui lòng kiểm tra môi trường VPS."
  fi

  log "Cập nhật LBK Mail tại: $INSTALL_DIR"

  if [ -d "$INSTALL_DIR/.git" ] && [ "${LBKMAIL_REEXECED:-0}" != "1" ]; then
    local old_rev new_rev
    old_rev="$(git -C "$INSTALL_DIR" rev-parse HEAD 2>/dev/null || true)"
    log "Đang kéo mã nguồn mới nhất..."
    git -C "$INSTALL_DIR" pull --ff-only || err "Không thể git pull tự động trong $INSTALL_DIR. Vui lòng kiểm tra bằng: git -C $INSTALL_DIR status"
    new_rev="$(git -C "$INSTALL_DIR" rev-parse HEAD 2>/dev/null || true)"
    # Self-reexec when new code was pulled so updated steps take effect immediately.
    if [ -n "$new_rev" ] && [ "$old_rev" != "$new_rev" ] && [ -f "$INSTALL_DIR/scripts/update-vps.sh" ]; then
      log "Phát hiện phiên bản mới (${old_rev:0:8} -> ${new_rev:0:8}), chạy lại script cập nhật mới..."
      exec env LBKMAIL_REEXECED=1 INSTALL_DIR="$INSTALL_DIR" SKIP_UFW="${SKIP_UFW:-0}" bash "$INSTALL_DIR/scripts/update-vps.sh" "$@"
    fi
  elif [ ! -d "$INSTALL_DIR/.git" ]; then
    warn "$INSTALL_DIR không phải git repo, bỏ qua bước git pull."
  fi

  local mail_hostname app_url
  mail_hostname="$(sed -n 's/^MAIL_HOSTNAME=//p' "$env_file" | head -1 | tr -d '\r\n"'\''')"
  app_url="$(sed -n 's/^APP_URL=//p' "$env_file" | head -1 | tr -d '\r\n"'\''')"

  install_cli "$INSTALL_DIR"

  # Ensure bridge directories and permissions
  mkdir -p /var/lib/mailflare-postfix
  chown 1000:1000 /var/lib/mailflare-postfix
  chmod 775 /var/lib/mailflare-postfix

  mkdir -p /var/lib/lbkmail-tls
  chown 1000:1000 /var/lib/lbkmail-tls
  chmod 750 /var/lib/lbkmail-tls

  # Ensure all required UFW rules are open (preserve existing rules/secrets)
  if [ "${SKIP_UFW:-0}" != "1" ] && command -v ufw >/dev/null 2>&1; then
    log "Đảm bảo tường lửa UFW mở đầy đủ cổng cần thiết (22, 25, 80, 443, 465, 587, 993, 2525 nội bộ)..."
    ufw allow 22/tcp >/dev/null || true
    ufw allow 25/tcp >/dev/null || true
    ufw allow 80/tcp >/dev/null || true
    ufw allow 443/tcp >/dev/null || true
    ufw allow 465/tcp >/dev/null || true
    ufw allow 587/tcp >/dev/null || true
    ufw allow 993/tcp >/dev/null || true
    ufw allow from 172.16.0.0/12 to any port 2525 proto tcp >/dev/null || true
  fi

  # Ensure IMAP/SMTP Submission ports exist in .env.docker without overwriting any existing value/secret
  ensure_env_default "$env_file" "IMAP_PORT" "993"
  ensure_env_default "$env_file" "SUBMISSION_PORT" "587"
  ensure_env_default "$env_file" "SMTPS_PORT" "465"

  # Ensure Caddy TLS certs directory exists & sync to UID-1000-readable /var/lib/lbkmail-tls
  if [ -d /var/lib/caddy ]; then
    mkdir -p /var/lib/caddy/.config/caddy /var/lib/caddy/.local/share/caddy/certificates
    if id caddy >/dev/null 2>&1; then
      chown -R caddy:caddy /var/lib/caddy/.local/share/caddy/certificates 2>/dev/null || true
    fi
  fi

  if [ -f "$INSTALL_DIR/scripts/sync-caddy-tls.sh" ]; then
    log "Đồng bộ chứng chỉ TLS từ Caddy sang /var/lib/lbkmail-tls..."
    bash "$INSTALL_DIR/scripts/sync-caddy-tls.sh" || warn "Không thể đồng bộ chứng chỉ TLS từ Caddy."
  fi

  # Ensure host services are enabled and active when installed
  ensure_service_active docker.service
  ensure_service_active caddy.service
  ensure_service_active postfix.service
  ensure_service_active opendkim.service
  ensure_service_active mailflare-postfix-sync.timer
  ensure_service_active lbkmail-tls-sync.timer

  log "Build và khởi động lại container LBK Mail..."
  cd "$INSTALL_DIR"
  docker compose up -d --build

  log "Dọn toàn bộ Docker build cache và image cũ..."
  docker builder prune -af >/dev/null 2>&1 || true
  docker image prune -f >/dev/null 2>&1 || true

  # Brief post-update verification summary
  sleep 5
  local cert_count listeners
  cert_count="$(find /var/lib/lbkmail-tls -type f -name '*.crt' 2>/dev/null | wc -l | tr -d ' ')"
  listeners="$(docker compose logs --tail=30 2>/dev/null | grep -E 'Mail client TLS loaded|SMTP inbound listening|IMAP \(|SMTP Submission \(' | tail -n 10 || true)"

  cat <<EOF

====================================================================
  LBK Mail đã cập nhật xong!
====================================================================
  Thư mục cài đặt  : ${INSTALL_DIR}
  Mail hostname    : ${mail_hostname:-<chưa đặt>}
  Địa chỉ web      : ${app_url:-<chưa đặt>}
  Chứng chỉ TLS    : ${cert_count} cert đã đồng bộ (/var/lib/lbkmail-tls)
  Lệnh quản trị    : sudo lbkmail update | status | logs | restart | tls-sync

  Các listener đang hoạt động (từ log container):
${listeners:-  (chưa thấy log listener — kiểm tra bằng: sudo lbkmail logs --tail=40)}

  Lưu ý: Quá trình cập nhật giữ nguyên .env.docker (chỉ bổ sung biến thiếu),
         Caddy, OpenDKIM và Postfix hiện tại.
====================================================================
EOF
}

main "$@"
