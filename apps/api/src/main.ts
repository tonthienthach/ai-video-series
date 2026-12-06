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

  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.enableCors();
  app.setGlobalPrefix("api/v1");

  const workspaceDir = path.resolve(process.cwd(), "workspace");
  fs.mkdirSync(workspaceDir, { recursive: true });
  app.useStaticAssets(workspaceDir, { prefix: "/media/" });

  const port = Number(process.env.PORT || 3001);
  await app.listen(port);
  console.log(`\n[NestJS API] Clean Architecture Backend running on http://localhost:${port}/api/v1\n`);
}

bootstrap();
