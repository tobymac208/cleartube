# syntax=docker/dockerfile:1

# ---- build ----
FROM node:26-slim AS build
WORKDIR /app
RUN npm install -g pnpm@12.21.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build
# The release (commit) being built: CD writes it to .release; local builds say "dev".
RUN (tr -cd '0-9a-f' < .release 2>/dev/null | head -c 40 | grep . || echo dev) > /release

# ---- runtime ----
# The server bundle includes all its dependencies, so no node_modules are needed.
FROM node:26-slim
ENV NODE_ENV=production \
    PORT=8080 \
    DATABASE_PATH=/data/cleartube.db \
    WEB_DIST_PATH=/app/web
WORKDIR /app
COPY --from=build /app/apps/server/dist ./server
COPY --from=build /app/apps/web/dist ./web
COPY --from=build /release /app/release
COPY scripts/container-start.sh /app/start.sh
RUN mkdir -p /data && chown node:node /data
# The database lives in /data: mount persistent storage there (a Railway
# Volume, or `docker run -v cleartube-data:/data`). No VOLUME instruction:
# Railway rejects it. Starts as root only to fix the mount's ownership, then
# drops to `node` (see scripts/container-start.sh).
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD node -e "fetch('http://localhost:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/app/start.sh"]
CMD ["node", "server/index.js"]
