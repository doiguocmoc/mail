#!/bin/bash
# Postfix relay + Zero-SSH Postfix Sync Bridge for Mailflare on the same VPS.
# Port 25 is taken by Mailflare's inbound listener (docker-proxy), so Postfix
# listens on 127.0.0.1 + the Docker gateways on port 2525 instead.
# Usage: ./setup-postfix.sh [mail_hostname]
#   If mail_hostname is omitted, uses $MAIL_HOSTNAME, PTR of public IP, or mail.local.test.
set -e
export DEBIAN_FRONTEND=noninteractive

# --- Detect public IP & PTR for default MAIL_HOST ---
PUBLIC_IP=$(curl -4 -fsS --max-time 5 https://api.ipify.org 2>/dev/null || true)
[ -z "$PUBLIC_IP" ] && PUBLIC_IP=$(curl -4 -fsS --max-time 5 https://ifconfig.me 2>/dev/null || true)
[ -z "$PUBLIC_IP" ] && PUBLIC_IP=$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}' | head -1)

PTR_HOST=""
if [ -n "$PUBLIC_IP" ] && command -v dig >/dev/null 2>&1; then
  PTR_HOST=$(dig +short -x "$PUBLIC_IP" 2>/dev/null | sed 's/\.$//' | head -1)
fi

EXPLICIT_MAIL_HOST="${1:-${MAIL_HOSTNAME:-}}"
EXPLICIT_MAIL_HOST="${EXPLICIT_MAIL_HOST%.}"
EXPLICIT_MAIL_HOST="$(printf '%s' "$EXPLICIT_MAIL_HOST" | tr '[:upper:]' '[:lower:]')"
MAIL_HOST="${EXPLICIT_MAIL_HOST:-${PTR_HOST:-mail.local.test}}"
MAIL_HOST="${MAIL_HOST%.}"
[ -z "$MAIL_HOST" ] && MAIL_HOST="mail.local.test"

DOT_COUNT=$(printf '%s' "$MAIL_HOST" | tr -cd '.' | wc -c)
if [ "$DOT_COUNT" -ge 2 ]; then
  MAIL_DOMAIN="${MAIL_HOST#*.}"
else
  MAIL_DOMAIN="$MAIL_HOST"
fi

# Keep the package from trying to start Postfix on port 25 during install.
printf '#!/bin/sh\nexit 101\n' > /usr/sbin/policy-rc.d
chmod +x /usr/sbin/policy-rc.d

debconf-set-selections <<EOF
postfix postfix/main_mailer_type select Internet Site
postfix postfix/mailname string $MAIL_HOST
EOF

apt-get update -qq
apt-get install -y -qq postfix mailutils dnsutils curl 2>&1 | tail -3 || true

rm -f /usr/sbin/policy-rc.d

# Reachable from the Mailflare/LBK Mail container: its compose gateway and docker0.
LBK_GW=$(docker network inspect lbkmail_default -f '{{range .IPAM.Config}}{{.Gateway}}{{end}}' 2>/dev/null || true)
MF_GW=$(docker network inspect mailflare_default -f '{{range .IPAM.Config}}{{.Gateway}}{{end}}' 2>/dev/null || true)
DOCKER0_GW=$(ip -4 addr show docker0 2>/dev/null | awk '/inet /{print $2}' | cut -d/ -f1)
IFACES="127.0.0.1"
for gw in "$DOCKER0_GW" "$LBK_GW" "$MF_GW"; do
  if [ -n "$gw" ] && ! printf ' %s ' "$IFACES" | grep -q " $gw "; then
    IFACES="$IFACES $gw"
  fi
done

postconf -e "myhostname = $MAIL_HOST"
postconf -e "mydomain = $MAIL_DOMAIN"
postconf -e 'myorigin = $myhostname'
postconf -e 'smtp_helo_name = $myhostname'
postconf -e "inet_interfaces = $IFACES"
postconf -e "inet_protocols = ipv4"
postconf -e 'mydestination = $myhostname, localhost, localhost.localdomain'
postconf -e "mynetworks = 127.0.0.0/8 172.16.0.0/12"
postconf -e "relayhost ="
postconf -e "smtpd_relay_restrictions = permit_mynetworks, defer_unauth_destination"
postconf -e "smtpd_recipient_restrictions = permit_mynetworks, reject_unauth_destination"
postconf -e "smtpd_client_restrictions = permit_mynetworks, reject"
postconf -e "smtpd_helo_required = yes"
postconf -e "disable_vrfy_command = yes"
postconf -e "message_size_limit = 52428800"
postconf -e "compatibility_level = 3.6"
postconf -e "maillog_file = /var/log/postfix.log"
postconf -e "smtp_tls_security_level = may"
postconf -e "smtp_tls_loglevel = 1"
postconf -e "smtpd_tls_security_level = none"
postconf -e "smtputf8_enable = no"
postconf -e "maximal_queue_lifetime = 2d"
postconf -e "bounce_queue_lifetime = 1d"
postconf -e "maximal_backoff_time = 300s"
postconf -e "minimal_backoff_time = 300s"
postconf -e "queue_run_delay = 300s"

# Strip internal Docker / loopback Received headers.
cat <<'EOF' > /etc/postfix/header_checks
/^Received:.*\[(127\.|10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)/ IGNORE
EOF
postconf -e "header_checks = regexp:/etc/postfix/header_checks"

# master.cf: drop the port-25 listener, add 2525.
sed -i 's|^smtp[[:space:]]\+inet|#smtp      inet|' /etc/postfix/master.cf
grep -q "^2525[[:space:]]" /etc/postfix/master.cf || \
  printf '2525      inet  n       -       y       -       -       smtpd\n' >> /etc/postfix/master.cf

systemctl enable postfix >/dev/null 2>&1 || true
systemctl restart postfix || postfix start

# --- Install Zero-SSH Postfix Sync Bridge ---
BRIDGE_DIR="/var/lib/mailflare-postfix"
mkdir -p "$BRIDGE_DIR"
chown 1000:1000 "$BRIDGE_DIR"
chmod 775 "$BRIDGE_DIR"

# If an explicit mail hostname was provided, persist custom mode in desired.json
# so mailflare-postfix-sync does not overwrite it with a default VPS PTR record.
if [ -n "$EXPLICIT_MAIL_HOST" ] && [ "$EXPLICIT_MAIL_HOST" != "mail.local.test" ] && \
  printf '%s' "$EXPLICIT_MAIL_HOST" | grep -Eq '^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$'; then
  cat <<EOF > "$BRIDGE_DIR/.desired.json.tmp"
{
  "mode": "custom",
  "mailHostname": "$EXPLICIT_MAIL_HOST",
  "requestedAt": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
}
EOF
  chmod 644 "$BRIDGE_DIR/.desired.json.tmp"
  chown 1000:1000 "$BRIDGE_DIR/.desired.json.tmp"
  mv -f "$BRIDGE_DIR/.desired.json.tmp" "$BRIDGE_DIR/desired.json"
fi

cat <<'SYNC_EOF' > /usr/local/bin/mailflare-postfix-sync
#!/bin/bash
set -e

BRIDGE_DIR="/var/lib/mailflare-postfix"
DESIRED_FILE="$BRIDGE_DIR/desired.json"
STATUS_FILE="$BRIDGE_DIR/status.json"
TMP_STATUS="$BRIDGE_DIR/status.json.tmp"

json_escape() {
  printf '%s' "$1" | tr -d '\r\n' | sed 's/\\/\\\\/g; s/"/\\"/g'
}

MODE="auto"
DESIRED_HOST=""
REQUESTED_AT=""
if [ -f "$DESIRED_FILE" ]; then
  MODE=$(sed -n 's/.*"mode"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$DESIRED_FILE" | head -1)
  DESIRED_HOST=$(sed -n 's/.*"mailHostname"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$DESIRED_FILE" | head -1)
  REQUESTED_AT=$(sed -n 's/.*"requestedAt"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$DESIRED_FILE" | head -1)
fi
[ -z "$MODE" ] && MODE="auto"

PUBLIC_IP=$(curl -4 -fsS --max-time 5 https://api.ipify.org 2>/dev/null || true)
[ -z "$PUBLIC_IP" ] && PUBLIC_IP=$(curl -4 -fsS --max-time 5 https://ifconfig.me 2>/dev/null || true)
[ -z "$PUBLIC_IP" ] && PUBLIC_IP=$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}' | head -1)

PTR_HOST=""
if [ -n "$PUBLIC_IP" ] && command -v dig >/dev/null 2>&1; then
  PTR_HOST=$(dig +short -x "$PUBLIC_IP" 2>/dev/null | sed 's/\.$//' | head -1)
fi

if [ "$MODE" = "custom" ] && [ -n "$DESIRED_HOST" ]; then
  MAIL_HOST="${DESIRED_HOST%.}"
else
  MODE="auto"
  CURRENT_HOST=$(postconf -h myhostname 2>/dev/null || true)
  MAIL_HOST="${PTR_HOST:-${CURRENT_HOST:-mail.local.test}}"
  MAIL_HOST="${MAIL_HOST%.}"
fi

UPDATED_AT=$(date -u +"%Y-%m-%dT%H:%M:%SZ")

if ! printf '%s' "$MAIL_HOST" | grep -Eq '^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$'; then
  cat <<EOF > "$TMP_STATUS"
{
  "ok": false,
  "error": "Invalid mail hostname: $(json_escape "$MAIL_HOST")",
  "mode": "$(json_escape "$MODE")",
  "myhostname": "$(json_escape "$(postconf -h myhostname 2>/dev/null || true)")",
  "mydomain": "$(json_escape "$(postconf -h mydomain 2>/dev/null || true)")",
  "publicIp": "$(json_escape "$PUBLIC_IP")",
  "ptr": "$(json_escape "$PTR_HOST")",
  "aRecord": "",
  "fcrdnsOk": false,
  "spamhausZen": "",
  "spamhausPbl": "",
  "spamhausListed": false,
  "outbound25Open": false,
  "appliedRequestAt": "$(json_escape "$REQUESTED_AT")",
  "updatedAt": "$UPDATED_AT"
}
EOF
  chmod 644 "$TMP_STATUS"
  chown 1000:1000 "$TMP_STATUS"
  mv -f "$TMP_STATUS" "$STATUS_FILE"
  exit 0
fi

DOT_COUNT=$(printf '%s' "$MAIL_HOST" | tr -cd '.' | wc -c)
if [ "$DOT_COUNT" -ge 2 ]; then
  MAIL_DOMAIN="${MAIL_HOST#*.}"
else
  MAIL_DOMAIN="$MAIL_HOST"
fi

postconf -e "myhostname = $MAIL_HOST"
postconf -e "mydomain = $MAIL_DOMAIN"
postconf -e 'myorigin = $myhostname'
postconf -e 'smtp_helo_name = $myhostname'
postconf -e "smtp_tls_security_level = may"
postconf -e "smtp_tls_loglevel = 1"
postconf -e "maximal_queue_lifetime = 2d"
postconf -e "bounce_queue_lifetime = 1d"
postconf -e "maximal_backoff_time = 300s"
postconf -e "minimal_backoff_time = 300s"
postconf -e "queue_run_delay = 300s"

cat <<'EOF' > /etc/postfix/header_checks
/^Received:.*\[(127\.|10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)/ IGNORE
EOF
postconf -e "header_checks = regexp:/etc/postfix/header_checks"

systemctl reload postfix || postfix reload || true

A_IP=""
if command -v dig >/dev/null 2>&1; then
  A_IP=$(dig +short A "$MAIL_HOST" 2>/dev/null | head -1)
fi

FCRDNS_OK="false"
if [ -n "$PUBLIC_IP" ] && [ "$PTR_HOST" = "$MAIL_HOST" ] && [ "$A_IP" = "$PUBLIC_IP" ]; then
  FCRDNS_OK="true"
fi

ZEN_RES=""
PBL_RES=""
SPAMHAUS_LISTED="false"
if [ -n "$PUBLIC_IP" ] && command -v dig >/dev/null 2>&1; then
  IFS=. read -r o1 o2 o3 o4 <<EOF
$PUBLIC_IP
EOF
  if [ -n "$o1" ] && [ -n "$o2" ] && [ -n "$o3" ] && [ -n "$o4" ]; then
    REV_IP="$o4.$o3.$o2.$o1"
    ZEN_RES=$(dig +short A "$REV_IP.zen.spamhaus.org" 2>/dev/null | tr '\n' ' ' | sed 's/[[:space:]]*$//')
    PBL_RES=$(dig +short A "$REV_IP.pbl.spamhaus.org" 2>/dev/null | tr '\n' ' ' | sed 's/[[:space:]]*$//')
    # Only 127.0.0.2-11 indicate an actual listing; 127.255.255.* are query/resolver errors.
    if printf '%s %s\n' "$ZEN_RES" "$PBL_RES" | tr ' ' '\n' | grep -Eq '^127\.0\.0\.([2-9]|1[01])$'; then
      SPAMHAUS_LISTED="true"
    fi
  fi
fi

OUTBOUND_25_OPEN="false"
if timeout 5 bash -c 'cat < /dev/null > /dev/tcp/gmail-smtp-in.l.google.com/25' 2>/dev/null; then
  OUTBOUND_25_OPEN="true"
fi

cat <<EOF > "$TMP_STATUS"
{
  "ok": true,
  "error": null,
  "mode": "$(json_escape "$MODE")",
  "myhostname": "$(json_escape "$MAIL_HOST")",
  "mydomain": "$(json_escape "$MAIL_DOMAIN")",
  "publicIp": "$(json_escape "$PUBLIC_IP")",
  "ptr": "$(json_escape "$PTR_HOST")",
  "aRecord": "$(json_escape "$A_IP")",
  "fcrdnsOk": $FCRDNS_OK,
  "spamhausZen": "$(json_escape "$ZEN_RES")",
  "spamhausPbl": "$(json_escape "$PBL_RES")",
  "spamhausListed": $SPAMHAUS_LISTED,
  "outbound25Open": $OUTBOUND_25_OPEN,
  "appliedRequestAt": "$(json_escape "$REQUESTED_AT")",
  "updatedAt": "$UPDATED_AT"
}
EOF
chmod 644 "$TMP_STATUS"
chown 1000:1000 "$TMP_STATUS"
mv -f "$TMP_STATUS" "$STATUS_FILE"
SYNC_EOF
chmod 755 /usr/local/bin/mailflare-postfix-sync

cat <<'EOF' > /etc/systemd/system/mailflare-postfix-sync.service
[Unit]
Description=Mailflare Postfix Sync Bridge
After=network-online.target postfix.service

[Service]
Type=oneshot
ExecStart=/usr/local/bin/mailflare-postfix-sync
EOF

cat <<'EOF' > /etc/systemd/system/mailflare-postfix-sync.path
[Unit]
Description=Watch Mailflare Postfix desired.json

[Path]
PathChanged=/var/lib/mailflare-postfix/desired.json
PathExists=/var/lib/mailflare-postfix/desired.json

[Install]
WantedBy=multi-user.target
EOF

cat <<'EOF' > /etc/systemd/system/mailflare-postfix-sync.timer
[Unit]
Description=Periodic Mailflare Postfix & PTR/RBL sync

[Timer]
OnBootSec=1min
OnUnitActiveSec=10min

[Install]
WantedBy=timers.target
EOF

systemctl daemon-reload
systemctl enable --now mailflare-postfix-sync.path mailflare-postfix-sync.timer
/usr/local/bin/mailflare-postfix-sync || true

sleep 2
echo "=== listen ==="
ss -lntp | grep -E ':2525' || echo "NOT LISTENING"
echo "=== version ==="
postconf mail_version
echo "=== where Postfix would deliver ==="
postconf -n | grep -E "^(inet_interfaces|mynetworks|myhostname|mydomain|smtp_helo_name|header_checks|relayhost|maillog_file)"
echo "=== bridge status ==="
cat "$BRIDGE_DIR/status.json" || true
