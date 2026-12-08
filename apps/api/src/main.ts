import "reflect-metadata";
import * as path from "node:path";
import * as fs from "node:fs";
import * as dotenv from "dotenv";
import { NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module";

async function bootstrap() {
  // Tải .env từ thư mục gốc repo (fallback cho local dev)
  dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });

  // Production mà không có access token: không cho khách vô danh dùng key của server.
  if (
    process.env.NODE_ENV === "production" &&
    !process.env.API_ACCESS_TOKEN?.trim()
  ) {
    for (const k of [
      "GEMINI_API_KEY",
      "CF_ACCOUNT_ID",
      "CF_API_TOKEN",
      "VBEE_API_TOKEN",
      "VBEE_APP_ID",
    ]) {
      delete process.env[k];
    }
    console.warn(
      "[Security] API_ACCESS_TOKEN chưa được đặt -> đã vô hiệu key của server, người dùng phải tự nhập key (BYOK)."
    );
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });
  app.useBodyParser("json", { limit: "2mb" });
  app.useBodyParser("urlencoded", { limit: "2mb", extended: true });
  app.set("trust proxy", 1);
  app.enableShutdownHooks();

  const origins = (process.env.CORS_ORIGINS || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  app.enableCors(origins.length ? { origin: origins } : undefined);
  app.setGlobalPrefix("api/v1");

  const workspaceDir = path.resolve(process.cwd(), "workspace");
  fs.mkdirSync(workspaceDir, { recursive: true });
  app.useStaticAssets(workspaceDir, {
    prefix: "/media/",
    index: false,
    dotfiles: "deny",
    setHeaders: (res, filePath) => {
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
      res.setHeader("Cache-Control", "private, max-age=60");
      // Chỉ phục vụ media: ép tải xuống với mọi định dạng khác.
      if (!/\.(mp4|mp3|png|jpg|srt|md|json)$/i.test(filePath)) {
        res.setHeader("Content-Disposition", "attachment");
      }
    },
  });

  const port = Number(process.env.PORT || 3001);
  await app.listen(port);
  console.log(`\n[NestJS API] Clean Architecture Backend running on http://localhost:${port}/api/v1\n`);
}

bootstrap();
