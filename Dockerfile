FROM node:24-slim AS build
WORKDIR /app
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npx electron-vite build

FROM node:24-slim AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM node:24-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PTNOTES_HOST=0.0.0.0 \
    PTNOTES_PORT=9380 \
    PTNOTES_DATA_PATH=/data/config \
    PTNOTES_DOC_PATH=/data/notes

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/out/main ./out/main
COPY --from=build /app/out/renderer ./out/renderer
COPY --from=build /app/resources ./resources
COPY --from=build /app/package.json ./package.json
COPY docker/entrypoint.cjs ./docker-entrypoint.cjs

RUN mkdir -p /data/config /data/notes && chown -R node:node /data
VOLUME ["/data"]
EXPOSE 9380

ENTRYPOINT ["node", "/app/docker-entrypoint.cjs"]
CMD ["node", "out/main/server.js", "web"]
