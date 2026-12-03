FROM node:24.19.0-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && mkdir /data && chown node:node /data

COPY src/ ./src/

USER node
VOLUME ["/data"]
CMD ["node", "src/slack.ts"]
