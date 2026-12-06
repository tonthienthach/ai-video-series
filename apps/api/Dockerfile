FROM node:20-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    fontconfig \
    fonts-noto-core \
    fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Core Engine dependencies
COPY package*.json ./
RUN npm ci --omit=dev

# NestJS API dependencies
COPY apps/api/package*.json ./apps/api/
RUN cd apps/api && npm ci

COPY . .
RUN cd apps/api && npx prisma generate && npm run build

ENV PORT=3001
EXPOSE 3001

CMD ["sh", "-c", "cd /app/apps/api && ([ -n \"$DATABASE_URL\" ] && npx prisma db push || true) && node dist/main.js"]
