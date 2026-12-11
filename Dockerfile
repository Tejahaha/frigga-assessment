# syntax=docker/dockerfile:1
# Multi-stage: build with dev dependencies, run with production dependencies only, as the non-root node user.
FROM node:22.20.0-bookworm-slim AS build
WORKDIR /app
ENV MONGOMS_DISABLE_POSTINSTALL=1 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
COPY package.json package-lock.json ./
COPY frontend/package.json frontend/
COPY backend/package.json backend/
COPY backend/core/package.json backend/core/
RUN npm ci
COPY . .
RUN npm run build

FROM node:22.20.0-bookworm-slim AS deps
WORKDIR /app
ENV MONGOMS_DISABLE_POSTINSTALL=1 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
COPY package.json package-lock.json ./
COPY frontend/package.json frontend/
COPY backend/package.json backend/
COPY backend/core/package.json backend/core/
RUN npm ci --omit=dev && npm cache clean --force

FROM node:22.20.0-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY --from=build /app/dist ./dist
COPY --from=build /app/frontend/dist ./frontend/dist
# Job payloads are sealed temp files; the node user must own their directory.
RUN mkdir -p .runtime/uploads && chown -R node:node .runtime
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "dist/backend/src/main.js"]
