/**
 * Whitelist cho cấu hình do client gửi lên (styleGuide, characters).
 * Mọi giá trị đều bị ép kiểu, kẹp biên và lọc ký tự để không thể:
 *  - chèn filtergraph FFmpeg qua phụ đề,
 *  - bắt server đọc file tuỳ ý qua style_doc / character_bible,
 *  - tạo hàng nghìn tiến trình qua concurrency.
 */

const ASPECT_RATIOS = new Set(["16:9", "9:16"]);
const TTS_PROVIDERS = new Set(["edge", "vbee"]);

function str(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.slice(0, max);
}

function bool(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function num(value: unknown, min: number, max: number): number | undefined {
  const n = Number(value);
  if (value === null || value === "" || !Number.isFinite(n)) return undefined;
  return Math.min(max, Math.max(min, n));
}

function assign(target: Record<string, any>, key: string, value: unknown) {
  if (value !== undefined) target[key] = value;
}

/** Chỉ cho phép đọc tài liệu trong thư mục docs/ của repo. */
function safeDocPath(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.trim();
  if (!/^docs\/[A-Za-z0-9_\-./]+\.md$/.test(v) || v.includes("..")) {
    return undefined;
  }
  return v;
}

export function sanitizeStyleGuide(input: any): Record<string, any> {
  const src = input && typeof input === "object" ? input : {};
  const out: Record<string, any> = {};

  assign(out, "series_name", str(src.series_name, 200));
  assign(out, "style_doc", safeDocPath(src.style_doc));
  assign(out, "character_bible", safeDocPath(src.character_bible));
  assign(out, "visual_style", str(src.visual_style, 2000));
  assign(out, "prompt_suffix", str(src.prompt_suffix, 1000));
  assign(out, "negative_constraints", str(src.negative_constraints, 1000));
  assign(out, "strict_character_lock", bool(src.strict_character_lock));
  assign(out, "human_review", bool(src.human_review));
  assign(out, "auto_adapt_storytelling", bool(src.auto_adapt_storytelling));
  assign(out, "bgm_volume", num(src.bgm_volume, 0, 1));

  if (ASPECT_RATIOS.has(src.aspect_ratio)) out.aspect_ratio = src.aspect_ratio;
  if (TTS_PROVIDERS.has(src.tts_provider)) out.tts_provider = src.tts_provider;

  // Độ song song do server quyết định, không tin client.
  const serverConcurrency = num(process.env.RENDER_CONCURRENCY, 1, 4);
  out.concurrency = Math.floor(serverConcurrency ?? 2);

  const sub = src.subtitle && typeof src.subtitle === "object" ? src.subtitle : {};
  const subtitle: Record<string, any> = {};
  assign(subtitle, "enabled", bool(sub.enabled));
  if (
    typeof sub.font_name === "string" &&
    /^[\p{L}\p{N} _-]{1,64}$/u.test(sub.font_name)
  ) {
    subtitle.font_name = sub.font_name;
  }
  assign(subtitle, "font_size", num(sub.font_size, 6, 72));
  assign(subtitle, "max_chars_per_line", num(sub.max_chars_per_line, 10, 80));
  assign(subtitle, "outline", num(sub.outline, 0, 8));
  assign(subtitle, "margin_v", num(sub.margin_v, 0, 300));
  for (const key of ["primary_color", "outline_color"]) {
    if (typeof sub[key] === "string" && /^&H[0-9A-Fa-f]{8}$/.test(sub[key])) {
      subtitle[key] = sub[key];
    }
  }
  out.subtitle = subtitle;

  return out;
}

const VOICE_RE = /^[A-Za-z0-9_-]{1,80}$/;
const RATE_RE = /^[+-]?\d{1,3}%$/;
const PITCH_RE = /^[+-]?\d{1,3}Hz$/;

export function sanitizeCharacters(input: any): Record<string, any> {
  const src = input && typeof input === "object" ? input : {};
  const out: Record<string, any> = {};

  for (const [name, raw] of Object.entries(src).slice(0, 30)) {
    const key = String(name).trim().slice(0, 60);
    if (!key || !raw || typeof raw !== "object") continue;
    const c = raw as Record<string, any>;
    const clean: Record<string, any> = {};
    assign(clean, "description", str(c.description, 1000));
    assign(clean, "visual_lock", str(c.visual_lock, 2000));
    if (typeof c.voice_code === "string" && VOICE_RE.test(c.voice_code))
      clean.voice_code = c.voice_code;
    if (typeof c.vbee_voice_code === "string" && VOICE_RE.test(c.vbee_voice_code))
      clean.vbee_voice_code = c.vbee_voice_code;
    if (typeof c.rate === "string" && RATE_RE.test(c.rate)) clean.rate = c.rate;
    if (typeof c.pitch === "string" && PITCH_RE.test(c.pitch)) clean.pitch = c.pitch;
    out[key] = clean;
  }
  return out;
}

const API_KEY_FIELDS = [
  "geminiApiKey",
  "cfAccountId",
  "cfApiToken",
  "vbeeToken",
  "vbeeAppId",
] as const;

export function sanitizeApiKeys(input: any): Record<string, string> {
  const src = input && typeof input === "object" ? input : {};
  const out: Record<string, string> = {};
  for (const key of API_KEY_FIELDS) {
    if (typeof src[key] === "string") out[key] = src[key].trim().slice(0, 300);
  }
  if (TTS_PROVIDERS.has(src.ttsProvider)) out.ttsProvider = src.ttsProvider;
  return out;
}
