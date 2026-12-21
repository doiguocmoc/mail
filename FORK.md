# LBK Mail (fork of LBK Mail)

Self-hosted mail platform deployed on a VPS with Docker. This repository is a fork of
[`coworkinc/mailflare`](https://github.com/coworkinc/mailflare); see `LICENSE` (AGPL-3.0).
For the project goals and a Vietnamese summary of this history, see
[`docs/du-an.md`](docs/du-an.md).

## What this fork changes

### 1. Plain-HTTP front end (`LBKMAIL_ALLOW_HTTP`)

Upstream always sends `Content-Security-Policy: ...; upgrade-insecure-requests`. With no TLS in
front, browsers rewrite every CSS and JS subrequest from `http://` to `https://`, fail to load them
on the plain-HTTP listener, and render the page with no styling — the setup wizard looks like raw
HTML. `src/lib/security/headers.ts` now appends that directive only when `LBKMAIL_ALLOW_HTTP` is
unset at build time. `docker-compose.yml` sets the arg to `"1"`.

Remove the arg (and use a plain `docker build -t lbkmail:local .`) as soon as Caddy, Nginx or
another proxy terminates TLS in front of the app.

### 2. Cloudflare-free mail stack

Mail runs entirely on the VPS: built-in SMTP listener on port 25 for inbound, a local SMTP server
(Postfix) through the SMTP provider plugin for outbound, SQLite and local files in `/data`, and DNS
records created by hand at the domain's registrar.

- `lbkmail.config.json` (and the downloader's plugin list) contains no Cloudflare plugins and no
  third-party mail relays. Included: the Email app and friends, Calls with **Jitsi** (instead of
  Cloudflare Realtime), `email-smtp` and the small Email features.
- `src/db/index.ts` wires drizzle's SQLite/D1 adapter directly, so the `db-d1` connector plugin is no
  longer part of the build and no Cloudflare D1 binding is referenced at runtime.
- The domain's default sending provider on the Node runtime is `smtp` (`email-smtp` plugin, reading
  `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY`, optional `SMTP_USER` / `SMTP_PASSWORD`).
- The domain's default receiving provider is `smtp`: LBK Mail's own SMTP listener. Inbound mail
  never calls a Cloudflare API; manual DNS records show the MX, SPF, DKIM and DMARC entries.
- The build no longer defaults `LBKMAIL_PLUGINS_PRESET=full`; `docker build` follows
  `lbkmail.config.json` unless the arg is explicitly passed.
- Turnstile is disabled (no script, no CSP host), and the optional Cloudflare Workers AI option is
  removed from the assistant settings. The Cloudflare account/DNS/Worker code inherited from
  upstream stays compiled but is inactive without `CF_TOKEN` / `CF_ACCOUNT_ID`; the fork's UI never
  asks for them.

### 3. Local DKIM

`src/lib/domains/manual-dns.ts` adds the DKIM TXT record when `DKIM_PUBLIC_KEY` is set
(`DKIM_SELECTOR`, default `mail`). The matching private key lives on the host, used by OpenDKIM
through Postfix's milter; the app only displays the public key for the domain's DNS page.

### 4. LBK Mail branding

The name is **LBK Mail** everywhere: interface, emails, PWA manifest, docs, plugin strings, the seeded
`app_settings.app_name` (migration `0123_rebrand_app_name.sql` / `0047_rebrand_app_name.sql` updates
existing installations), environment variables (`LBKMAIL_*`), `lbkmail.config.json`,
`@lbkmail/plugin-sdk`, `X-LBKMAIL-*` headers, the `lbkmail-reports` address and `@lbkmail` calendar
UIDs. Plugins are downloaded from their own repositories at release tags, so `scripts/rebrand-plugins.mjs`
runs after `fetch-plugins.mjs` (in `db:bundle` and in the Dockerfile) and applies the same rename to
`packages/plugin-*`. Upstream repository URLs and the copyright line in `LICENSE` are unchanged.

### 5. Domain-scoped admins and unlocked features

The primary admin can assign one or more domains to another admin account in **Admin -> Accounts ->
Permissions -> Managed domains** (`domains.admin_user_id`). That admin only sees and manages their
assigned domains, the user accounts whose email address is on those domains, and the mailboxes on
them; they can create new email accounts there without seeing other domains or admins. An admin with
an assigned domain is strictly scoped to it — the legacy `can_manage_mailboxes` creator delegation
does not apply to them. Assigning a domain enables user management (`can_manage_users`) so they can
create and edit email accounts and per-email storage limits on that domain, without granting domain
management (`can_manage_domains`) by default; the primary admin can still toggle it explicitly if
needed. Creating a new account with the Admin role auto-assigns the chosen domain when it has no
`admin_user_id` yet and grants only `can_manage_users` by default. The upstream Pro/Team licensing was removed from this fork: the
Licenses page, the Paymug client, the `license_settings` table and every feature gate are gone, so
all features are available on every installation.

### 6. Vietnamese and English only

The interface ships with two languages: Vietnamese (default) and English. The other 32 upstream
catalogs were removed from `public/locales`, the locale registry (`src/lib/i18n/locales.ts`) lists
only `vi` and `en`, and `DEFAULT_LOCALE` is `vi` so visitors without a saved language preference get
Vietnamese. Both catalogs are bundled in the app (`src/lib/i18n/utils.ts`); `scripts/patch-plugins.mjs`
also trims the read-receipt plugin's bundled strings to `en` and `vi`.

### 7. Automatic HTTPS for domain webmail and pixel hosts

Each mail domain gets a webmail link `https://mail.<domain>` shown in Admin -> Domains. The reverse
proxy (Caddy) runs with On-Demand TLS and asks the app at `/api/internal/caddy/ask` before issuing a
certificate; the app allows every configured domain (apex and `mail.<domain>`), every read-receipt
pixel host in `domain_tracking_hosts`, and `APP_URL`'s host. Adding a domain in Admin is therefore
enough: once its DNS points at the server, HTTPS for `mail.<domain>` (and the pixel host) is issued
automatically. The domain details show the webmail link, the SSL status and an **Install SSL**
button that triggers the check/issuance (requires `can_manage_domains` and access to the domain, which
domain-scoped admins have; pages served from `mail.<domain>` are accepted as same-origin on Node).

The webmail hostname is customisable per domain: **Change address** in the webmail link card stores
`domains.webmail_hostname` (migrations SQLite `0126`, PostgreSQL/MySQL `0050`; default
`mail.<domain>` when empty). `PATCH /api/domains/[id]/ssl` validates the hostname, rejects a clash
with another domain or webmail host (409), saves it and re-checks SSL. The custom host is added to
the On-Demand TLS allow-list, so an A record pointing at the server plus **Install SSL** is all it
needs — no Caddyfile edit. Caddy configuration:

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

### 8. Public URL in Admin → General

The effective public address can be set in **Admin -> General -> Public URL**, stored in
`app_settings.app_url` (migrations SQLite `0124`, PostgreSQL/MySQL `0048`) and applied at runtime
without editing `.env.docker` or restarting (`src/lib/public-url.ts`, `src/lib/app-url.ts`,
`GET/PUT /api/admin/general`). Only `http(s)://host[:port]` is accepted; an empty value falls back to
the `APP_URL` environment variable. The value is used for password-reset links, passkeys, the JMAP
session, share links and the SPF audit.

### 9. Real SPF and DNS audit

`src/lib/domains/spf.ts` evaluates the published SPF record (`a`, `mx`, `include`, `redirect`,
`ip4`, `ip6`, nested lookups) and `src/lib/domains/dns-audit.ts` requires it to authorize every
address derived from the install's public URL (`APP_URL` / `app_settings.app_url`), not merely to
exist. Multiple SPF records or an unresolvable mail host are reported as missing. Saved check results
use the `audit3` cache key so older presence-only results are re-audited. The manual DNS guide
(`src/lib/domains/manual-dns.ts`) lists the `A mail.<domain>` record at that public address beside
MX, SPF, DKIM and DMARC.

## Deploy on a VPS

```bash
git clone https://github.com/doiguocmoc/mail && cd mail
cp .env.docker.example .env.docker   # edit APP_URL, MAIL_HOSTNAME, SMTP_URL, SMTP_HOST, DKIM_*
docker compose up -d --build
```

Example `.env.docker` for the Docker bridge (Postfix on the host, container on `172.18.0.2`):

```bash
APP_URL=http://<vps-ip>:3000
SMTP_URL=smtp://172.18.0.1:2525         # core mailer: forwarding rules and system mail
SMTP_HOST=172.18.0.1                    # SMTP provider plugin: domain sending
SMTP_PORT=2525
SMTP_SECURITY=none                      # only on the private Docker bridge
DKIM_SELECTOR=mail
DKIM_PUBLIC_KEY=<base64 public key>     # shown in the domain's DNS setup page
```

Leave `MAIL_HOSTNAME` unset unless you run several domains: it defaults to `mail.<domain>`, which is the
hostname the MX and SPF records use. Create the A record `mail.<domain> -> <vps-ip>` at your registrar and
set the VPS reverse DNS (PTR) to `mail.<domain>` in the Vultr panel, then set `MAIL_HOSTNAME=mail.<domain>`
and Postfix's `myhostname` to the same name so HELO, PTR and the MX match.

Open `http://<ip>:3000/setup`, create the admin account and add the domain. Step 2 records are shown
under the domain's DNS details; create them at your registrar (MX, SPF, DKIM TXT, DMARC).

Data (SQLite, files, backups) lives in the `lbkmail-data` volume at `/data` inside the container.

## Host Postfix (port 2525)

Port 25 is taken by LBK Mail's inbound listener, so Postfix listens on 2525 on loopback and the
Docker gateways:

```bash
# /etc/postfix/main.cf (host)
inet_interfaces = 127.0.0.1 172.17.0.1 172.18.0.1
mynetworks = 127.0.0.0/8 172.16.0.0/12
# master.cf
2525      inet  n       -       y       -       -       smtpd
```

Allow the Docker subnet: `ufw allow from 172.16.0.0/12 to any port 2525 proto tcp`.

OpenDKIM signs on the host. Add each domain when you create it:

```bash
# /etc/opendkim/keys/<selector>.private holds the private key
echo "mail._domainkey.example.com example.com:mail:/etc/opendkim/keys/mail.private" >> /etc/opendkim/key.table
echo "*@example.com mail._domainkey.example.com" >> /etc/opendkim/signing.table
systemctl reload opendkim
```

Postfix milter:

```bash
postconf -e "smtpd_milters = inet:127.0.0.1:8891" "non_smtpd_milters = inet:127.0.0.1:8891" "milter_default_action = accept"
systemctl reload postfix
```

Many VPS providers block **outbound** port 25 by default (Vultr does). Inbound mail still works,
but Postfix cannot deliver to remote MX servers until the block is lifted by a support ticket;
until then the queue holds mail and eventually bounces it. Port 587 is usually open, so a
smarthost relay over 587 is the alternative (out of scope for a fully local VPS setup).
