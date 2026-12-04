FROM node:24-bookworm-slim
RUN groupadd --system ousif && useradd --system --gid ousif ousif
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
COPY adapters ./adapters
RUN mkdir -p /app/data && chown -R ousif:ousif /app
USER ousif
ENV NODE_ENV=production PORT=8080 OUSIF_DB=/app/data/ousif.db OUSIF_CONSOLE_DIST=/app/public OUSIF_ADAPTER_PATHS=/app/adapters/dji-cloud.js:/app/adapters/meituan-delivery.js:/app/adapters/agibot-aimrt.js
EXPOSE 8080
VOLUME ["/app/data"]
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 CMD node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "src/server.js"]
