# Poortwachter in a container. Optional: `npm start` works the same without Docker.
# Node runs the TypeScript sources directly, so there is no build stage.
# Pinned to a digest so every build uses the same base image; update the digest deliberately.
FROM node:26-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389

ENV NODE_ENV=production
WORKDIR /app

# The Waakhond detector is a git submodule, installed from its folder (clone with --recurse-submodules).
COPY vendor/waakhond/packages/detector/package.json vendor/waakhond/packages/detector/package.json
COPY vendor/waakhond/packages/detector/src vendor/waakhond/packages/detector/src
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY bin ./bin
COPY src ./src

# Runs as the unprivileged "node" user. The database lives in a volume at /data.
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:8787/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

ENTRYPOINT ["node", "--conditions=source", "src/cli.ts"]
CMD ["serve", "--config", "/config/poortwachter.yaml"]
