# Dockerfile cho Web API + Video Worker (cài sẵn FFmpeg & Font tiếng Việt cho libass)
FROM node:20-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    fontconfig \
    fonts-noto-core \
    fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Cài dependencies của Core Engine (root)
COPY package*.json ./
RUN npm ci --omit=dev

# Cài dependencies của Web Server (tách biệt)
COPY web/package*.json ./web/
RUN cd web && npm ci --omit=dev

# Copy mã nguồn
COPY . .

ENV PORT=3000
EXPOSE 3000

CMD ["node", "web/server/app.js"]
