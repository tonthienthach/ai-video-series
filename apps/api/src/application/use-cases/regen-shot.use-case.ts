import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  JOB_REPOSITORY_PORT,
  JobRepositoryPort,
} from "../../domain/ports/job-repository.port";
import {
  VIDEO_ENGINE_PORT,
  VideoEnginePort,
  ApiKeysInput,
} from "../../domain/ports/video-engine.port";

@Injectable()
export class RegenShotUseCase {
  constructor(
    @Inject(JOB_REPOSITORY_PORT)
    private readonly jobRepo: JobRepositoryPort,
    @Inject(VIDEO_ENGINE_PORT)
    private readonly engine: VideoEnginePort
  ) {}

  async execute(
    jobId: string,
    sceneId: number,
    type: "image" | "audio",
    apiKeys?: ApiKeysInput
  ) {
    const job = await this.jobRepo.getJob(jobId);
    if (!job) throw new NotFoundException("Không tìm thấy job.");

    this.engine.enqueuePipeline({
      jobId: job.id,
      seriesName: job.seriesName,
      episodeName: job.episodeName,
      styleGuide: job.styleGuide,
      characters: job.characters,
      bgmPath: job.bgmPath,
      regenImageId: type === "image" ? sceneId : undefined,
      regenAudioId: type === "audio" ? sceneId : undefined,
      apiKeys,
    });

    return { ok: true, jobId: job.id };
  }
}
