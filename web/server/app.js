import path from "node:path";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import dotenv from "dotenv";
import express from "express";
import cors from "cors";
import multer from "multer";

import {
  listPresets,
  listScripts,
  saveScriptVersion,
  listJobs,
  getJob,
  upsertJob,
} from "./store.js";
import { evaluateScriptScore } from "./evaluator.js";
import {
  adaptScriptViaEngine,
  enqueuePipelineJob,
  registerSseClient,
  getEpisodeDir,
} from "./engineAdapter.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const WEB_PUBLIC = path.resolve(import.meta.dirname, "../public");
const WEB_WORKSPACE = path.resolve(import.meta.dirname, "../workspace");

// Tải .env từ thư mục gốc (dùng làm fallback khi chạy local)
dotenv.config({ path: path.join(REPO_ROOT, ".env") });

const app = express();
app.use(cors());
app.use(express.json({ limit: "10mb" }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

app.get("/api/v1/health", (_req, res) => {
  res.json({ ok: true, service: "ai-video-series-web", version: "1.0.0" });
});

app.get("/api/v1/presets", async (_req, res, next) => {
  try {
    const presets = await listPresets(REPO_ROOT);
    res.json({ presets });
  } catch (err) {
    next(err);
  }
});

app.get("/api/v1/scripts", async (_req, res, next) => {
  try {
    const scripts = await listScripts();
    res.json({ scripts });
  } catch (err) {
    next(err);
  }
});

app.post("/api/v1/scripts", async (req, res, next) => {
  try {
    const { id, seriesName, title, content, score } = req.body || {};
    if (!content || !content.trim()) {
      return res.status(400).json({ error: "Nội dung kịch bản không được rỗng." });
    }
    const saved = await saveScriptVersion({ id, seriesName, title, content, score });
    res.json(saved);
  } catch (err) {
    next(err);
  }
});

app.post("/api/v1/scripts/evaluate", async (req, res, next) => {
  try {
    const { scriptContent, styleGuide, characters, apiKeys } = req.body || {};
    const evaluation = await evaluateScriptScore({
      scriptContent,
      styleGuide,
      characters,
      geminiApiKey: apiKeys?.geminiApiKey,
    });
    res.json({ evaluation });
  } catch (err) {
    next(err);
  }
});

app.post("/api/v1/scripts/adapt", async (req, res, next) => {
  try {
    const { seriesName, episodeName, scriptContent, characters, apiKeys } =
      req.body || {};
    if (!scriptContent || !scriptContent.trim()) {
      return res.status(400).json({ error: "Thiếu nội dung kịch bản." });
    }
    const adaptedContent = await adaptScriptViaEngine({
      seriesName,
      episodeName,
      scriptContent,
      characters,
      apiKeys,
    });
    res.json({ adaptedContent });
  } catch (err) {
    next(err);
  }
});

app.get("/api/v1/jobs", async (_req, res, next) => {
  try {
    const jobs = await listJobs();
    res.json({ jobs });
  } catch (err) {
    next(err);
  }
});

app.get("/api/v1/jobs/:id", async (req, res, next) => {
  try {
    const job = await getJob(req.params.id);
    if (!job) return res.status(404).json({ error: "Không tìm thấy job." });
    res.json({ job });
  } catch (err) {
    next(err);
  }
});

app.get("/api/v1/jobs/:id/events", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  registerSseClient(req.params.id, res);
  res.write(`data: ${JSON.stringify({ type: "connected", jobId: req.params.id })}\n\n`);
});

app.post(
  "/api/v1/episodes/run",
  upload.single("bgmFile"),
  async (req, res, next) => {
    try {
      const payload =
        typeof req.body?.payload === "string"
          ? JSON.parse(req.body.payload)
          : req.body || {};

      const {
        seriesName = "custom-series",
        episodeName = "tap_01",
        scriptContent,
        styleGuide = {},
        characters = {},
        humanReview = false,
        autoAdaptStorytelling = true,
        stage = "auto",
        apiKeys = {},
      } = payload;

      if (!scriptContent || !scriptContent.trim()) {
        return res.status(400).json({ error: "Thiếu nội dung kịch bản." });
      }

      // Tự động lưu bản kịch bản vào Script Library
      const { script, version } = await saveScriptVersion({
        id: payload.scriptId,
        seriesName,
        title: episodeName,
        content: scriptContent,
      });

      const episodeDir = getEpisodeDir(seriesName, episodeName);
      let bgmPath = null;
      if (req.file) {
        const bgmDir = path.join(episodeDir, "bgm");
        await fs.mkdir(bgmDir, { recursive: true });
        bgmPath = path.join(bgmDir, req.file.originalname || "bgm.mp3");
        await fs.writeFile(bgmPath, req.file.buffer);
      }

      const jobId = crypto.randomUUID();
      const job = await upsertJob({
        id: jobId,
        seriesName,
        episodeName,
        scriptId: script.id,
        scriptVersionId: version.versionId,
        styleGuide,
        characters,
        bgmPath,
        humanReview: Boolean(humanReview),
        autoAdaptStorytelling: Boolean(autoAdaptStorytelling),
        status: "queued",
        stage: "queued",
        progress: 0,
        logs: [],
        outputs: null,
      });

      // Đẩy vào background worker queue (không block HTTP response)
      enqueuePipelineJob({
        jobId,
        seriesName,
        episodeName,
        scriptContent,
        styleGuide,
        characters,
        bgmPath,
        stage,
        humanReview: Boolean(humanReview),
        autoAdaptStorytelling: Boolean(autoAdaptStorytelling),
        apiKeys,
      });

      res.status(202).json({ job });
    } catch (err) {
      next(err);
    }
  }
);

app.post("/api/v1/episodes/:jobId/regen", async (req, res, next) => {
  try {
    const job = await getJob(req.params.jobId);
    if (!job) return res.status(404).json({ error: "Không tìm thấy job." });

    const { sceneId, type, apiKeys = {} } = req.body || {};
    if (!sceneId || !["image", "audio"].includes(type)) {
      return res.status(400).json({ error: "Cần sceneId và type ('image' | 'audio')." });
    }

    enqueuePipelineJob({
      jobId: job.id,
      seriesName: job.seriesName,
      episodeName: job.episodeName,
      styleGuide: job.styleGuide,
      characters: job.characters,
      bgmPath: job.bgmPath,
      regenImageId: type === "image" ? Number(sceneId) : undefined,
      regenAudioId: type === "audio" ? Number(sceneId) : undefined,
      apiKeys,
    });

    res.status(202).json({ ok: true, jobId: job.id });
  } catch (err) {
    next(err);
  }
});

app.post("/api/v1/episodes/:jobId/render", async (req, res, next) => {
  try {
    const job = await getJob(req.params.jobId);
    if (!job) return res.status(404).json({ error: "Không tìm thấy job." });

    const { apiKeys = {} } = req.body || {};
    enqueuePipelineJob({
      jobId: job.id,
      seriesName: job.seriesName,
      episodeName: job.episodeName,
      styleGuide: job.styleGuide,
      characters: job.characters,
      bgmPath: job.bgmPath,
      stage: "render",
      apiKeys,
    });

    res.status(202).json({ ok: true, jobId: job.id });
  } catch (err) {
    next(err);
  }
});

// Phục vụ file media đã tạo (ảnh, mp3, mp4, srt, báo cáo)
app.use("/media", express.static(WEB_WORKSPACE));

// Phục vụ Web UI
app.use(express.static(WEB_PUBLIC));
app.get("*", (_req, res) => {
  res.sendFile(path.join(WEB_PUBLIC, "index.html"));
});

app.use((err, _req, res, _next) => {
  console.error("[Web API Error]", err);
  res.status(500).json({ error: err.message || "Lỗi hệ thống" });
});

const PORT = Number(process.env.PORT || 3000);
app.listen(PORT, () => {
  console.log(`\n[Web Studio] Đang chạy tại: http://localhost:${PORT}`);
  console.log(`[Web Studio] API Health : http://localhost:${PORT}/api/v1/health\n`);
});
