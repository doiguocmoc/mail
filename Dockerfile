# LBK Mail self-hosted image: Next.js app, SMTP listener, job queues and
# backups in one Node process. Data lives in /data (mount a volume).
FROM node:22-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 LBKMAIL_RUNTIME=node

# better-sqlite3 ships prebuilt binaries for this image; the toolchain is only
# a fallback for platforms without one. git is for downloading the plugins (each lives
# in its own repository).
FROM base AS deps
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ git ca-certificates && rm -rf /var/lib/apt/lists/*
# lbkmail.config.json* is optional: the glob matches nothing when there is no list file.
COPY package.json package-lock.json lbkmail.config.json* ./
# npm workspaces: npm ci needs the plugin SDK's manifest.
COPY src/plugins/sdk/package.json ./src/plugins/sdk/package.json
RUN npm ci --ignore-scripts && npm rebuild better-sqlite3
# The plugins are downloaded into packages/plugin-<id> and linked into node_modules.
COPY scripts/fetch-plugins.mjs scripts/fetch-plugins-utils.mjs scripts/resolve-plugins-utils.mjs scripts/rebrand-utils.mjs ./scripts/
# A mirror for plugin repositories (default: github.com), for builds that cannot reach GitHub.
ARG LBKMAIL_PLUGIN_REPOSITORY_BASE
ENV LBKMAIL_PLUGIN_REPOSITORY_BASE=$LBKMAIL_PLUGIN_REPOSITORY_BASE
RUN node scripts/fetch-plugins.mjs

FROM deps AS build
COPY . .
# Apply the LBK Mail brand to the plugins downloaded into packages/ (see scripts/rebrand-plugins.mjs).
RUN node scripts/rebrand-plugins.mjs
# The local Postfix on the Docker bridge trusts mynetworks and needs no SMTP_USER/SMTP_PASSWORD; only SMTP_HOST is required.
RUN sed -i 's/const REQUIRED = \["SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD"\];/const REQUIRED = ["SMTP_HOST"];/' packages/plugin-email-smtp/src/index.ts
# This fork builds exactly the plugins listed in lbkmail.config.json (no Cloudflare/Cloudflare-only providers).
# Pass LBKMAIL_PLUGINS_PRESET=full only if you want upstream's every-plugin image instead.
ARG LBKMAIL_PLUGINS_PRESET
ENV LBKMAIL_PLUGINS_PRESET=$LBKMAIL_PLUGINS_PRESET
# Drop `upgrade-insecure-requests` from the CSP so the app renders over plain HTTP (http://<ip>:3000).
# Leave unset when a reverse proxy terminates TLS, which is what upstream expects.
ARG LBKMAIL_ALLOW_HTTP
ENV LBKMAIL_ALLOW_HTTP=$LBKMAIL_ALLOW_HTTP
RUN npm run build:node && rm -rf .next-node/cache

# Production dependencies only. The Workers toolchain arrives as transitive
# dependencies of the Cloudflare adapter and is never loaded here, so it goes.
FROM deps AS prod-deps
RUN npm prune --omit=dev --ignore-scripts \
	&& rm -rf node_modules/wrangler node_modules/miniflare node_modules/workerd node_modules/@cloudflare node_modules/cloudflare node_modules/@aws-sdk node_modules/esbuild node_modules/@esbuild node_modules/typescript

FROM base AS runtime
ENV NODE_ENV=production DATA_DIR=/data PORT=3000 SMTP_INBOUND_PORT=25
COPY --chown=node:node --from=prod-deps /app/node_modules ./node_modules
# node_modules links to the plugin SDK and the downloaded plugins.
COPY --chown=node:node --from=build /app/packages ./packages
COPY --chown=node:node --from=build /app/src/plugins/sdk ./src/plugins/sdk
COPY --chown=node:node --from=build /app/.next-node ./.next-node
COPY --chown=node:node --from=build /app/dist ./dist
COPY --chown=node:node --from=build /app/public ./public
COPY --chown=node:node --from=build /app/drizzle ./drizzle
COPY --chown=node:node --from=build /app/package.json /app/next.config.ts ./
COPY --chown=node:node --from=build /app/src/lib/security/headers.ts ./src/lib/security/headers.ts
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3000 25
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/setup/status').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.mjs"]
