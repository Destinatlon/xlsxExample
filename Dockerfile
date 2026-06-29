# --- Stage 1: build -----------------------------------------------------------
# Full toolchain present here only; nothing from this stage ships except dist/.
FROM node:20-alpine AS builder

WORKDIR /app

# Copy manifests first so the dependency layer is cached across code changes.
COPY package*.json ./
RUN npm ci

COPY tsconfig.json nest-cli.json ./
COPY src ./src

RUN npm run build

# Drop dev dependencies so we copy only production node_modules into the runtime.
RUN npm prune --omit=dev

# --- Stage 2: runtime ---------------------------------------------------------
# Slim image: no compilers, no source, no dev deps — just node, prod deps, dist.
FROM node:20-alpine AS runtime

ENV NODE_ENV=production
WORKDIR /app

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/package.json ./package.json

# Run as the built-in non-root user that the node image ships with.
USER node

EXPOSE 3000

CMD ["node", "dist/main.js"]
