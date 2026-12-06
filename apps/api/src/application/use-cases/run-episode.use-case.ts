import { Inject, Injectable } from "@nestjs/common";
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
import { EpisodeJobEntity } from "../../domain/entities/episode-job.entity";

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
    const { script, version } = await this.scriptRepo.saveScriptVersion({
      id: req.scriptId,
      seriesName: req.seriesName,
      title: req.episodeName,
      content: req.scriptContent,
    });

    const episodeDir = this.engine.getEpisodeDir(req.seriesName, req.episodeName);
    let bgmPath: string | null = null;
    if (req.bgmFile) {
      const bgmDir = path.join(episodeDir, "bgm");
      await fs.mkdir(bgmDir, { recursive: true });
      bgmPath = path.join(bgmDir, req.bgmFile.originalname || "bgm.mp3");
      await fs.writeFile(bgmPath, req.bgmFile.buffer);
    }

    const jobId = crypto.randomUUID();
    const job = await this.jobRepo.upsertJob({
      id: jobId,
      seriesName: req.seriesName,
      episodeName: req.episodeName,
      scriptId: script.id,
      scriptVersionId: version.versionId,
      styleGuide: req.styleGuide,
      characters: req.characters,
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
      seriesName: req.seriesName,
      episodeName: req.episodeName,
      scriptContent: req.scriptContent,
      styleGuide: req.styleGuide,
      characters: req.characters,
      bgmPath,
      stage: req.stage || "auto",
      humanReview: req.humanReview,
      autoAdaptStorytelling: req.autoAdaptStorytelling,
      apiKeys: req.apiKeys,
    });

    return job;
  }
}
