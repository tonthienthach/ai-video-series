import fs from "node:fs/promises";
import path from "node:path";
import pLimit from "p-limit";
import { runEpisodePipeline } from "../../src/pipeline.js";
import { adaptScriptForStorytelling } from "../../src/scriptReviewer.js";
import { upsertJob } from "./store.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const WEB_WORKSPACE = path.resolve(import.meta.dirname, "../workspace");

// Chạy tuần tự từng job trên worker để không đụng process.env khi hỗ trợ BYOK
const jobQueue = pLimit(1);

// Lưu danh sách client SSE theo jobId
const sseClients = new Map();

export function registerSseClient(jobId, res) {
  if (!sseClients.has(jobId)) {
    sseClients.set(jobId, new Set());
  }
  sseClients.get(jobId).add(res);
  res.on("close", () => {
    sseClients.get(jobId)?.delete(res);
  });
}

function emitJobEvent(jobId, payload) {
  const clients = sseClients.get(jobId);
  if (!clients) return;
  const line = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of clients) {
    res.write(line);
  }
}

/**
 * Tạm thời áp dụng BYOK (nếu có) trong phạm vi 1 job chạy tuần tự, khôi phục lại sau khi xong.
 */
async function withScopedEnv(apiKeys = {}, fn) {
  const envMap = {
    GEMINI_API_KEY: apiKeys.geminiApiKey,
    CF_ACCOUNT_ID: apiKeys.cfAccountId,
    CF_API_TOKEN: apiKeys.cfApiToken,
    TTS_PROVIDER: apiKeys.ttsProvider,
    VBEE_API_TOKEN: apiKeys.vbeeToken,
    VBEE_APP_ID: apiKeys.vbeeAppId,
  };

  const backup = {};
  for (const [k, v] of Object.entries(envMap)) {
    backup[k] = process.env[k];
    if (v && String(v).trim()) {
      process.env[k] = String(v).trim();
    }
  }

  try {
    return await fn();
  } finally {
    for (const [k, prev] of Object.entries(backup)) {
      if (prev === undefined) delete process.env[k];
      else process.env[k] = prev;
    }
  }
}

export function getEpisodeDir(seriesName, episodeName) {
  const safeSeries = String(seriesName || "default").replace(/[^a-zA-Z0-9_-]/g, "_");
  const safeEp = String(episodeName || "tap_01").replace(/[^a-zA-Z0-9_-]/g, "_");
  return path.join(WEB_WORKSPACE, safeSeries, safeEp);
}

/**
 * Chuyển thể kịch bản sang dạng Truyện kể (không tốn quota ảnh).
 */
export async function adaptScriptViaEngine({
  seriesName,
  episodeName,
  scriptContent,
  characters,
  apiKeys,
}) {
  const episodeDir = getEpisodeDir(seriesName, episodeName);
  await fs.mkdir(episodeDir, { recursive: true });
  const scriptPath = path.join(episodeDir, `${episodeName}_raw.md`);
  const adaptedPath = path.join(episodeDir, `${episodeName}_storytelling.md`);

  await fs.writeFile(scriptPath, scriptContent, "utf-8");
  // Xóa bản cũ nếu user bấm chuyển thể lại nội dung mới
  await fs.rm(adaptedPath, { force: true }).catch(() => {});

  return withScopedEnv(apiKeys, async () => {
    await adaptScriptForStorytelling({
      scriptPath,
      adaptedScriptPath: adaptedPath,
      characters,
    });
    return fs.readFile(adaptedPath, "utf-8");
  });
}

/**
 * Đẩy job chạy vào hàng đợi (hỗ trợ auto / prepare / render / regen).
 */
export function enqueuePipelineJob({
  jobId,
  seriesName,
  episodeName,
  scriptContent,
  styleGuide,
  characters,
  bgmPath,
  stage = "auto",
  humanReview = false,
  autoAdaptStorytelling = true,
  regenImageId,
  regenAudioId,
  apiKeys = {},
}) {
  const episodeDir = getEpisodeDir(seriesName, episodeName);
  const scriptPath = path.join(episodeDir, `${episodeName}.md`);
  const bgmDir = bgmPath ? path.dirname(bgmPath) : path.join(REPO_ROOT, "assets", "bgm");

  return jobQueue(async () => {
    const logs = [];
    const pushLog = async (event) => {
      const msg = event?.message || "";
      if (msg) logs.push(msg);
      const patch = {
        id: jobId,
        stage: event?.stage || stage,
        progress:
          event?.total > 0
            ? Math.round(((event.current || 0) / event.total) * 100)
            : undefined,
        logs: logs.slice(-80),
      };
      await upsertJob(patch);
      emitJobEvent(jobId, { type: "progress", ...patch, event });
    };

    try {
      await upsertJob({ id: jobId, status: "running", stage });
      await fs.mkdir(episodeDir, { recursive: true });
      if (scriptContent && stage !== "render" && regenImageId === undefined && regenAudioId === undefined) {
        await fs.writeFile(scriptPath, scriptContent, "utf-8");
      }

      const result = await withScopedEnv(apiKeys, () =>
        runEpisodePipeline({
          scriptPath,
          episodeDir,
          episodeName,
          styleGuide,
          characters,
          bgmDir,
          stage,
          regenImageId,
          regenAudioId,
          humanReview,
          autoAdaptStorytelling,
          onProgress: (ev) => {
            pushLog(ev).catch(() => {});
          },
        })
      );

      // Chuyển đường dẫn output sang URL /media/... để Web UI phát trực tiếp
      const toMediaUrl = (absPath) =>
        absPath
          ? `/media/${path.relative(WEB_WORKSPACE, absPath).replace(/\\/g, "/")}`
          : null;

      let storyboard = null;
      try {
        storyboard = JSON.parse(
          await fs.readFile(path.join(episodeDir, "storyboard.json"), "utf-8")
        );
      } catch {
        // ignore
      }

      const outputs = {
        finalVideoUrl: toMediaUrl(result.outputs?.finalVideo),
        cleanVideoUrl: toMediaUrl(result.outputs?.cleanVideo),
        srtUrl: toMediaUrl(result.outputs?.srtPath),
        comparisonReportUrl: toMediaUrl(result.outputs?.comparisonReport),
        storyboard,
        mediaBaseUrl: `/media/${path.relative(WEB_WORKSPACE, episodeDir).replace(/\\/g, "/")}`,
      };

      const finalRecord = await upsertJob({
        id: jobId,
        status: result.status,
        stage: result.status,
        progress: 100,
        outputs,
      });

      emitJobEvent(jobId, { type: "done", job: finalRecord });
      return finalRecord;
    } catch (err) {
      const failedRecord = await upsertJob({
        id: jobId,
        status: "failed",
        error: err.message,
        logs: logs.slice(-80),
      });
      emitJobEvent(jobId, { type: "error", error: err.message, job: failedRecord });
      return failedRecord;
    }
  });
}
