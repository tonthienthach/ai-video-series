import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import * as crypto from "node:crypto";

function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/**
 * Guard toàn cục:
 *  - Nếu đặt API_ACCESS_TOKEN: mọi request (trừ /health) phải gửi token
 *    qua `Authorization: Bearer`, `x-access-token` hoặc `?access_token=` (cho SSE).
 *  - Rate-limit POST theo IP (mặc định 30 lần / phút, chỉnh bằng RATE_LIMIT_PER_MIN).
 */
@Injectable()
export class AccessGuard implements CanActivate {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    if (String(req.path || "").endsWith("/health")) return true;

    const expected = process.env.API_ACCESS_TOKEN?.trim();
    if (expected) {
      const header = String(req.headers?.authorization || "");
      const supplied =
        (header.startsWith("Bearer ") ? header.slice(7) : "") ||
        String(req.headers?.["x-access-token"] || "") ||
        String(req.query?.access_token || "");
      if (!supplied || !safeEqual(supplied, expected)) {
        throw new UnauthorizedException("Thiếu hoặc sai access token.");
      }
    }

    if (req.method === "POST") this.checkRateLimit(String(req.ip || "unknown"));
    return true;
  }

  private checkRateLimit(key: string) {
    const limit = Number(process.env.RATE_LIMIT_PER_MIN) || 30;
    const now = Date.now();
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + 60_000 });
    } else if (++entry.count > limit) {
      throw new HttpException(
        "Quá nhiều yêu cầu, vui lòng thử lại sau.",
        HttpStatus.TOO_MANY_REQUESTS
      );
    }
    if (this.hits.size > 5000) {
      for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
    }
  }
}
