# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# Electron is not part of this web-server image; skip its large binary download.
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1 \
    VITE_CUMORA_API_BASE=
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN apt-get update \
 && apt-get install -y --no-install-recommends poppler-utils unzip \
 && rm -rf /var/lib/apt/lists/* \
 && npm ci --omit=dev --ignore-scripts \
 && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
EXPOSE 5181
CMD ["npm", "run", "server:start"]
