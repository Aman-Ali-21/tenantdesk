# One image for every process. Compose or the host chooses the command:
#   web      node server.js (default)
#   worker   node dist/worker.mjs
#   setup    node dist/db-setup.mjs
#   migrate  node dist/db-migrate.mjs
FROM node:24.24.0-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@12.18.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN BUILD_STANDALONE=1 pnpm build && pnpm build:scripts

FROM node:24.24.0-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/dist ./dist
COPY --from=build /app/src/db/migrations ./src/db/migrations
USER node
EXPOSE 3000
CMD ["node", "server.js"]
