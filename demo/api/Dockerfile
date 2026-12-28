FROM oven/bun:latest AS base
WORKDIR /app
COPY package.json bun.lock* ./
RUN bun install --frozen-lockfile --production
COPY . .
# The demo's data is made up, and the database is not in git.
RUN bun run seed
EXPOSE 8080
CMD ["bun", "run", "src/server.ts"]
