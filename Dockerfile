FROM node:24.19.0-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data

COPY package.json package-lock.json ./
COPY packages/contract/package.json ./packages/contract/
COPY packages/site-server/package.json ./packages/site-server/
COPY apps/bot/package.json ./apps/bot/
RUN npm ci --omit=dev --include-workspace-root \
      --workspace=apps/bot --workspace=packages/contract --workspace=packages/site-server \
    && mkdir /data && chown node:node /data

COPY packages/contract/src/ ./packages/contract/src/
COPY packages/site-server/src/ ./packages/site-server/src/
COPY apps/bot/src/ ./apps/bot/src/
COPY src/ ./src/

USER node
VOLUME ["/data"]
CMD ["node", "apps/bot/src/main.ts"]
