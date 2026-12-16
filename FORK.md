# mail (fork of Mailflare)

Self-hosted mail platform deployed on a VPS with Docker. This repository is a fork of
[`coworkinc/mailflare`](https://github.com/coworkinc/mailflare); see `LICENSE` (AGPL-3.0).

## What this fork changes

The only source change is one optional build flag that makes the app usable over plain HTTP.

Upstream always sends `Content-Security-Policy: ...; upgrade-insecure-requests`. With no TLS in
front, browsers rewrite every CSS and JS subrequest from `http://` to `https://`, fail to load them
on the plain-HTTP listener, and render the page with no styling — the setup wizard looks like raw
HTML. `src/lib/security/headers.ts` now appends that directive only when `MAILFLARE_ALLOW_HTTP` is
unset at build time.

```bash
# build for http://<ip>:3000 (this fork's default in docker-compose.yml)
docker compose up -d --build

# build for TLS behind a reverse proxy: drop the MAILFLARE_ALLOW_HTTP arg, or
docker build -t mailflare:local .
```

Keep the flag off whenever Caddy, Nginx or Cloudflare terminates TLS — upstream's strict policy is
the better default there.

## Deploy on a VPS

```bash
git clone https://github.com/doiguocmoc/mail && cd mail
cp .env.docker.example .env.docker   # then edit: APP_URL, SMTP_URL, MAIL_HOSTNAME
docker compose up -d --build
```

Open `http://<ip>:3000/setup`, create the admin account and add the domain. Full upstream docs live
in [`docs/`](docs/), including [`docs/deploy-docker.md`](docs/deploy-docker.md).

Data (SQLite, files, backups) lives in the `mailflare-data` volume at `/data` inside the container.

## Sending mail from the VPS itself

The container can hand outbound mail to a local Postfix over the Docker bridge instead of an
external relay. Postfix listens on port 2525 because port 25 is taken by Mailflare's inbound
listener:

```bash
# /etc/postfix/main.cf (host)
inet_interfaces = 127.0.0.1 172.17.0.1 172.18.0.1
mynetworks = 127.0.0.0/8 172.16.0.0/12
# master.cf
2525      inet  n       -       y       -       -       smtpd
```

```bash
# .env.docker (app)
SMTP_URL=smtp://172.18.0.1:2525
```

Two host-level requirements are easy to miss:

- Allow the Docker subnet to reach it: `ufw allow from 172.16.0.0/12 to any port 2525 proto tcp`.
- Many VPS providers block **outbound** port 25 by default (Vultr does). Inbound mail still works,
  but Postfix cannot deliver to remote MX servers until the block is lifted by a support ticket;
  until then the queue holds mail and eventually bounces it. Port 587 is usually open, so a
  smarthost relay over 587 is the alternative.
