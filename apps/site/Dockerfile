ARG NODE_IMAGE=node:24.19.0-bookworm-slim

FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
COPY apps/site/package.json ./apps/site/
COPY packages/contract/package.json ./packages/contract/
COPY packages/site-server/package.json ./packages/site-server/
RUN npm ci --include-workspace-root \
      --workspace=apps/site --workspace=packages/contract --workspace=packages/site-server
COPY tsconfig.json ./
COPY packages/ ./packages/
COPY apps/site/ ./apps/site/
RUN npm run build --workspace=apps/site

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build --chown=node:node /app/apps/site/.next/standalone/ ./
COPY --from=build --chown=node:node /app/apps/site/.next/static/ ./apps/site/.next/static/
COPY --from=build --chown=node:node /app/apps/site/public/ ./apps/site/public/
USER node
EXPOSE 3000
CMD ["node", "--import", "./apps/site/validate-startup.ts", "apps/site/server.js"]
