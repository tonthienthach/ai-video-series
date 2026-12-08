import fs from "node:fs/promises";
import path from "node:path";
import { env } from "./credentials.js";

const DEFAULT_CF_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 3000;
const REQUEST_TIMEOUT_MS = 90000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Model sinh ảnh đang dùng. */
export function resolveImageModel() {
  return env("CF_IMAGE_MODEL") || DEFAULT_CF_MODEL;
}

/** Prompt cuối cùng gửi lên model (đã gắn hậu tố style). Dùng chung với khoá manifest. */
export function buildFinalPrompt(prompt, styleSuffix = "") {
  const trimmedPrompt = String(prompt || "").trim();
  const suffix = String(styleSuffix || "").trim();
  return suffix &&
    !trimmedPrompt.toLowerCase().includes(suffix.slice(0, 24).toLowerCase())
    ? `${trimmedPrompt}, ${suffix}`
    : trimmedPrompt;
}

function resolveDimensions(aspectRatio = "9:16") {
  if (aspectRatio === "16:9") {
    return { width: 1280, height: 720 };
  }
  return { width: 720, height: 1280 };
}

/**
 * Tạo ảnh tĩnh miễn phí bằng Cloudflare Workers AI (@cf/black-forest-labs/flux-1-schnell).
 * Hỗ trợ cơ chế resume (bỏ qua nếu đã tồn tại) và retry tối đa 3 lần (delay 3s).
 *
 * @param {string} prompt - Prompt tiếng Anh mô tả ảnh
 * @param {string} outputPath - Đường dẫn file .png đầu ra
 * @param {object} [options]
 * @param {string} [options.aspectRatio="9:16"] - Tỷ lệ khung hình ("9:16" hoặc "16:9")
 * @param {number|string} [options.sceneId] - ID cảnh dùng để log
 * @param {boolean} [options.force=false] - Ghi đè nếu file đã tồn tại
 * @returns {Promise<{skipped: boolean, outputPath: string}>}
 */
export async function generateImage(prompt, outputPath, options = {}) {
  const {
    aspectRatio = "9:16",
    sceneId = "?",
    force = false,
    styleSuffix = "",
  } = options;

  if (!force) {
    try {
      const stat = await fs.stat(outputPath);
      if (stat.size > 0) {
        console.log(
          `[Generator] Scene ${sceneId}: đã tồn tại ${path.basename(outputPath)} -> Bỏ qua.`
        );
        return { skipped: true, outputPath };
      }
    } catch {
      // File chưa tồn tại
    }
  }

  const accountId = env("CF_ACCOUNT_ID");
  const apiToken = env("CF_API_TOKEN");

  if (!accountId || accountId === "your_cloudflare_account_id_here") {
    throw new Error(
      "Thiếu CF_ACCOUNT_ID trong file .env. Vui lòng lấy từ Cloudflare Dashboard."
    );
  }
  if (!apiToken || apiToken === "your_cloudflare_api_token_here") {
    throw new Error(
      "Thiếu CF_API_TOKEN trong file .env. Vui lòng tạo API Token có quyền Workers AI."
    );
  }

  if (!prompt || !prompt.trim()) {
    throw new Error(`Scene ${sceneId}: image_prompt bị rỗng.`);
  }

  const model = resolveImageModel();
  const { width, height } = resolveDimensions(aspectRatio);
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`;

  const finalPrompt = buildFinalPrompt(prompt, styleSuffix);

  let lastError;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      console.log(
        `[Generator] Scene ${sceneId}: đang tạo ảnh Cloudflare Workers AI (${model}, lần ${attempt}/${MAX_RETRIES})...`
      );

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

      let res;
      try {
        res = await fetch(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            prompt: finalPrompt,
            steps: 4,
          }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if (!res.ok) {
        const errText = await res.text().catch(() => res.statusText);
        throw new Error(`HTTP ${res.status}: ${errText}`);
      }

      const contentType = res.headers.get("content-type") || "";
      let buffer;

      if (contentType.includes("application/json")) {
        const json = await res.json();
        const base64Image = json?.result?.image;
        if (!json?.success || !base64Image) {
          throw new Error(
            `Cloudflare API không trả về ảnh: ${JSON.stringify(json)}`
          );
        }
        buffer = Buffer.from(base64Image, "base64");
      } else {
        buffer = Buffer.from(await res.arrayBuffer());
      }

      if (!buffer || buffer.length === 0) {
        throw new Error("Dữ liệu ảnh trả về bị rỗng.");
      }

      await fs.mkdir(path.dirname(outputPath), { recursive: true });
      // Ghi atomic: file ảnh dở dang không bao giờ được coi là "đã tạo xong".
      const partPath = `${outputPath}.part`;
      await fs.writeFile(partPath, buffer);
      await fs.rename(partPath, outputPath);

      console.log(
        `[Generator] Scene ${sceneId}: đã lưu ảnh -> ${path.basename(outputPath)}`
      );
      return { skipped: false, outputPath };
    } catch (err) {
      lastError = err;
      console.warn(
        `[Generator] Scene ${sceneId}: lỗi lần ${attempt}/${MAX_RETRIES} (${err.message})`
      );
      if (attempt < MAX_RETRIES) {
        await sleep(RETRY_DELAY_MS);
      }
    }
  }

  throw new Error(
    `[Generator] Scene ${sceneId}: thất bại sau ${MAX_RETRIES} lần thử Cloudflare Workers AI: ${lastError?.message}`
  );
}
