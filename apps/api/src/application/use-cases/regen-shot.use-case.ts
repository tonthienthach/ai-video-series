import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ACTIVE_JOB_STATUSES } from "../../domain/entities/episode-job.entity";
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
    if (ACTIVE_JOB_STATUSES.includes(job.status)) {
      throw new ConflictException("Job đang chạy, vui lòng đợi hoàn tất.");
    }
    if (!job.outputs?.storyboard) {
      throw new ConflictException("Job chưa có storyboard để thao tác.");
    }
    await this.jobRepo.upsertJob({
      id: job.id,
      status: "queued",
      stage: "queued",
      error: null,
    });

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
