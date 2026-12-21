# Projekt Alpenstich – Race Control (ein Container, Node 22)
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts ./scripts
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY --from=build /app /app
RUN useradd -r -u 1001 app && mkdir -p /app/.data && chown -R app /app/.data
USER app
EXPOSE 3000
CMD ["sh", "-c", "npx tsx scripts/migrate.ts && npx next start -p ${PORT}"]
