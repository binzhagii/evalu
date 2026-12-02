# evalU in a container: the app and its API on port 3000. HTTPS is added by the proxy in docker-compose.yml.
# The database, key, backups and logs live in the /data volume, so they survive updates.
FROM node:24-slim

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev && mkdir -p /data && chown -R node:node /data

ENV NODE_ENV=production \
    PORT=3000 \
    EVALU_DATA_DIR=/data \
    EVALU_TRUST_PROXY=1
VOLUME /data
EXPOSE 3000
USER node
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://localhost:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "server/index.js"]
