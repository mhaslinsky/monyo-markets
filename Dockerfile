FROM node:24.19.0-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data

COPY package.json package-lock.json ./
COPY packages/contract/package.json ./packages/contract/
RUN npm ci --omit=dev && mkdir /data && chown node:node /data

COPY packages/contract/src/ ./packages/contract/src/
COPY src/ ./src/

USER node
VOLUME ["/data"]
CMD ["node", "--input-type=module", "--eval", "import { startSlack } from './src/slack.ts'; await startSlack(); console.log('Bolt connected in Socket Mode');"]
