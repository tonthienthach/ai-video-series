import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from "@nestjs/common";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
  SCRIPT_REPOSITORY_PORT,
  ScriptRepositoryPort,
} from "../../domain/ports/script-repository.port";
import {
  JOB_REPOSITORY_PORT,
  JobRepositoryPort,
} from "../../domain/ports/job-repository.port";
import {
  VIDEO_ENGINE_PORT,
  VideoEnginePort,
  ApiKeysInput,
} from "../../domain/ports/video-engine.port";
import {
  ACTIVE_JOB_STATUSES,
  EpisodeJobEntity,
} from "../../domain/entities/episode-job.entity";
import {
  sanitizeCharacters,
  sanitizeStyleGuide,
} from "../../common/sanitize-input";

const ALLOWED_RUN_STAGES = new Set(["auto", "prepare"]);
const ALLOWED_BGM_EXT = new Set([".mp3", ".wav", ".m4a", ".aac"]);
const MAX_BGM_BYTES = 20 * 1024 * 1024;
const MAX_QUEUED_JOBS = Number(process.env.MAX_QUEUED_JOBS) || 10;

export interface RunEpisodeRequest {
  scriptId?: string;
  seriesName: string;
  episodeName: string;
  scriptContent: string;
  styleGuide: Record<string, any>;
  characters: Record<string, any>;
  humanReview: boolean;
  autoAdaptStorytelling: boolean;
  stage?: string;
  apiKeys?: ApiKeysInput;
  bgmFile?: { originalname: string; buffer: Buffer };
}

@Injectable()
export class RunEpisodeUseCase {
  constructor(
    @Inject(SCRIPT_REPOSITORY_PORT)
    private readonly scriptRepo: ScriptRepositoryPort,
    @Inject(JOB_REPOSITORY_PORT)
    private readonly jobRepo: JobRepositoryPort,
    @Inject(VIDEO_ENGINE_PORT)
    private readonly engine: VideoEnginePort
  ) {}

  async execute(req: RunEpisodeRequest): Promise<EpisodeJobEntity> {
    const stage = req.stage || "auto";
    if (!ALLOWED_RUN_STAGES.has(stage)) {
      throw new BadRequestException("stage chỉ được là 'auto' hoặc 'prepare'.");
    }
    const seriesName = String(req.seriesName || "custom-series").slice(0, 100);
    const episodeName = String(req.episodeName || "tap_01").slice(0, 100);
    const styleGuide = sanitizeStyleGuide(req.styleGuide);
    const characters = sanitizeCharacters(req.characters);

    const existing = await this.jobRepo.listJobs();
    const active = existing.filter((j) =>
      ACTIVE_JOB_STATUSES.includes(j.status)
    ).length;
    if (active >= MAX_QUEUED_JOBS) {
      throw new HttpException(
        "Hàng đợi đang đầy, vui lòng thử lại sau.",
        HttpStatus.TOO_MANY_REQUESTS
      );
    }

    let bgmExt: string | null = null;
    if (req.bgmFile) {
      bgmExt = path.extname(req.bgmFile.originalname || "").toLowerCase();
      if (!ALLOWED_BGM_EXT.has(bgmExt)) {
        throw new BadRequestException("BGM chỉ hỗ trợ mp3, wav, m4a, aac.");
      }
      if (req.bgmFile.buffer.length > MAX_BGM_BYTES) {
        throw new BadRequestException("File BGM vượt quá 20MB.");
      }
    }

    const { script, version } = await this.scriptRepo.saveScriptVersion({
      id: req.scriptId,
      seriesName,
      title: episodeName,
      content: req.scriptContent,
    });

    const jobId = crypto.randomUUID();
    const jobDir = this.engine.getJobDir(jobId);
    let bgmPath: string | null = null;
    if (req.bgmFile && bgmExt) {
      const bgmDir = path.join(jobDir, "bgm");
      await fs.mkdir(bgmDir, { recursive: true });
      bgmPath = path.join(bgmDir, `bgm${bgmExt}`);
      await fs.writeFile(bgmPath, req.bgmFile.buffer);
    }

    const job = await this.jobRepo.upsertJob({
      id: jobId,
      seriesName,
      episodeName,
      scriptId: script.id,
      scriptVersionId: version.versionId,
      styleGuide,
      characters,
      bgmPath,
      humanReview: req.humanReview,
      autoAdaptStorytelling: req.autoAdaptStorytelling,
      status: "queued",
      stage: "queued",
      progress: 0,
      logs: [],
      outputs: null,
    });

    this.engine.enqueuePipeline({
      jobId,
      seriesName,
      episodeName,
      scriptContent: req.scriptContent,
      styleGuide,
      characters,
      bgmPath,
      stage,
      humanReview: req.humanReview,
      autoAdaptStorytelling: req.autoAdaptStorytelling,
      apiKeys: req.apiKeys,
    });

    return job;
  }
}
