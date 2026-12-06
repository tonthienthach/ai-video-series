import { Controller, Get } from "@nestjs/common";

@Controller("health")
export class HealthController {
  @Get()
  check() {
    return { ok: true, service: "ai-video-series-api", version: "1.0.0" };
  }
}
