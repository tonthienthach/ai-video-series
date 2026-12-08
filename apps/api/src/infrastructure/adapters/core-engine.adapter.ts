import { Inject, Injectable, Logger, OnModuleInit } from "@nestjs/common";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import {
  VideoEnginePort,
  AdaptScriptInput,
  EnqueuePipelineInput,
  ApiKeysInput,
} from "../../domain/ports/video-engine.port";
import {
  JOB_REPOSITORY_PORT,
  JobRepositoryPort,
} from "../../domain/ports/job-repository.port";
import {
  EpisodeOutputs,
  JobStatus,
} from "../../domain/entities/episode-job.entity";
import { JobQueueService } from "../queue/job-queue.service";
import { assertInside, isUuid, safeSegment } from "../../common/safe-paths";

// Bridge động từ NestJS (CommonJS) sang Core Engine (ESM) mà không đụng mã nguồn Core
const importEsm = new Function("specifier", "return import(specifier)") as (
  specifier: string
) => Promise<any>;

function toCredentialOverrides(apiKeys: ApiKeysInput = {}) {
  return {
    GEMINI_API_KEY: apiKeys.geminiApiKey,
    CF_ACCOUNT_ID: apiKeys.cfAccountId,
    CF_API_TOKEN: apiKeys.cfApiToken,
    TTS_PROVIDER: apiKeys.ttsProvider,
    VBEE_API_TOKEN: apiKeys.vbeeToken,
    VBEE_APP_ID: apiKeys.vbeeAppId,
  };
}

/** Chuyển trạng thái của engine sang trạng thái hợp lệ của domain. */
function mapEngineStatus(
  engineStatus: string,
  hadFinalVideo: boolean
): JobStatus {
  switch (engineStatus) {
    case "completed":
    case "compared":
      return "completed";
    case "awaiting_human_review":
    case "prepared":
      return "awaiting_human_review";
    case "regenerated":
      // Regen không dựng lại video: giữ nguyên trạng thái trước đó.
      return hadFinalVideo ? "completed" : "awaiting_human_review";
    default:
      return "completed";
  }
}

@Injectable()
export class CoreEngineAdapter implements VideoEnginePort, OnModuleInit {
  private readonly logger = new Logger(CoreEngineAdapter.name);
  readonly repoRoot = path.resolve(process.cwd(), "../..");
  readonly webWorkspace = path.resolve(process.cwd(), "workspace");

  constructor(
    @Inject(JOB_REPOSITORY_PORT)
    private readonly jobRepo: JobRepositoryPort,
    private readonly queue: JobQueueService
  ) {}

  /** Job đang chạy dở khi server tắt sẽ không bao giờ hoàn tất -> đánh dấu lỗi. */
  async onModuleInit() {
    try {
      const jobs = await this.jobRepo.listJobs();
      for (const job of jobs) {
        if (job.status === "queued" || job.status === "running") {
          await this.jobRepo.upsertJob({
            id: job.id,
            status: "failed",
            error: "Máy chủ khởi động lại khi job đang chạy. Vui lòng chạy lại.",
          });
        }
      }
    } catch (err: any) {
      this.logger.warn(`Không thể dọn job dở dang: ${err?.message}`);
    }
  }

  /** Mỗi job có thư mục riêng theo UUID: không đụng cache/asset của job khác. */
  getJobDir(jobId: string): string {
    if (!isUuid(jobId)) throw new Error("jobId không hợp lệ.");
    return assertInside(this.webWorkspace, path.join(this.webWorkspace, jobId));
  }

  async adaptScript(input: AdaptScriptInput): Promise<string> {
    const workDir = assertInside(
      this.webWorkspace,
      path.join(this.webWorkspace, "_adapt", crypto.randomUUID())
    );
    await fs.mkdir(workDir, { recursive: true });
    const scriptPath = path.join(workDir, "raw.md");
    const adaptedPath = path.join(workDir, "storytelling.md");

    try {
      await fs.writeFile(scriptPath, input.scriptContent, "utf-8");

      const modUrl = pathToFileURL(
        path.join(this.repoRoot, "src", "scriptReviewer.js")
      ).href;
      const credUrl = pathToFileURL(
        path.join(this.repoRoot, "src", "credentials.js")
      ).href;
      const { adaptScriptForStorytelling } = await importEsm(modUrl);
      const { runWithCredentials } = await importEsm(credUrl);

      return await runWithCredentials(
        toCredentialOverrides(input.apiKeys),
        async () => {
          await adaptScriptForStorytelling({
            scriptPath,
            adaptedScriptPath: adaptedPath,
            characters: input.characters || {},
          });
          return fs.readFile(adaptedPath, "utf-8");
        }
      );
    } finally {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  enqueuePipeline(input: EnqueuePipelineInput): void {
    const episodeDir = this.getJobDir(input.jobId);
    const episodeName = safeSegment(input.episodeName, "episode");
    const scriptPath = path.join(episodeDir, `${episodeName}.md`);
    const bgmDir = input.bgmPath
      ? path.dirname(input.bgmPath)
      : path.join(this.repoRoot, "assets", "bgm");

    this.queue.enqueue(async () => {
      const previous = await this.jobRepo.getJob(input.jobId).catch(() => null);
      const logs: string[] = [...(previous?.logs || [])].slice(-80);

      // Ghi tiến độ tuần tự theo từng job: không có bản ghi cũ ghi đè bản mới.
      let writeChain: Promise<unknown> = Promise.resolve();
      const pushLog = (event: any) => {
        const msg = event?.message || "";
        if (msg) logs.push(msg);
        const progress =
          event?.total > 0
            ? Math.round(((event.current || 0) / event.total) * 100)
            : undefined;
        const patch = {
          id: input.jobId,
          stage: event?.stage || input.stage || "running",
          ...(progress !== undefined ? { progress } : {}),
          logs: logs.slice(-80),
        };
        writeChain = writeChain
          .then(async () => {
            await this.jobRepo.upsertJob(patch);
            this.queue.emit(input.jobId, {
              type: "progress",
              jobId: input.jobId,
              ...patch,
            });
          })
          .catch(() => {});
      };

      try {
        await this.jobRepo.upsertJob({
          id: input.jobId,
          status: "running",
          stage: input.stage || "running",
          error: null,
        });
        await fs.mkdir(episodeDir, { recursive: true });
        if (
          input.scriptContent &&
          input.stage !== "render" &&
          input.regenImageId === undefined &&
          input.regenAudioId === undefined
        ) {
          await fs.writeFile(scriptPath, input.scriptContent, "utf-8");
        }

        const modUrl = pathToFileURL(
          path.join(this.repoRoot, "src", "pipeline.js")
        ).href;
        const credUrl = pathToFileURL(
          path.join(this.repoRoot, "src", "credentials.js")
        ).href;
        const { runEpisodePipeline } = await importEsm(modUrl);
        const { runWithCredentials } = await importEsm(credUrl);

        const result: any = await runWithCredentials(
          toCredentialOverrides(input.apiKeys),
          () =>
            runEpisodePipeline({
              scriptPath,
              episodeDir,
              episodeName,
              styleGuide: input.styleGuide,
              characters: input.characters,
              bgmDir,
              stage: input.stage || "auto",
              regenImageId: input.regenImageId,
              regenAudioId: input.regenAudioId,
              humanReview: input.humanReview,
              autoAdaptStorytelling: input.autoAdaptStorytelling,
              onProgress: pushLog,
            })
        );
        await writeChain;

        const toMediaUrl = (absPath?: string | null) =>
          absPath
            ? `/media/${path
                .relative(this.webWorkspace, absPath)
                .replace(/\\/g, "/")}`
            : null;

        let storyboard: EpisodeOutputs["storyboard"] = null;
        try {
          storyboard = JSON.parse(
            await fs.readFile(path.join(episodeDir, "storyboard.json"), "utf-8")
          );
        } catch {
          // ignore
        }

        // Gộp (không thay thế) outputs: regen/render không làm mất link đã có.
        const latest = await this.jobRepo.getJob(input.jobId);
        const prev: Partial<EpisodeOutputs> = latest?.outputs || {};
        const pick = (next: string | null, old?: string | null) => next ?? old ?? null;
        const outputs: EpisodeOutputs = {
          finalVideoUrl: pick(toMediaUrl(result.outputs?.finalVideo), prev.finalVideoUrl),
          cleanVideoUrl: pick(toMediaUrl(result.outputs?.cleanVideo), prev.cleanVideoUrl),
          srtUrl: pick(toMediaUrl(result.outputs?.srtPath), prev.srtUrl),
          comparisonReportUrl: pick(
            toMediaUrl(result.outputs?.comparisonReport),
            prev.comparisonReportUrl
          ),
          storyboard: storyboard ?? prev.storyboard ?? null,
          mediaBaseUrl: `/media/${path
            .relative(this.webWorkspace, episodeDir)
            .replace(/\\/g, "/")}`,
        };

        const status = mapEngineStatus(
          String(result.status),
          Boolean(prev.finalVideoUrl)
        );
        const finalRecord = await this.jobRepo.upsertJob({
          id: input.jobId,
          status,
          stage: status,
          progress: 100,
          logs: logs.slice(-80),
          outputs,
          error: null,
        });

        this.queue.emit(input.jobId, {
          type: "done",
          jobId: input.jobId,
          job: finalRecord,
        });
      } catch (err: any) {
        await writeChain;
        const message = String(err?.message || err || "Lỗi không xác định");
        const failedRecord = await this.jobRepo.upsertJob({
          id: input.jobId,
          status: "failed",
          error: message,
          logs: logs.slice(-80),
        });
        this.queue.emit(input.jobId, {
          type: "error",
          jobId: input.jobId,
          error: message,
          job: failedRecord,
        });
      }
    });
  }
}
