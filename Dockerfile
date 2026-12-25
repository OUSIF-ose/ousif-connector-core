# Build the deployable connector image from this repository alone.
# docker build -t ousif-connector:0.10.0 .

# 1. Console: built with the base path the deployments serve it under.
FROM node:24-alpine AS console
WORKDIR /src/apps/console
COPY apps/console/package.json apps/console/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY apps/console/ ./
COPY packages/edge/ousif_edge/schemas/device-state.schema.json /src/packages/edge/ousif_edge/schemas/
ARG VITE_BASE=/ousif-lab/
ENV VITE_BASE=${VITE_BASE}
RUN npm run build

# 2. Runtime: connector core, risk-reduction library and simulated adapters.
FROM node:24-alpine
LABEL org.opencontainers.image.title="OUSIF Connector" \
      org.opencontainers.image.description="Reference implementation of the OUSIF connector: core, risk-reduction library, simulated adapters and console" \
      org.opencontainers.image.source="https://github.com/OUSIF-ose/ousif-connector-core" \
      org.opencontainers.image.licenses="Apache-2.0"
RUN addgroup -S ousif && adduser -S -G ousif ousif
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/package.json
COPY packages/risk-reduction/package.json packages/risk-reduction/package.json
COPY packages/edge/package.json packages/edge/package.json
COPY adapters/dji-cloud/package.json adapters/dji-cloud/package.json
COPY adapters/delivery-workflow/package.json adapters/delivery-workflow/package.json
COPY adapters/agibot/package.json adapters/agibot/package.json
COPY deploy/package.json deploy/package.json
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY packages/core/src packages/core/src
COPY packages/risk-reduction/src packages/risk-reduction/src
COPY adapters/dji-cloud/src adapters/dji-cloud/src
COPY adapters/delivery-workflow/src adapters/delivery-workflow/src
COPY adapters/agibot/src adapters/agibot/src
COPY --from=console /src/apps/console/dist ./public
RUN mkdir -p /app/data && chown -R ousif:ousif /app
USER ousif
ENV NODE_ENV=production PORT=8080 OUSIF_DB=/app/data/ousif.db OUSIF_CONSOLE_DIST=/app/public OUSIF_ADAPTER_PATHS=/app/adapters/dji-cloud/src/index.js:/app/adapters/delivery-workflow/src/meituan-delivery.js:/app/adapters/agibot/src/agibot-aimrt.js:/app/adapters/agibot/src/agibot-d1-ultra.js
EXPOSE 8080
VOLUME ["/app/data"]
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 CMD node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "packages/core/src/server.js"]
