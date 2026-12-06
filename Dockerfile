FROM node:22-bookworm-slim AS builder
WORKDIR /build
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json* ./
RUN npm ci --no-audit --no-fund

FROM node:22-bookworm-slim
LABEL org.opencontainers.image.title="Discord Relay Hub"
LABEL org.opencontainers.image.description="Discord to Telegram and Email relay with multi-account support"
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates tzdata \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd -r drh && useradd -r -g drh -d /app drh
COPY --from=builder /build/node_modules ./node_modules
COPY package.json ./
COPY server ./server
COPY public ./public
COPY *.traineddata ./
RUN mkdir -p data && chown -R drh:drh /app && chmod 700 /app/data
ENV NODE_ENV=production TZ=Asia/Shanghai PORT=3780 HOST=0.0.0.0
EXPOSE 3780
VOLUME ["/app/data"]
USER drh
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3780)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/index.js"]
