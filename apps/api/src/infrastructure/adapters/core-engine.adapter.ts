import { Inject, Injectable } from "@nestjs/common";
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
import { JobQueueService } from "../queue/job-queue.service";

// Bridge động từ NestJS (CommonJS) sang Core Engine (ESM) mà không đụng mã nguồn Core
const importEsm = new Function("specifier", "return import(specifier)") as (
  specifier: string
) => Promise<any>;

@Injectable()
export class CoreEngineAdapter implements VideoEnginePort {
  readonly repoRoot = path.resolve(process.cwd(), "../..");
  readonly webWorkspace = path.resolve(process.cwd(), "workspace");

  constructor(
    @Inject(JOB_REPOSITORY_PORT)
    private readonly jobRepo: JobRepositoryPort,
    private readonly queue: JobQueueService
  ) {}

  getEpisodeDir(seriesName: string, episodeName: string): string {
    const safeSeries = String(seriesName || "default").replace(
      /[^a-zA-Z0-9_-]/g,
      "_"
    );
    const safeEp = String(episodeName || "tap_01").replace(
      /[^a-zA-Z0-9_-]/g,
      "_"
    );
    return path.join(this.webWorkspace, safeSeries, safeEp);
  }

  private async withScopedEnv<T>(
    apiKeys: ApiKeysInput = {},
    fn: () => Promise<T>
  ): Promise<T> {
    const envMap: Record<string, string | undefined> = {
      GEMINI_API_KEY: apiKeys.geminiApiKey,
      CF_ACCOUNT_ID: apiKeys.cfAccountId,
      CF_API_TOKEN: apiKeys.cfApiToken,
      TTS_PROVIDER: apiKeys.ttsProvider,
      VBEE_API_TOKEN: apiKeys.vbeeToken,
      VBEE_APP_ID: apiKeys.vbeeAppId,
    };

    const backup: Record<string, string | undefined> = {};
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

  async adaptScript(input: AdaptScriptInput): Promise<string> {
    const episodeDir = this.getEpisodeDir(input.seriesName, input.episodeName);
    await fs.mkdir(episodeDir, { recursive: true });
    const scriptPath = path.join(episodeDir, `${input.episodeName}_raw.md`);
    const adaptedPath = path.join(
      episodeDir,
      `${input.episodeName}_storytelling.md`
    );

    await fs.writeFile(scriptPath, input.scriptContent, "utf-8");
    await fs.rm(adaptedPath, { force: true }).catch(() => {});

    const modUrl = pathToFileURL(
      path.join(this.repoRoot, "src", "scriptReviewer.js")
    ).href;
    const { adaptScriptForStorytelling } = await importEsm(modUrl);

    return this.withScopedEnv(input.apiKeys, async () => {
      await adaptScriptForStorytelling({
        scriptPath,
        adaptedScriptPath: adaptedPath,
        characters: input.characters || {},
      });
      return fs.readFile(adaptedPath, "utf-8");
    });
  }

  enqueuePipeline(input: EnqueuePipelineInput): void {
    const episodeDir = this.getEpisodeDir(input.seriesName, input.episodeName);
    const scriptPath = path.join(episodeDir, `${input.episodeName}.md`);
    const bgmDir = input.bgmPath
      ? path.dirname(input.bgmPath)
      : path.join(this.repoRoot, "assets", "bgm");

    this.queue.enqueue(async () => {
      const logs: string[] = [];
      const pushLog = async (event: any) => {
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
        await this.jobRepo.upsertJob(patch);
        this.queue.emit(input.jobId, {
          type: "progress",
          jobId: input.jobId,
          ...patch,
        });
      };

      try {
        await this.jobRepo.upsertJob({
          id: input.jobId,
          status: "running",
          stage: input.stage || "running",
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
        const { runEpisodePipeline } = await importEsm(modUrl);

        const result: any = await this.withScopedEnv(input.apiKeys, () =>
          runEpisodePipeline({
            scriptPath,
            episodeDir,
            episodeName: input.episodeName,
            styleGuide: input.styleGuide,
            characters: input.characters,
            bgmDir,
            stage: input.stage || "auto",
            regenImageId: input.regenImageId,
            regenAudioId: input.regenAudioId,
            humanReview: input.humanReview,
            autoAdaptStorytelling: input.autoAdaptStorytelling,
            onProgress: (ev: any) => {
              pushLog(ev).catch(() => {});
            },
          })
        );

        const toMediaUrl = (absPath?: string | null) =>
          absPath
            ? `/media/${path.relative(this.webWorkspace, absPath).replace(/\\/g, "/")}`
            : null;

        let storyboard = null;
        try {
          storyboard = JSON.parse(
            await fs.readFile(path.join(episodeDir, "storyboard.json"), "utf-8")
          );
        } catch {
          // ignore
        }

        const finalRecord = await this.jobRepo.upsertJob({
          id: input.jobId,
          status: result.status,
          stage: result.status,
          progress: 100,
          outputs: {
            finalVideoUrl: toMediaUrl(result.outputs?.finalVideo),
            cleanVideoUrl: toMediaUrl(result.outputs?.cleanVideo),
            srtUrl: toMediaUrl(result.outputs?.srtPath),
            comparisonReportUrl: toMediaUrl(result.outputs?.comparisonReport),
            storyboard,
            mediaBaseUrl: `/media/${path.relative(this.webWorkspace, episodeDir).replace(/\\/g, "/")}`,
          },
        });

        this.queue.emit(input.jobId, {
          type: "done",
          jobId: input.jobId,
          job: finalRecord,
        });
      } catch (err: any) {
        const failedRecord = await this.jobRepo.upsertJob({
          id: input.jobId,
          status: "failed",
          error: err.message,
          logs: logs.slice(-80),
        });
        this.queue.emit(input.jobId, {
          type: "error",
          jobId: input.jobId,
          error: err.message,
          job: failedRecord,
        });
      }
    });
  }
}
