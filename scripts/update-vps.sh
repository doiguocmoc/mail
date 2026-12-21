#!/bin/bash
# One-command updater for an existing LBK Mail installation on Ubuntu / Debian VPS.
# Usage:
#   sudo lbkmail update
#   curl -fsSL https://raw.githubusercontent.com/doiguocmoc/mail/main/scripts/update-vps.sh | sudo bash
#   sudo bash scripts/update-vps.sh
#
# Optional env vars:
#   INSTALL_DIR=/opt/lbkmail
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

  local mail_hostname app_url
  mail_hostname="$(sed -n 's/^MAIL_HOSTNAME=//p' "$env_file" | head -1 | tr -d '\r\n"'\''')"
  app_url="$(sed -n 's/^APP_URL=//p' "$env_file" | head -1 | tr -d '\r\n"'\''')"

  log "Cập nhật LBK Mail tại: $INSTALL_DIR"

  if [ -d "$INSTALL_DIR/.git" ]; then
    log "Đang kéo mã nguồn mới nhất..."
    git -C "$INSTALL_DIR" pull --ff-only || err "Không thể git pull tự động trong $INSTALL_DIR. Vui lòng kiểm tra bằng: git -C $INSTALL_DIR status"
  else
    warn "$INSTALL_DIR không phải git repo, bỏ qua bước git pull."
  fi

  install_cli "$INSTALL_DIR"

  mkdir -p /var/lib/mailflare-postfix
  chown 1000:1000 /var/lib/mailflare-postfix
  chmod 775 /var/lib/mailflare-postfix

  if [ "${SKIP_UFW:-0}" != "1" ] && command -v ufw >/dev/null 2>&1; then
    log "Đảm bảo tường lửa UFW mở cổng 465, 587, 993..."
    ufw allow 465/tcp >/dev/null || true
    ufw allow 587/tcp >/dev/null || true
    ufw allow 993/tcp >/dev/null || true
  fi

  if [ -f "$INSTALL_DIR/scripts/sync-caddy-tls.sh" ]; then
    log "Đồng bộ chứng chỉ TLS từ Caddy sang /var/lib/lbkmail-tls..."
    bash "$INSTALL_DIR/scripts/sync-caddy-tls.sh" || warn "Không thể đồng bộ chứng chỉ TLS từ Caddy."
  else
    mkdir -p /var/lib/lbkmail-tls
    chown 1000:1000 /var/lib/lbkmail-tls
    chmod 750 /var/lib/lbkmail-tls
  fi

  log "Build và khởi động lại container LBK Mail..."
  cd "$INSTALL_DIR"
  docker compose up -d --build

  cat <<EOF

====================================================================
  LBK Mail đã cập nhật xong!
====================================================================
  Thư mục cài đặt  : ${INSTALL_DIR}
  Mail hostname    : ${mail_hostname:-<chưa đặt>}
  Địa chỉ web      : ${app_url:-<chưa đặt>}
  Lệnh cập nhật    : sudo lbkmail update

  Lưu ý: Quá trình cập nhật giữ nguyên .env.docker, Caddy, OpenDKIM và Postfix hiện tại.
====================================================================
EOF
}

main "$@"
