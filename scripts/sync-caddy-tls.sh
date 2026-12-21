#!/bin/bash
# Mirror Caddy On-Demand TLS certificates to a UID-1000-readable directory so
# the LBK Mail container (running as `node`, UID 1000) can terminate TLS for
# IMAP (993) and SMTP Submission (465/587) without running as root or weakening
# Caddy's own directory permissions.
set -euo pipefail

DST_DIR="/var/lib/lbkmail-tls"

if [ "${EUID:-$(id -u)}" -ne 0 ]; then
  echo "[ERROR] Vui lòng chạy sync-caddy-tls.sh với quyền root (sudo)." >&2
  exit 1
fi

install_sync_bin() {
  cat <<'SYNC_EOF' > /usr/local/bin/lbkmail-tls-sync
#!/bin/bash
set -euo pipefail

SRC_DIR="/var/lib/caddy/.local/share/caddy/certificates"
DST_DIR="/var/lib/lbkmail-tls"

mkdir -p "$DST_DIR"
chown 1000:1000 "$DST_DIR"
chmod 750 "$DST_DIR"

if [ ! -d "$SRC_DIR" ]; then
  exit 0
fi

# Mirror *.crt and *.key while preserving <issuer>/<host>/<host>.{crt,key}.
find "$SRC_DIR" -type f \( -name '*.crt' -o -name '*.key' \) | while IFS= read -r src; do
  rel="${src#"$SRC_DIR"/}"
  dst="$DST_DIR/$rel"
  dst_parent="$(dirname "$dst")"
  mkdir -p "$dst_parent"
  if [ ! -f "$dst" ] || ! cmp -s "$src" "$dst"; then
    tmp="${dst}.tmp.$$"
    cp -f "$src" "$tmp"
    chown 1000:1000 "$tmp"
    case "$dst" in
      *.key) chmod 600 "$tmp" ;;
      *)     chmod 644 "$tmp" ;;
    esac
    mv -f "$tmp" "$dst"
  fi
done

# Ensure directory tree is owned and traversable by UID 1000 (node).
find "$DST_DIR" -type d -exec chown 1000:1000 {} + -exec chmod 750 {} +
find "$DST_DIR" -type f -name '*.key' -exec chown 1000:1000 {} + -exec chmod 600 {} +
find "$DST_DIR" -type f -name '*.crt' -exec chown 1000:1000 {} + -exec chmod 644 {} +
SYNC_EOF
  chmod 755 /usr/local/bin/lbkmail-tls-sync
}

install_systemd_units() {
  if ! command -v systemctl >/dev/null 2>&1; then
    return 0
  fi

  cat <<'EOF' > /etc/systemd/system/lbkmail-tls-sync.service
[Unit]
Description=Sync Caddy TLS certificates for LBK Mail IMAP/SMTP Submission
After=caddy.service

[Service]
Type=oneshot
ExecStart=/usr/local/bin/lbkmail-tls-sync
EOF

  # Linux inotify PathChanged= is non-recursive, so watch both the root certs
  # dir and the Let's Encrypt issuer directory; the 2min timer catches renewals
  # and any other ACME issuer subdirectories.
  cat <<'EOF' > /etc/systemd/system/lbkmail-tls-sync.path
[Unit]
Description=Watch Caddy certificates directory for LBK Mail IMAP/SMTP

[Path]
PathChanged=/var/lib/caddy/.local/share/caddy/certificates
PathChanged=/var/lib/caddy/.local/share/caddy/certificates/acme-v02.api.letsencrypt.org-directory
PathExists=/var/lib/caddy/.local/share/caddy/certificates

[Install]
WantedBy=multi-user.target
EOF

  cat <<'EOF' > /etc/systemd/system/lbkmail-tls-sync.timer
[Unit]
Description=Periodic Caddy TLS certificate sync for LBK Mail IMAP/SMTP

[Timer]
OnBootSec=1min
OnUnitActiveSec=2min

[Install]
WantedBy=timers.target
EOF

  systemctl daemon-reload
  systemctl enable --now lbkmail-tls-sync.path lbkmail-tls-sync.timer >/dev/null 2>&1 || true
}

install_sync_bin
install_systemd_units
/usr/local/bin/lbkmail-tls-sync >/dev/null 2>&1 || /usr/local/bin/lbkmail-tls-sync

COUNT=$(find "$DST_DIR" -type f -name '*.crt' 2>/dev/null | wc -l | tr -d ' ')
echo "[LBK Mail] Đã đồng bộ $COUNT chứng chỉ TLS sang $DST_DIR (owner 1000:1000)."
