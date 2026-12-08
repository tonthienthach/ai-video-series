FROM node:20-bookworm-slim

# ffmpeg + fontconfig + font hỗ trợ tiếng Việt cho libass; openssl cho Prisma engine
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    fontconfig \
    fonts-noto-core \
    fonts-dejavu-core \
    openssl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Core Engine dependencies
COPY package*.json ./
RUN npm ci --omit=dev

# NestJS API dependencies
COPY apps/api/package*.json ./apps/api/
RUN cd apps/api && npm ci

# .dockerignore đảm bảo không ghi đè node_modules Linux bằng bản Windows và không copy .env
COPY . .
RUN cd apps/api && npx prisma generate && npm run build

ENV NODE_ENV=production
ENV PORT=3001
EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# `exec node` để Node là PID 1 nhận SIGTERM (tắt êm khi redeploy).
# Có DATABASE_URL mà đồng bộ schema lỗi thì dừng hẳn, không chạy với schema lệch.
CMD ["sh", "-c", "cd /app/apps/api && if [ -n \"$DATABASE_URL\" ]; then npx prisma db push || exit 1; fi && exec node dist/main.js"]
